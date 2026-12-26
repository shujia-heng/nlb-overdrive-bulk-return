(() => {
  "use strict";

  const TOOLBAR_ID = "odbr-toolbar";
  const BACKDROP_ID = "odbr-modal-backdrop";
  const PILL_CLASS = "odbr-checkbox-pill";
  const SELECTED_CARD_CLASS = "odbr-loan-card-selected";
  const STORAGE_KEY = "odbr_batch_v1";
  const BATCH_TTL_MS = 10 * 60 * 1000; // 10 minutes

  const RETURN_TRIGGER_REGEX = /^return(\s+title|\s+early|\s+to\s+library|\s+loan)?$/i;
  const RETURN_CONFIRM_REGEX =
    /^(return(\s+title|\s+early|\s+to\s+library|\s+loan)?|yes,?\s*return|confirm|yes)$/i;
  const DISMISS_MODAL_REGEX = /^(close|ok|done|dismiss|got it)$/i;
  const DIALOG_SELECTORS =
    '[role="dialog"], [aria-modal="true"], .reveal, .reveal-modal, .modal, .ui-dialog, .dialog';

  const state = {
    loans: new Map(), // id -> { id, key, title, card, button, checkbox, pill, selected, returned }
    running: false,
    cancelRequested: false,
    collapsed: false,
    nextId: 1,
    observer: null,
    rescanTimer: null,
  };

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function normalizeText(text) {
    return (text || "").replace(/\s+/g, " ").trim();
  }

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function isInsideExtensionUI(el) {
    return Boolean(
      el.closest(`#${TOOLBAR_ID}`) ||
      el.closest(`#${BACKDROP_ID}`) ||
      el.closest(`.${PILL_CLASS}`)
    );
  }

  function isInsideModalDialog(el) {
    return Boolean(el.closest(DIALOG_SELECTORS));
  }

  /* -------------------- Batch persistence (survives page reloads) -------------------- */

  function saveBatch(batch) {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(batch));
    } catch {
      // Ignore storage quota / privacy errors
    }
  }

  function loadBatch() {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.active) return null;
      if (Date.now() - (parsed.startedAt || 0) > BATCH_TTL_MS) {
        clearBatch();
        return null;
      }
      return parsed;
    } catch {
      clearBatch();
      return null;
    }
  }

  function clearBatch() {
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore
    }
  }

  /* -------------------- DOM discovery -------------------- */

  /**
   * Finds all visible "Return" trigger buttons/links on the loans page.
   */
  function findReturnButtons() {
    const candidates = Array.from(
      document.querySelectorAll('a, button, [role="button"]')
    );

    const matched = [];
    for (const el of candidates) {
      if (isInsideExtensionUI(el)) continue;
      if (isInsideModalDialog(el)) continue;
      if (!isVisible(el)) continue;

      const text = normalizeText(el.textContent);
      const aria = normalizeText(el.getAttribute("aria-label"));
      const dataAction = (el.getAttribute("data-action") || "").toLowerCase();
      const className = (el.className || "").toString().toLowerCase();

      const isTextMatch = RETURN_TRIGGER_REGEX.test(text);
      const isAriaMatch = /^return(\s+title|\s+early|\s+to\s+library|\s+loan)?\b/i.test(aria);
      const isClassMatch =
        className.includes("returnbutton") ||
        className.includes("return-button") ||
        dataAction === "return";

      // Avoid matching "Return to loans" or "Return to homepage" navigation links
      if (
        /\b(home|loans|browse|collection|page|top|search|account|list|shelf)\b/i.test(
          `${text} ${aria}`
        )
      ) {
        continue;
      }

      if (isTextMatch || (isClassMatch && (isTextMatch || !text)) || isAriaMatch) {
        matched.push(el);
      }
    }

    return matched;
  }

  /**
   * Walks up from a Return button to find the surrounding loan card element.
   */
  function findLoanCard(button) {
    const preferredSelectors = [
      ".Loan-item",
      ".loan-item",
      ".mypage-loan",
      ".TitleContainer",
      ".title-container",
      ".LoanTitle",
      ".loan",
      "article",
      "li",
    ];

    for (const sel of preferredSelectors) {
      const match = button.closest(sel);
      if (match && match !== document.body && !isInsideExtensionUI(match)) {
        const returnCount = match.querySelectorAll(
          'a.returnButton, button.returnButton, [data-action="return"]'
        ).length;
        if (returnCount <= 1) {
          return match;
        }
      }
    }

    let current = button.parentElement;
    for (let depth = 0; depth < 7 && current && current !== document.body; depth++) {
      const hasTitle = current.querySelector('h1, h2, h3, h4, a[href*="/media/"], .title-name');
      if (hasTitle) {
        return current;
      }
      current = current.parentElement;
    }

    return button.parentElement || button;
  }

  /**
   * Extracts a readable book title from a loan card element.
   */
  function extractTitle(card, button, fallbackIndex) {
    const aria = normalizeText(button.getAttribute("aria-label"));
    const ariaTitleMatch = aria.match(/^return(?:\s+title|\s+early|\s+loan)?\s+(.+)$/i);
    if (ariaTitleMatch && ariaTitleMatch[1]) {
      return ariaTitleMatch[1].replace(/\.$/, "").trim();
    }

    const titleSelectors = [
      ".title-name",
      ".Loan-title",
      ".loan-title",
      ".Title-name",
      "h2",
      "h3",
      "h4",
      'a[href*="/media/"]',
    ];

    for (const sel of titleSelectors) {
      const el = card.querySelector(sel);
      if (el) {
        const text = normalizeText(el.textContent);
        if (text && text.length > 1) {
          return text;
        }
      }
    }

    const img = card.querySelector("img[alt]");
    if (img) {
      const alt = normalizeText(img.getAttribute("alt"));
      if (alt && alt.length > 1) return alt;
    }

    return `Borrowed Title #${fallbackIndex}`;
  }

  /**
   * Extracts a stable identifier for a book that survives DOM re-renders and page reloads.
   */
  function extractBookKey(card, button, title) {
    const attrNames = ["data-media-id", "data-title-id", "data-reserve-id", "data-id"];
    for (const el of [button, card]) {
      if (!el) continue;
      for (const attr of attrNames) {
        const val = normalizeText(el.getAttribute(attr));
        if (val) return `attr:${attr}:${val}`;
      }
    }

    const mediaLink = card ? card.querySelector('a[href*="/media/"]') : null;
    if (mediaLink) {
      const href = mediaLink.getAttribute("href") || "";
      const m = href.match(/\/media\/(\d+)/i);
      if (m && m[1]) return `media:${m[1]}`;
    }

    return `title:${title.toLowerCase()}`;
  }

  function attachCheckbox(entry) {
    if (entry.pill && entry.pill.isConnected) return;

    const pill = document.createElement("label");
    pill.className = PILL_CLASS;
    pill.title = "Select this book for bulk return";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = entry.selected;
    checkbox.addEventListener("change", () => {
      entry.selected = checkbox.checked;
      entry.card.classList.toggle(SELECTED_CARD_CLASS, entry.selected);
      updateToolbar();
    });

    const labelText = document.createElement("span");
    labelText.textContent = "Select";

    pill.appendChild(checkbox);
    pill.appendChild(labelText);

    pill.addEventListener("click", (e) => e.stopPropagation());

    entry.card.insertBefore(pill, entry.card.firstChild);
    entry.pill = pill;
    entry.checkbox = checkbox;
    entry.card.classList.toggle(SELECTED_CARD_CLASS, entry.selected);
  }

  /**
   * Scans the DOM and syncs state.loans with currently visible returnable items.
   */
  function scanLoans() {
    const buttons = findReturnButtons();
    const activeButtons = new Set(buttons);

    // Remember which keys were selected before cleaning up detached entries
    const selectedKeys = new Set();
    for (const entry of state.loans.values()) {
      if (entry.selected) selectedKeys.add(entry.key);
    }

    // Remove entries whose buttons disappeared or were replaced by a re-render
    for (const [id, entry] of state.loans.entries()) {
      if (!entry.returned && (!entry.button.isConnected || !activeButtons.has(entry.button))) {
        if (entry.pill && entry.pill.isConnected) {
          entry.pill.remove();
        }
        if (entry.card && entry.card.isConnected) {
          entry.card.classList.remove(SELECTED_CARD_CLASS);
        }
        state.loans.delete(id);
      }
    }

    let idx = state.loans.size + 1;
    for (const button of buttons) {
      let existing = null;
      for (const entry of state.loans.values()) {
        if (entry.button === button) {
          existing = entry;
          break;
        }
      }

      if (existing) {
        attachCheckbox(existing);
        continue;
      }

      const card = findLoanCard(button);
      const id = `odbr-${state.nextId++}`;
      const title = extractTitle(card, button, idx++);
      const key = extractBookKey(card, button, title);
      const entry = {
        id,
        key,
        title,
        card,
        button,
        pill: null,
        checkbox: null,
        selected: selectedKeys.has(key),
        returned: false,
      };
      state.loans.set(id, entry);
      attachCheckbox(entry);
    }

    updateToolbar();
  }

  function findLiveEntryByTarget(target) {
    const active = getActiveEntries();
    let match = active.find((e) => e.key === target.key);
    if (match) return match;
    const normTitle = target.title.toLowerCase();
    return active.find((e) => e.title.toLowerCase() === normTitle) || null;
  }

  function scheduleScan() {
    if (state.rescanTimer) clearTimeout(state.rescanTimer);
    state.rescanTimer = setTimeout(() => {
      if (!state.running) {
        scanLoans();
      }
    }, 250);
  }

  function getActiveEntries() {
    return Array.from(state.loans.values()).filter((e) => !e.returned);
  }

  function getSelectedEntries() {
    return getActiveEntries().filter((e) => e.selected);
  }

  /* -------------------- Toolbar & Modal UI -------------------- */

  function buildToolbar() {
    if (document.getElementById(TOOLBAR_ID)) return;

    const bar = document.createElement("div");
    bar.id = TOOLBAR_ID;
    bar.innerHTML = `
      <div class="odbr-toolbar-header">
        <div class="odbr-brand">
          <span>Bulk Return</span>
          <span class="odbr-badge" id="odbr-total-badge">0</span>
        </div>
        <button type="button" class="odbr-icon-btn" id="odbr-collapse-btn" title="Minimize / Expand">–</button>
      </div>
      <div class="odbr-body">
        <div class="odbr-controls-row">
          <label class="odbr-select-all-label">
            <input type="checkbox" id="odbr-select-all" />
            <span>Select all</span>
          </label>
          <span class="odbr-count-text" id="odbr-count-text">0 selected</span>
        </div>
        <div class="odbr-actions-row">
          <button type="button" class="odbr-btn odbr-btn-primary" id="odbr-return-btn" disabled>
            Return selected
          </button>
          <button type="button" class="odbr-btn odbr-btn-danger" id="odbr-cancel-btn" style="display:none;">
            Stop
          </button>
        </div>
        <p class="odbr-empty-hint" id="odbr-empty-hint" style="display:none;">
          No returnable books found on this page yet. Refresh or wait for loans to load.
        </p>
        <div class="odbr-progress-wrap" id="odbr-progress-wrap">
          <div class="odbr-progress-track">
            <div class="odbr-progress-bar" id="odbr-progress-bar"></div>
          </div>
          <div class="odbr-status-text" id="odbr-status-text"></div>
        </div>
      </div>
    `;

    document.body.appendChild(bar);

    const collapseBtn = bar.querySelector("#odbr-collapse-btn");
    collapseBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      state.collapsed = !state.collapsed;
      bar.classList.toggle("is-collapsed", state.collapsed);
      collapseBtn.textContent = state.collapsed ? "+" : "–";
    });

    bar.addEventListener("click", () => {
      if (state.collapsed) {
        state.collapsed = false;
        bar.classList.remove("is-collapsed");
        collapseBtn.textContent = "–";
      }
    });

    bar.querySelector("#odbr-select-all").addEventListener("change", (e) => {
      if (state.running) return;
      const checked = e.target.checked;
      for (const entry of getActiveEntries()) {
        entry.selected = checked;
        if (entry.checkbox) entry.checkbox.checked = checked;
        entry.card.classList.toggle(SELECTED_CARD_CLASS, checked);
      }
      updateToolbar();
    });

    bar.querySelector("#odbr-return-btn").addEventListener("click", () => {
      if (state.running) return;
      const selected = getSelectedEntries();
      if (selected.length === 0) return;
      showConfirmationModal(selected);
    });

    bar.querySelector("#odbr-cancel-btn").addEventListener("click", () => {
      state.cancelRequested = true;
      clearBatch();
      setStatus("Stopping after current book…");
    });
  }

  function updateToolbar() {
    const bar = document.getElementById(TOOLBAR_ID);
    if (!bar) return;

    const active = getActiveEntries();
    const selected = active.filter((e) => e.selected);

    bar.querySelector("#odbr-total-badge").textContent = String(active.length);
    bar.querySelector("#odbr-count-text").textContent =
      `${selected.length} of ${active.length} selected`;

    const selectAll = bar.querySelector("#odbr-select-all");
    selectAll.disabled = state.running || active.length === 0;
    selectAll.checked = active.length > 0 && selected.length === active.length;
    selectAll.indeterminate = selected.length > 0 && selected.length < active.length;

    const returnBtn = bar.querySelector("#odbr-return-btn");
    returnBtn.disabled = state.running || selected.length === 0;
    returnBtn.textContent =
      selected.length > 0 ? `Return selected (${selected.length})` : "Return selected";

    const cancelBtn = bar.querySelector("#odbr-cancel-btn");
    cancelBtn.style.display = state.running ? "inline-flex" : "none";

    const emptyHint = bar.querySelector("#odbr-empty-hint");
    emptyHint.style.display = active.length === 0 && !state.running ? "block" : "none";
  }

  function setStatus(message, type = "info", progressRatio = null) {
    const wrap = document.getElementById("odbr-progress-wrap");
    const text = document.getElementById("odbr-status-text");
    const bar = document.getElementById("odbr-progress-bar");
    if (!wrap || !text || !bar) return;

    wrap.classList.add("is-visible");
    text.textContent = message;
    text.classList.remove("is-success", "is-error");
    if (type === "success") text.classList.add("is-success");
    if (type === "error") text.classList.add("is-error");

    if (typeof progressRatio === "number") {
      bar.style.width = `${Math.max(0, Math.min(100, progressRatio * 100))}%`;
    }
  }

  function showConfirmationModal(entries) {
    const existing = document.getElementById(BACKDROP_ID);
    if (existing) existing.remove();

    const backdrop = document.createElement("div");
    backdrop.id = BACKDROP_ID;

    const modal = document.createElement("div");
    modal.className = "odbr-modal";

    const heading = document.createElement("h2");
    heading.textContent = `Return ${entries.length} book${entries.length === 1 ? "" : "s"}?`;

    const desc = document.createElement("p");
    desc.textContent =
      "These borrowed titles will be returned one by one (automatically continuing even if OverDrive refreshes the page).";

    const list = document.createElement("ul");
    list.className = "odbr-modal-list";
    for (const entry of entries) {
      const li = document.createElement("li");
      li.textContent = entry.title;
      list.appendChild(li);
    }

    const footer = document.createElement("div");
    footer.className = "odbr-modal-footer";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "odbr-btn odbr-btn-secondary";
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", () => backdrop.remove());

    const confirmBtn = document.createElement("button");
    confirmBtn.type = "button";
    confirmBtn.className = "odbr-btn odbr-btn-primary";
    confirmBtn.style.flex = "0 0 auto";
    confirmBtn.textContent = `Confirm Return (${entries.length})`;
    confirmBtn.addEventListener("click", () => {
      backdrop.remove();
      const batch = {
        active: true,
        startedAt: Date.now(),
        total: entries.length,
        remaining: entries.map((e) => ({ key: e.key, title: e.title })),
        inFlight: null,
        succeeded: 0,
        failed: [],
      };
      saveBatch(batch);
      processBatch(batch);
    });

    footer.appendChild(cancelBtn);
    footer.appendChild(confirmBtn);

    modal.appendChild(heading);
    modal.appendChild(desc);
    modal.appendChild(list);
    modal.appendChild(footer);
    backdrop.appendChild(modal);

    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) backdrop.remove();
    });

    document.body.appendChild(backdrop);
  }

  /* -------------------- Modal interaction helpers -------------------- */

  function getVisibleDialogs() {
    return Array.from(document.querySelectorAll(DIALOG_SELECTORS)).filter(
      (d) => !isInsideExtensionUI(d) && isVisible(d)
    );
  }

  async function waitForReturnDialog(timeoutMs = 4500) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      for (const dialog of getVisibleDialogs()) {
        const btns = Array.from(dialog.querySelectorAll('button, a, [role="button"]')).filter(
          (b) => isVisible(b)
        );
        const confirmBtn = btns.find((b) =>
          RETURN_CONFIRM_REGEX.test(normalizeText(b.textContent))
        );
        if (confirmBtn) {
          return { type: "confirm", dialog, button: confirmBtn };
        }

        const dialogText = normalizeText(dialog.textContent);
        const okBtn = btns.find((b) =>
          DISMISS_MODAL_REGEX.test(normalizeText(b.textContent))
        );
        if (okBtn || /returned successfully/i.test(dialogText)) {
          const fallbackClose = btns.find((b) => {
            const txt = normalizeText(b.textContent);
            const aria = normalizeText(b.getAttribute("aria-label"));
            return txt === "×" || /^close\b/i.test(aria);
          });
          return { type: "success", dialog, button: okBtn || fallbackClose || null };
        }
      }
      await sleep(40);
    }
    return null;
  }

  async function dismissPostReturnModal() {
    let dismissed = false;
    for (const dialog of getVisibleDialogs()) {
      const btns = Array.from(dialog.querySelectorAll('button, a, [role="button"]')).filter(
        (b) => isVisible(b)
      );

      // Do not dismiss a dialog that is still asking for return confirmation
      const hasConfirmBtn = btns.some((b) =>
        RETURN_CONFIRM_REGEX.test(normalizeText(b.textContent))
      );
      if (hasConfirmBtn) continue;

      // Prefer explicit OK / Done / Close button
      const okBtn = btns.find((b) =>
        DISMISS_MODAL_REGEX.test(normalizeText(b.textContent))
      );
      const fallbackCloseBtn = btns.find((b) => {
        const txt = normalizeText(b.textContent);
        const aria = normalizeText(b.getAttribute("aria-label"));
        return txt === "×" || /^close\b/i.test(aria);
      });

      const targetBtn = okBtn || fallbackCloseBtn;
      if (targetBtn) {
        targetBtn.click();
        dismissed = true;
        await sleep(60);
      }
    }
    return dismissed;
  }

  async function waitForAllModalsClosed(timeoutMs = 3000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const openDialogs = getVisibleDialogs();
      const overlays = Array.from(
        document.querySelectorAll(".reveal-overlay, .modal-backdrop")
      ).filter((el) => !isInsideExtensionUI(el) && isVisible(el));
      if (openDialogs.length === 0 && overlays.length === 0) {
        return true;
      }
      await sleep(50);
    }
    return false;
  }

  /**
   * Waits until the target book is no longer listed AND any modal has closed.
   * Immediately clicks "OK" on OverDrive's "<Title> returned successfully." popup as soon as it appears.
   */
  async function waitForReturnCompletion(target, entry, dialog, timeoutMs = 10000) {
    const start = Date.now();
    let lastFullScan = start;

    while (Date.now() - start < timeoutMs) {
      // Immediately dismiss the "<Title> returned successfully. [OK]" popup as soon as it appears
      await dismissPostReturnModal();

      const oldButtonGone = !entry.button.isConnected || !isVisible(entry.button);
      if (oldButtonGone) {
        scanLoans();
        if (!findLiveEntryByTarget(target)) {
          await dismissPostReturnModal();
          await waitForAllModalsClosed(1500);
          return true;
        }
      }

      // Periodically re-scan in case OverDrive replaced the DOM node while removing the item
      const now = Date.now();
      if (now - lastFullScan >= 400) {
        lastFullScan = now;
        scanLoans();
        if (!findLiveEntryByTarget(target)) {
          await dismissPostReturnModal();
          await waitForAllModalsClosed(1500);
          return true;
        }
      }

      await sleep(50);
    }

    await dismissPostReturnModal();
    await waitForAllModalsClosed(1500);
    scanLoans();
    return !findLiveEntryByTarget(target);
  }

  /* -------------------- Batch processor -------------------- */

  async function attemptReturnSingle(target) {
    // Ensure no lingering modal/overlay from the previous book is blocking clicks
    if (getVisibleDialogs().length > 0) {
      await dismissPostReturnModal();
      await waitForAllModalsClosed(2000);
    }

    scanLoans();
    const entry = findLiveEntryByTarget(target);
    if (!entry || !entry.button || !entry.button.isConnected) {
      // Already gone from the page!
      return { ok: true, alreadyGone: true };
    }

    entry.button.scrollIntoView({ behavior: "auto", block: "nearest" });
    await sleep(30);
    entry.button.click();

    const modalResult = await waitForReturnDialog(4500);
    if (modalResult && modalResult.type === "confirm") {
      await sleep(40);
      modalResult.button.click();
      await waitForReturnCompletion(target, entry, modalResult.dialog, 10000);
    } else if (modalResult && modalResult.type === "success") {
      if (modalResult.button) {
        modalResult.button.click();
      }
      await waitForReturnCompletion(target, entry, modalResult.dialog, 4000);
    } else {
      // Returned directly without any modal
      await waitForReturnCompletion(target, entry, null, 3500);
    }

    scanLoans();
    const stillThere = Boolean(findLiveEntryByTarget(target));
    return {
      ok: !stillThere,
      reason: stillThere ? "Return confirmation not completed" : null,
    };
  }

  async function processBatch(batch) {
    state.running = true;
    state.cancelRequested = false;
    updateToolbar();

    if (!Array.isArray(batch.attempted)) {
      batch.attempted = [];
    }

    while (batch.remaining.length > 0) {
      if (state.cancelRequested) {
        break;
      }

      const target = batch.remaining.shift();
      batch.attempted.push(target);

      const processedSoFar = batch.succeeded + batch.failed.length;
      setStatus(
        `Returning ${Math.min(processedSoFar + 1, batch.total)}/${batch.total}: "${target.title}"…`,
        "info",
        processedSoFar / Math.max(1, batch.total)
      );

      // Persist before clicking in case OverDrive reloads the page on return
      batch.inFlight = target;
      saveBatch(batch);

      try {
        const result = await attemptReturnSingle(target);
        batch.inFlight = null;

        if (result.ok) {
          batch.succeeded++;
        } else {
          batch.failed.push({
            title: target.title,
            key: target.key,
            reason: result.reason || "Could not return",
          });
        }
        saveBatch(batch);
      } catch (err) {
        batch.inFlight = null;
        batch.failed.push({
          title: target.title,
          key: target.key,
          reason: err instanceof Error ? err.message : String(err),
        });
        saveBatch(batch);
      }

      if (batch.remaining.length > 0) {
        await sleep(150);
      }
    }

    // Automatic single retry pass for any books that are STILL on the page
    if (!state.cancelRequested && !batch.retried && batch.failed.length > 0) {
      await sleep(500);
      scanLoans();
      const stillPresentTargets = batch.failed.filter((f) =>
        Boolean(findLiveEntryByTarget(f))
      );

      if (stillPresentTargets.length > 0) {
        batch.retried = true;
        batch.remaining = stillPresentTargets.map((f) => ({
          key: f.key,
          title: f.title,
        }));
        // Reconcile any that disappeared asynchronously before retry
        const vanishedCount = batch.failed.length - stillPresentTargets.length;
        batch.succeeded += vanishedCount;
        batch.failed = [];
        saveBatch(batch);

        setStatus(
          `Retrying ${stillPresentTargets.length} remaining book${
            stillPresentTargets.length === 1 ? "" : "s"
          }…`,
          "info",
          batch.succeeded / Math.max(1, batch.total)
        );
        await processBatch(batch);
        return;
      }
    }

    finalizeBatch(batch);
  }

  function finalizeBatch(batch) {
    state.running = false;
    clearBatch();

    // Final reconciliation against live DOM so async removals are counted accurately
    scanLoans();
    let failed = batch.failed || [];
    let succeeded = batch.succeeded || 0;
    if (failed.length > 0) {
      const actuallyStillThere = failed.filter((f) =>
        Boolean(findLiveEntryByTarget(f))
      );
      succeeded += failed.length - actuallyStillThere.length;
      failed = actuallyStillThere;
    }

    const total = Math.max(1, batch.total || succeeded + failed.length);

    if (state.cancelRequested) {
      setStatus(
        `Stopped. Returned ${succeeded} book${succeeded === 1 ? "" : "s"}${
          failed.length ? `, ${failed.length} remaining` : ""
        }.`,
        failed.length ? "error" : "info",
        succeeded / total
      );
    } else if (failed.length === 0) {
      setStatus(
        `Done! Returned ${succeeded} book${succeeded === 1 ? "" : "s"}.`,
        "success",
        1
      );
    } else {
      const failedNames = failed.map((f) => f.title).join(", ");
      setStatus(
        `Returned ${succeeded}, could not return ${failed.length}: ${failedNames}.`,
        "error",
        1
      );
    }

    scanLoans();
    updateToolbar();
  }

  /**
   * If OverDrive reloaded the page after returning a book, resume the saved batch.
   */
  async function resumePendingBatchIfAny() {
    const batch = loadBatch();
    if (!batch) return;

    state.running = true;
    updateToolbar();
    setStatus(
      `Resuming bulk return (${batch.succeeded}/${batch.total} returned)…`,
      "info",
      batch.succeeded / Math.max(1, batch.total)
    );

    // Wait for OverDrive's loans list to finish rendering on the reloaded page
    const waitStart = Date.now();
    const expectedRemaining = batch.remaining.length;
    while (Date.now() - waitStart < 4000) {
      scanLoans();
      if (getActiveEntries().length > 0) {
        await sleep(150);
        scanLoans();
        break;
      }
      // If there are no remaining books expected (we just returned the last book), wait shorter
      if (expectedRemaining === 0 && Date.now() - waitStart > 800) {
        break;
      }
      await sleep(80);
    }

    // Resolve the book that was in-flight when the page reloaded
    if (batch.inFlight) {
      const stillPresent = Boolean(findLiveEntryByTarget(batch.inFlight));
      if (stillPresent) {
        batch.failed.push({
          title: batch.inFlight.title,
          key: batch.inFlight.key,
          reason: "Still listed after page reload",
        });
      } else {
        batch.succeeded++;
      }
      batch.inFlight = null;
      saveBatch(batch);
    }

    if (batch.remaining.length > 0 || (!batch.retried && batch.failed.length > 0)) {
      await processBatch(batch);
    } else {
      finalizeBatch(batch);
    }
  }

  /* -------------------- Popup messaging -------------------- */

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return;

    if (message.type === "ODBR_GET_STATUS") {
      scanLoans();
      const active = getActiveEntries();
      const selected = active.filter((e) => e.selected);
      sendResponse({
        onLoansPage: true,
        total: active.length,
        selected: selected.length,
        running: state.running,
      });
      return true;
    }

    if (message.type === "ODBR_SELECT_ALL") {
      const select = Boolean(message.value);
      for (const entry of getActiveEntries()) {
        entry.selected = select;
        if (entry.checkbox) entry.checkbox.checked = select;
        entry.card.classList.toggle(SELECTED_CARD_CLASS, select);
      }
      updateToolbar();
      sendResponse({ ok: true });
      return true;
    }

    if (message.type === "ODBR_EXPAND_TOOLBAR") {
      const bar = document.getElementById(TOOLBAR_ID);
      if (bar) {
        state.collapsed = false;
        bar.classList.remove("is-collapsed");
        const btn = bar.querySelector("#odbr-collapse-btn");
        if (btn) btn.textContent = "–";
        bar.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
      sendResponse({ ok: true });
      return true;
    }
  });

  function init() {
    buildToolbar();
    scanLoans();

    state.observer = new MutationObserver(() => {
      scheduleScan();
    });
    state.observer.observe(document.body, {
      childList: true,
      subtree: true,
    });

    resumePendingBatchIfAny();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();

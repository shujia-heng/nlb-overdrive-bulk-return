const NLB_LOANS_URL = "https://nlb.overdrive.com/account/loans";

const statusBox = document.getElementById("status-box");
const loansControls = document.getElementById("loans-controls");
const otherControls = document.getElementById("other-controls");
const statTotal = document.getElementById("stat-total");
const statSelected = document.getElementById("stat-selected");

let activeTabId = null;

function showOtherPageState(message) {
  statusBox.textContent = message;
  statusBox.classList.remove("is-active");
  loansControls.hidden = true;
  otherControls.hidden = false;
}

function updateStats(res) {
  statusBox.textContent = res.running
    ? "Bulk return in progress on this page…"
    : "Ready on OverDrive Loans page";
  statusBox.classList.add("is-active");
  statTotal.textContent = String(res.total);
  statSelected.textContent = String(res.selected);
  loansControls.hidden = false;
  otherControls.hidden = true;
}

async function refreshStatus() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) {
    showOtherPageState("No active tab detected.");
    return;
  }
  activeTabId = tab.id;

  const isLoansUrl =
    typeof tab.url === "string" &&
    /^https:\/\/([a-z0-9-]+\.)?overdrive\.com\/account\/loans/i.test(tab.url);

  if (!isLoansUrl) {
    showOtherPageState("Not on an OverDrive Loans page.");
    return;
  }

  try {
    const res = await chrome.tabs.sendMessage(activeTabId, {
      type: "ODBR_GET_STATUS",
    });
    if (res && res.onLoansPage) {
      updateStats(res);
    } else {
      showOtherPageState("Reload the Loans page to activate the extension.");
    }
  } catch {
    showOtherPageState("Reload the Loans page to activate the extension.");
  }
}

document.getElementById("btn-select-all").addEventListener("click", async () => {
  if (!activeTabId) return;
  await chrome.tabs.sendMessage(activeTabId, {
    type: "ODBR_SELECT_ALL",
    value: true,
  });
  refreshStatus();
});

document.getElementById("btn-deselect-all").addEventListener("click", async () => {
  if (!activeTabId) return;
  await chrome.tabs.sendMessage(activeTabId, {
    type: "ODBR_SELECT_ALL",
    value: false,
  });
  refreshStatus();
});

document.getElementById("btn-show-panel").addEventListener("click", async () => {
  if (!activeTabId) return;
  await chrome.tabs.sendMessage(activeTabId, { type: "ODBR_EXPAND_TOOLBAR" });
  window.close();
});

document.getElementById("btn-open-loans").addEventListener("click", () => {
  chrome.tabs.create({ url: NLB_LOANS_URL });
  window.close();
});

refreshStatus();

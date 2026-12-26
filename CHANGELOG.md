# Changelog

All notable changes to **NLB OverDrive Bulk Return** are documented in this file.

## [1.0.4] - 2026-12-26
### Fixed & Improved
- Instantly detects and clicks **OK** on OverDrive's `"<Title> returned successfully."` popup (~50ms instead of waiting for the confirmation timeout).
- Checks for post-return popups on every poll tick during return completion.

## [1.0.3] - 2026-12-26
### Improved
- Reduced polling intervals (modal detection, modal close, and return completion) for faster bulk returns.
- Trimmed fixed sleeps between clicks and between books.

## [1.0.2] - 2026-12-21
### Fixed
- Waits for all modal overlays (`.reveal-overlay` / `.modal-backdrop`) to close before clicking the next book.
- Added an automatic single retry pass for any remaining book on the page.
- Reconciles the final returned count against the live DOM.
- Fixed checkbox visibility on OverDrive pages where site CSS hid `<input type="checkbox">`.

## [1.0.1] - 2026-12-21
### Fixed
- Persisted pending bulk-return queue in `sessionStorage` to automatically resume if OverDrive reloads the page.
- Re-queries live loan buttons by stable book ID/title before each book to survive DOM re-renders.

## [1.0.0] - 2026-12-21
### Added
- Initial release: per-book selection checkboxes, floating Bulk Return panel, confirmation modal, progress bar, and toolbar popup.

# NLB OverDrive Bulk Return

A lightweight browser extension (Manifest V3) that lets you select and return multiple borrowed eBooks and audiobooks at once on the **NLB OverDrive** Loans page (`https://nlb.overdrive.com/account/loans`) — and any other `*.overdrive.com/account/loans` library portal.

> **Disclaimer:** This is an unofficial community tool and is not affiliated with or endorsed by the National Library Board (NLB) or OverDrive.

## Why?

OverDrive's web portal only allows returning borrowed titles one by one. This extension adds checkboxes to your loan cards and automates returning your selected titles sequentially with one click.

## Features

- **Per-book selection**: Adds a **Select** checkbox pill to every returnable loan card.
- **Floating Bulk Return panel**: Includes **Select all**, a live selected counter, progress bar, and a **Stop** button to cancel mid-batch.
- **Confirmation dialog**: Lists every selected title before starting so you don't accidentally return a book you're still reading.
- **Fast & resilient**: Instantly dismisses OverDrive's `"returned successfully"` popup, handles page reloads/re-renders, waits for modal overlays to close, and automatically retries any missed title once.
- **Toolbar popup**: Quickly check returnable/selected counts, select/clear all, or jump straight to your NLB OverDrive Loans page.
- **Privacy-first**: Runs 100% locally in your browser with minimal permissions (`activeTab`). No analytics, no external servers, no data collection.

## Installation

### Option 1: Download Latest Release (Recommended)
Works on **Chrome**, **Edge**, **Brave**, and other Chromium browsers:

1. Go to the [**Latest Release**](https://github.com/shujia-heng/nlb-overdrive-bulk-return/releases/latest) page.
2. Download `nlb-overdrive-bulk-return-edge-v*.zip` and **unzip** it to a permanent folder.
3. Open `chrome://extensions` (or `edge://extensions`).
4. Enable **Developer mode** (toggle in the top-right corner).
5. Click **Load unpacked** and select the unzipped folder.
6. *(Optional)* Pin **NLB OverDrive Bulk Return** to your browser toolbar.

### Option 2: Clone from Source (Developers)
```bash
git clone https://github.com/shujia-heng/nlb-overdrive-bulk-return.git
```
Then load the cloned folder via `chrome://extensions` → **Developer mode** → **Load unpacked**.

## How to Use

1. Open [https://nlb.overdrive.com/account/loans](https://nlb.overdrive.com/account/loans) and sign in to your NLB account.
2. Tick the **Select** checkbox on each book you want to return, or click **Select all** in the bottom-right **Bulk Return** panel.
3. Click **Return selected**.
4. Review the titles in the confirmation modal and click **Confirm Return**.
5. Wait for the progress bar to complete. You can click **Stop** at any time to halt after the current book.

## Updating

- **Release zip users**: Download the new zip from [**Releases**](https://github.com/shujia-heng/nlb-overdrive-bulk-return/releases/latest), overwrite the files in your extension folder, then click **Reload (`↻`)** on `chrome://extensions` and refresh your OverDrive Loans tab.
- **Git users**: Run `git pull`, click **Reload (`↻`)** on `chrome://extensions`, and refresh your OverDrive Loans tab.

See [CHANGELOG.md](CHANGELOG.md) for version history.

## Permissions

- `activeTab`: Used only when you click the toolbar icon so the popup can check whether the active tab is an OverDrive Loans page.
- Content script host match: `https://nlb.overdrive.com/account/loans*` and `https://*.overdrive.com/account/loans*`.

## Project Structure

```text
nlb-overdrive-bulk-return/
├── manifest.json   # Extension Manifest V3 configuration
├── content.js      # Loan detection, selection UI, and sequential return engine
├── content.css     # Styles for checkboxes, floating panel, and confirmation modal
├── popup.html      # Toolbar popup markup
├── popup.css       # Toolbar popup styles
├── popup.js        # Toolbar popup logic
├── icons/          # Extension icons (16x16, 48x48, 128x128)
├── CHANGELOG.md    # Version history
├── LICENSE         # MIT License
└── README.md
```

## Notes & Troubleshooting

- Only titles with a **Return** button on the OverDrive portal can be returned automatically.
- OverDrive's DOM structure may change over time. If a return button or popup stops matching, feel free to open an issue with the relevant HTML snippet.

## License

This project is licensed under the [MIT License](LICENSE).

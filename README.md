# Google Drive Multi-Account Image Preview Fix

A free Chrome extension that automatically recovers broken Google Drive image previews when your default Google account is no longer valid, without requiring you to sign out of your other accounts.

**Click a Google Drive image link → see the image.**

Manually verified in a real affected Chrome session, including after reloading. No backend, API key, or Chrome profile sign-in required.

## The problem

If you use several Google accounts in the same browser, Google assigns them account indices (such as `/u/0/`, `/u/1/`, and `/u/4/`). The first account is normally the default.

What happens when that first account belongs to a former employer, a deleted Workspace account, or an account that has otherwise been disabled?

In the session that motivated this project, the other eight accounts remained valid, and Google Drive could open files through an active account. But JPEG previews failed because the image-serving request redirected to Google authentication for the invalid account.

You may recognize these symptoms:

- Google Drive opens normally, but JPEG images fail to preview.
- Clicking a Drive image link from Gmail produces an error instead of the image.
- Google unexpectedly asks you to verify an old or disabled account.
- The same image works in an Incognito window after signing into a valid account.
- Developer Tools shows redirects from `work.fife.usercontent.google.com` to Google sign-in, HTTP 401 responses, or `ERR_BLOCKED_BY_ORB`.

These symptoms are not proof of this particular issue; other preview failures can look similar.

The usual workaround is to sign out of all Google accounts and sign back in, starting with a valid account. That is inconvenient if you have many active accounts. This project offers a narrower workaround that leaves your existing account configuration alone.

## Install

1. [Download the repository as a ZIP](https://github.com/aribennett1/google-drive-multi-account-fix/archive/refs/heads/main.zip) and extract it, or clone it with Git.
2. Open `chrome://extensions` in Chrome.
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the repository's **extension** folder.
5. Reload any existing Drive tabs, or open a fresh Drive image link.

Optionally pin the extension using Chrome's Extensions menu to make diagnostic export easy.

Requires Chrome 109 or newer. No build step is needed. The extension is distributed as source code through GitHub, not through the Chrome Web Store.

## Usage

Open an affected Google Drive image link as usual. There is no account to configure and no button to press.

The native preview may briefly display an error before the extension navigates to the image itself. This is expected: recovery is triggered by an observed preview failure.

The image is displayed in the same tab using Chrome's native image rendering rather than the full Google Drive viewer. Press Back to return to Drive and its original controls.

If recovery fails, use Back to return to Drive or open the link in a fresh tab to retry.

## How it works

The investigation identified two important details:

1. Drive can initially open a file using an explicit account URL such as `/file/u/4/d/FILE_ID/`, then remove the account index using a browser history update. The account context is still important even though it is no longer visible in the address bar.
2. A preview image can be served directly from `lh3.googleusercontent.com` instead of `work.fife.usercontent.google.com`, provided Google accepts the resource URL and account context.

The extension observes relevant Drive preview requests and navigation events. When an image error is detected, it:

1. Identifies the corresponding recent `/rd-drive-viewer/` image request.
2. Retains the last explicitly observed account index for the same Drive file.
3. Replaces the image resource hostname with `lh3.googleusercontent.com`.
4. Appends the retained numeric account index as `authuser` if the resource does not already specify one, preserving the existing path and query encoding.
5. Navigates the current tab to the resulting URL.

For example, using a fictitious resource identifier:

```text
https://work.fife.usercontent.google.com/rd-drive-viewer/RESOURCE?auditContext=forDisplay

                         ↓

https://lh3.googleusercontent.com/rd-drive-viewer/RESOURCE?auditContext=forDisplay&authuser=4
```

Account 4 is only an example, not a hardcoded setting.

The extension does not modify cookies, credentials, or authentication headers. Google still decides whether the current session is authorized to access the resource. It does not bypass file permissions.

Recovery is limited to one attempt per file per tab (among the 200 most recent attempted files) to prevent loops, including when pressing Back. Normal previews are intended to remain unaffected.

## What this does not fix

This is a workaround for image previews, not a repair of Google's multi-account authentication system.

- It does not remove or reorder Google accounts or repair the invalid default session.
- It does not recreate the native Drive viewer or its controls.
- It does not grant access to private files you cannot already access.
- It does not guess an account index or inspect Gmail to inherit its account context.
- It depends on Google's current image-serving behavior and may stop working if Google changes it.

The workaround has been manually confirmed for the affected JPEG preview scenario. Other account configurations, file types, languages, and browser environments have not been comprehensively validated.

## Troubleshooting and diagnostics

The extension records structured diagnostic events locally by default. You do not need to open DevTools or enable a debug setting.

If a preview still fails:

1. Open the extension popup and select **Clear Logs**.
2. Open the affected file in a fresh tab.
3. Wait for the preview and any recovery navigation to finish.
4. Select **Download Diagnostics**.
5. Review the JSON before sharing it in a GitHub issue, together with a description of what happened.

Include whether the image works in Incognito, whether the original Drive URL included an account index, and whether the extension navigated to a standalone image.

Clearing logs does not clear recovery guards. Use a fresh tab to retry the same file. After updating the extension source, reload it in `chrome://extensions` and reload existing Drive tabs.

[Report an issue](https://github.com/aribennett1/google-drive-multi-account-fix/issues)

### Privacy

There is no external backend, analytics, or remote telemetry. Diagnostic events are stored locally, with retention bounded to 10,000 events or approximately 10 MB, and persist across service worker restarts.

The logger is designed to redact private resource identifiers, sensitive URL parameters, and external initiator origins using locally salted aliases. It does not intentionally collect cookies, authentication headers, response bodies, document contents, page titles, or email addresses. Exact image URLs needed for navigation are temporarily retained in memory and Chrome session storage; exported runtime state is sanitized.

Reports still contain contextual information such as timestamps, account indices, tab relationships, and correlated aliases. Always review them before sharing publicly. Removing the extension removes its local extension storage.

### Permissions

| Permission | Purpose |
| --- | --- |
| `storage` | Local diagnostics and session recovery state |
| `webRequest` | Observe relevant preview requests and recovery redirects |
| `webNavigation` | Preserve account context and track navigation outcomes |
| Google Drive and image hosts | Detect preview failures and recover image navigation |
| Google authentication hosts | Observe redirects associated with recovery |

The extension does not request Gmail host access or unrestricted website host permissions.

## Implementation and limitations

Built with vanilla JavaScript and Chrome Manifest V3.

- `extension/background.js`: network observation, account context, recovery and navigation.
- `extension/content.js`: image events and recognized English Drive preview error messages.
- `extension/logger.js`: structured diagnostics, redaction and retention.
- `extension/popup.html` and `extension/popup.js`: diagnostic export and clearing.
- `extension/manifest.json`: extension configuration and permissions.

Recovery requires a matching image candidate observed within the previous 60 seconds. When multiple candidates match a generic error, the latest is selected. Changes to Drive markup, localized error messages, canvas rendering, or unavailable network events may prevent detection. An early image error may trigger recovery before Drive finishes its own attempts.

Some network metadata and image outcomes are not observable through Chrome's extension APIs. Diagnostic reports contain the complete retained history, not an unlimited record.

The project intentionally uses manual real-browser validation at this stage: mocked authentication responses cannot establish that Google's live multi-account behavior works.

## Background

This project grew out of a real debugging session involving a disabled former Google Workspace account occupying the default account slot. Network traces and Chrome sign-in diagnostics showed a mismatch between the invalid default account and the remaining valid accounts. Rather than disturb those sessions, the extension focuses on recovering the specific image request.

If you have encountered the same issue, especially with an account you can no longer sign into, feedback and sanitized diagnostics are welcome.

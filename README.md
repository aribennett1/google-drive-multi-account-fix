# Google Drive Image Preview Fix — manual-validation build

A small Chrome Manifest V3 extension that attempts to recover failed Google Drive image previews when multiple Google accounts are signed in. **The workaround has not yet been validated through this extension in an affected browser session.**

## Install

1. Open `chrome://extensions` in Chrome and enable **Developer mode**.
2. Click **Load unpacked** and select this repository's `extension` folder.
3. Pin **Google Drive Image Preview Fix** using Chrome's Extensions menu for easy diagnostic access.
4. Reload any existing Drive tabs so the page observer is installed, or open a fresh image link.

No build, backend, API key, or sign-in to Chrome is required. Keep your existing Google account configuration, including the invalid default account.

## Manual reproduction and handoff

1. Click the extension and choose **Clear Logs** to isolate a reproduction.
2. Open a fresh tab with a Drive JPEG link known to fail in your current multi-account session.
3. Allow the usual failure to occur. The extension should navigate that same tab to the standalone image on `lh3.googleusercontent.com`.
4. Press **Back**. The original Drive page and its download controls should remain accessible without another automatic recovery for the same file in this tab.
5. Try another affected image, a working preview, and an inaccessible file. Working previews should stay in Drive; access controls still apply.
6. Click **Download Diagnostics** in the extension popup. Share the downloaded JSON with your findings: whether the original preview failed, whether navigation happened, and whether the standalone image loaded.

Clear Logs clears diagnostic events, **not recovery guards**. Use a fresh tab to retry the same file. Recovery guards and resource context survive worker restarts in session storage and disappear when the browser session ends. Reload the extension after source changes, then reload Drive tabs.

## Implementation

- `extension/manifest.json`: permissions, service worker, page observer, popup.
- `extension/background.js`: nonblocking network observation, originating tab/account context, recovery, navigation tracking, export handling.
- `extension/content.js`: detects image outcomes and English Drive error messages without reporting page text.
- `extension/logger.js`: shared structured logging, stable salted identifier aliases, persistent bounded log buffer, diagnostic reports.
- `extension/popup.html` and `extension/popup.js`: one-click JSON download and log clearing.

The extension observes `/rd-drive-viewer/` requests associated with Drive/recovery tabs and follows the recovery main-frame request through redirects on permitted hosts. It replaces the resource hostname and experimentally appends `authuser` with the last explicitly observed numeric Drive account index only when the resource has no `authuser` parameter. Existing path/query encodings and explicit resource account context are preserved. Chrome handles authentication normally.

Account context is captured from navigation event URLs, including `/file/u/4/d/...`, before Drive can remove the index through a history update. The index is retained while the same file remains open, reset on a different file without explicit context, and replaced when another account is explicitly detected. Account diagnostics record previous, detected, and retained values, the event source, and whether detection came from the path or query.

Recovery requires a recent image request plus an observed image error or a recognized Drive error message. There is at most one attempt for a given file per tab among the 200 most recent attempted files, including across account-index URL normalization. Server redirects are observed, never rewritten. Recovery state records the redirect chain, final URL, status/error, and network/navigation completion where observable. Native navigation preserves Back history. If the replacement fails, press Back to return to Drive and use its download controls. There is no automatic retry or automatic return from the replacement page.

The implementation uses Chrome's documented [webRequest observation API](https://developer.chrome.com/docs/extensions/reference/api/webRequest) and [webNavigation API](https://developer.chrome.com/docs/extensions/reference/api/webNavigation). It does not require blocking webRequest access.

## Diagnostics and privacy

Logging is enabled immediately and retained in `chrome.storage.local` across page reloads and service worker restarts, up to 10,000 events or approximately 10 MB (whichever comes first). No DevTools session is required. Reports include the retained chronological events, extension/build and browser/platform versions, configuration, granted/missing permissions, relevant tab contexts, current recovery state, request correlation, response metadata when available, and failure details.

Logs and exported state replace private URL path segments, query names/values, signed resource identifiers, and external initiator origins with stable locally salted aliases. Known URL structure, recognizable Google authentication hostnames and allowlisted endpoint names (such as `accounts.google.com/ServiceLogin` and `/v3/signin/identifier`), small sizing/account values, HTTP status, image dimensions, and timing remain available. Authentication query values, including continuation URLs, remain aliased. Cookies, authentication headers, response bodies, document contents, page titles, and email addresses are not collected. Only Content-Type and numeric Content-Length are selected from observed response headers. The local alias salt is never exported.

Exact resource URLs are temporarily needed to navigate and are kept in extension memory and Chrome **session** storage, not the persistent diagnostic history. Reports sanitize that runtime state before export. The extension has no network backend, analytics, remote code, or telemetry; its only navigation is to the replacement Google image URL. Export explicitly saves a local JSON file for you to share. Review reports before sharing; timestamps, account indices, tab relationships, and stable aliases still reveal contextual information. Removing the extension removes its local storage.

Host access is limited to Drive, the two image hosts, `accounts.google.com`, and `www.google.com/accounts/*` for recovery redirect diagnostics. Authentication requests are recorded only when correlated with the recovery main-frame request. Top-level navigation events track that recovery tab through completion or failure even outside permitted network hosts; detailed HTTP metadata there may be unavailable. `storage` retains diagnostics and session guards, `webRequest` observes image requests, and `webNavigation` records navigation outcomes. Gmail access and broad browsing permissions are not requested. Opener tab IDs are recorded when available; the extension does not inspect Gmail or unrelated opener pages.

## Known limitations

- Real affected-session verification is pending. No automated tests were written, per the requested workflow.
- The approach depends on Google accepting the same path/query on the alternative hostname; it cannot grant access to unauthorized files.
- Drive's rendered English error wording and native image events provide the initial failure signals. Other languages, canvas-based rendering, changed markup, resources initiated before installation/reload, and image requests invisible to extension APIs may not trigger recovery.
- An image candidate must have been observed in the same tab/page during the preceding 60 seconds. When several image requests match a generic error, the latest candidate is used; diagnostics record the selected request.
- An image-element error can precede Drive's final error screen. An error on another observed preview image could trigger recovery even if Drive would later recover by itself; this needs manual validation.
- No account guessing, cookie/header modification, alternative authentication flow, or Gmail-origin account lookup is attempted. Existing resource account context is preserved; appending the retained Drive index is experimental and requires manual validation.
- Some response headers, redirect destinations, browser-internal errors, and native image dimensions may be unavailable to Chrome extensions. Worker startup is logged; abrupt worker shutdown cannot be reliably observed. API/storage failures may require inspecting the extension worker console if Chrome cannot persist diagnostics.
- Retention drops the oldest events; the complete report contains the complete **retained** history. Browser download settings may prompt for a save location.

After manual testing, provide diagnostics and explicit direction for the next small iteration. Automated testing and public-release preparation are deferred until real-world validation and authorization.

## Targeted account-context retest (0.1.1)

Reload the extension in `chrome://extensions` and accept any updated host access Chrome requests for authentication redirect diagnostics. Clear Logs, then open the affected `/file/u/4/d/...` link in a fresh tab. Confirm the report records account `4` retained after the index disappears, and that `recovery.navigate` shows `authuser=4` added only if absent from the resource. Check the recorded redirect chain and final outcome, then try Back and a different file/account. Export diagnostics whether the image succeeds or fails. This change has not been validated in an affected browser session; no automated tests were added.

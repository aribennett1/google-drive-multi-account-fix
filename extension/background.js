import { log, alias, report, clearLogs, CONFIG, BUILD } from "./logger.js";

const SOURCE = "work.fife.usercontent.google.com";
const TARGET = "lh3.googleusercontent.com";
const boot = crypto.randomUUID();
let queue = Promise.resolve();
const stateReady = chrome.storage.session
  .get("runtime")
  .then((v) => v.runtime || { tabs: {} });
function run(task) {
  queue = queue
    .then(async () => {
      const state = await stateReady;
      await task(state);
      await chrome.storage.session.set({ runtime: state });
    })
    .catch((e) =>
      log("exception", {
        name: e.name,
        message: e.message,
        stack: e.stack,
      }).catch(() => {}),
    );
  return queue;
}
function resource(value, host = SOURCE) {
  try {
    const u = new URL(value);
    return (
      u.protocol === "https:" &&
      u.hostname === host &&
      u.pathname.startsWith("/rd-drive-viewer/")
    );
  } catch {
    return false;
  }
}
function drive(value) {
  try {
    return new URL(value).origin === "https://drive.google.com";
  } catch {
    return false;
  }
}
function account(value) {
  try {
    const u = new URL(value);
    const val =
      u.searchParams.get("authuser") ??
      u.pathname.match(/\/u\/(\d+)(?:\/|$)/)?.[1];
    return val === undefined || val === null
      ? null
      : /^\d{1,3}$/.test(val)
        ? val
        : "non-numeric context preserved";
  } catch {
    return null;
  }
}
function fileIdentity(value) {
  try {
    const u = new URL(value);
    if (!drive(value)) return null;
    const file =
      u.pathname.match(/\/file\/(?:u\/\d+\/)?d\/([^/]+)/)?.[1] ||
      u.searchParams.get("id");
    return file ? `file:${file}` : null;
  } catch {
    return null;
  }
}
async function context(state, id, observedUrl, source = "tab.snapshot") {
  const tab = await chrome.tabs.get(id);
  const url = observedUrl || tab.url;
  let ctx = state.tabs[id];
  if (
    !drive(url) &&
    !resource(url, TARGET) &&
    !resource(url) &&
    !ctx?.recovery?.active
  )
    return null;
  if (!ctx)
    ctx = state.tabs[id] = {
      attempts: [],
      candidates: [],
      createdAt: Date.now(),
    };
  const previous = ctx.account ?? null;
  const detected = drive(url) ? account(url) : null;
  const identity = fileIdentity(url);
  const file = identity ? await alias(identity) : null;
  const oldIdentity = fileIdentity(ctx.url);
  const previousFile =
    ctx.file ?? (oldIdentity ? await alias(oldIdentity) : null);
  const sameFile = file && file === previousFile;
  const accountChanged =
    detected !== null && previous !== null && detected !== previous;
  const sameNavigation = sameFile || (drive(url) && url === ctx.url);
  const retained = detected ?? (sameNavigation ? previous : null);
  if (drive(url)) {
    ctx.file = file;
    ctx.account = retained;
    if (ctx.url !== url || previous !== retained || detected !== null) {
      await log("account.context", {
        tabId: id,
        previous,
        detected,
        retained,
        detectionSource: source,
        accountSource:
          detected === null
            ? "none"
            : new URL(url).searchParams.has("authuser")
              ? "query.authuser"
              : "path./u/N",
        url,
        sameFile: Boolean(sameFile),
        reason:
          detected !== null
            ? "Explicit account detected"
            : sameNavigation
              ? "Retain last account for same file navigation"
              : "Reset for different file or navigation",
      });
    }
  }
  if (ctx.url !== url && (!sameFile || accountChanged)) {
    ctx.candidates = [];
    ctx.failure = null;
  } else if (ctx.url !== url && sameFile) {
    // Drive may remove /u/N with replaceState while keeping the same viewer.
    for (const candidate of ctx.candidates) candidate.page = url;
  }
  if (accountChanged) {
    ctx.candidates = [];
    ctx.failure = null;
  }
  ctx.url = url;
  ctx.openerTabId = tab.openerTabId;
  return ctx;
}
async function recover(state, tabId, ctx) {
  if (!ctx.failure || !drive(ctx.url) || ctx.recovery?.active) return;
  const candidates = ctx.candidates.filter(
    (c) =>
      Date.now() - c.time < 60000 &&
      c.page === ctx.url &&
      (!ctx.failure.url || c.url === ctx.failure.url),
  );
  const candidate = candidates.at(-1);
  if (!candidate)
    return log("recovery.skipped", {
      tabId,
      reason: "No recent matching image resource",
      signal: ctx.failure.kind,
    });
  const file = await alias(fileIdentity(ctx.url) || ctx.url);
  if (ctx.attempts.includes(file))
    return log("recovery.skipped", {
      tabId,
      reason:
        "One attempt per file per tab; includes URL normalization and Back navigation",
      correlationId: candidate.correlationId,
    });
  const current = await chrome.tabs.get(tabId);
  if (current.url !== ctx.url)
    return log("recovery.skipped", {
      tabId,
      reason: "Tab navigated since failure",
    });
  const target = new URL(candidate.url);
  target.hostname = TARGET;
  const appendAccount =
    !target.searchParams.has("authuser") && /^\d{1,3}$/.test(ctx.account ?? "");
  // Append without reserializing existing signed query parameter encodings.
  if (appendAccount)
    target.search += `${target.search ? "&" : "?"}authuser=${ctx.account}`;
  ctx.attempts.push(file);
  ctx.attempts = ctx.attempts.slice(-200);
  ctx.recovery = {
    original: ctx.url,
    target: target.href,
    correlationId: candidate.correlationId,
    startedAt: Date.now(),
    active: true,
    redirects: [],
    requestId: null,
  };
  // Persist the guard before initiating navigation, including across worker suspension.
  await chrome.storage.session.set({ runtime: state });
  await log("recovery.navigate", {
    tabId,
    ...ctx.recovery,
    signal: ctx.failure.kind,
    originalHost: SOURCE,
    transformedHost: TARGET,
    resourceAccount: account(candidate.url),
    driveAccount: ctx.account,
    accountDecision: appendAccount
      ? "Experimentally append preserved Drive account as authuser"
      : target.searchParams.has("authuser")
        ? "Preserve existing resource authuser"
        : "No explicit numeric account available; leave authuser absent",
  });
  try {
    await chrome.tabs.update(tabId, { url: target.href });
  } catch (e) {
    ctx.recovery.active = false;
    ctx.recovery.outcome = "navigation-api-failed";
    await log("recovery.navigation_failed", {
      tabId,
      name: e.name,
      message: e.message,
      stack: e.stack,
    });
  }
}

const filter = {
  // Chrome still limits observation to granted hosts. Other requests are ignored
  // unless they belong to the single tracked recovery main-frame request.
  urls: ["<all_urls>"],
};
function network(event, d) {
  run(async (state) => {
    if (d.tabId < 0 && !resource(d.url) && !resource(d.url, TARGET)) return;
    if (d.tabId < 0)
      return log("request.skipped", {
        reason: "No originating tab",
        requestId: d.requestId,
        type: d.type,
      });
    const active = state.tabs[d.tabId]?.recovery;
    const tracked =
      active?.active &&
      d.type === "main_frame" &&
      (active.requestId === d.requestId ||
        (!active.requestId && d.url === active.target));
    if (!resource(d.url) && !resource(d.url, TARGET) && !tracked) return;
    const ctx = await context(state, d.tabId);
    if (!ctx) return; // Do not record images embedded in unrelated browsing.
    if (tracked) {
      active.requestId = d.requestId;
      if (event === "redirect")
        active.redirects.push({
          from: d.url,
          to: d.redirectUrl,
          statusCode: d.statusCode,
          timestamp: d.timeStamp,
        });
      if (event === "complete" || event === "error") {
        active.active = false;
        active.outcome =
          event === "error" ? "network-error" : "network-complete";
        active.finalUrl = d.url;
        active.statusCode = d.statusCode;
        active.error = d.error;
        active.finishedAt = Date.now();
      }
    }
    const contentType = d.responseHeaders
      ?.find((h) => h.name.toLowerCase() === "content-type")
      ?.value?.split(";")[0];
    const sizeHeader = d.responseHeaders?.find(
      (h) => h.name.toLowerCase() === "content-length",
    )?.value;
    const correlationId = `${boot}:${d.requestId}`;
    await log(`network.${event}`, {
      tabId: d.tabId,
      openerTabId: ctx.openerTabId,
      correlationId,
      recoveryCorrelationId: tracked ? active.correlationId : undefined,
      requestId: d.requestId,
      url: d.url,
      initiator: d.initiator,
      method: d.method,
      type: d.type,
      statusCode: d.statusCode,
      redirectUrl: d.redirectUrl,
      contentType,
      contentLength:
        sizeHeader && /^\d+$/.test(sizeHeader) ? Number(sizeHeader) : null,
      error: d.error,
      fromCache: d.fromCache,
      frameId: d.frameId,
      documentId: d.documentId,
      browserTimestamp: d.timeStamp,
      elapsedMs: ctx.recovery ? Date.now() - ctx.recovery.startedAt : null,
    });
    if (
      !tracked &&
      drive(ctx.url) &&
      resource(d.url) &&
      (d.type === "image" || contentType?.startsWith("image/"))
    ) {
      let candidate = ctx.candidates.find(
        (c) => c.correlationId === correlationId,
      );
      if (!candidate) {
        candidate = {
          url: d.url,
          correlationId,
          time: Date.now(),
          page: ctx.url,
        };
        ctx.candidates.push(candidate);
        ctx.candidates = ctx.candidates.slice(-20);
      }
      candidate.statusCode = d.statusCode;
      candidate.error = d.error;
      await recover(state, d.tabId, ctx);
    } else if (!tracked && resource(d.url))
      await log("request.skipped", {
        correlationId,
        reason: "Resource is not identified as an image",
        type: d.type,
      });
  });
}
chrome.webRequest.onBeforeRequest.addListener(
  (d) => network("start", d),
  filter,
);
chrome.webRequest.onHeadersReceived.addListener(
  (d) => network("headers", d),
  filter,
  ["responseHeaders"],
);
chrome.webRequest.onBeforeRedirect.addListener(
  (d) => network("redirect", d),
  filter,
  ["responseHeaders"],
);
chrome.webRequest.onCompleted.addListener(
  (d) => network("complete", d),
  filter,
  ["responseHeaders"],
);
chrome.webRequest.onErrorOccurred.addListener(
  (d) => network("error", d),
  filter,
);

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return;
  const task = run(async (state) => {
    if (sender.tab) {
      if (
        sender.frameId !== 0 ||
        (!drive(sender.url) && !resource(sender.url, TARGET))
      )
        return respond({ ok: false });
      const ctx = await context(state, sender.tab.id);
      if (!ctx || ctx.url !== sender.url) return respond({ ok: false });
      const kind = [
        "preview-error",
        "image-error",
        "image-loaded",
        "observer-ready",
      ].includes(message.kind)
        ? message.kind
        : "unknown";
      const url =
        resource(message.url) || resource(message.url, TARGET)
          ? message.url
          : undefined;
      await log(`page.${kind}`, {
        tabId: sender.tab.id,
        url,
        page: sender.url,
        width: Number(message.width) || 0,
        height: Number(message.height) || 0,
        correlationId: ctx.recovery?.correlationId,
      });
      if (
        drive(sender.url) &&
        (kind === "preview-error" || (kind === "image-error" && resource(url)))
      ) {
        ctx.failure = { kind, url: kind === "image-error" ? url : undefined };
        await recover(state, sender.tab.id, ctx);
      }
      return respond({ ok: true });
    }
    if (sender.url !== chrome.runtime.getURL("popup.html"))
      return respond({ ok: false });
    if (message.kind === "export") {
      await log("diagnostics.export");
      respond({
        report: await report({
          boot,
          ...state,
          limits: {
            workerShutdown: "Chrome does not guarantee a shutdown event",
            rawRuntime:
              "Resource URLs are kept in memory/session storage only; report is sanitized",
          },
        }),
      });
    } else if (message.kind === "clear") {
      await clearLogs();
      await log("diagnostics.cleared");
      respond({ ok: true });
    }
  });
  task.catch(() => {});
  // run() records failures; always settle the message even if an API fails.
  task.then(() =>
    respond({
      ok: false,
      message: "No response; inspect diagnostics or worker console",
    }),
  );
  return true;
});

chrome.tabs.onCreated.addListener((tab) =>
  run(async (state) => {
    if (drive(tab.url || tab.pendingUrl)) {
      await log("tab.created", {
        tabId: tab.id,
        openerTabId: tab.openerTabId,
        url: tab.url || tab.pendingUrl,
      });
      await context(state, tab.id, tab.url || tab.pendingUrl, "tabs.onCreated");
    }
  }),
);
chrome.tabs.onUpdated.addListener((id, change, tab) =>
  run(async (state) => {
    if (!state.tabs[id] && !drive(tab.url)) return;
    const recovery = state.tabs[id]?.recovery;
    if (
      !drive(tab.url) &&
      !resource(tab.url, TARGET) &&
      !resource(tab.url) &&
      !recovery?.active &&
      recovery?.finalUrl !== tab.url
    ) {
      delete state.tabs[id];
      return log("tab.left_scope", { tabId: id });
    }
    if (change.url || change.status) {
      await context(state, id, change.url || tab.url, "tabs.onUpdated");
      await log("tab.updated", {
        tabId: id,
        url: tab.url,
        status: change.status,
        openerTabId: tab.openerTabId,
      });
    }
  }),
);
chrome.tabs.onRemoved.addListener((id) =>
  run(async (state) => {
    if (state.tabs[id]) {
      delete state.tabs[id];
      await log("tab.removed", { tabId: id });
    }
  }),
);
for (const [name, event] of Object.entries({
  before: chrome.webNavigation.onBeforeNavigate,
  committed: chrome.webNavigation.onCommitted,
  history: chrome.webNavigation.onHistoryStateUpdated,
  completed: chrome.webNavigation.onCompleted,
  error: chrome.webNavigation.onErrorOccurred,
})) {
  event.addListener((d) => {
    if (d.frameId !== 0) return;
    run(async (state) => {
      const existing = state.tabs[d.tabId];
      if (!existing && !drive(d.url)) return;
      const recovery = existing?.recovery;
      const tracking =
        recovery &&
        ((recovery.active && d.url !== recovery.original) ||
          recovery.finalUrl === d.url);
      // Use the event URL, not a later tabs.get() snapshot: Drive can strip
      // /u/N before this queued event handler executes.
      const ctx =
        tracking && !drive(d.url)
          ? existing
          : await context(state, d.tabId, d.url, `webNavigation.${name}`);
      if (ctx) {
        if (tracking) {
          ctx.url = d.url;
          if (
            name === "completed" ||
            name === "error" ||
            (name === "committed" && drive(d.url))
          ) {
            recovery.active = false;
            recovery.outcome =
              name === "error"
                ? "navigation-error"
                : drive(d.url)
                  ? "returned-to-drive"
                  : "navigation-complete";
            recovery.finalUrl = d.url;
            recovery.error = d.error;
            recovery.finishedAt = Date.now();
          }
        }
        await log(`navigation.${name}`, {
          tabId: d.tabId,
          url: d.url,
          error: d.error,
          transitionType: d.transitionType,
          transitionQualifiers: d.transitionQualifiers,
          correlationId: ctx.recovery?.correlationId,
          recoveryOutcome: tracking ? recovery.outcome : undefined,
          elapsedMs: tracking ? Date.now() - recovery.startedAt : undefined,
        });
      }
    });
  });
}
chrome.runtime.onInstalled.addListener((d) =>
  run(() =>
    log("lifecycle.installed", {
      reason: d.reason,
      previousVersion: d.previousVersion,
    }),
  ),
);
chrome.runtime.onStartup.addListener(() =>
  run(() => log("lifecycle.browser_startup")),
);
self.addEventListener("unhandledrejection", (e) => {
  void log("exception.unhandled", {
    message: String(e.reason),
    stack: e.reason?.stack,
  });
});
self.addEventListener("error", (e) => {
  void log("exception.error", { message: e.message, stack: e.error?.stack });
});
run(async (state) => {
  const tabs = await chrome.tabs.query({});
  const live = new Set(tabs.map((t) => String(t.id)));
  for (const id of Object.keys(state.tabs))
    if (!live.has(id)) delete state.tabs[id];
  for (const tab of tabs) if (drive(tab.url)) await context(state, tab.id);
  await log("lifecycle.worker_start", {
    boot,
    version: chrome.runtime.getManifest().version,
    build: BUILD,
    config: CONFIG,
    permissions: await chrome.permissions.getAll(),
  });
});

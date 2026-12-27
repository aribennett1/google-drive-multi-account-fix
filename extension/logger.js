export const CONFIG = {
  logging: true,
  maxEvents: 10000,
  maxBytes: 10000000,
  maxAttemptsPerFilePerTab: 1,
};
export const BUILD = "2026-12-27.2";
let queue = Promise.resolve();
const ready = (async () => {
  const saved = await chrome.storage.local.get("aliasSalt");
  const salt = saved.aliasSalt || crypto.randomUUID();
  if (!saved.aliasSalt) await chrome.storage.local.set({ aliasSalt: salt });
  return salt;
})();
export async function alias(value) {
  const bytes = new TextEncoder().encode(`${await ready}:${value}`);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return (
    "id-" +
    [...new Uint8Array(hash)]
      .slice(0, 12)
      .map((x) => x.toString(16).padStart(2, "0"))
      .join("")
  );
}
export async function safeUrl(value) {
  try {
    const u = new URL(value);
    const allowed = [
      "drive.google.com",
      "work.fife.usercontent.google.com",
      "lh3.googleusercontent.com",
      "accounts.google.com",
      "accounts.youtube.com",
      "myaccount.google.com",
      "www.google.com",
    ];
    if (!allowed.includes(u.hostname))
      return { externalOrigin: await alias(u.origin) };
    const path = await Promise.all(
      u.pathname
        .split("/")
        .map((s) =>
          !s ||
          [
            "rd-drive-viewer",
            "file",
            "d",
            "view",
            "preview",
            "drive",
            "u",
            "folders",
            "accounts",
            "ServiceLogin",
            "ServiceLoginAuth",
            "AccountChooser",
            "signin",
            "v2",
            "v3",
            "identifier",
            "challenge",
            "pwd",
            "selectchallenge",
            "speedbump",
            "disabled",
            "deniedsigninrejected",
            "CheckCookie",
            "CheckCookieTest",
            "CheckConnection",
            "RotateCookies",
            "ListAccounts",
            "InteractiveLogin",
            "VerifyAccount",
            "SignOutOptions",
            "Logout",
            "o",
            "oauth2",
            "auth",
          ].includes(s) ||
          /^\d{1,3}$/.test(s)
            ? s
            : alias(s),
        ),
    );
    const query = [];
    for (const [key, val] of u.searchParams)
      query.push({
        key: [
          "authuser",
          "sz",
          "w",
          "h",
          "export",
          "continue",
          "followup",
          "service",
          "flowName",
          "flowEntry",
          "Email",
          "login_hint",
          "redirect_uri",
          "state",
          "code",
        ].includes(key)
          ? key
          : await alias(key),
        value:
          ["authuser", "sz", "w", "h", "export"].includes(key) &&
          /^(?:\d{1,5}|[whs]\d{1,5}|view|download)$/.test(val)
            ? val
            : await alias(val),
      });
    return {
      origin: u.origin,
      path: path.join("/"),
      query,
      fragment: u.hash ? await alias(u.hash) : undefined,
    };
  } catch {
    return { invalidUrl: true };
  }
}
async function sanitize(value, key = "") {
  if (value === undefined) return null;
  if (/cookie|authorization|token|password|secret/i.test(key))
    return "[redacted]";
  if (typeof value === "string") {
    if (/^https?:\/\//.test(value)) return safeUrl(value);
    return value
      .replace(/https?:\/\/[^\s)]+/g, "[URL redacted]")
      .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "[email redacted]")
      .slice(0, 4000);
  }
  if (Array.isArray(value)) return Promise.all(value.map((v) => sanitize(v)));
  if (value && typeof value === "object")
    return Object.fromEntries(
      await Promise.all(
        Object.entries(value).map(async ([k, v]) => [k, await sanitize(v, k)]),
      ),
    );
  return value;
}
function serial(fn) {
  const job = queue.then(fn);
  queue = job.catch((e) => console.error("Diagnostic storage failure", e.name));
  return job;
}
export function log(event, details = {}) {
  return serial(async () => {
    const entry = {
      timestamp: new Date().toISOString(),
      event,
      details: await sanitize(details),
    };
    const { events = [] } = await chrome.storage.local.get("events");
    events.push(entry);
    let size = new TextEncoder().encode(JSON.stringify(events)).length;
    while (events.length > CONFIG.maxEvents || size > CONFIG.maxBytes) {
      size -=
        new TextEncoder().encode(JSON.stringify(events.shift())).length + 1;
    }
    await chrome.storage.local.set({ events });
  });
}
export function clearLogs() {
  return serial(() => chrome.storage.local.set({ events: [] }));
}
export async function report(state) {
  await queue;
  const permissions = await chrome.permissions.getAll();
  const manifest = chrome.runtime.getManifest();
  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    extension: { version: manifest.version, build: BUILD },
    browser: navigator.userAgent,
    platform: await chrome.runtime.getPlatformInfo(),
    config: CONFIG,
    permissions,
    missingPermissions: {
      permissions: manifest.permissions.filter(
        (p) => !permissions.permissions.includes(p),
      ),
      origins: manifest.host_permissions.filter(
        (p) => !permissions.origins.includes(p),
      ),
    },
    state: await sanitize(state),
    events: (await chrome.storage.local.get("events")).events || [],
  };
}

const status = document.querySelector("#status");
async function action(kind) {
  for (const b of document.querySelectorAll("button")) b.disabled = true;
  try {
    status.textContent =
      kind === "export" ? "Preparing diagnostics…" : "Clearing logs…";
    const result = await chrome.runtime.sendMessage({ kind });
    if (kind === "export") {
      if (!result?.report)
        throw new Error(
          "Report unavailable. Check the extension service worker console.",
        );
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(result.report, null, 2)], {
          type: "application/json",
        }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = `drive-preview-diagnostics-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      status.textContent = "Diagnostics download started.";
    } else {
      if (!result?.ok) throw new Error("Could not clear logs.");
      status.textContent = "Logs cleared. Recovery guards remain active.";
    }
  } catch (e) {
    status.textContent = e.message;
  } finally {
    for (const b of document.querySelectorAll("button")) b.disabled = false;
  }
}
document
  .querySelector("#download")
  .addEventListener("click", () => action("export"));
document
  .querySelector("#clear")
  .addEventListener("click", () => action("clear"));

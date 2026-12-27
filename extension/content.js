(() => {
  const sent = new Set();
  function send(kind, image) {
    const url = image?.currentSrc || image?.src;
    if (
      image &&
      !/^https:\/\/(work\.fife\.usercontent\.google\.com|lh3\.googleusercontent\.com)\/rd-drive-viewer\//.test(
        url,
      )
    )
      return;
    const key = `${location.href}:${kind}:${url || ""}`;
    if (sent.has(key)) return;
    sent.add(key);
    if (sent.size > 300) sent.delete(sent.values().next().value);
    chrome.runtime
      .sendMessage({
        kind,
        url,
        width: image?.naturalWidth,
        height: image?.naturalHeight,
      })
      .catch(() => {});
  }
  document.addEventListener(
    "error",
    (e) => {
      if (e.target instanceof HTMLImageElement) send("image-error", e.target);
    },
    true,
  );
  document.addEventListener(
    "load",
    (e) => {
      if (e.target instanceof HTMLImageElement) send("image-loaded", e.target);
    },
    true,
  );
  let lastPage = location.href;
  function scan() {
    if (lastPage !== location.href) {
      sent.clear();
      lastPage = location.href;
    }
    // Inspect rendered text only; never send page text, filenames, or document contents.
    if (
      location.hostname === "drive.google.com" &&
      /could(?:\s+not|n[’']t) preview (?:the |this )?file|there was a problem displaying this image/i.test(
        document.body?.innerText || "",
      )
    )
      send("preview-error");
    for (const image of document.images)
      if (image.complete)
        send(image.naturalWidth ? "image-loaded" : "image-error", image);
  }
  send("observer-ready");
  scan();
  setInterval(scan, 1500);
})();

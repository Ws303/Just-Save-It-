(function () {
  "use strict";

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    if (event.origin !== window.location.origin) return;
    const msg = event.data;
    const isConnect = msg && (msg.type === "SHERLINK_EXTENSION_CONNECT" || msg.type === "SHARELY_EXTENSION_CONNECT");
    const isLangSync = msg && msg.type === "SHERLINK_EXTENSION_LANG" && typeof msg.lang === "string";
    if (!isLangSync && (!isConnect || !msg.accessToken)) return;
    try {
      chrome.runtime.sendMessage(
        isLangSync ? { type: "SHERLINK_EXTENSION_LANG", lang: msg.lang } : msg,
        () => {
          void chrome.runtime.lastError;
        }
      );
    } catch (_err) {
      // Ignore if extension context reloaded
    }
  });
})();

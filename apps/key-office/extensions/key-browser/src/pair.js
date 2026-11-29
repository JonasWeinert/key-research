// Runs only on Key's own local pairing page (http://127.0.0.1:47615/pair/<code>): takes the
// token Key put there and hands it to the extension. Other pages on this address are ignored.
(() => {
  if (location.port !== "47615" || !location.pathname.startsWith("/pair/")) return;
  const token = document.documentElement.dataset.keyToken;
  if (!token) return;
  (globalThis.browser ?? chrome).runtime.sendMessage({ keyPair: token }, () => {
    const note = document.getElementById("state");
    if (note) note.textContent = "Connected. You can close this tab.";
  });
})();

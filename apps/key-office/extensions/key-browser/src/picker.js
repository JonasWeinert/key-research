(async function () {
  const api = globalThis.browser ?? globalThis.chrome;
  const K = globalThis.KeyBrowser;
  const $ = id => document.getElementById(id);
  const parameters = new URLSearchParams(location.hash.slice(1));
  const nonce = parameters.get("nonce");
  const send = async message => { const result = await api.runtime.sendMessage(message); if (result?.ok === false) throw Error(result.error); return result; };
  const close = extra => parent.postMessage({ keyPicker: true, nonce, ...extra }, "*");
  $("cancel").onclick = () => close({ cancelled: true });
  const service = parameters.get("service"), bibChoice = $("bibliography");
  if (service === "overleaf") {
    $("bib-choice").hidden = false;
    let files; try { files = JSON.parse(parameters.get("files") || "[]"); } catch { files = []; }
    for (const name of (Array.isArray(files) ? files : []).filter(name => typeof name === "string" && name.length <= 512 && /\.bib$/i.test(name)).slice(0, 100)) { const option = document.createElement("option"); option.value = name; option.textContent = name; bibChoice.append(option); }
    if (!bibChoice.options.length) { const option = document.createElement("option"); option.value = ""; option.textContent = "No .bib file · copy BibTeX instead"; bibChoice.append(option); }
    if ([...bibChoice.options].some(option => option.value === parameters.get("bibliography"))) bibChoice.value = parameters.get("bibliography");
  }
  if (service === "google-docs") { $("docs-choice").hidden = false; $("docs-note").hidden = false; $("docs-mode").onchange = () => { $("insert").textContent = $("docs-mode").value === "bibliography" ? "Insert bibliography" : "Insert citation"; }; }
  let items = [], chosen = new Map(), index = 0, revision = 0, workspaceId, settings;
  function draw() {
    $("results").replaceChildren();
    items.forEach((item, i) => {
      const option = document.createElement("div"); option.id = `source-${i}`; option.role = "option";
      option.setAttribute("aria-selected", String(chosen.has(item.id))); option.dataset.active = String(i === index);
      const title = document.createElement("div"); title.textContent = item.title || "Untitled source";
      const detail = document.createElement("div"); detail.className = "detail";
      detail.textContent = [item.creators?.map(c => c.family || c.literal || "").filter(Boolean).join(", "), item.year, item.containerTitle].filter(Boolean).join(" · ");
      option.append(title, detail); option.onclick = () => { index = i; toggle(); };
      $("results").append(option);
    });
    $("query").setAttribute("aria-activedescendant", items[index] ? `source-${index}` : "");
    $("chosen").textContent = [...chosen.values()].map(i => i.title || "Untitled").join("; ");
    $("insert").disabled = !chosen.size;
    $("results").querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
  }
  function toggle() { const item = items[index]; if (!item) return; chosen.has(item.id) ? chosen.delete(item.id) : chosen.set(item.id, item); draw(); }
  async function search() {
    const request = ++revision;
    try {
      const answer = await send({ keyUi: "search", query: $("query").value.slice(0, 500), workspaceId });
      if (request !== revision) return;
      workspaceId = answer.workspace.id; items = answer.items; index = 0; draw();
      $("workspace").textContent = answer.workspace.name;
      $("status").textContent = items.length ? "" : "No matching sources";
    } catch (error) { if (request === revision) { items = []; draw(); $("status").textContent = error.message; } }
  }
  async function insert() {
    if (!chosen.size) return;
    $("insert").disabled = true;
    try { const citation = await send({ keyUi: "cite", ids: [...chosen.keys()], workspaceId }); citation.href = K.citationHref(citation); close({ citation, settings: service === "overleaf" ? { ...settings, plainFormat: "latex", bibliography: bibChoice.value } : service === "google-docs" ? { ...settings, docsMode: $("docs-mode").value } : settings }); }
    catch (error) { $("status").textContent = error.message; $("insert").disabled = false; }
  }
  $("insert").onclick = insert;
  let timer;
  $("query").oninput = () => { clearTimeout(timer); ++revision; timer = setTimeout(search, 120); };
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") { event.preventDefault(); close({ cancelled: true }); }
    if (event.key === "Enter") { event.preventDefault(); if (event.metaKey || event.ctrlKey) void insert(); else toggle(); }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); index = Math.max(0, Math.min(items.length - 1, index + (event.key === "ArrowDown" ? 1 : -1))); draw(); }
  });
  try {
    const state = await send({ keyUi: "state" });
    if (!state.connected || !state.canCite) throw Error("Open an updated copy of Key and pair this browser to cite");
    workspaceId = state.workspace?.id; settings = state.settings;
    document.documentElement.dataset.theme = settings.theme;
    $("query").value = parameters.get("query") ?? "";
    await search(); $("query").focus();
  } catch (error) { $("status").textContent = error.message; }
})();

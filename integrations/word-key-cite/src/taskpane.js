// Key Cite's task pane in Word: connect to Key (pairing), search the library, insert the picked
// works as a Zotero field (key-cite-core.js builds it with Key). Served by Key's local API, so
// the pane's own origin is Key's.
/* global Office, Word, KeyCite */
"use strict";

const origin = window.location.origin;
const STORE = "key-cite";
const $ = (id) => document.getElementById(id);
let key = null;
let picked = null;

function say(text) {
  $("message").textContent = text || "";
}

function saved() {
  try {
    return JSON.parse(window.localStorage.getItem(STORE) || "null");
  } catch {
    return null;
  }
}

function show(paired) {
  $("pairing").hidden = paired;
  $("citing").hidden = !paired;
  if (paired) $("search").focus();
}

function connect(stored) {
  key = KeyCite.client(window.fetch.bind(window), origin, stored.token, stored.workspaceId);
  show(true);
}

async function pair() {
  const code = KeyCite.pairCode();
  $("pair-code").textContent = code;
  $("pair-code").hidden = false;
  $("pair").disabled = true;
  say("Check that Key shows this code, then allow Key Cite there.");
  try {
    const paired = await KeyCite.pair(window.fetch.bind(window), origin, "Key Cite for Word", code);
    window.localStorage.setItem(STORE, JSON.stringify({ token: paired.token, workspaceId: paired.workspaceId }));
    say("");
    connect(paired);
  } catch (e) {
    say(e.message);
  } finally {
    $("pair").disabled = false;
    $("pair-code").hidden = true;
  }
}

function select(item, li) {
  picked = item;
  for (const other of $("results").children) other.setAttribute("aria-selected", String(other === li));
  $("insert").disabled = !picked;
}

async function search(event) {
  event.preventDefault();
  const text = $("search").value.trim();
  $("results").replaceChildren();
  select(null, null);
  if (!text) return;
  say("Searching…");
  try {
    const found = await KeyCite.search(key, text);
    for (const item of found) {
      const li = document.createElement("li");
      li.setAttribute("role", "option");
      li.tabIndex = 0;
      li.textContent = item.label;
      li.addEventListener("click", () => select(item, li));
      li.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          select(item, li);
        }
      });
      $("results").append(li);
    }
    say(found.length ? "" : "Nothing in your library matches.");
  } catch (e) {
    failed(e);
  }
}

async function insert() {
  if (!picked) return;
  $("insert").disabled = true;
  say("Inserting…");
  try {
    const cited = await KeyCite.cite(key, [{ id: picked.id, locator: $("locator").value.trim() }]);
    await Word.run(async (context) => {
      context.document.getSelection().insertOoxml(KeyCite.fieldOoxml(cited.code, cited.text), "Replace");
      await context.sync();
    });
    say(`Inserted ${cited.text}`);
  } catch (e) {
    failed(e);
  } finally {
    $("insert").disabled = !picked;
  }
}

function failed(e) {
  if (e && e.status === 401) {
    window.localStorage.removeItem(STORE);
    show(false);
    say("Key no longer knows this add-in. Connect again.");
  } else say(e && e.message ? e.message : String(e));
}

function disconnect() {
  window.localStorage.removeItem(STORE);
  key = null;
  show(false);
}

Office.onReady(() => {
  $("pair").addEventListener("click", pair);
  $("search-form").addEventListener("submit", search);
  $("insert").addEventListener("click", insert);
  $("disconnect").addEventListener("click", disconnect);
  const stored = saved();
  if (stored && stored.token) connect(stored);
  else show(false);
});

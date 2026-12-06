// Key Cite's task pane in Word: connect to Key (pairing), search the library, insert the picked
// works as a Zotero field (key-cite-core.js builds it with Key), and place review outputs sent
// from Key (review.output.outbox) in a content control tagged with the output's marker, so
// sending it again replaces it. Served by Key's local API, so the pane's own origin is Key's.
/* global Office, Word, KeyCite */
"use strict";

const origin = window.location.origin;
const STORE = "key-cite";
const PLACED = "key-cite-placed";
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
  check();
}

function placedIds() {
  try {
    return JSON.parse(window.localStorage.getItem(PLACED) || "[]");
  } catch {
    return [];
  }
}

/** What Key sent to Word and is not placed yet, each with Insert. */
async function check() {
  if (!key) return;
  try {
    const items = await KeyCite.waiting(key, "wordDesktop", placedIds());
    $("waiting").replaceChildren(
      ...items.map((item) => {
        const li = document.createElement("li");
        const label = document.createElement("span");
        label.textContent = item.label;
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = "Insert";
        button.addEventListener("click", () => place(item, button));
        li.append(label, button);
        return li;
      }),
    );
    if (!items.length) $("waiting").replaceChildren(Object.assign(document.createElement("li"), { className: "note", textContent: "Nothing waiting." }));
  } catch (e) {
    failed(e);
  }
}

/** An output in a content control tagged with its marker: replaced where it already is, else at the selection. */
async function place(item, button) {
  button.disabled = true;
  try {
    let replaced = false;
    await Word.run(async (context) => {
      const existing = context.document.contentControls.getByTag(item.marker);
      existing.load("items");
      await context.sync();
      if (existing.items.length) {
        for (const control of existing.items) control.insertHtml(item.html || item.text, "Replace");
        replaced = true;
      } else {
        const control = context.document.getSelection().insertContentControl();
        control.tag = item.marker;
        control.title = item.label;
        control.insertHtml(item.html || item.text, "Replace");
      }
      await context.sync();
    });
    window.localStorage.setItem(PLACED, JSON.stringify([...placedIds(), item.id].slice(-200)));
    say(replaced ? `Updated ${item.label}` : `Inserted ${item.label}`);
    await check();
  } catch (e) {
    failed(e);
  } finally {
    button.disabled = false;
  }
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
  $("check").addEventListener("click", check);
  const stored = saved();
  if (stored && stored.token) connect(stored);
  else show(false);
});

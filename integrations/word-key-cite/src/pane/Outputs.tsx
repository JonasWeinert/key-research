// From Key: review outputs (tables, figures, text) sent to Word from a review in Key wait in
// Key's outbox (review.output.outbox); Insert puts one in a content control tagged with its
// marker, so sending it again replaces it where it is.
import { useCallback, useEffect, useState } from "react";
import { Waiting } from "../../../../plugins/org.key.pdf/ui/reader/ui/Motion";
import { core } from "./key-api";
import { session } from "./session";
import { notify } from "./toast";

declare const Word: any;

interface Output {
  id: string;
  label: string;
  marker: string;
  html: string;
  text: string;
}
const PLACED = "key-cite-placed";
const placedIds = (): string[] => {
  try {
    return JSON.parse(window.localStorage.getItem(PLACED) || "[]");
  } catch {
    return [];
  }
};

async function place(item: Output): Promise<boolean> {
  let replaced = false;
  await Word.run(async (context: any) => {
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
  return replaced;
}

export function Outputs({ onDisconnect }: { onDisconnect: () => void }) {
  const [items, setItems] = useState<Output[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => {
    const word = session();
    if (!word) return;
    try {
      setItems(await core().waiting(word.api, "wordDesktop", placedIds()));
    } catch (e) {
      setItems([]);
      notify(String((e as Error)?.message ?? e), "error");
    }
  }, []);
  useEffect(() => void load(), [load]);
  const insert = async (item: Output) => {
    setBusy(item.id);
    try {
      notify((await place(item)) ? `Updated ${item.label}` : `Inserted ${item.label}`);
      await load();
    } catch (e) {
      notify(String((e as Error)?.message ?? e), "error");
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="kc-outputs">
      <p className="kc-note">Tables, figures and text you send to Word from a review in Key wait here.</p>
      {items === null ? (
        <p className="kc-note">
          <Waiting size={12} /> Looking for outputs…
        </p>
      ) : items.length ? (
        <ul className="kc-output-list">
          {items.map((item) => (
            <li key={item.id}>
              <span>{item.label}</span>
              <button type="button" className="kc-button" disabled={busy === item.id} onClick={() => void insert(item)}>
                Insert
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="kc-empty">Nothing waiting.</p>
      )}
      <div className="kc-row">
        <button type="button" className="kc-link" onClick={() => void load()}>
          Check again
        </button>
        <button type="button" className="kc-link" onClick={onDisconnect}>
          Disconnect from Key
        </button>
      </div>
    </div>
  );
}

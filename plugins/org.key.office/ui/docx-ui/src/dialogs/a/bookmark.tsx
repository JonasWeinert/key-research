// Insert › Bookmark (`bookmark`): the bookmark name box over the document's bookmarks, Sort by Name
// or Location, Hidden bookmarks; Add runs `insert.bookmark {name}` and closes, Delete runs
// `insert.deleteBookmark {name}`, Go To runs `edit.goto {bookmark}` (both keep the dialog open).
import { useEffect, useMemo, useState } from "react";
import { registerDialog, type DialogComponent, type EditorController } from "../../state/editor";
import { arr, Button, Check, errorText, Field, ListBox, Note, obj, query, Radios, Sheet, str, TextInput } from "../shared";

/** Word's rule (engine `bookmark_name_ok`): a letter or underscore, then letters, digits, underscores; at most 40. */
export const bookmarkNameOk = (name: string) => /^[\p{L}_][\p{L}\p{N}_]*$/u.test(name) && [...name].length <= 40;

interface Listed {
  /** In document order. */
  names: string[];
  atCaret: string;
}

/** `bookmarks.list` (host): `[{name, …}]` or `[name]` in document order, or `{bookmarks, atCaret}`. */
async function listBookmarks(editor: EditorController): Promise<Listed> {
  const v = await query(editor, "bookmarks.list");
  const o = obj(v);
  const list = Array.isArray(v) ? v : arr(o.bookmarks);
  const names = list.map((b) => (typeof b === "string" ? b : str(obj(b).name))).filter(Boolean);
  const atCaret = str(o.atCaret) || str(list.map(obj).find((b) => b.atCaret === true)?.name);
  return { names: [...new Set(names)], atCaret };
}

const BookmarkDialog: DialogComponent = ({ editor, close }) => {
  const [listed, setListed] = useState<Listed>({ names: [], atCaret: "" });
  const [name, setName] = useState("");
  const [byLocation, setByLocation] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reload = async (first = false) => {
    try {
      const l = await listBookmarks(editor);
      setListed(l);
      if (first) setName(l.atCaret);
    } catch (e) {
      setError(errorText(e));
    }
  };
  useEffect(() => {
    void reload(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);
  const names = useMemo(() => {
    const shown = listed.names.filter((n) => hidden || !n.startsWith("_"));
    return byLocation ? shown : [...shown].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  }, [listed, hidden, byLocation]);
  const trimmed = name.trim();
  const valid = bookmarkNameOk(trimmed);
  const exists = listed.names.includes(trimmed);
  const run = async (id: string, params: unknown) => {
    setError(null);
    try {
      await editor.run(id, params);
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    }
  };
  return (
    <Sheet
      title="Bookmark"
      width={420}
      onOk={async () => {
        if (await run("insert.bookmark", { name: trimmed })) close();
      }}
      okLabel="Add"
      okDisabled={!valid}
      cancelLabel={deleted ? "Close" : "Cancel"}
      close={close}
      error={error}
      name="bookmark"
      footerStart={
        <>
          <Button
            disabled={!exists}
            variant="danger"
            onClick={async () => {
              if (await run("insert.deleteBookmark", { name: trimmed })) {
                setDeleted(true);
                setName("");
                await reload();
              }
            }}
          >
            Delete
          </Button>
          <Button disabled={!exists} onClick={() => void run("edit.goto", { bookmark: trimmed })}>
            Go To
          </Button>
        </>
      }
    >
      <div className="kdx-stack" style={{ marginTop: 12 }}>
        <Field label="Bookmark name:">
          <TextInput value={name} onChange={setName} autoFocus />
        </Field>
        {trimmed && !valid && <Note tone="error">Bookmark names start with a letter or underscore and contain only letters, numbers or underscores (at most 40).</Note>}
        <ListBox
          label="Bookmarks"
          height={190}
          items={names.map((n) => ({ value: n, label: n }))}
          value={names.includes(trimmed) ? trimmed : null}
          onChange={setName}
          onActivate={(n) => void run("edit.goto", { bookmark: n })}
          empty="The document has no bookmarks yet."
        />
        <div className="kdx-inline" style={{ justifyContent: "space-between" }}>
          <span className="kdx-inline">
            <span className="kdx-muted">Sort by:</span>
            <Radios row value={byLocation ? "location" : "name"} options={[["name", "Name"], ["location", "Location"]]} onChange={(v) => setByLocation(v === "location")} />
          </span>
          <Check checked={hidden} onChange={setHidden} label="Hidden bookmarks" />
        </div>
      </div>
    </Sheet>
  );
};

registerDialog("bookmark", BookmarkDialog);

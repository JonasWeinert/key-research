// org.key.tabs's sheets: Tab Bookmarks… (open, rename, reorder with ⌥↑ and ⌥↓, remove) and
// Tab Sets… (save the window's tabs as a set, open one, replace it with the tabs now, rename,
// remove). Opened from the palette, Window › Tab Sets, and a tab's menu.
import { useCallback, useEffect, useState, type KeyboardEvent } from "react";
import { GlobalDrawer } from "../../../apps/key-office/apps/key/src/renderer/GlobalDrawer";
import { SheetHeader } from "../../../apps/key-office/apps/key/src/renderer/sheet";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { Waiting } from "../../../apps/key-office/apps/key/src/renderer/motion";
import { announce } from "../../../apps/key-office/apps/key/src/renderer/a11y";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { Button, Input, List, ListRow } from "../../../apps/key-office/packages/design-system/src";
import { tabsCalls, type Bookmark, type TabSetSummary } from "./api";
import "./tabs.css";

export type TabsSheet = { kind: "bookmarks" | "sets"; workspaceId: string; save?: boolean };
export const TABS_SHEET = "key:tabs-sheet";
export const openTabsSheet = (detail: TabsSheet) => window.dispatchEvent(new CustomEvent<TabsSheet>(TABS_SHEET, { detail }));

/** Draws whichever sheet was asked for (contributed to the `app.start` host slot). */
export function TabsSheetsHost() {
  const [sheet, setSheet] = useState<TabsSheet>();
  useEffect(() => {
    const open = (e: Event) => setSheet((e as CustomEvent<TabsSheet>).detail);
    window.addEventListener(TABS_SHEET, open);
    return () => window.removeEventListener(TABS_SHEET, open);
  }, []);
  if (!sheet) return null;
  const close = () => setSheet(undefined);
  return sheet.kind === "bookmarks" ? <BookmarksSheet workspaceId={sheet.workspaceId} onClose={close} /> : <SetsSheet workspaceId={sheet.workspaceId} save={sheet.save} onClose={close} />;
}

function useList<T>(load: () => Promise<T[]>) {
  const [items, setItems] = useState<T[]>();
  const [error, setError] = useState<string>();
  const reload = useCallback(() => load().then(setItems, (e) => setError(String(e))), [load]);
  useEffect(() => void reload(), [reload]);
  return { items, setItems, error, setError, reload };
}

function Shell({ title, subtitle, onClose, children }: { title: string; subtitle: string; onClose(): void; children: React.ReactNode }) {
  return (
    <GlobalDrawer presentation="sheet" label={title} onClose={onClose}>
      <div className="key-property-editor kx-tabs-sheet" role="dialog" aria-label={title}>
        <SheetHeader title={title} subtitle={subtitle} onClose={onClose} />
        <div className="key-property-body">{children}</div>
      </div>
    </GlobalDrawer>
  );
}

function Problem({ error }: { error?: string }) {
  return error ? (
    <p className="kx-tabs-sheet-error" role="alert">
      <Icon name="warning" size={12} /> {error}
    </p>
  ) : null;
}

/** A name edited in place: Enter keeps it, Escape leaves it. */
function Rename({ value, label, onDone }: { value: string; label: string; onDone(next?: string): void }) {
  const [draft, setDraft] = useState(value);
  return (
    <Input
      aria-label={label}
      autoFocus
      value={draft}
      maxLength={200}
      density="compact"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => onDone(draft.trim() && draft.trim() !== value ? draft.trim() : undefined)}
      onKeyDown={(e) => {
        if (e.key === "Enter") onDone(draft.trim() && draft.trim() !== value ? draft.trim() : undefined);
        if (e.key === "Escape") (e.stopPropagation(), onDone());
      }}
    />
  );
}

export function BookmarksSheet({ workspaceId, onClose }: { workspaceId: string; onClose(): void }) {
  const calls = tabsCalls(workspaceId);
  const load = useCallback(() => tabsCalls(workspaceId).bookmarks(), [workspaceId]);
  const { items, setItems, error, setError, reload } = useList<Bookmark>(load);
  const [renaming, setRenaming] = useState<string>();
  const fail = (e: unknown) => setError(String(e));
  const open = (b: Bookmark) => void shellUi.openRef(b.ref as never).then(onClose, fail);
  const move = (b: Bookmark, step: number) => {
    if (!items) return;
    const at = items.indexOf(b);
    const to = Math.max(0, Math.min(items.length - 1, at + step));
    if (to === at) return;
    const next = [...items];
    next.splice(at, 1);
    next.splice(to, 0, b);
    setItems(next);
    announce(`${b.title} moved to position ${to + 1} of ${next.length}`);
    void calls.reorderBookmarks(next.map((x) => x.id)).then(setItems, fail);
  };
  const onKey = (b: Bookmark) => (e: KeyboardEvent<HTMLElement>) => {
    if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      move(b, e.key === "ArrowUp" ? -1 : 1);
    } else if (e.key === "Enter" && e.target === e.currentTarget) open(b);
  };
  return (
    <Shell title="Tab Bookmarks" subtitle="Tabs kept to open again. Right-click a tab and choose Bookmark Tab to add one." onClose={onClose}>
      {!items && !error && <Waiting size={14} aria-label="Loading bookmarks" />}
      {items && !items.length && <p className="kx-tabs-sheet-empty">No bookmarks yet.</p>}
      {items && items.length > 0 && (
        <List aria-label="Tab bookmarks" role="list">
          {items.map((b, i) => (
            <ListRow
              key={b.id}
              role="listitem"
              tabIndex={0}
              aria-label={`${b.title}, ${i + 1} of ${items.length}`}
              leading={<Icon name="bookmark" size={16} />}
              onDoubleClick={() => open(b)}
              onKeyDown={onKey(b)}
              trailing={
                <span className="kx-tabs-sheet-actions">
                  <Button size="compact" variant="secondary" onClick={() => open(b)}>Open</Button>
                  <Button size="icon" variant="ghost" aria-label={`Rename ${b.title}`} title="Rename" onClick={() => setRenaming(b.id)}><Icon name="pen" size={12} /></Button>
                  <Button size="icon" variant="ghost" aria-label={`Move ${b.title} up`} title="Move up" disabled={i === 0} onClick={() => move(b, -1)}><Icon name="chevronUp" size={12} /></Button>
                  <Button size="icon" variant="ghost" aria-label={`Move ${b.title} down`} title="Move down" disabled={i === items.length - 1} onClick={() => move(b, 1)}><Icon name="chevronDown" size={12} /></Button>
                  <Button size="icon" variant="ghost" aria-label={`Remove ${b.title}`} title="Remove" onClick={() => void calls.removeBookmark(b.id).then(reload, fail)}><Icon name="trash" size={12} /></Button>
                </span>
              }
            >
              {renaming === b.id ? <Rename value={b.title} label="Bookmark name" onDone={(next) => (setRenaming(undefined), next && void calls.renameBookmark(b.id, next).then(reload, fail))} /> : b.title}
            </ListRow>
          ))}
        </List>
      )}
      <Problem error={error} />
    </Shell>
  );
}

const tabsWord = (n: number) => `${n} ${n === 1 ? "tab" : "tabs"}`;

export function SetsSheet({ workspaceId, save = false, onClose }: { workspaceId: string; save?: boolean; onClose(): void }) {
  const calls = tabsCalls(workspaceId);
  const load = useCallback(() => tabsCalls(workspaceId).sets(), [workspaceId]);
  const { items, error, setError, reload } = useList<TabSetSummary>(load);
  const [renaming, setRenaming] = useState<string>();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const fail = (e: unknown) => (setBusy(false), setError(String(e)));
  const saveNow = (id?: string, as = name.trim()) => {
    if (!as) return;
    setBusy(true);
    void shellUi
      .savedTabs()
      .then((tabs) => calls.saveSet(as, tabs, id))
      .then(() => (setBusy(false), setName(""), announce(id ? `${as} now holds this window's tabs` : `Saved ${as}`), reload()), fail);
  };
  const open = (s: TabSetSummary) => void calls.set(s.id).then((set) => shellUi.restoreTabs(set.tabs)).then(onClose, fail);
  return (
    <Shell title="Tab Sets" subtitle="This window's tabs saved under a name, to open again together." onClose={onClose}>
      <form
        className="kx-tabs-sheet-save"
        onSubmit={(e) => {
          e.preventDefault();
          saveNow();
        }}
      >
        <Input aria-label="Name for this window's tabs" placeholder="Name for this window's tabs" autoFocus={save} value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
        <Button type="submit" variant="primary" disabled={!name.trim()} loading={busy}>Save Tabs</Button>
      </form>
      {!items && !error && <Waiting size={14} aria-label="Loading tab sets" />}
      {items && !items.length && <p className="kx-tabs-sheet-empty">No tab sets yet.</p>}
      {items && items.length > 0 && (
        <List aria-label="Tab sets" role="list">
          {items.map((s) => (
            <ListRow
              key={s.id}
              role="listitem"
              tabIndex={0}
              leading={<Icon name="tabs" size={16} />}
              detail={tabsWord(s.tabCount)}
              onDoubleClick={() => open(s)}
              onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && open(s)}
              trailing={
                <span className="kx-tabs-sheet-actions">
                  <Button size="compact" variant="secondary" onClick={() => open(s)}>Open</Button>
                  <Button size="compact" variant="ghost" title="Save this window's tabs in this set" onClick={() => saveNow(s.id, s.name)}>Replace</Button>
                  <Button size="icon" variant="ghost" aria-label={`Rename ${s.name}`} title="Rename" onClick={() => setRenaming(s.id)}><Icon name="pen" size={12} /></Button>
                  <Button size="icon" variant="ghost" aria-label={`Remove ${s.name}`} title="Remove" onClick={() => void calls.removeSet(s.id).then(reload, fail)}><Icon name="trash" size={12} /></Button>
                </span>
              }
            >
              {renaming === s.id ? <Rename value={s.name} label="Tab set name" onDone={(next) => (setRenaming(undefined), next && void calls.renameSet(s.id, next).then(reload, fail))} /> : s.name}
            </ListRow>
          ))}
        </List>
      )}
      <Problem error={error} />
    </Shell>
  );
}

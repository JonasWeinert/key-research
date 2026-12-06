// Reading Log: an example Key plugin that uses every surface a sandboxed JS plugin has.
//   - key.data: sessions in its own collection, minutes as a field on the source, a cache record;
//   - key.events: the library's changes it subscribes to (manifest `events`), and its own facts;
//   - key.net.fetch: Crossref, the one host its `network` permission names;
//   - key.settings: its daily goal (Settings › Reading Log);
//   - panels at the sidebar, the inspector, the drawer and the agent-sidebar edge; a view with
//     its opener; a database column type with an editor; ItemRow and Image for items;
//   - a destructive call (deleting its own log), which Key asks about in its sheet.
// Everything goes through the kernel as the caller plugin:com.example.reading-log.
import { useEffect, useState } from "react";
import {
  Badge, Button, definePlugin, EmptyState, Image, ItemRow, List, ListRow, Progress, Section, Segmented, Stack, Text, useCommitValue, useKey,
  type KeyApi, type Stored,
} from "@key/plugin-ui";

interface Session { item: string; minutes: number; at: string }
interface PanelProps { workspaceId: string; selection: string[]; view: string | null }
const SESSIONS = "sessions";
const today = () => new Date().toISOString().slice(0, 10);

async function goal(key: KeyApi): Promise<number> {
  const values = await key.settings.get<{ dailyGoal?: number }>().catch(() => ({}) as { dailyGoal?: number });
  return typeof values.dailyGoal === "number" ? values.dailyGoal : 60;
}

/** The workspace's sessions, newest first; refreshed after a write or a library change. */
function useSessions(workspaceId: string) {
  const key = useKey();
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => key.events.on("*", () => setTick((n) => n + 1)), [key]);
  useEffect(() => {
    let live = true;
    void key.data.record.list<Session>(workspaceId, SESSIONS, { limit: 200 }).then(
      (page) => live && setSessions(page.records.map((r: Stored<Session>) => r.data).sort((a, b) => b.at.localeCompare(a.at))),
      () => live && setSessions([]),
    );
    return () => void (live = false);
  }, [key, workspaceId, tick]);
  return { sessions, refresh: () => setTick((n) => n + 1) };
}

async function log(key: KeyApi, workspaceId: string, item: string, minutes: number) {
  await key.data.record.put(workspaceId, SESSIONS, { item, minutes, at: new Date().toISOString() });
  if (item.startsWith("key://source/")) {
    const ref = { kind: "source", id: decodeURIComponent(item.slice("key://source/".length)) };
    const field = await key.data.field.get<number>(workspaceId, ref, "minutes");
    await key.data.field.set(workspaceId, ref, "minutes", (field?.data ?? 0) + minutes);
  }
  await key.events.publish("logged", { item, minutes }, workspaceId);
}

/** Sidebar: today's minutes against the goal. */
function Today({ workspaceId }: PanelProps) {
  const key = useKey();
  const { sessions } = useSessions(workspaceId);
  const [target, setTarget] = useState(60);
  useEffect(() => void goal(key).then(setTarget), [key]);
  if (!sessions) return <Text text="Loading…" style="caption" tone="secondary" />;
  const minutes = sessions.filter((s) => s.at.startsWith(today())).reduce((sum, s) => sum + s.minutes, 0);
  return (
    <Stack gap="small">
      <Progress value={Math.min(1, minutes / target)} label={`${minutes} of ${target} min`} />
    </Stack>
  );
}

/** Inspector: the selected item's thumbnail, and logging time on it. */
function Selection({ workspaceId, selection }: PanelProps) {
  const key = useKey();
  const first = selection[0];
  const item = first ? (first.startsWith("key://") ? first : `key://source/${encodeURIComponent(first)}`) : null;
  const [busy, setBusy] = useState(false);
  if (!item) return <Text text="Select a source to log time on it." style="caption" tone="secondary" />;
  const add = async (minutes: number) => {
    setBusy(true);
    try { await log(key, workspaceId, item, minutes); } finally { setBusy(false); }
  };
  return (
    <Stack gap="small">
      <Image src={`item:${item}`} alt="" width={120} />
      <ItemRow itemId={item} />
      <Stack direction="horizontal" gap="small">
        <Button title="+15 min" icon="timer" disabled={busy} onPress={() => void add(15)} />
        <Button title="+30 min" variant="ghost" disabled={busy} onPress={() => void add(30)} />
      </Stack>
    </Stack>
  );
}

/** Drawer: every session, and deleting the log (Key asks first: it is destructive). */
function Sessions({ workspaceId }: PanelProps) {
  const key = useKey();
  const { sessions, refresh } = useSessions(workspaceId);
  const [note, setNote] = useState<string | null>(null);
  if (!sessions) return <Text text="Loading…" style="caption" tone="secondary" />;
  const clear = async () => {
    try {
      await key.actions.run("plugin.data.delete", { workspaceId, plugin: key.plugin.id });
      setNote("The log was deleted.");
      refresh();
    } catch (error) {
      setNote((error as Error).message);
    }
  };
  return (
    <Stack gap="small">
      {sessions.length ? (
        <List>{sessions.slice(0, 50).map((s, i) => <ItemRow key={`${s.at}-${i}`} itemId={s.item} trailing={<Badge text={`${s.minutes} min`} />} />)}</List>
      ) : (
        <EmptyState title="No sessions yet" message="Log time on a source from its inspector." icon="timer" />
      )}
      <Stack direction="horizontal" gap="small">
        <Button title="Delete reading log…" icon="trash" variant="danger" disabled={!sessions.length} onPress={() => void clear()} />
        {note && <Text text={note} style="caption" tone="secondary" />}
      </Stack>
    </Stack>
  );
}

/** Agent-sidebar edge: Crossref, through the kernel's net service. */
function Lookup({ workspaceId, selection }: PanelProps) {
  const key = useKey();
  const [found, setFound] = useState<{ title: string; doi: string } | null | "none" | "error">(null);
  const id = selection[0];
  const search = async () => {
    try {
      const source = id ? await key.actions.run<{ title?: string } | null>("library.source.get", { workspaceId, id }) : null;
      const query = encodeURIComponent(source?.title ?? "reading");
      const response = await key.net.fetch(`https://api.crossref.org/works?rows=1&query.bibliographic=${query}`);
      const item = response.json<{ message?: { items?: { title?: string[]; DOI?: string }[] } }>().message?.items?.[0];
      setFound(item ? { title: item.title?.[0] ?? "Untitled", doi: item.DOI ?? "" } : "none");
    } catch (error) {
      key.log.warn(`Crossref: ${(error as Error).message}`);
      setFound("error");
    }
  };
  return (
    <Section title="Crossref">
      <Stack gap="small">
        <Button title={id ? "Look up the selected source" : "Look up"} icon="databaseSearch" onPress={() => void search()} />
        {found === "error" && <Text text="Crossref could not be reached." style="caption" tone="secondary" />}
        {found === "none" && <Text text="Nothing found." style="caption" tone="secondary" />}
        {found && typeof found === "object" && <ListRow title={found.title} subtitle={found.doi} icon="doi" />}
      </Stack>
    </Section>
  );
}

/** The dashboard view (opened from the sidebar row or the palette). */
function Dashboard({ workspaceId }: { workspaceId: string }) {
  const key = useKey();
  const { sessions } = useSessions(workspaceId);
  useEffect(() => void key.events.publish("dashboard.opened", null, workspaceId).catch(() => {}), [key, workspaceId]);
  if (!sessions) return <Text text="Loading…" style="caption" tone="secondary" />;
  const total = sessions.reduce((sum, s) => sum + s.minutes, 0);
  const items = new Set(sessions.map((s) => s.item)).size;
  return (
    <Stack gap="medium">
      <Text text="Reading dashboard" style="title" />
      <Stack direction="horizontal" gap="small">
        <Badge text={`${total} min in all`} tone="success" />
        <Badge text={`${items} ${items === 1 ? "item" : "items"}`} />
        <Badge text={`${sessions.length} sessions`} />
      </Stack>
      <List>{sessions.slice(0, 20).map((s, i) => <ItemRow key={`${s.at}-${i}`} itemId={s.item} trailing={<Text text={s.at.slice(0, 10)} style="caption" tone="secondary" />} />)}</List>
    </Stack>
  );
}

interface CellProps { value: { minutes?: number } | null }
/** The Reading time column's cell. */
function MinutesCell({ value }: CellProps) {
  return <Text text={value?.minutes ? `${value.minutes} min` : "—"} tone={value?.minutes ? undefined : "secondary"} />;
}
/** …and its editor: picks a value and commits it to the cell. */
function MinutesEditor({ value }: CellProps) {
  const commit = useCommitValue();
  return (
    <Segmented
      value={String(value?.minutes ?? "")}
      options={[15, 30, 60, 120].map((m) => ({ value: String(m), label: `${m} min` }))}
      onChange={(next) => commit({ minutes: Number(next) })}
    />
  );
}

export default definePlugin({
  surfaces: { Today, Selection, Sessions, Lookup, Dashboard, MinutesCell, MinutesEditor },
  events: {
    // The library changed: count it in the plugin's cache (rebuildable, never synced).
    async "library.sources.changed"(event, key) {
      if (!event.workspaceId) return;
      const stats = await key.data.record.get<{ changes?: number }>(event.workspaceId, "stats", "library");
      await key.data.record.put(event.workspaceId, "stats", { changes: (stats?.data.changes ?? 0) + 1 }, { id: "library" });
    },
  },
});

// Reading Time: an example Key plugin. It runs in a sandboxed worker; Key draws its UI.
//   - an inspector section for sources: the estimate, a pace control and a Tag button;
//   - an item context-menu action that tags the chosen sources Quick read or Long read.
// Both reach Key only through `key.actions.run`, as the caller plugin:com.example.reading-time.
import { useEffect, useState } from "react";
import { Badge, Button, definePlugin, Segmented, Stack, Text, useKey, type KeyApi } from "@key/plugin-ui";
import { duration, LONG, minutes, PACES, pageCount, QUICK, tagFor, type Pace } from "./estimate";

interface Source { id: string; title?: string; pages?: string; tags?: string[] }
interface Settings { pace?: Pace; longRead?: number }

async function settings(key: KeyApi): Promise<Required<Settings>> {
  const stored = await key.call<Settings>("settings.get").catch(() => ({}) as Settings);
  return { pace: stored.pace ?? "read", longRead: typeof stored.longRead === "number" && stored.longRead > 0 ? stored.longRead : 45 };
}

function ReadingTime({ workspaceId, item }: { workspaceId: string; item: { id: string } }) {
  const key = useKey();
  const [source, setSource] = useState<Source | null | undefined>(undefined);
  const [pace, setPace] = useState<Pace | null>(null);
  const [longRead, setLongRead] = useState(45);
  const [tagging, setTagging] = useState(false);

  useEffect(() => {
    let live = true;
    setSource(undefined);
    void Promise.all([key.actions.run<Source | null>("library.source.get", { workspaceId, id: item.id }), settings(key)]).then(
      ([found, prefs]) => {
        if (!live) return;
        setSource(found);
        setPace((current) => current ?? prefs.pace);
        setLongRead(prefs.longRead);
      },
      () => live && setSource(null),
    );
    return () => void (live = false);
  }, [key, workspaceId, item.id]);

  if (source === undefined || pace === null) return <Text text="Estimating…" style="caption" />;
  const pages = pageCount(source?.pages);
  if (!source || pages === null) return <Text text="No page range to estimate from." style="caption" tone="secondary" />;

  const total = minutes(pages, pace);
  const tag = tagFor(minutes(pages, "read"), longRead);
  const tagged = source.tags?.includes(tag) ?? false;
  const tagNow = async () => {
    setTagging(true);
    try {
      await key.actions.run("library.source.tag", { workspaceId, ids: [source.id], add: [tag], remove: [tag === LONG ? QUICK : LONG] });
      setSource({ ...source, tags: [...(source.tags ?? []).filter((t) => t !== QUICK && t !== LONG), tag] });
    } catch (error) {
      key.log.error(`Tagging failed: ${(error as Error).message}`);
    } finally {
      setTagging(false);
    }
  };

  return (
    <Stack gap="small">
      <Stack direction="horizontal" gap="small">
        <Text text={duration(total)} style="title" />
        <Badge text={tag} tone={tag === LONG ? "warning" : "success"} />
      </Stack>
      <Text text={`${pages} ${pages === 1 ? "page" : "pages"} at a ${pace} pace`} style="caption" tone="secondary" />
      <Segmented value={pace} options={PACES} onChange={(value) => setPace(value as Pace)} />
      <Stack direction="horizontal" gap="small">
        <Button title={tagged ? `Tagged ${tag}` : `Tag as ${tag}`} icon="tag" disabled={tagged || tagging} onPress={() => void tagNow()} />
      </Stack>
    </Stack>
  );
}

export default definePlugin({
  surfaces: { ReadingTime },
  actions: {
    // com.example.reading-time.tag, from the item context menu.
    async tag({ workspaceId, ids }: { workspaceId: string; ids: string[] }, key) {
      const { longRead } = await settings(key);
      const counts = { [QUICK]: [] as string[], [LONG]: [] as string[] };
      for (const id of ids) {
        const source = await key.actions.run<Source | null>("library.source.get", { workspaceId, id });
        const pages = pageCount(source?.pages);
        if (source && pages !== null) counts[tagFor(minutes(pages, "read"), longRead)].push(id);
      }
      for (const [tag, list] of Object.entries(counts))
        if (list.length) await key.actions.run("library.source.tag", { workspaceId, ids: list, add: [tag], remove: [tag === LONG ? QUICK : LONG] });
      const done = counts[QUICK].length + counts[LONG].length;
      const skipped = ids.length - done;
      return { message: done === 0 ? "No page ranges to estimate from" : `Tagged ${done} ${done === 1 ? "source" : "sources"} by reading time${skipped ? ` (${skipped} without pages)` : ""}`, tagged: done };
    },
  },
});

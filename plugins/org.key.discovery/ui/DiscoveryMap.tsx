// The discovery map (roadmap L10): the citation network around the sources it starts from, as a
// year × citations scatter or a force layout, works in the library drawn apart from the rest,
// coloured, sized and filtered by the library's own properties and tags. The map is also a list:
// every work is an option of a listbox (arrows, Home, End, typing), named with its title, year,
// citations and whether the library has it, and the focused work's details and actions show
// beside it. "Watch this map" follows new works citing its starting points and the works
// OpenAlex lists as related to them (org.key.feeds), optionally onto a reading list.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { announce, useListboxNav, usePrefersReducedMotion } from "../../../apps/key-office/apps/key/src/renderer/a11y";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { Waiting } from "../../../apps/key-office/apps/key/src/renderer/motion";
import { showMenu, type MenuEntry } from "../../../apps/key-office/apps/key/src/renderer/item-ui";
import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { seam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { SourceMover } from "../../org.key.library/ui/source-move";
import type { ReadingUi } from "../../org.key.reading/ui/api";
import * as api from "./actions";
import {
  applyFilter,
  authorLine,
  categories,
  categoryOf,
  forceSimulation,
  inLibrary,
  listOrder,
  nodeName,
  nodeRadius,
  NO_FILTER,
  scatterLayout,
  scatterTicks,
  seriesColour,
  SERIES,
  sizeScale,
  summaryLine,
  watchIds,
  yearRange,
  type ColourBy,
  type Details,
  type Direction,
  type Layout,
  type MapFilter,
  type Network,
  type NetworkNode,
  type Point,
  type SizeBy,
} from "./model";
import "./discovery.css";

const FRAME_PAD = 40;
const LIMITS = [50, 100, 200, 500];
const DIRECTIONS: [Direction, string][] = [
  ["backward", "References"],
  ["forward", "Citing"],
  ["both", "Both"],
];
const report = (e: unknown) => toast(String(e instanceof Error ? e.message : e));

export interface DiscoveryMapProps {
  workspaceId: string;
  viewId: string;
  /** The library sources it starts from (none: the map asks for one). */
  seeds: string[];
}

export function DiscoveryMap({ workspaceId, viewId, seeds: initialSeeds }: DiscoveryMapProps) {
  const [seeds, setSeeds] = useState(initialSeeds);
  const [depth, setDepth] = useState<1 | 2>(1);
  const [direction, setDirection] = useState<Direction>("both");
  const [limit, setLimit] = useState(100);
  const [network, setNetwork] = useState<Network>();
  const [details, setDetails] = useState<Details>(new Map());
  const [properties, setProperties] = useState<api.PropertyDefinition[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [layout, setLayout] = useState<Layout>("scatter");
  const [colourBy, setColourBy] = useState<ColourBy>({ kind: "library" });
  const [sizeBy, setSizeBy] = useState<SizeBy>({ kind: "citations" });
  const [filter, setFilter] = useState<MapFilter>(NO_FILTER);

  useEffect(() => setSeeds(initialSeeds), [initialSeeds.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps

  // The network, read again when where it starts or how far it reaches changes.
  useEffect(() => {
    if (!seeds.length) return;
    let live = true;
    setLoading(true);
    setError("");
    api
      .loadNetwork(workspaceId, { seeds, depth, direction, limit })
      .then(async (found) => {
        if (!live) return;
        const ids = [...new Set(found.nodes.map((n) => n.sourceId).filter((id): id is string => !!id))];
        const [own, defs] = await Promise.all([api.loadDetails(workspaceId, ids).catch(() => new Map()), api.loadProperties(workspaceId).catch(() => [])]);
        if (!live) return;
        setNetwork(found);
        setDetails(own);
        setProperties(defs);
        const first = found.nodes.find((n) => n.seed);
        if (first) void shellUi.title(viewId, `Map of ${first.title}`, "citationMap").catch(() => {});
        announce(`Discovery map: ${summaryLine(found.nodes.length, found)}`);
      })
      .catch((e: unknown) => live && setError(String(e instanceof Error ? e.message : e)))
      .finally(() => live && setLoading(false));
    return () => void (live = false);
  }, [workspaceId, viewId, seeds.join(","), depth, direction, limit]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => (network ? applyFilter(network.nodes, details, filter) : []), [network, details, filter]);
  const firstFilter = useRef(true);
  useEffect(() => {
    if (firstFilter.current || !network) return void (firstFilter.current = !network);
    announce(summaryLine(shown.length, network));
  }, [filter]); // eslint-disable-line react-hooks/exhaustive-deps

  const tags = useMemo(() => [...new Set([...details.values()].flatMap((d) => d.tags))].sort((a, b) => a.localeCompare(b)), [details]);

  if (!seeds.length) return <StartPicker workspaceId={workspaceId} onStart={(id) => setSeeds([id])} />;

  return (
    <div className="kx-dm" data-discovery-map>
      <div className="kx-dm-bar" role="toolbar" aria-label="Map settings">
        <Choice label="Depth" value={String(depth)} options={[["1", "One step"], ["2", "Two steps"]]} onChange={(v) => setDepth(v === "2" ? 2 : 1)} />
        <Choice label="Direction" value={direction} options={DIRECTIONS} onChange={(v) => setDirection(v as Direction)} />
        <Choice label="Works" value={String(limit)} options={LIMITS.map((n) => [String(n), `At most ${n}`])} onChange={(v) => setLimit(Number(v))} />
        <div className="kx-segmented" role="group" aria-label="Layout">
          <button type="button" aria-pressed={layout === "scatter"} onClick={() => setLayout("scatter")}>
            Year and citations
          </button>
          <button type="button" aria-pressed={layout === "force"} onClick={() => setLayout("force")}>
            Links
          </button>
        </div>
        <span className="kx-dm-spacer" />
        {network && <WatchMap workspaceId={workspaceId} network={network} />}
      </div>
      <div className="kx-dm-bar" role="toolbar" aria-label="Colour, size and filter">
        <Choice
          label="Colour"
          value={colourKey(colourBy)}
          options={[["none", "None"], ["library", "In library or not"], ...(tags.length ? [["tags", "Tags"] as [string, string]] : []), ...properties.map((p): [string, string] => [`property:${p.name}`, p.name])]}
          onChange={(v) => setColourBy(v === "none" ? { kind: "none" } : v === "library" ? { kind: "library" } : v === "tags" ? { kind: "tag", names: tags } : { kind: "property", name: v.slice(9) })}
        />
        <Choice
          label="Size"
          value={sizeBy.kind === "property" ? `property:${sizeBy.name}` : sizeBy.kind}
          options={[["citations", "Citations"], ["links", "Links in the map"], ...properties.filter((p) => p.type === "number").map((p): [string, string] => [`property:${p.name}`, p.name])]}
          onChange={(v) => setSizeBy(v === "citations" || v === "links" ? { kind: v } : { kind: "property", name: v.slice(9) })}
        />
        <Choice label="Show" value={filter.library} options={[["all", "All works"], ["in", "In your library"], ["out", "Not in your library"]]} onChange={(v) => setFilter({ ...filter, library: v as MapFilter["library"] })} />
        {tags.length > 0 && <Choice label="Tag" value={filter.tag ?? ""} options={[["", "Any tag"], ...tags.map((t): [string, string] => [t, t])]} onChange={(v) => setFilter({ ...filter, tag: v || null })} />}
        <PropertyFilter properties={properties} details={details} filter={filter} onChange={setFilter} />
        {network && <YearFilter network={network} filter={filter} onChange={setFilter} />}
      </div>
      {error ? (
        <div className="kx-dm-message" role="alert">
          <p>{error}</p>
        </div>
      ) : !network ? (
        <div className="kx-dm-message">
          <Waiting kind="references" size={22} aria-label="Finding the citation network" />
          <p>Finding what these sources cite and what cites them…</p>
        </div>
      ) : (
        <MapBody workspaceId={workspaceId} network={network} nodes={shown} details={details} layout={layout} colourBy={colourBy} sizeBy={sizeBy} loading={loading} onDetails={setDetails} onNetwork={setNetwork} />
      )}
    </div>
  );
}

const colourKey = (by: ColourBy) => (by.kind === "property" ? `property:${by.name}` : by.kind === "tag" ? "tags" : by.kind);

function Choice({ label, value, options, onChange }: { label: string; value: string; options: [string, string][]; onChange: (value: string) => void }) {
  return (
    <label className="kx-dm-choice">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

function PropertyFilter({ properties, details, filter, onChange }: { properties: api.PropertyDefinition[]; details: Details; filter: MapFilter; onChange: (f: MapFilter) => void }) {
  const name = filter.property?.name ?? "";
  const values = useMemo(() => {
    if (!name) return [];
    const seen = new Set<string>();
    for (const d of details.values()) for (const v of [d.properties[name]].flat()) if (v != null && v !== "" && typeof v !== "object") seen.add(String(v));
    return [...seen].sort((a, b) => a.localeCompare(b));
  }, [details, name]);
  if (!properties.length) return null;
  return (
    <>
      <Choice label="Property" value={name} options={[["", "Any property"], ...properties.map((p): [string, string] => [p.name, p.name])]} onChange={(v) => onChange({ ...filter, property: v ? { name: v, value: "" } : null })} />
      {name && (
        <Choice label="Value" value={filter.property?.value ?? ""} options={[["", "Choose a value"], ...values.map((v): [string, string] => [v, v])]} onChange={(v) => onChange({ ...filter, property: v ? { name, value: v } : { name, value: "" } })} />
      )}
    </>
  );
}

function YearFilter({ network, filter, onChange }: { network: Network; filter: MapFilter; onChange: (f: MapFilter) => void }) {
  const [lo, hi] = yearRange(network.nodes);
  const years = useMemo(() => {
    const out: [string, string][] = [];
    for (let y = Math.floor(lo); y <= Math.ceil(hi); y++) out.push([String(y), String(y)]);
    return out;
  }, [lo, hi]);
  const read = (v: string) => (v ? Number(v) : null);
  return (
    <>
      <Choice label="From" value={filter.yearFrom == null ? "" : String(filter.yearFrom)} options={[["", "Any year"], ...years]} onChange={(v) => onChange({ ...filter, yearFrom: read(v) })} />
      <Choice label="To" value={filter.yearTo == null ? "" : String(filter.yearTo)} options={[["", "Any year"], ...years]} onChange={(v) => onChange({ ...filter, yearTo: read(v) })} />
    </>
  );
}

// ── The map, its list and the focused work ─────────────────────────────────

interface BodyProps {
  workspaceId: string;
  network: Network;
  nodes: NetworkNode[];
  details: Details;
  layout: Layout;
  colourBy: ColourBy;
  sizeBy: SizeBy;
  loading: boolean;
  onDetails: (d: Details) => void;
  onNetwork: (n: Network) => void;
}

function useFrame() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 720, height: 480 });
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width > 80 && height > 80) setSize({ width: Math.round(width), height: Math.round(height) });
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return { ref, ...size };
}

/** Where each work is: the scatter at once; the force layout settles (at once under reduced
 *  motion, else a few steps a frame). */
function usePositions(network: Network, nodes: NetworkNode[], layout: Layout, width: number, height: number): Map<string, Point> {
  const reduced = usePrefersReducedMotion();
  const [force, setForce] = useState<Map<string, Point>>(new Map());
  const ids = nodes.map((n) => n.id).join(",");
  useEffect(() => {
    if (layout !== "force") return;
    const kept = new Set(nodes.map((n) => n.id));
    const sim = forceSimulation(nodes, network.edges.filter((e) => kept.has(e.from) && kept.has(e.to)), { width, height, seed: 7 });
    if (reduced || typeof requestAnimationFrame === "undefined") {
      sim.step(Number.MAX_SAFE_INTEGER);
      setForce(sim.positions());
      return;
    }
    // Drawn where they start, then settling a few steps a frame.
    setForce(sim.positions());
    let frame = 0;
    const tick = () => {
      const done = sim.step(8);
      setForce(sim.positions());
      if (!done) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [layout, ids, width, height, reduced, network.edges]); // eslint-disable-line react-hooks/exhaustive-deps
  return useMemo(() => (layout === "scatter" ? scatterLayout(nodes, { width, height, pad: FRAME_PAD }) : force), [layout, nodes, width, height, force]);
}

function MapBody({ workspaceId, network, nodes, details, layout, colourBy, sizeBy, loading, onDetails, onNetwork }: BodyProps) {
  const frame = useFrame();
  const positions = usePositions(network, nodes, layout, frame.width, frame.height);
  const ordered = useMemo(() => listOrder(nodes), [nodes]);
  const labels = useMemo(() => ordered.map((n) => n.title), [ordered]);
  const nav = useListboxNav({ id: "kx-dm-works", count: ordered.length, labels });
  const active = ordered[nav.activeIndex];
  const legend = useMemo(() => categories(nodes, details, colourBy), [nodes, details, colourBy]);
  const colourOf = (node: NetworkNode) => {
    const c = categoryOf(node, details, colourBy);
    const i = c == null ? -1 : legend.indexOf(c);
    return i < 0 ? undefined : seriesColour(i);
  };
  const scale = useMemo(() => sizeScale(nodes, details, sizeBy), [nodes, details, sizeBy]);
  const kept = useMemo(() => new Set(nodes.map((n) => n.id)), [nodes]);
  const ticks = layout === "scatter" ? scatterTicks(nodes, { width: frame.width, height: frame.height, pad: FRAME_PAD }) : null;
  const focus = (id: string) => {
    const at = ordered.findIndex((n) => n.id === id);
    if (at >= 0) nav.setActiveIndex(at);
    document.getElementById("kx-dm-works")?.focus();
  };

  // A work just added to the library: the map and its details know at once.
  const added = (nodeId: string, sourceId: string) => {
    onNetwork({ ...network, nodes: network.nodes.map((n) => (n.id === nodeId ? { ...n, sourceId } : n)) });
    void api.loadDetails(workspaceId, [sourceId]).then((d) => onDetails(new Map([...details, ...d]))).catch(() => {});
  };

  return (
    <div className="kx-dm-body">
      <div className="kx-dm-canvas" ref={frame.ref}>
        <svg className="kx-dm-svg" width={frame.width} height={frame.height} role="img" aria-label={`Citation map, ${layout === "scatter" ? "by year and citations" : "by links"}: ${summaryLine(nodes.length, network)}`}>
          {ticks && (
            <g className="kx-dm-axes" aria-hidden="true">
              {ticks.years.map((t) => (
                <text key={`y${t.value}`} x={t.x} y={frame.height - FRAME_PAD / 2} textAnchor="middle">
                  {t.value}
                </text>
              ))}
              {ticks.citations.map((t) => (
                <text key={`c${t.value}`} x={FRAME_PAD - 8} y={t.y + 4} textAnchor="end">
                  {t.value.toLocaleString()}
                </text>
              ))}
              <line x1={FRAME_PAD} y1={frame.height - FRAME_PAD} x2={frame.width - FRAME_PAD / 2} y2={frame.height - FRAME_PAD} />
              <line x1={FRAME_PAD} y1={FRAME_PAD / 2} x2={FRAME_PAD} y2={frame.height - FRAME_PAD} />
            </g>
          )}
          <g className="kx-dm-edges" aria-hidden="true">
            {network.edges.map((e) => {
              const a = positions.get(e.from);
              const b = positions.get(e.to);
              if (!a || !b || !kept.has(e.from) || !kept.has(e.to)) return null;
              const lit = active && (e.from === active.id || e.to === active.id);
              return <line key={`${e.from}>${e.to}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} data-lit={lit || undefined} />;
            })}
          </g>
          <g className="kx-dm-nodes" aria-hidden="true">
            {nodes.map((node) => {
              const p = positions.get(node.id);
              if (!p) return null;
              const colour = colourOf(node);
              return (
                <circle
                  key={node.id}
                  data-node={node.id}
                  data-library={inLibrary(node) || undefined}
                  data-seed={node.seed || undefined}
                  data-active={node.id === active?.id || undefined}
                  cx={p.x}
                  cy={p.y}
                  r={nodeRadius(node, details, sizeBy, scale)}
                  style={colour ? { ["--kx-dm-node" as string]: colour } : undefined}
                  onClick={() => focus(node.id)}
                >
                  <title>{nodeName(node)}</title>
                </circle>
              );
            })}
          </g>
        </svg>
        {loading && (
          <div className="kx-dm-busy">
            <Waiting kind="references" size={16} aria-label="Reading the network again" />
          </div>
        )}
        {legend.length > 0 && (
          <ul className="kx-dm-legend" aria-label="Colours">
            {legend.slice(0, SERIES).map((c, i) => (
              <li key={c}>
                <span className="kx-dm-swatch" style={{ ["--kx-dm-node" as string]: seriesColour(i) }} aria-hidden="true" />
                {c}
              </li>
            ))}
            {legend.length > SERIES && <li>Colours repeat after {SERIES}</li>}
          </ul>
        )}
      </div>
      <aside className="kx-dm-side">
        <p className="kx-dm-summary">{summaryLine(nodes.length, network)}</p>
        <ul className="kx-dm-list" aria-label="Works in the map" {...nav.listProps}>
          {ordered.map((node, i) => (
            <li key={node.id} {...nav.optionProps(i)} aria-label={nodeName(node)} data-library={inLibrary(node) || undefined} onClick={() => nav.setActiveIndex(i)}>
              <span className="kx-dm-dot" style={colourOf(node) ? { ["--kx-dm-node" as string]: colourOf(node) } : undefined} data-library={inLibrary(node) || undefined} aria-hidden="true" />
              <span className="kx-dm-row-title">{node.title}</span>
              <span className="kx-dm-row-meta">
                {node.year ?? "No year"} · {node.citedBy ?? "?"}
              </span>
            </li>
          ))}
        </ul>
        {active && <WorkDetails key={active.id} workspaceId={workspaceId} node={active} details={details} onAdded={added} />}
      </aside>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </>
  );
}

/** The focused work: what it is, and Open, Add to library, Add to review, Add to reading list. */
function WorkDetails({ workspaceId, node, details, onAdded }: { workspaceId: string; node: NetworkNode; details: Details; onAdded: (nodeId: string, sourceId: string) => void }) {
  const own = node.sourceId ? details.get(node.sourceId) : undefined;
  const [busy, setBusy] = useState(false);

  /** The work's library source: itself, or added now. */
  const ensureSource = useCallback(async (): Promise<string> => {
    if (node.sourceId) return node.sourceId;
    const mover = seam<SourceMover>("org.key.library.sourceMove");
    if (!mover) throw new Error("The library is turned off in Settings › Plugins");
    const out = await mover.moveSource(
      workspaceId,
      { kind: "reference", title: node.title, authors: node.authors, year: node.year ?? null, doi: node.doi || null, containerTitle: node.journal || null, openalexId: /^W\d+$/i.test(node.id) ? node.id : null },
      { kind: "discovery", label: "Discovery map" },
    );
    const id = out.sourceId ?? out.source?.id;
    if (!id) throw new Error("The work could not be added to the library");
    onAdded(node.id, id);
    return id;
  }, [node, workspaceId, onAdded]);

  const run = (work: () => Promise<unknown>) => {
    setBusy(true);
    void work()
      .catch(report)
      .finally(() => setBusy(false));
  };
  const addToLibrary = () =>
    run(async () => {
      await ensureSource();
      toast(`Added ${node.title} to the library`);
      announce(`Added ${node.title} to the library`);
    });
  const addToReview = (from: HTMLElement) =>
    run(async () => {
      const reviews = await api.listReviews(workspaceId);
      if (!reviews.length) return toast("This workspace has no review yet");
      const rect = from.getBoundingClientRect();
      const entries: MenuEntry[] = reviews.map((r) => ({
        label: r.title,
        icon: "review",
        run: () =>
          run(async () => {
            if (node.sourceId) await api.addSourcesToReview(workspaceId, r.id, [node.sourceId]);
            else await api.addRecordsToReview(workspaceId, r.id, [{ title: node.title, authors: node.authors, year: node.year ?? null, venue: node.journal ?? "", doi: node.doi ?? "", ids: /^W\d+$/i.test(node.id) ? { openalex: node.id } : {} }]);
            toast(`Added ${node.title} to ${r.title}`);
          }),
      }));
      showMenu({ x: rect.left, y: rect.bottom, entries, anchor: from });
    });
  const addToReadingList = (from: HTMLElement) =>
    run(async () => {
      const reading = seam<ReadingUi>("org.key.reading.status");
      if (!reading) throw new Error("Reading list is turned off in Settings › Plugins");
      const id = await ensureSource();
      await reading.addToListMenu(workspaceId, [id], from);
    });
  const open = () => node.sourceId && run(() => shellUi.openSource({ workspaceId, sourceId: node.sourceId!, title: node.title }));

  return (
    <section className="kx-dm-details" aria-label="Focused work" aria-live="polite">
      <h3>{node.title}</h3>
      <dl>
        {node.authors.length > 0 && <Fact label="Authors">{authorLine(node.authors)}</Fact>}
        <Fact label="Year">{node.year ?? "Not known"}</Fact>
        {node.journal && <Fact label="Published in">{node.journal}</Fact>}
        <Fact label="Citations">{node.citedBy == null ? "Not known" : node.citedBy.toLocaleString()}</Fact>
        <Fact label="Links in the map">{node.links}</Fact>
        <Fact label="Library">{node.sourceId ? "In your library" : "Not in your library"}</Fact>
        {own && own.tags.length > 0 && <Fact label="Tags">{own.tags.join(", ")}</Fact>}
        {node.seed && <Fact label="Map">A starting point</Fact>}
      </dl>
      <div className="kx-dm-actions">
        {node.sourceId ? (
          <button type="button" onClick={open} disabled={busy}>
            <Icon name="openFile" size={13} />
            Open
          </button>
        ) : (
          <button type="button" onClick={addToLibrary} disabled={busy}>
            <Icon name="addToLibrary" size={13} />
            Add to library
          </button>
        )}
        <button type="button" onClick={(e) => addToReview(e.currentTarget)} disabled={busy}>
          <Icon name="review" size={13} />
          Add to review…
        </button>
        <button type="button" onClick={(e) => addToReadingList(e.currentTarget)} disabled={busy}>
          <Icon name="readingList" size={13} />
          Add to reading list…
        </button>
      </div>
    </section>
  );
}

// ── Watch this map ──────────────────────────────────────────────────────────

type Watched = { citing: api.Subscription | null; related: api.Subscription | null };

/** Follows new works citing the map's starting points and the works related to them, into the
 *  Inbox and, when chosen, onto a reading list. Shows whether the map is watched. */
export function WatchMap({ workspaceId, network }: { workspaceId: string; network: Network }) {
  const ids = useMemo(() => watchIds(network), [network]);
  const [watched, setWatched] = useState<Watched>();
  const [open, setOpen] = useState(false);
  const [lists, setLists] = useState<api.ReadingListSummary[]>([]);
  const [listId, setListId] = useState("");
  const [busy, setBusy] = useState(false);
  const name = network.nodes.find((n) => n.seed)?.title ?? "this map";
  const key = ids.join(",");

  useEffect(() => {
    if (!ids.length) return setWatched({ citing: null, related: null });
    let live = true;
    Promise.all([api.findSubscription(workspaceId, "citing", ids), api.findSubscription(workspaceId, "related", ids)])
      .then(([citing, related]) => {
        if (!live) return;
        setWatched({ citing, related });
        setListId(String(citing?.config.readingListId ?? related?.config.readingListId ?? ""));
      })
      .catch(() => live && setWatched({ citing: null, related: null }));
    return () => void (live = false);
  }, [workspaceId, key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (open) void api.listReadingLists(workspaceId).then(setLists).catch(() => setLists([]));
  }, [open, workspaceId]);

  const on = !!(watched?.citing || watched?.related);
  const config = (list: string) => ({ openalexIds: ids, ...(list ? { readingListId: list } : {}) });
  const watch = async () => {
    setBusy(true);
    try {
      const [citing, related] = await Promise.all([api.subscribe(workspaceId, "citing", `Citing the map of ${name}`, config(listId)), api.subscribe(workspaceId, "related", `Related to the map of ${name}`, config(listId))]);
      setWatched({ citing: citing.subscription, related: related.subscription });
      setOpen(false);
      const message = `Watching this map: new works come to your Inbox${listId ? ` and to ${lists.find((l) => l.id === listId)?.name ?? "the reading list"}` : ""}`;
      toast(message);
      announce(message);
    } catch (e) {
      report(e);
    } finally {
      setBusy(false);
    }
  };
  const stop = async () => {
    setBusy(true);
    try {
      for (const s of [watched?.citing, watched?.related]) if (s) await api.unsubscribe(workspaceId, s.id);
      setWatched({ citing: null, related: null });
      setOpen(false);
      announce("Stopped watching this map");
    } catch (e) {
      report(e);
    } finally {
      setBusy(false);
    }
  };
  const changeList = async (next: string) => {
    setListId(next);
    if (!on) return;
    try {
      // The follow's config with the new list (or none) in place of the old one.
      const swap = (s: api.Subscription) => {
        const { readingListId: _old, ...rest } = s.config;
        return api.updateSubscription(workspaceId, s.id, { ...rest, ...config(next) });
      };
      const out: Watched = { citing: watched?.citing ?? null, related: watched?.related ?? null };
      if (out.citing) out.citing = await swap(out.citing);
      if (out.related) out.related = await swap(out.related);
      setWatched(out);
    } catch (e) {
      report(e);
    }
  };

  if (!watched) return null;
  const why = ids.length ? undefined : "OpenAlex does not know the map's starting points, so new works cannot be followed";
  return (
    <div className="kx-dm-watch">
      <button type="button" aria-expanded={open} aria-controls="kx-dm-watch-panel" disabled={!ids.length} title={why} onClick={() => setOpen(!open)} data-watching={on || undefined}>
        <Icon name="follow" size={13} />
        {on ? "Watching this map" : "Watch this map"}
      </button>
      {open && (
        <div className="kx-dm-watch-panel" id="kx-dm-watch-panel" role="group" aria-label="Watch this map">
          <p>{on ? "New works citing the map's starting points, and works OpenAlex lists as related to them, come to your Inbox." : "Get new works citing the map's starting points, and works OpenAlex lists as related to them, in your Inbox."}</p>
          <label className="kx-dm-choice">
            <span>Also add them to</span>
            <select value={listId} onChange={(e) => void changeList(e.target.value)}>
              <option value="">No reading list</option>
              {lists.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <div className="kx-dm-actions">
            {on ? (
              <button type="button" onClick={() => void stop()} disabled={busy}>
                Stop watching
              </button>
            ) : (
              <button type="button" className="kx-button-primary" onClick={() => void watch()} disabled={busy}>
                Watch
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Where to start ──────────────────────────────────────────────────────────

/** The empty map: find a library source to start from. */
function StartPicker({ workspaceId, onStart }: { workspaceId: string; onStart: (id: string) => void }) {
  const [text, setText] = useState("");
  const [found, setFound] = useState<{ id: string; title?: string }[]>([]);
  useEffect(() => {
    const words = text.trim();
    if (!words) return setFound([]);
    let live = true;
    const wait = setTimeout(() => void api.findSources(workspaceId, words).then((items) => live && setFound(items)).catch(() => live && setFound([])), 200);
    return () => {
      live = false;
      clearTimeout(wait);
    };
  }, [text, workspaceId]);
  return (
    <div className="kx-dm kx-dm-start">
      <div className="kx-empty-state">
        <span className="kx-empty-state-icon" aria-hidden="true">
          <Icon name="citationMap" size={22} />
        </span>
        <h2>Discovery map</h2>
        <p>Start from a source in your library to see what it cites and what cites it. You can also select sources and choose Show on Discovery Map.</p>
        <label className="kx-dm-choice kx-dm-find">
          <span>Find a source</span>
          <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Title, author or words" />
        </label>
        {found.length > 0 && (
          <ul className="kx-dm-found" aria-label="Sources found">
            {found.map((s) => (
              <li key={s.id}>
                <button type="button" onClick={() => onStart(s.id)}>
                  {s.title || "Untitled"}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

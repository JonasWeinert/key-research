import { access, mkdir, open, readFile, realpath, rename } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { RustHost, type HostRequest, type InvokeOptions } from './rust-bridge'

export interface WorkspaceInfo {
  id: string
  name: string
  root: string
  icon?: string
  color?: string
}
/** A library the app keeps for itself (the browser's temporary PDFs): never listed,
 * searched or switched to, reached only by its id. */
type HiddenWorkspace = WorkspaceInfo & { env?: Record<string, string> }
export interface RegistryOptions {
  registryDir: string
  defaultWorkspaceParent: string
  hostExecutable: string
  pdfiumPath?: string
  /** Sent to every host when it starts (see RustHost's prelude). */
  prelude?: () => HostRequest[]
  /** An event a workspace's host sent unasked. */
  onHostEvent?: (workspaceId: string, name: string, result: unknown) => void
  /** A workspace's host stopped (closed, retired while idle, or exited): what it held on the
   *  scheduler's ledger goes back (main/scheduler-bridge.ts). */
  onHostClosed?: (workspaceId: string) => void
  /** Whether a window shows the workspace: its host then stays while anything at all asks it. */
  shown?: (workspaceId: string) => boolean
}
/** A host retires after this long without a call made for a person (a window's, an action's). */
export const IDLE_RETIRE_MS = 60_000
/** The scheduler's own traffic with a host (the kernel's permits and yields, its probes): not a
 *  use of the workspace, so it never keeps a host up. */
const NOT_USE = new Set(['scheduler_remote', 'host_priority_table', 'host_can_suspend'])
/** How often idle hosts are looked for. */
const RETIRE_CHECK_MS = 15_000
type SearchPage = {
  hits: Record<string, unknown>[]
  nextCursor: string | null
  capped: boolean
}
const LIST_COMMANDS = new Set([
  'semantic_library',
  'workspace_projects',
  'workspace_records',
  'workspace_linked_folders',
  'library_removed_documents',
])
/** Whether a host may retire now (its calls answered and `host_can_suspend` agreeing are
 *  checked beside this): a minute after the last call made for a person. A workspace a window
 *  shows also waits a minute after any call. One no window shows does not wait for background
 *  work: a scheduled sync (Zotero's) starts its host, the host goes once the sync and the
 *  indexing it brought are done, and the sync's next run, at its resting pace (five minutes,
 *  org.key.zotero main/sync.ts), starts it again, so it never stays up between runs. Jobs that run in every running workspace (a library
 *  change elsewhere asks for some every second or so) do not keep it up either. */
export function retirable(now: number, used: number, touched: number, shown: boolean): boolean {
  if (now - used < IDLE_RETIRE_MS) return false
  return !shown || now - touched >= IDLE_RETIRE_MS
}
/** Registry JSON locates workspaces; canonical identity and all content stay in each SQLite DB. */
export class Registry {
  private entries: WorkspaceInfo[] = []
  private hidden = new Map<string, HiddenWorkspace>()
  private hosts = new Map<string, RustHost>()
  /** The last call made for a person (not marked `$background`). */
  private lastUsed = new Map<string, number>()
  /** The last call of any kind, background work's too. */
  private lastTouched = new Map<string, number>()
  private retiring = false
  private idleTimer: ReturnType<typeof setInterval>
  private ready: Promise<void>
  private mutations: Promise<unknown> = Promise.resolve()
  private closed = false
  constructor(private readonly options: RegistryOptions) {
    this.ready = this.load()
    this.idleTimer = setInterval(() => {
      void this.retireIdle()
    }, RETIRE_CHECK_MS)
    this.idleTimer.unref()
  }
  private async load(): Promise<void> {
    await mkdir(this.options.registryDir, { recursive: true })
    try {
      const data = JSON.parse(
        await readFile(join(this.options.registryDir, 'workspaces.json'), 'utf8'),
      ) as { version: number; workspaces: WorkspaceInfo[] }
      if (
        data.version !== 1 ||
        !Array.isArray(data.workspaces) ||
        data.workspaces.length > 128 ||
        data.workspaces.some(
          (w) =>
            !w ||
            typeof w.id !== 'string' ||
            typeof w.root !== 'string' ||
            typeof w.name !== 'string' ||
            resolve(w.root) !== w.root,
        )
      )
        throw new Error('Invalid workspace registry')
      if (
        new Set(data.workspaces.map((w) => w.id)).size !== data.workspaces.length ||
        new Set(data.workspaces.map((w) => w.root)).size !== data.workspaces.length
      )
        throw new Error('Duplicate workspace registry entries')
      this.entries = data.workspaces
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }
  private async persist(): Promise<void> {
    const temp = join(this.options.registryDir, `workspaces.${process.pid}.tmp`)
    const file = await open(temp, 'w', 0o600)
    try {
      await file.writeFile(JSON.stringify({ version: 1, workspaces: this.entries }, null, 2))
      await file.sync()
    } finally {
      await file.close()
    }
    await rename(temp, join(this.options.registryDir, 'workspaces.json'))
    const directory = await open(this.options.registryDir, 'r')
    try {
      await directory.sync()
    } finally {
      await directory.close()
    }
  }
  async list(): Promise<WorkspaceInfo[]> {
    await this.ready
    if (!this.entries.length)
      await this.add(join(this.options.defaultWorkspaceParent, 'Personal'), 'Personal')
    return this.entries.map((w) => ({ ...w }))
  }
  /** The registered workspaces, without creating the default one when there are none. */
  async known(): Promise<WorkspaceInfo[]> {
    await this.ready
    return this.entries.map((w) => ({ ...w }))
  }
  /** Whether a workspace's host is running now (asking it never starts one). */
  /** Workspaces whose host is running now. */
  running(): string[] {
    return [...this.hosts.entries()].filter(([, host]) => host.isRunning()).map(([id]) => id)
  }
  isRunning(id: string): boolean {
    return !!this.hosts.get(id)?.isRunning()
  }
  /** Runs `change` on a registered entry, in turn with other registry changes, and saves. */
  private mutate<T>(id: string, change: (workspace: WorkspaceInfo) => Promise<T>): Promise<T> {
    const action = async () => {
      await this.ready
      const workspace = this.entries.find((w) => w.id === id)
      if (!workspace) throw Error('This workspace is no longer in the list')
      const result = await change(workspace)
      await this.persist()
      return result
    }
    const result = this.mutations.then(action, action)
    this.mutations = result.catch(() => undefined)
    return result
  }
  /** Renames a workspace: its display name only, the folder stays as it is. */
  rename(id: string, name: string): Promise<WorkspaceInfo> {
    return this.mutate(id, async (workspace) => {
      if (!name.trim() || name.length > 256) throw Error('Enter a workspace name')
      const updated = await this.host(workspace).invoke<WorkspaceInfo>('workspace_rename', { name: name.trim() })
      workspace.name = updated.name
      return { ...workspace }
    })
  }
  /** Takes a workspace off the list. Its folder and everything in it stay on disk. */
  forget(id: string): Promise<void> {
    const action = async () => {
      await this.ready
      const index = this.entries.findIndex((w) => w.id === id)
      if (index < 0) throw Error('This workspace is no longer in the list')
      const [removed] = this.entries.splice(index, 1)
      try {
        await this.persist()
      } catch (error) {
        this.entries.splice(index, 0, removed)
        throw error
      }
      this.retire(id)
      this.lastUsed.delete(id)
    }
    const result = this.mutations.then(action, action)
    this.mutations = result.catch(() => undefined)
    return result
  }
  /** Points a workspace at the folder it now lives in (found again, or moved there by
   * `move`). The folder must hold this very workspace. */
  relocate(id: string, root: string, move?: (from: string, to: string) => Promise<void>): Promise<WorkspaceInfo> {
    return this.mutate(id, async (workspace) => {
      const target = resolve(root)
      if (!move) await access(join(target, '.key')).catch(() => { throw Error('This folder is not a Key workspace') })
      if (this.entries.some((w) => w !== workspace && w.root === target)) throw Error('Another workspace already uses this folder')
      this.retire(id)
      if (move) await move(workspace.root, target)
      const canonical = await realpath(target)
      const probe = new RustHost({ executable: this.options.hostExecutable, libraryRoot: join(canonical, '.key'), pdfiumPath: this.options.pdfiumPath })
      try {
        const info = await probe.invoke<WorkspaceInfo | null>('workspace_info', {})
        if (info?.id !== id) throw Error('This folder holds a different workspace')
      } finally {
        probe.close()
      }
      workspace.root = canonical
      return { ...workspace }
    })
  }
  async setAppearance(
    id: string,
    icon: string,
    color: string,
  ): Promise<WorkspaceInfo> {
    const action = async () => {
      await this.ready;
      const workspace = this.entries.find((w) => w.id === id);
      if (!workspace) throw Error("Choose a workspace");
      const updated = await this.host(workspace).invoke<WorkspaceInfo>(
        "workspace_set_appearance",
        { icon, color },
      );
      // The SQLite identity is authoritative; registry keeps a lightweight display cache.
      Object.assign(workspace, { icon: updated.icon, color: updated.color });
      await this.persist();
      return { ...workspace };
    };
    const result = this.mutations.then(action, action);
    this.mutations = result.catch(() => undefined);
    return result;
  }
  async add(root: string, name: string): Promise<WorkspaceInfo> {
    const action = async (): Promise<WorkspaceInfo> => {
      await this.ready
      if (this.closed) throw new Error('Workspace registry is closed')
      if (!name.trim() || name.length > 256) throw new Error('Enter a workspace name')
      await mkdir(resolve(root), { recursive: true })
      const canonical = await realpath(resolve(root))
      const known = this.entries.find((w) => w.root === canonical)
      if (known) return { ...known }
      if (this.entries.length >= 128)
        throw new Error('Workspace registry supports at most 128 folders')
      let hostId = ''
      const host = new RustHost({
        executable: this.options.hostExecutable,
        libraryRoot: join(canonical, '.key'),
        pdfiumPath: this.options.pdfiumPath,
        // Kept as the workspace's host: its events (sources changed) must reach the views.
        onEvent: (name, result) => void (hostId && this.options.onHostEvent?.(hostId, name, result)),
        onExit: () => void (hostId && this.options.onHostClosed?.(hostId)),
      })
      try {
        const info = await host.invoke<WorkspaceInfo>('workspace_initialize', {
          name: name.trim(),
          workspaceRoot: canonical,
        })
        hostId = info.id
        if (this.closed) throw new Error('Workspace registry is closed')
        if (this.entries.some((w) => w.id === info.id))
          throw new Error(
            'This copied workspace has the same identity as an existing workspace; open the original',
          )
        // Running from its prelude on: a job its plugins ask for now runs in it too.
        this.hosts.set(info.id, host)
        this.adoptPrelude(host)
        // Resolve against the opened path rather than trusting a stale root stored in a moved database.
        const entry = { ...info, root: canonical }
        this.entries.push(entry)
        try {
          await this.persist()
        } catch (error) {
          this.entries.pop()
          throw error
        }
        this.lastUsed.set(entry.id, Date.now())
        return { ...entry }
      } catch (error) {
        if (hostId && this.hosts.get(hostId) === host) this.hosts.delete(hostId)
        host.close()
        throw error
      }
    }
    const result = this.mutations.then(action, action)
    this.mutations = result.catch(() => undefined)
    return result
  }
  /** Opens (creating it on first use) a library that stays out of the registry's list. */
  async addHidden(root: string, name: string, env?: Record<string, string>): Promise<WorkspaceInfo> {
    await this.ready
    if (this.closed) throw new Error('Workspace registry is closed')
    await mkdir(resolve(root), { recursive: true })
    const canonical = await realpath(resolve(root))
    const known = [...this.hidden.values()].find((w) => w.root === canonical)
    if (known) return { id: known.id, name: known.name, root: known.root }
    let hostId = ''
    const host = new RustHost({
      executable: this.options.hostExecutable,
      libraryRoot: join(canonical, '.key'),
      pdfiumPath: this.options.pdfiumPath,
      env,
      // The host keeps running as this workspace's: its events count too.
      onEvent: (name, result) => void (hostId && this.options.onHostEvent?.(hostId, name, result)),
      onExit: () => void (hostId && this.options.onHostClosed?.(hostId)),
    })
    try {
      const info = await host.invoke<WorkspaceInfo>('workspace_initialize', { name, workspaceRoot: canonical })
      hostId = info.id
      if (this.entries.some((w) => w.id === info.id)) throw new Error('This library is already a workspace')
      // Running from its prelude on: a job its plugins ask for now runs in it too.
      this.hosts.set(info.id, host)
      this.adoptPrelude(host)
      const entry: HiddenWorkspace = { id: info.id, name: info.name, root: canonical, env }
      this.hidden.set(entry.id, entry)
      this.lastUsed.set(entry.id, Date.now())
      return { id: entry.id, name: entry.name, root: entry.root }
    } catch (error) {
      if (hostId && this.hosts.get(hostId) === host) this.hosts.delete(hostId)
      host.close()
      throw error
    }
  }
  /** A host made for workspace_initialize: from now on (and on restarts) it gets the prelude. */
  private adoptPrelude(host: RustHost) {
    const prelude = this.options.prelude
    if (!prelude) return
    host.setPrelude(prelude)
    for (const request of prelude()) void host.invoke(request.command, request.args).catch(() => {})
  }
  /** Sends a request to every host that is running now, without starting any. */
  async broadcast<T = unknown>(command: string, args: Record<string, unknown>): Promise<{ workspaceId: string; result?: T }[]> {
    const running = [...this.hosts.entries()].filter(([, host]) => host.isRunning())
    return Promise.all(
      running.map(([workspaceId, host]) =>
        host.invoke<T>(command, { ...args, $background: true }).then(
          (result) => ({ workspaceId, result }),
          () => ({ workspaceId }),
        ),
      ),
    )
  }
  isHidden(id: string | undefined): boolean {
    return !!id && this.hidden.has(id)
  }
  private host(workspace: WorkspaceInfo, background = false, command = ''): RustHost {
    if (this.closed) throw new Error('Workspace registry is closed')
    const now = Date.now()
    const running = NOT_USE.has(command) ? this.hosts.get(workspace.id) : undefined
    if (running) return running
    if (!background) this.lastUsed.set(workspace.id, Math.max(this.lastUsed.get(workspace.id) ?? 0, now))
    this.lastTouched.set(workspace.id, Math.max(this.lastTouched.get(workspace.id) ?? 0, now))
    let host = this.hosts.get(workspace.id)
    if (!host) {
      host = new RustHost({
        executable: this.options.hostExecutable,
        libraryRoot: join(workspace.root, '.key'),
        pdfiumPath: this.options.pdfiumPath,
        env: (workspace as HiddenWorkspace).env,
        prelude: this.options.prelude,
        onEvent: (name, result) => this.options.onHostEvent?.(workspace.id, name, result),
        // A host that exits on its own is started again on the next call; its slots go now.
        onExit: () => this.options.onHostClosed?.(workspace.id),
      })
      this.hosts.set(workspace.id, host)
    }
    return host
  }
  private scopedArgs(workspace: WorkspaceInfo, args: Record<string, unknown>) {
    if (!Array.isArray(args.documentKeys)) return args
    const hashes = args.documentKeys
      .filter((key): key is string => typeof key === 'string' && key.startsWith(workspace.id + ':'))
      .map((key) => key.slice(workspace.id.length + 1))
    return {
      ...args,
      documentHashes: hashes,
      filter: {
        ...(typeof args.filter === 'object' && args.filter !== null ? args.filter : {}),
        documentHashes: hashes,
      },
    }
  }
  async invoke<T = any>(
    command: string,
    args: Record<string, unknown> = {},
    workspaceId?: string,
    options: InvokeOptions = {},
  ): Promise<T> {
    const entries = await this.list()
    const clean = { ...args }
    if (
      clean.projectId &&
      ['global_search', 'global_search_page', 'semantic_library', 'semantic_library_page'].includes(
        command,
      )
    ) {
      clean.filter = {
        ...(typeof clean.filter === 'object' && clean.filter !== null ? clean.filter : {}),
        projectId: clean.projectId,
      }
    }
    // Reserved transport keys are removed from command arguments and never JSON-encode PDF bytes.
    const binary = clean.__binary as Uint8Array | undefined
    const headers = clean.__headers as Record<string, string> | undefined
    delete clean.__binary
    delete clean.__headers
    const transport = {
      ...options,
      binary: options.binary ?? binary,
      headers: options.headers ?? headers,
    }
    if (workspaceId && workspaceId !== 'all') {
      const workspace = entries.find((w) => w.id === workspaceId) ?? this.hidden.get(workspaceId)
      if (!workspace) throw new Error('Workspace is not registered')
      const value = await this.host(workspace, clean.$background === true, command).invoke(
        command,
        this.scopedArgs(workspace, clean),
        transport,
      )
      return this.annotate(command, value, workspace) as T
    }
    if (entries.length === 1)
      return this.annotate(
        command,
        await this.host(entries[0], clean.$background === true, command).invoke(command, this.scopedArgs(entries[0], clean), transport),
        entries[0],
      ) as T
    if (command === 'workspace_entries') return (await this.entriesAll(entries, clean)) as T
    if (command === 'semantic_library_page') return (await this.sourcesAll(entries, clean)) as T
    if (command === 'global_search_page') return (await this.searchAll(entries, clean)) as T
    if (LIST_COMMANDS.has(command)) {
      const results: unknown[] = []
      for (const workspace of entries) {
        const value = await this.host(workspace).invoke(command, clean, transport)
        if (!Array.isArray(value)) throw new Error(`Unexpected ${command} result`)
        results.push(
          ...value.map((row) => ({
            ...row,
            workspaceId: workspace.id,
            workspaceName: workspace.name,
          })),
        )
      }
      return results as T
    }
    throw new Error('Select a workspace for this operation')
  }
  private async entriesAll(entries: WorkspaceInfo[], args: Record<string, unknown>) {
    const limit = Math.max(1, Math.min(100, Number(args.limit) || 50))
    const offset = Math.max(0, Math.trunc(Number(args.offset) || 0))
    let total = 0
    const rows: unknown[] = []
    for (const workspace of entries) {
      const remaining = limit - rows.length
      const page = await this.host(workspace).invoke<any>('workspace_entries', {
        ...args,
        offset: Math.max(0, offset - total),
        limit: Math.max(1, remaining),
      })
      if (remaining > 0)
        rows.push(
          ...page.entries.map((r: object) => ({
            ...r,
            workspaceId: workspace.id,
            workspaceName: workspace.name,
          })),
        )
      total += page.total
    }
    const next = offset + rows.length
    return { entries: rows, total, nextOffset: next < total ? next : null }
  }
  private annotate(command: string, value: any, workspace: WorkspaceInfo): any {
    if (command === 'semantic_library_page' && Array.isArray(value?.documents))
      return {
        ...value,
        documents: value.documents.map((row: object) => ({
          ...row,
          workspaceId: workspace.id,
          workspaceName: workspace.name,
        })),
      }
    if (LIST_COMMANDS.has(command) && Array.isArray(value))
      return value.map((row) => ({
        ...row,
        workspaceId: workspace.id,
        workspaceName: workspace.name,
      }))
    if (command === 'global_search_page' && value?.nextCursor)
      this.lastUsed.set(workspace.id, Date.now() + 4 * 60_000)
    if (command === 'global_search_page' && value?.hits)
      return {
        ...value,
        hits: value.hits.map((hit: object, index: number) => ({
          ...hit,
          workspaceId: workspace.id,
          workspaceName: workspace.name,
          workspaceRank: index + 1,
        })),
      }
    return value
  }
  private async sourcesAll(
    entries: WorkspaceInfo[],
    args: Record<string, unknown>,
  ): Promise<{
    documents: unknown[]
    total: number
    nextOffset: number | null
    counts: Record<string, number>
  }> {
    const limit = Math.max(1, Math.min(500, Number(args.limit) || 100))
    const offset = Math.max(0, Math.trunc(Number(args.offset) || 0))
    const documents: unknown[] = []
    const counts: Record<string, number> = {
      all: 0,
      removed: 0,
      searchable: 0,
      processing: 0,
      attention: 0,
    }
    let total = 0
    for (const workspace of entries) {
      const localOffset = Math.max(0, offset - total)
      const available = limit - documents.length
      const page = await this.host(workspace).invoke<{
        documents: object[]
        total: number
        counts?: Record<string, number>
      }>('semantic_library_page', {
        ...this.scopedArgs(workspace, args),
        offset: localOffset,
        limit: Math.max(1, available),
      })
      if (available > 0)
        documents.push(
          ...page.documents.map((row) => ({
            ...row,
            workspaceId: workspace.id,
            workspaceName: workspace.name,
          })),
        )
      total += page.total
      for (const key of Object.keys(counts)) counts[key] += page.counts?.[key] ?? 0
    }
    const next = offset + documents.length
    return { documents, total, counts, nextOffset: next < total ? next : null }
  }
  private async searchAll(
    entries: WorkspaceInfo[],
    args: Record<string, unknown>,
  ): Promise<SearchPage> {
    let cursors: Record<string, string | null> | undefined
    if (args.cursor) {
      try {
        const decoded = JSON.parse(Buffer.from(String(args.cursor), 'base64url').toString())
        if (
          decoded.version !== 1 ||
          typeof decoded.cursors !== 'object' ||
          decoded.cursors === null
        )
          throw new Error()
        cursors = decoded.cursors
        if (
          Object.entries(cursors!).some(
            ([id, value]) =>
              !entries.some((w) => w.id === id) || (value !== null && typeof value !== 'string'),
          )
        )
          throw new Error()
      } catch {
        throw new Error('Search context expired; search again')
      }
    }
    const next: Record<string, string | null> = {}
    const hits: Record<string, unknown>[] = []
    let capped = false
    // Preserve per-workspace rank; local relevance scores are not globally comparable.
    for (const workspace of entries) {
      if (cursors && !cursors[workspace.id]) {
        next[workspace.id] = null
        continue
      }
      const page = await this.host(workspace).invoke<SearchPage>('global_search_page', {
        ...args,
        cursor: cursors?.[workspace.id] ?? null,
      })
      hits.push(
        ...page.hits.map((hit, index) => ({
          ...hit,
          workspaceId: workspace.id,
          workspaceName: workspace.name,
          workspaceRank: index + 1,
        })),
      )
      if (page.nextCursor) this.lastUsed.set(workspace.id, Date.now() + 4 * 60_000)
      next[workspace.id] = page.nextCursor
      capped ||= page.capped
    }
    return {
      hits,
      capped,
      nextCursor: Object.values(next).some(Boolean)
        ? Buffer.from(JSON.stringify({ version: 1, cursors: next })).toString('base64url')
        : null,
    }
  }
  private async retireIdle(): Promise<void> {
    if (this.closed || this.retiring) return
    this.retiring = true
    try {
      for (const [id, host] of this.hosts) {
        const used = this.lastUsed.get(id) ?? 0
        const touched = this.lastTouched.get(id) ?? 0
        const shown = this.options.shown?.(id) ?? false
        if (!retirable(Date.now(), used, touched, shown) || !host.isIdle()) continue
        try {
          const safe = await host.invoke<boolean>('host_can_suspend', {}, { timeoutMs: 5000 })
          const unchanged = this.lastUsed.get(id) === used && (!shown || this.lastTouched.get(id) === touched)
          if (safe && !this.closed && unchanged && host.isIdle()) {
            this.retire(id)
            this.lastUsed.delete(id)
            this.lastTouched.delete(id)
          }
        } catch {
          /* An old or busy backend remains alive; never interrupt work to save memory. */
        }
      }
    } finally {
      this.retiring = false
    }
  }
  close(): void {
    clearInterval(this.idleTimer)
    this.closed = true
    for (const id of [...this.hosts.keys()]) this.retire(id)
  }
  /** Stops a workspace's host and says so. */
  private retire(id: string): void {
    const host = this.hosts.get(id)
    if (!host) return
    host.close()
    this.hosts.delete(id)
    this.options.onHostClosed?.(id)
  }
}

/** What `library.find` answers in one workspace (key-store find.rs's `store_find`). */
export interface WorkspaceFind {
  titles: Record<string, unknown>[];
  text: Record<string, unknown>[];
  meaning: Record<string, unknown>[];
  pending?: boolean;
  semantic?: boolean;
  counts?: Record<string, number>;
  all?: number;
}
/** How one workspace's part of a search across all of them went. */
export interface FindAllWorkspace {
  workspaceId: string;
  workspaceName: string;
  ok: boolean;
  /** It took longer than the search waits; its results are left out. */
  timedOut?: boolean;
  error?: string;
  all: number;
}
/** `library.find.all`: every workspace's results in one answer, each hit tagged with its workspace. */
export interface FindAllResult {
  titles: Record<string, unknown>[];
  text: Record<string, unknown>[];
  meaning: Record<string, unknown>[];
  pending: boolean;
  semantic: boolean;
  counts: Record<string, number>;
  all: number;
  workspaces: FindAllWorkspace[];
}
/** How long the search waits for one workspace before leaving it out. */
export const FIND_ALL_TIMEOUT_MS = 8_000;
/** How many workspaces are asked at once (each may start its host). */
export const FIND_ALL_PARALLEL = 4;
const FIND_GROUPS = ["titles", "text", "meaning"] as const;

/** S8: one search in every workspace (`library.find.all`), copying `sourcesAll`'s fan-out. Each
 *  workspace runs its own search (`find`, the per-workspace `library.find`), several at a time;
 *  one that fails or takes longer than `timeoutMs` is left out and reported, never waited on.
 *  Relevance scores are local to each workspace (as `searchAll` notes), so every workspace keeps
 *  its own order and the sections interleave them by rank: each workspace's first hit, then each
 *  one's second, in workspace order with `first` (the asking window's) leading. Each section
 *  keeps at most `limit` hits. */
export async function findAll(
  workspaces: Pick<WorkspaceInfo, "id" | "name">[],
  find: (workspaceId: string, signal: AbortSignal) => Promise<WorkspaceFind>,
  options: { first?: string | null; limit?: number | null; timeoutMs?: number; parallel?: number } = {},
): Promise<FindAllResult> {
  const limit = Math.max(1, Math.min(200, Math.trunc(Number(options.limit) || 40)));
  const timeoutMs = Math.max(1, options.timeoutMs ?? FIND_ALL_TIMEOUT_MS);
  const ordered = [...workspaces.filter((w) => w.id === options.first), ...workspaces.filter((w) => w.id !== options.first)];
  const answers: (WorkspaceFind | undefined)[] = new Array(ordered.length);
  const report: FindAllWorkspace[] = ordered.map((w) => ({ workspaceId: w.id, workspaceName: w.name, ok: false, all: 0 }));
  const one = async (index: number) => {
    const workspace = ordered[index];
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<"late">((resolve) => (timer = setTimeout(() => resolve("late"), timeoutMs)));
    try {
      const answer = await Promise.race([find(workspace.id, stop.signal), late]);
      if (answer === "late") {
        stop.abort();
        report[index] = { ...report[index], timedOut: true };
        return;
      }
      answers[index] = answer;
      report[index] = { ...report[index], ok: true, all: Number(answer?.all) || 0 };
    } catch (error) {
      report[index] = { ...report[index], error: error instanceof Error ? error.message : String(error) };
    } finally {
      clearTimeout(timer);
    }
  };
  let next = 0;
  const lanes = Array.from({ length: Math.min(ordered.length, Math.max(1, options.parallel ?? FIND_ALL_PARALLEL)) }, async () => {
    while (next < ordered.length) await one(next++);
  });
  await Promise.all(lanes);
  const result: FindAllResult = { titles: [], text: [], meaning: [], pending: false, semantic: false, counts: {}, all: 0, workspaces: report };
  for (const group of FIND_GROUPS) {
    const lists = ordered.map((w, i) =>
      (Array.isArray(answers[i]?.[group]) ? answers[i]![group] : []).map((hit, rank) => ({ ...hit, workspaceId: w.id, workspaceName: w.name, workspaceRank: rank + 1 })),
    );
    const longest = Math.max(0, ...lists.map((l) => l.length));
    for (let rank = 0; rank < longest && result[group].length < limit; rank++)
      for (const list of lists) if (rank < list.length && result[group].length < limit) result[group].push(list[rank]);
  }
  for (const answer of answers) {
    if (!answer) continue;
    result.pending ||= !!answer.pending;
    result.semantic ||= !!answer.semantic;
    result.all += Number(answer.all) || 0;
    for (const [kind, count] of Object.entries(answer.counts ?? {})) result.counts[kind] = (result.counts[kind] ?? 0) + (Number(count) || 0);
  }
  return result;
}

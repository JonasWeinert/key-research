// Linked web projects: a project that lives on a website (an Overleaf project) kept as an item
// of the workspace. The sidebar's Workspace section lists them (the `org.key.web.links` seam,
// api.ts); one opens as a browser tab that is that item (main: OwnedView.link), signed in with
// Key's browser profile, or with the sign-in brought over from the person's own browser
// (main/browser/sign-in.ts, "Use your … sign-in"). Kept per workspace in its UI store under
// `web.links`; every change tells the workspace (`key:web-links-changed`).
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";

export type WebLinkService = "overleaf";
export interface WebLink {
  id: string;
  service: WebLinkService;
  url: string;
  title: string;
  addedAt: number;
}

const KEY = "web.links";
const changed = () => window.dispatchEvent(new Event("key:web-links-changed"));

/** Overleaf's projects: `/project/<id>`, read-only `/read/<token>` and edit `/<digits><token>`
 *  share links, on overleaf.com. Answers the address to open, or why it isn't one. */
export function parseOverleafLink(input: string): { url: string } | { problem: string } {
  const text = input.trim();
  if (!text) return { problem: "Paste the project’s address from Overleaf." };
  // A bare project id (24 hex digits), as Overleaf's own menus show it.
  if (/^[0-9a-f]{24}$/i.test(text)) return { url: `https://www.overleaf.com/project/${text.toLowerCase()}` };
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
  } catch {
    return { problem: "That isn’t a web address." };
  }
  if (!/^https?:$/.test(u.protocol) || !/(^|\.)overleaf\.com$/i.test(u.hostname)) return { problem: "That isn’t an Overleaf address (overleaf.com/project/…)." };
  const project = u.pathname.match(/^\/project\/([0-9a-f]{24})(?:\/|$)/i);
  if (project) return { url: `https://www.overleaf.com/project/${project[1].toLowerCase()}` };
  if (/^\/(read\/[a-z0-9]+|[0-9]+[a-z0-9]+)\/?$/i.test(u.pathname)) return { url: `https://www.overleaf.com${u.pathname.replace(/\/$/, "")}` };
  return { problem: "Open the project in Overleaf and copy its address (overleaf.com/project/…)." };
}

const valid = (x: unknown): x is WebLink => {
  const l = x as WebLink;
  return !!l && typeof l.id === "string" && l.service === "overleaf" && typeof l.url === "string" && typeof l.title === "string";
};
async function read(workspaceId: string): Promise<WebLink[]> {
  const value = await libraryAction("workspace.uiState.get", { key: KEY, workspaceId }).catch(() => null);
  return Array.isArray(value) ? value.filter(valid) : [];
}
async function write(workspaceId: string, links: WebLink[]) {
  await libraryAction("workspace.uiState.set", { key: KEY, value: links, workspaceId });
  changed();
}

export const webLinks = {
  list: read,
  async add(workspaceId: string, link: { service: WebLinkService; url: string; title: string }): Promise<WebLink> {
    const links = await read(workspaceId);
    // The same project twice is the one already there.
    const known = links.find((l) => l.url === link.url);
    if (known) return known;
    const made: WebLink = { id: crypto.randomUUID(), service: link.service, url: link.url, title: link.title.trim().slice(0, 200) || "Overleaf project", addedAt: Date.now() };
    await write(workspaceId, [...links, made]);
    return made;
  },
  async rename(workspaceId: string, id: string, title: string) {
    const links = await read(workspaceId);
    await write(workspaceId, links.map((l) => (l.id === id ? { ...l, title: title.trim().slice(0, 200) || l.title } : l)));
  },
  /** Takes links out of the workspace; answers how to put them back. */
  async remove(workspaceId: string, ids: string[]) {
    const links = await read(workspaceId);
    const gone = links.filter((l) => ids.includes(l.id));
    await write(workspaceId, links.filter((l) => !ids.includes(l.id)));
    return async () => {
      const now = await read(workspaceId);
      await write(workspaceId, [...now, ...gone.filter((g) => !now.some((l) => l.id === g.id))]);
    };
  },
  /** Opens the project's tab (or brings it forward), beside the focused view when asked. */
  async open(workspaceId: string, link: WebLink, how: { beside?: boolean; fromViewId?: string } = {}) {
    await shellUi.openUrl({ url: link.url, link: { workspaceId, recordId: link.id, title: link.title }, ...(how.beside ? { placement: "split", fromViewId: how.fromViewId } : {}) });
  },
  openInBrowser: (link: WebLink) => shellUi.openUrl({ url: link.url, external: true }),
};

// Agent answers as Markdown: headings, lists and task lists, quotes, tables, code blocks with
// syntax colours and a copy button, and links. Parsed with the Lezer Markdown parser Key's
// editors already ship (GFM), drawn as React elements: no HTML from the agent reaches the DOM.
// Links open through `LinkContext`: key:// links as Key tabs, web links in the browser.
import { createContext, Fragment, memo, useContext, useEffect, useState, type ReactNode } from "react";
import type { SyntaxNode, Tree } from "@lezer/common";
import { highlightTree, classHighlighter } from "@lezer/highlight";
import { markdownLanguage } from "@codemirror/lang-markdown";
import { javascriptLanguage, typescriptLanguage, jsxLanguage, tsxLanguage } from "@codemirror/lang-javascript";
import { pythonLanguage } from "@codemirror/lang-python";
import { jsonLanguage } from "@codemirror/lang-json";
import { cssLanguage } from "@codemirror/lang-css";
import { htmlLanguage } from "@codemirror/lang-html";
import { xmlLanguage } from "@codemirror/lang-xml";
import { yamlLanguage } from "@codemirror/lang-yaml";
import { StandardSQL } from "@codemirror/lang-sql";
import { StreamLanguage, type StreamParser } from "@codemirror/language";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { stex } from "@codemirror/legacy-modes/mode/stex";
import { r } from "@codemirror/legacy-modes/mode/r";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { ActionMark } from "../../../apps/key-office/apps/key/src/renderer/motion";

export type LinkOpener = (href: string) => void;
export const LinkContext = createContext<LinkOpener>(() => {});

/** How key:// links read as citation chips: the footnote number a source has in this thread
 *  (the work pane and the margins use the same numbers), its kind for the badge, and hover. */
export type Citations = {
  numberOf: (href: string) => number | null;
  kindOf: (href: string) => string | null;
  titleOf: (href: string) => string | null;
  hovered: string | null;
  onHover: (href: string | null) => void;
};
export const CiteContext = createContext<Citations | null>(null);

/** `key://source/s3#page:4&quote=…` → { kind: "source", id: "s3", page: 4, quote }. Pages
 *  are 0-based, as Key's anchors are: page 4 is printed p. 5. */
export function keyLink(href: string): { kind: string; id: string; page: number | null; quote: string | null; base: string } | null {
  const match = /^key:\/\/([a-z]+)\/([^#?\s]+)(?:#page:(\d+))?(?:&quote=([^&\s]*))?/.exec(href);
  if (!match) return null;
  let id = match[2];
  try { id = decodeURIComponent(match[2]); } catch { /* as written */ }
  let quote: string | null = null;
  if (match[4]) { try { quote = decodeURIComponent(match[4].replace(/\+/g, " ")); } catch { quote = match[4]; } }
  return { kind: match[1], id, page: match[3] ? Number(match[3]) : null, quote, base: `key://${match[1]}/${encodeURIComponent(id)}` };
}

/** The workspace whose sources quoted citations are checked against (null: not checked). */
export const QuoteContext = createContext<string | null>(null);
const squash = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[\u00ad]/g, "").replace(/-\s+/g, "").replace(/[“”"‘’'`]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const pageText = new Map<string, Promise<string | null>>();
/** Whether a quote is on its page (or the pages either side), as Key read the source. */
function quoteFound(workspaceId: string, id: string, page: number, quote: string): Promise<boolean | null> {
  const key = `${workspaceId}\u0000${id}\u0000${page}`;
  let text = pageText.get(key);
  if (!text) {
    text = libraryAction("library.source.text" as never, { workspaceId, id, fromPage: Math.max(1, page), toPage: page + 2 } as never).then(
      (result) => { const pages = (result as { pages?: { text?: string }[] } | null)?.pages; return pages?.length ? squash(pages.map((p) => p.text ?? "").join(" ")) : null; },
      () => null,
    );
    pageText.set(key, text);
    setTimeout(() => pageText.delete(key), 5 * 60_000);
  }
  return text.then((words) => (words === null ? null : words.includes(squash(quote))));
}
const titles = new Map<string, Promise<string | null>>();
/** A bare link's chip names its item: the title, as the library has it. */
function useLinkTitle(link: ReturnType<typeof keyLink>, wanted: boolean): string | null {
  const workspaceId = useContext(QuoteContext);
  const [title, setTitle] = useState<{ key: string; title: string | null } | null>(null);
  const key = wanted && link && workspaceId && (link.kind === "source" || link.kind === "note") ? `${workspaceId}|${link.kind}|${link.id}` : "";
  useEffect(() => {
    if (!key || !link || !workspaceId) return;
    let found = titles.get(key);
    if (!found) {
      const action = link.kind === "note" ? "note.get" : "library.source.get";
      found = libraryAction(action as never, { workspaceId, id: link.id } as never).then(
        (item) => { const t = (item as { title?: unknown } | null)?.title; return typeof t === "string" && t.trim() ? t.trim() : null; },
        () => null,
      );
      titles.set(key, found);
    }
    let live = true;
    void found.then((t) => { if (live) setTitle({ key, title: t }); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return title?.key === key ? title.title : null;
}

/** A title short enough for a chip in a sentence. */
const shortTitle = (title: string) => (title.length > 40 ? `${title.slice(0, 38).trimEnd()}…` : title);

/** A chip whose words already name its page (`[p. 3](…)`) does not repeat it. */
const samePage = (children: ReactNode, page: number) => {
  const text = (Array.isArray(children) ? children.join("") : String(children ?? "")).trim();
  const m = /^pp?\.\s*(\d+)/i.exec(text);
  return m !== null && Number(m[1]) === page + 1;
};

function useQuoteCheck(link: ReturnType<typeof keyLink>): boolean | null {
  const workspaceId = useContext(QuoteContext);
  const [found, setFound] = useState<{ key: string; found: boolean | null } | null>(null);
  const key = link?.quote && link.page !== null && link.kind === "source" && workspaceId ? `${workspaceId}|${link.id}|${link.page}|${link.quote}` : "";
  useEffect(() => {
    if (!key || !link || !workspaceId) return;
    let live = true;
    void quoteFound(workspaceId, link.id, link.page!, link.quote!).then((answer) => { if (live) setFound({ key, found: answer }); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return found?.key === key ? found.found : null;
}

type Parser = { parse(text: string): Tree };
// The legacy modes are typed against @codemirror/streamparser; the shapes are the same.
const legacy = (mode: unknown) => StreamLanguage.define(mode as StreamParser<unknown>).parser;
let shellParser: Parser | undefined;
let texParser: Parser | undefined;
let rParser: Parser | undefined;
/** The parser for a fence's language, if Key knows it. */
function parserFor(lang: string): Parser | null {
  switch (lang.toLowerCase()) {
    case "js": case "javascript": case "mjs": case "cjs": return javascriptLanguage.parser;
    case "ts": case "typescript": return typescriptLanguage.parser;
    case "jsx": return jsxLanguage.parser;
    case "tsx": return tsxLanguage.parser;
    case "py": case "python": return pythonLanguage.parser;
    case "json": case "jsonc": return jsonLanguage.parser;
    case "css": return cssLanguage.parser;
    case "html": return htmlLanguage.parser;
    case "xml": case "svg": return xmlLanguage.parser;
    case "yaml": case "yml": return yamlLanguage.parser;
    case "sql": return StandardSQL.language.parser;
    case "md": case "markdown": return markdownLanguage.parser;
    case "sh": case "bash": case "shell": case "zsh": case "console":
      return (shellParser ??= legacy(shell));
    case "tex": case "latex": case "bib": case "bibtex":
      return (texParser ??= legacy(stex));
    case "r":
      return (rParser ??= legacy(r));
    default: return null;
  }
}

/** Code as spans with `tok-*` classes (agent.css colours them from theme tokens). */
export function highlight(code: string, lang: string): ReactNode {
  const parser = parserFor(lang);
  if (!parser || code.length > 200_000) return code;
  const tree = parser.parse(code);
  const out: ReactNode[] = [];
  let at = 0;
  highlightTree(tree, classHighlighter, (from, to, classes) => {
    if (from > at) out.push(code.slice(at, from));
    out.push(<span key={from} className={classes}>{code.slice(from, to)}</span>);
    at = to;
  });
  if (at < code.length) out.push(code.slice(at));
  return out;
}

function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="kx-agent-icon is-small"
      aria-label={copied ? "Copied" : label}
      title={copied ? "Copied" : label}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        }, () => undefined);
      }}
    >
      {copied ? <ActionMark kind="copied" size={14} /> : <Icon name="copy" size={14} />}
    </button>
  );
}
export { CopyButton };

export function CodeBlock({ code, lang }: { code: string; lang: string }) {
  return (
    <div className="kx-agent-codeblock">
      <div className="kx-agent-codeblock-bar">
        <span>{lang || "text"}</span>
        <CopyButton text={code} label="Copy code" />
      </div>
      <pre><code>{highlight(code, lang)}</code></pre>
    </div>
  );
}

function Anchor({ href, children }: { href: string; children: ReactNode }) {
  const open = useContext(LinkContext);
  const cites = useContext(CiteContext);
  const safe = /^(https?:|mailto:|key:\/\/)/i.test(href);
  if (!safe) return <>{children}</>;
  const link = keyLink(href);
  const checked = useQuoteCheck(link);
  const bare = children === href || (Array.isArray(children) && children.length === 1 && children[0] === href);
  const listed = link ? cites?.titleOf(link.base) ?? null : null;
  const looked = useLinkTitle(link, bare && !listed);
  if (link) {
    // A Key item reads as a citation chip: its kind badge, its words, its footnote number.
    const n = cites?.numberOf(link.base) ?? null;
    const kind = cites?.kindOf(link.base) ?? link.kind;
    return (
      <a href={href} className={`kx-agent-cite${cites?.hovered === link.base ? " is-hovered" : ""}${checked === false ? " is-unverified" : ""}`} data-kind={kind}
        title={checked === false ? "Key could not find these words on that page: check the quote" : link.quote ? `Open in Key at page ${link.page !== null ? link.page + 1 : ""} and find “${link.quote}”` : link.page !== null ? `Open in Key at page ${link.page + 1}` : "Open in Key"}
        onPointerEnter={() => cites?.onHover(link.base)} onPointerLeave={() => cites?.onHover(null)}
        onClick={(e) => { e.preventDefault(); open(href); }}>
        <span className="kx-agent-cite-badge" aria-hidden="true">{link.kind === "note" ? <Icon name="note" size={10} /> : null}</span>
        {/* A bare link names its item, shortened; while the title loads, the page alone says it. */}
        {(!bare || listed || looked || link.page === null) && <span className="kx-agent-cite-text" title={bare ? listed ?? looked ?? undefined : undefined}>{bare ? shortTitle(listed ?? looked ?? link.kind) : children}</span>}
        {link.page !== null && !samePage(children, link.page) && <span className="kx-agent-cite-page">p.&nbsp;{link.page + 1}</span>}
        {checked === false && <span className="kx-agent-cite-warn" aria-label="Quote not found on that page"><Icon name="warning" size={10} /></span>}
        {n !== null && <sup className="kx-agent-cite-num">{n}</sup>}
      </a>
    );
  }
  return (
    <a href={href} title={href} onClick={(e) => { e.preventDefault(); open(href); }}>
      {children}
    </a>
  );
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };
const entity = (raw: string) => {
  const name = raw.slice(1, -1);
  if (name.startsWith("#x")) return String.fromCodePoint(parseInt(name.slice(2), 16) || 0xfffd);
  if (name.startsWith("#")) return String.fromCodePoint(Number(name.slice(1)) || 0xfffd);
  return ENTITIES[name] ?? raw;
};

/** Plain text, with bare key:// links made clickable and a library work named by author and
 *  year ("Lagarde 2021", "Lagarde et al. (2021)") linked to it. Not inside a link's own words. */
function plain(text: string, key: number, inLink = false): ReactNode {
  if (!text.includes("key://")) return inLink ? text : <Fragment key={key}>{authorYears(text)}</Fragment>;
  const parts = text.split(/(key:\/\/[a-z]+\/[^\s)\]>"'`]+)/);
  return <Fragment key={key}>{parts.map((part, i) => (i % 2 ? <Anchor key={i} href={part}>{part}</Anchor> : inLink ? part : <Fragment key={i}>{authorYears(part)}</Fragment>))}</Fragment>;
}

/** "Lagarde 2021", "Lagarde et al. 2021", "Lagarde et al., 2021", "Lagarde et al. (2021)",
 *  "Lagarde and Smith (2021)", "Lagarde & Smith, 2021": the first author's family name and the year. */
export const AUTHOR_YEAR = /\b(\p{Lu}[\p{L}'’-]+)(?:\s+(?:et\s+al\.?|(?:and|&)\s+\p{Lu}[\p{L}'’-]+))?,?\s+\(?((?:19|20)\d{2})[a-z]?\)?/gu;
/** Capitalised words that come before a year without naming anyone. */
const NOT_NAMES = new Set(["In", "On", "At", "By", "Since", "From", "Until", "Before", "After", "During", "Of", "And", "The", "Table", "Figure", "Fig", "Page", "Year", "Summer", "Winter", "Spring", "Autumn", "Fall",
  "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December", "Jan", "Feb", "Mar", "Apr", "Jun", "Jul", "Aug", "Sep", "Sept", "Oct", "Nov", "Dec"]);

function authorYears(text: string): ReactNode[] | string {
  AUTHOR_YEAR.lastIndex = 0;
  if (!AUTHOR_YEAR.test(text)) return text;
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(AUTHOR_YEAR)) {
    if (NOT_NAMES.has(m[1])) continue;
    const start = m.index ?? 0;
    // "(Lagarde et al., 2021)": the chip takes the words, the brackets stay text.
    let words = m[0];
    if (words.endsWith(")") && !words.includes("(")) words = words.slice(0, -1);
    out.push(text.slice(at, start), <AuthorYear key={start} name={m[1]} year={Number(m[2])} words={words} after={text.slice(start + words.length, start + words.length + 240)} />);
    at = start + words.length;
  }
  out.push(text.slice(at));
  return out;
}

const works = new Map<string, Promise<Candidate[]>>();
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
type Candidate = { id: string; title: string };
/** The library works whose first author is `name` and whose year is `year`. */
function worksByAuthorYear(workspaceId: string, name: string, year: number): Promise<Candidate[]> {
  const key = `${workspaceId}\u0000${fold(name)}\u0000${year}`;
  let found = works.get(key);
  if (!found) {
    found = libraryAction("library.source.list" as never, { workspaceId, text: name, yearFrom: year, yearTo: year, limit: 10 } as never).then(
      (result) => {
        const items = ((result as { items?: unknown[] } | null)?.items ?? []) as { id?: string; title?: string; creators?: { family?: string; literal?: string }[] }[];
        return items.filter((it) => {
          const first = it.creators?.[0];
          const family = first?.family ?? first?.literal?.split(/\s+/).pop() ?? "";
          return typeof it.id === "string" && fold(family) === fold(name);
        }).map((it) => ({ id: it.id!, title: it.title ?? "" }));
      },
      () => [],
    );
    works.set(key, found);
    setTimeout(() => works.delete(key), 5 * 60_000);
  }
  return found;
}

/** Which of several works the words after a mention name by title ("Ahmed et al. 2020, "Why
 *  inequality could spread COVID-19""): the one whose title's start they contain. */
export function pickByTitle(candidates: Candidate[], after: string): string | null {
  if (candidates.length === 1) return candidates[0].id;
  const words = fold(after).replace(/[^\p{L}\p{N}]+/gu, " ");
  const named = candidates.filter((c) => {
    const start = fold(c.title).replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").slice(0, 5).join(" ");
    return start.length >= 8 && words.includes(start);
  });
  return named.length === 1 ? named[0].id : null;
}

/** An author-year mention: a citation chip when the library has exactly that work (or the title
 *  after it says which), else text. */
function AuthorYear({ name, year, words, after }: { name: string; year: number; words: string; after: string }) {
  const workspaceId = useContext(QuoteContext);
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    if (!workspaceId) return;
    let live = true;
    void worksByAuthorYear(workspaceId, name, year).then((found) => { if (live) setId(pickByTitle(found, after)); });
    return () => { live = false; };
  }, [workspaceId, name, year, after]);
  return id ? <Anchor href={`key://source/${encodeURIComponent(id)}`}>{words}</Anchor> : <>{words}</>;
}

const SKIP = new Set(["EmphasisMark", "CodeMark", "LinkMark", "HeaderMark", "QuoteMark", "ListMark", "StrikethroughMark", "TableDelimiter", "TaskMarker", "LinkTitle", "LinkLabel"]);

/** The inline content of `node` between `from` and `to`. */
function inline(text: string, node: SyntaxNode, from = node.from, to = node.to, inLink = false): ReactNode[] {
  const out: ReactNode[] = [];
  let at = from;
  // A chip that shows "p. 7" is not followed by the same "(p. 7)" again in plain text.
  let chipPage: number | null = null;
  const rest = (from: number, upTo: number) => {
    let words = text.slice(from, upTo);
    if (chipPage !== null) words = words.replace(new RegExp(`^\\s*\\(pp?\\.\\s*${chipPage}\\)`), "");
    chipPage = null;
    return words;
  };
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.to <= from || child.from >= to) continue;
    if (child.from > at) out.push(plain(rest(at, child.from), at, inLink));
    at = Math.max(at, child.to);
    if (SKIP.has(child.name)) continue;
    const k = child.from;
    switch (child.name) {
      case "Emphasis": out.push(<em key={k}>{inline(text, child, child.from, child.to, inLink)}</em>); break;
      case "StrongEmphasis": out.push(<strong key={k}>{inline(text, child, child.from, child.to, inLink)}</strong>); break;
      case "Strikethrough": out.push(<del key={k}>{inline(text, child, child.from, child.to, inLink)}</del>); break;
      case "InlineCode": {
        const raw = text.slice(child.from, child.to);
        const ticks = /^`+/.exec(raw)?.[0].length ?? 1;
        out.push(<code key={k}>{raw.slice(ticks, raw.length - ticks).trim() || raw}</code>);
        break;
      }
      case "Link": case "Image": {
        const url = child.getChild("URL");
        const marks = child.getChildren("LinkMark");
        const label = marks.length >= 2 ? inline(text, child, marks[0].to, marks[1].from, true) : [text.slice(child.from, child.to)];
        const href = url ? text.slice(url.from, url.to).replace(/^<|>$/g, "") : "";
        out.push(href ? <Anchor key={k} href={href}>{label}</Anchor> : <Fragment key={k}>{label}</Fragment>);
        const page = keyLink(href)?.page;
        chipPage = page === null || page === undefined ? null : page + 1;
        break;
      }
      case "Autolink": {
        const url = child.getChild("URL");
        const href = url ? text.slice(url.from, url.to) : "";
        out.push(<Anchor key={k} href={href}>{href}</Anchor>);
        break;
      }
      case "URL": {
        const href = text.slice(child.from, child.to);
        out.push(<Anchor key={k} href={/^www\./.test(href) ? `https://${href}` : href}>{href}</Anchor>);
        break;
      }
      case "Escape": out.push(text.slice(child.from + 1, child.to)); break;
      case "Entity": out.push(entity(text.slice(child.from, child.to))); break;
      case "HardBreak": out.push(<br key={k} />); break;
      default: out.push(plain(text.slice(child.from, child.to), k, inLink));
    }
  }
  if (at < to) out.push(plain(rest(at, to), at, inLink));
  return out;
}

/** A heading's or table cell's content, without its marks and the space around them. */
function trimmed(text: string, node: SyntaxNode): ReactNode[] {
  let from = node.from;
  let to = node.to;
  const first = node.firstChild;
  if (first?.name === "HeaderMark" && first.from === node.from) from = first.to;
  const last = node.lastChild;
  if (last?.name === "HeaderMark" && last.to === node.to && last !== first) to = last.from;
  while (from < to && /\s/.test(text[from])) from++;
  while (to > from && /\s/.test(text[to - 1])) to--;
  return inline(text, node, from, to);
}

function alignments(text: string, table: SyntaxNode): ("left" | "center" | "right" | undefined)[] {
  const row = table.getChildren("TableDelimiter").find((d) => /-/.test(text.slice(d.from, d.to)));
  if (!row) return [];
  return text.slice(row.from, row.to).replace(/^\||\|$/g, "").split("|").map((cell) => {
    const c = cell.trim();
    return c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : c.startsWith(":") ? "left" : undefined;
  });
}

function cells(text: string, row: SyntaxNode, align: ReturnType<typeof alignments>, head: boolean) {
  return row.getChildren("TableCell").map((cell, i) => {
    const Tag = head ? "th" : "td";
    return <Tag key={i} style={align[i] ? { textAlign: align[i] } : undefined}>{trimmed(text, cell)}</Tag>;
  });
}

function blocks(text: string, parent: SyntaxNode): ReactNode[] {
  const out: ReactNode[] = [];
  for (let node = parent.firstChild; node; node = node.nextSibling) {
    const k = node.from;
    const name = node.name;
    if (SKIP.has(name)) continue;
    if (name === "Paragraph") out.push(<p key={k}>{inline(text, node)}</p>);
    else if (/^(ATX|Setext)Heading(\d)$/.test(name)) {
      const level = Math.min(4, Number(name.at(-1)));
      const Tag = `h${level}` as "h1";
      out.push(<Tag key={k}>{trimmed(text, node)}</Tag>);
    } else if (name === "BulletList") out.push(<ul key={k}>{items(text, node)}</ul>);
    else if (name === "OrderedList") {
      const mark = node.firstChild?.getChild("ListMark");
      const start = mark ? parseInt(text.slice(mark.from, mark.to), 10) : 1;
      out.push(<ol key={k} start={start !== 1 ? start : undefined}>{items(text, node)}</ol>);
    } else if (name === "Blockquote") out.push(<blockquote key={k}>{blocks(text, node)}</blockquote>);
    else if (name === "FencedCode" || name === "CodeBlock") {
      const info = node.getChild("CodeInfo");
      const lang = info ? text.slice(info.from, info.to).trim().split(/\s/)[0] : "";
      const body = node.getChildren("CodeText").map((c) => text.slice(c.from, c.to)).join("");
      const code = name === "CodeBlock" ? text.slice(node.from, node.to).replace(/^ {4}/gm, "") : body;
      out.push(<CodeBlock key={k} code={code.replace(/\n$/, "")} lang={lang} />);
    } else if (name === "HorizontalRule") out.push(<hr key={k} />);
    else if (name === "Table") {
      const align = alignments(text, node);
      const header = node.getChild("TableHeader");
      out.push(
        <div key={k} className="kx-agent-table">
          <table>
            {header && <thead><tr>{cells(text, header, align, true)}</tr></thead>}
            <tbody>{node.getChildren("TableRow").map((row, i) => <tr key={i}>{cells(text, row, align, false)}</tr>)}</tbody>
          </table>
        </div>,
      );
    } else if (name === "HTMLBlock" || name === "LinkReference" || name === "ProcessingInstructionBlock" || name === "CommentBlock") {
      if (name === "HTMLBlock") out.push(<p key={k}>{text.slice(node.from, node.to)}</p>);
    } else out.push(<p key={k}>{inline(text, node)}</p>);
  }
  return out;
}

function items(text: string, list: SyntaxNode): ReactNode[] {
  return list.getChildren("ListItem").map((item) => {
    const task = item.getChild("Paragraph")?.getChild("Task") ?? item.getChild("Task");
    if (task) {
      const marker = task.getChild("TaskMarker");
      const done = marker ? /x/i.test(text.slice(marker.from, marker.to)) : false;
      return (
        <li key={item.from} className="is-task">
          <span className={`kx-agent-task${done ? " is-done" : ""}`} role="img" aria-label={done ? "Done" : "To do"}>{done && <Icon name="check" size={12} />}</span>
          <span>{inline(text, task, marker ? marker.to : task.from)}</span>
        </li>
      );
    }
    return <li key={item.from}>{blocks(text, item)}</li>;
  });
}

/** Renders Markdown text. Memoised on the text: a finished answer renders once. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const tree = markdownLanguage.parser.parse(text);
  return <>{blocks(text, tree.topNode)}</>;
});

// The message field. Return sends, Shift-Return breaks the line; it grows with its text up to
// a third of the window. `/` offers commands, `@` finds Key items to attach; files and Key
// items can be dropped on it. Under the field: what the agent sees (removable chips), the
// agent and model, the permissions, and Send or Stop.
import { memo, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Icon, type IconName } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { ACCESS_LABEL, PROVIDER_LABEL, type Access, type ProviderId, type ProviderStatus, type ThreadSummary } from "./model";
import { PickerList, type PickerValue } from "./ModelPicker";
import { modelLabel, type ListsByProvider } from "./models";
import { Popover } from "./Popover";
import type { Attachment } from "./useAgent";

/** Key's item drags (note-editor/types.ts ITEM_DRAG_TYPE): JSON `{ kind, id, title }[]`. */
export const ITEM_DRAG_TYPE = "application/x-key-items";
const MAX_FIELD = 0.34;

/** A command for `/`: Key runs `run`; a provider command (`fill`) puts `/name ` in the field, and the agent runs it when sent. */
export type SlashCommand = { name: string; description: string; run: () => void; fill?: string; hint?: string | null };
export type ContextChip = { id: string; icon: IconName; label: string; title?: string; onRemove: () => void; removeLabel?: string };
export type MentionSearch = (query: string) => Promise<Attachment[]>;

export type ComposerProps = {
  providers: ProviderStatus[] | null;
  threads: ThreadSummary[];
  picker: PickerValue;
  access: Access;
  inThread: boolean;
  running: boolean;
  disabled?: boolean;
  placeholder?: string;
  commands?: SlashCommand[];
  context?: ContextChip[];
  search?: MentionSearch;
  pathOf?: (file: File) => string | null;
  /** The agents' own model lists (agent.catalog). */
  lists?: ListsByProvider;
  /** Text to put in the field (edit and resend), with a counter so the same text can come twice. */
  draft?: { text: string; seq: number } | null;
  onSend: (text: string, attachments: Attachment[]) => void;
  onStop: () => void;
  onPick: (choice: { provider: ProviderId; model: string | null }, newThread: boolean) => void;
  onAccess: (access: Access) => void;
  onSetup: (provider: ProviderStatus) => void;
};

/** The message with its attachments, as the agent reads it. */
export function messageWithAttachments(text: string, attachments: Attachment[]): string {
  if (!attachments.length) return text;
  const lines = attachments.map((a) => (a.kind === "file" ? `- ${a.href}` : `- [${a.title.replace(/[[\]]/g, "")}](${a.href})`));
  return `${text}\n\nAttached:\n${lines.join("\n")}`;
}

/** Agent, model and permissions in one quiet menu: the composer leads with context, not settings. */
function AgentMenu(props: Pick<ComposerProps, "providers" | "threads" | "lists" | "picker" | "inThread" | "access" | "onPick" | "onAccess" | "onSetup"> & { disabled?: boolean }) {
  const { picker, access, lists } = props;
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const model = picker.provider ? modelLabel(picker.provider, picker.model, lists?.[picker.provider]) : "Choose an agent";
  const full = picker.provider ? `${PROVIDER_LABEL[picker.provider]} · ${model} · ${ACCESS_LABEL[access].title}` : "Choose an agent";
  const keys = Object.keys(ACCESS_LABEL) as Access[];
  return (
    <>
      <button ref={anchor} type="button" className="kx-agent-pill is-quiet kx-agent-menu-button kx-agent-model-button" aria-haspopup="dialog" aria-expanded={open}
        aria-label={`Agent, model and permissions: ${full}`} title={full} disabled={props.disabled} onClick={() => setOpen(!open)}>
        <Icon name={access === "full" ? "unlock" : "sparkle"} size={12} />
        <span className="kx-agent-pill-text">{model}</span>
        {access !== "ask" && <span className="kx-agent-pill-provider">· {ACCESS_LABEL[access].short}</span>}
        <Icon name="chevronDown" size={12} className="kx-agent-pill-chevron" />
      </button>
      {open && (
        <Popover anchor={anchor} onClose={() => setOpen(false)} label="Agent, model and permissions" width={340}>
          <div className="kx-agent-menu-access">
            <span className="kx-agent-caption">Permissions</span>
            <div className="kx-agent-segmented" role="radiogroup" aria-label="Permissions">
              {keys.map((key) => (
                <button key={key} type="button" role="radio" aria-checked={key === access} className={key === access ? "is-on" : ""} title={ACCESS_LABEL[key].detail}
                  onClick={() => props.onAccess(key)}>{ACCESS_LABEL[key].short}</button>
              ))}
            </div>
            <p className="kx-agent-picker-description">{ACCESS_LABEL[access].detail}</p>
          </div>
          <PickerList providers={props.providers} threads={props.threads} lists={lists} value={picker} inThread={props.inThread}
            onChoose={(choice, newThread) => { setOpen(false); anchor.current?.focus(); props.onPick(choice, newThread); }}
            onSetup={(p) => { setOpen(false); props.onSetup(p); }} />
        </Popover>
      )}
    </>
  );
}

type Suggest = { kind: "slash" | "mention"; query: string; start: number };

/** What the caret is completing: `/command` at the start, or `@query` after a space. */
function suggestAt(text: string, caret: number): Suggest | null {
  const before = text.slice(0, caret);
  const slash = /^\/([\w-]*)$/.exec(before);
  if (slash) return { kind: "slash", query: slash[1], start: 0 };
  const mention = /(^|\s)@([^\s@]{0,40})$/.exec(before);
  if (mention) return { kind: "mention", query: mention[2], start: before.length - mention[2].length - 1 };
  return null;
}

export const Composer = memo(function Composer(props: ComposerProps) {
  const { running, disabled, inThread, commands = [], context = [], search, pathOf, draft } = props;
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [suggest, setSuggest] = useState<Suggest | null>(null);
  const [found, setFound] = useState<Attachment[]>([]);
  const [active, setActive] = useState(0);
  const [dragging, setDragging] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const listId = useId();

  // Grow with the text: measure once per change, capped at a third of the window.
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "0px";
    const max = Math.max(96, Math.round(window.innerHeight * MAX_FIELD));
    el.style.height = `${Math.min(el.scrollHeight, max)}px`;
    el.style.overflowY = el.scrollHeight > max ? "auto" : "hidden";
  }, [text]);

  useEffect(() => {
    if (!draft) return;
    setText(draft.text);
    requestAnimationFrame(() => { field.current?.focus(); field.current?.setSelectionRange(draft.text.length, draft.text.length); });
  }, [draft]);

  // @-mentions search Key as the query changes (the newest query wins).
  const searchSeq = useRef(0);
  useEffect(() => {
    if (suggest?.kind !== "mention" || !search) { setFound([]); return; }
    const seq = ++searchSeq.current;
    const timer = setTimeout(() => {
      search(suggest.query).then((items) => { if (seq === searchSeq.current) { setFound(items.slice(0, 8)); setActive(0); } }, () => setFound([]));
    }, suggest.query ? 80 : 0);
    return () => clearTimeout(timer);
  }, [suggest?.kind, suggest?.query, search]);

  const slash = suggest?.kind === "slash" ? commands.filter((c) => c.name.startsWith(suggest.query.toLowerCase())) : [];
  const options = suggest?.kind === "slash" ? slash.length : suggest?.kind === "mention" ? found.length : 0;

  const update = (value: string, caret: number) => {
    setText(value);
    const next = suggestAt(value, caret);
    setSuggest(next);
    if (next?.kind !== suggest?.kind || next?.query !== suggest?.query) setActive(0);
  };
  const attach = useCallback((items: Attachment[]) => setAttachments((list) => [...list, ...items.filter((i) => !list.some((a) => a.href === i.href))]), []);
  const pickMention = (item: Attachment) => {
    if (!suggest) return;
    const caret = field.current?.selectionStart ?? text.length;
    // The item's name stays in the sentence where it was mentioned; the link goes with the message.
    const name = `@${item.title.replace(/\s+/g, " ").trim().slice(0, 80)} `;
    const rest = text.slice(caret).replace(/^\s*/, "");
    const at = suggest.start + name.length;
    setText(text.slice(0, suggest.start) + name + rest);
    attach([item]);
    setSuggest(null);
    requestAnimationFrame(() => { field.current?.focus(); field.current?.setSelectionRange(at, at); });
  };
  const runCommand = (command: SlashCommand) => {
    if (command.fill) {
      setText(command.fill);
      setSuggest(null);
      requestAnimationFrame(() => { field.current?.focus(); field.current?.setSelectionRange(command.fill!.length, command.fill!.length); });
      return;
    }
    setText("");
    setSuggest(null);
    command.run();
  };

  const send = () => {
    const message = text.trim();
    if (!message || running || disabled) return;
    props.onSend(message, attachments);
    setText("");
    setAttachments([]);
    setSuggest(null);
  };

  const drop = (data: DataTransfer) => {
    const items: Attachment[] = [];
    const raw = data.getData(ITEM_DRAG_TYPE);
    if (raw) {
      try {
        for (const item of JSON.parse(raw) as { kind: string; id: string; title?: string }[]) {
          items.push({ id: `${item.kind}:${item.id}`, kind: "item", title: item.title || item.kind, href: `key://${item.kind}/${encodeURIComponent(item.id)}`, icon: item.kind === "note" ? "note" : "doc" });
        }
      } catch { /* not Key's items */ }
    }
    for (const file of Array.from(data.files)) {
      const path = pathOf?.(file);
      if (path) items.push({ id: path, kind: "file", title: file.name, href: path, icon: "file" });
    }
    attach(items);
  };

  let popover: ReactNode = null;
  if (suggest && (options || (suggest.kind === "mention" && search))) {
    popover = (
      <Popover anchor={form} onClose={() => setSuggest(null)} label={suggest.kind === "slash" ? "Commands" : "Attach from Key"} width={360}>
        <div className="kx-agent-picker-list" role="listbox" id={listId} aria-label={suggest.kind === "slash" ? "Commands" : "Key items"}>
          {suggest.kind === "mention" && !found.length && <div className="kx-agent-picker-note">{suggest.query ? `Nothing in Key matches “${suggest.query}”` : "Type to search your sources, notes and files"}</div>}
          {suggest.kind === "slash" && slash.map((command, i) => (
            <div key={command.name} id={`${listId}-${i}`} role="option" aria-selected={i === active} className={`kx-agent-picker-option is-single${i === active ? " is-active" : ""}`}
              onPointerMove={() => setActive(i)} onPointerDown={(e) => e.preventDefault()} onClick={() => runCommand(command)}>
              <span className="kx-agent-picker-text is-row">
                <span className="kx-agent-picker-label is-mono">/{command.name}{command.hint ? ` ${command.hint}` : ""}</span>
                <span className="kx-agent-picker-description">{command.description}</span>
              </span>
            </div>
          ))}
          {suggest.kind === "mention" && found.map((item, i) => (
            <div key={item.href} id={`${listId}-${i}`} role="option" aria-selected={i === active} className={`kx-agent-picker-option is-single${i === active ? " is-active" : ""}`}
              onPointerMove={() => setActive(i)} onPointerDown={(e) => e.preventDefault()} onClick={() => pickMention(item)}>
              <span className="kx-agent-picker-check"><Icon name={(item.icon as IconName) ?? "doc"} size={14} /></span>
              <span className="kx-agent-picker-text"><span className="kx-agent-picker-label">{item.title}</span></span>
            </div>
          ))}
        </div>
      </Popover>
    );
  }

  return (
    <form
      ref={form}
      className={`kx-agent-composer${dragging ? " is-dropping" : ""}`}
      onSubmit={(e) => { e.preventDefault(); send(); }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(ITEM_DRAG_TYPE) || e.dataTransfer.types.includes("Files")) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; setDragging(true); }
      }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false); }}
      onDrop={(e) => { e.preventDefault(); setDragging(false); drop(e.dataTransfer); }}
    >
      {(context.length > 0 || attachments.length > 0) && (
        <div className="kx-agent-chips" aria-label="Context">
          {context.map((chip) => (
            <span key={chip.id} className="kx-agent-chip is-context" title={chip.title ?? chip.label}>
              <Icon name={chip.icon} size={12} />
              <span className="kx-agent-chip-text">{chip.label}</span>
              <button type="button" className="kx-agent-chip-remove" aria-label={chip.removeLabel ?? `Don’t share ${chip.label}`} onClick={chip.onRemove}><Icon name="close" size={10} /></button>
            </span>
          ))}
          {attachments.map((a) => (
            <span key={a.href} className="kx-agent-chip" title={a.href}>
              <Icon name={(a.icon as IconName) ?? "doc"} size={12} />
              <span className="kx-agent-chip-text">{a.title}</span>
              <button type="button" className="kx-agent-chip-remove" aria-label={`Remove ${a.title}`} onClick={() => setAttachments((list) => list.filter((x) => x.href !== a.href))}><Icon name="close" size={10} /></button>
            </span>
          ))}
        </div>
      )}
      <textarea
        ref={field}
        rows={1}
        value={text}
        disabled={disabled}
        aria-label="Message"
        aria-autocomplete="list"
        aria-controls={popover ? listId : undefined}
        aria-activedescendant={popover && options ? `${listId}-${active}` : undefined}
        placeholder={props.placeholder ?? (inThread ? "Reply, or @ to attach from Key" : "Ask about your sources, or @ to attach")}
        onChange={(e) => update(e.target.value, e.target.selectionStart)}
        onSelect={(e) => setSuggest(suggestAt(e.currentTarget.value, e.currentTarget.selectionStart))}
        onBlur={() => setTimeout(() => { if (document.activeElement !== field.current) setSuggest(null); }, 0)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (suggest && options) {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setActive((i) => (i + (e.key === "ArrowDown" ? 1 : options - 1)) % options); return; }
            if (e.key === "Enter" || e.key === "Tab") {
              e.preventDefault();
              if (suggest.kind === "slash") runCommand(slash[active]); else pickMention(found[active]);
              return;
            }
          }
          if (e.key === "Escape" && suggest) { e.preventDefault(); setSuggest(null); return; }
          if (e.key === "Enter" && !e.shiftKey && !e.altKey) { e.preventDefault(); send(); }
          if (e.key === "Escape" && running) { e.preventDefault(); props.onStop(); }
          if (e.key === "Backspace" && !text && attachments.length && field.current?.selectionStart === 0) setAttachments((list) => list.slice(0, -1));
        }}
      />
      <div className="kx-agent-composer-bar">
        <AgentMenu providers={props.providers} threads={props.threads} lists={props.lists} picker={props.picker} inThread={inThread} access={props.access}
          onPick={props.onPick} onAccess={props.onAccess} onSetup={props.onSetup} disabled={running} />
        <span className="kx-agent-spring" />
        {running ? (
          <button type="button" className="kx-agent-send is-stop" aria-label="Stop" title="Stop (Esc)" onClick={props.onStop}><Icon name="stopSquare" size={16} filled /></button>
        ) : (
          <button type="submit" className="kx-agent-send" aria-label="Send" title="Send (Return)" disabled={!text.trim() || disabled}><Icon name="send" size={14} /></button>
        )}
      </div>
      {popover}
    </form>
  );
});

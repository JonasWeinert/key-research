// The message field. Return sends, Shift-Return breaks the line; it grows with its text up to
// a third of the window. `/` offers commands, `@` finds Key items to attach; files and Key
// items can be dropped on it. Under the field: what the agent sees (removable chips), the
// agent and model, the permissions, and Send or Stop.
import { memo, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Icon, type IconName } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { ACCESS_LABEL, type Access, type ProviderId, type ProviderStatus, type ThreadSummary } from "./model";
import { ModelPicker, type PickerValue } from "./ModelPicker";
import type { ListsByProvider } from "./models";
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

function AccessPicker({ value, onChange, disabled }: { value: Access; onChange: (access: Access) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const [active, setActive] = useState<Access>(value);
  const keys = Object.keys(ACCESS_LABEL) as Access[];
  return (
    <>
      <button ref={anchor} type="button" className="kx-agent-pill is-quiet" aria-haspopup="dialog" aria-expanded={open}
        aria-label={`Permissions: ${ACCESS_LABEL[value].title}`} title={ACCESS_LABEL[value].detail} disabled={disabled}
        onClick={() => { setActive(value); setOpen(!open); }}>
        <Icon name={value === "full" ? "unlock" : "lock"} size={12} />
        <span className="kx-agent-pill-text">{ACCESS_LABEL[value].short}</span>
        <Icon name="chevronDown" size={12} className="kx-agent-pill-chevron" />
      </button>
      {open && (
        <Popover anchor={anchor} onClose={() => setOpen(false)} label="Permissions" width={300}>
          <div className="kx-agent-picker-list" role="listbox" aria-label="Permissions" tabIndex={0} autoFocus
            ref={(el) => el?.focus()}
            aria-activedescendant={`access-${active}`}
            onKeyDown={(e) => {
              const i = keys.indexOf(active);
              if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setActive(keys[(i + (e.key === "ArrowDown" ? 1 : keys.length - 1)) % keys.length]); }
              if (e.key === "Enter") { e.preventDefault(); setOpen(false); onChange(active); anchor.current?.focus(); }
            }}>
            {keys.map((key) => (
              <div key={key} id={`access-${key}`} role="option" aria-selected={key === value}
                className={`kx-agent-picker-option${key === active ? " is-active" : ""}`}
                onPointerMove={() => setActive(key)} onClick={() => { setOpen(false); onChange(key); anchor.current?.focus(); }}>
                <span className="kx-agent-picker-check">{key === value && <Icon name="check" size={14} />}</span>
                <span className="kx-agent-picker-text">
                  <span className="kx-agent-picker-label">{ACCESS_LABEL[key].title}</span>
                  <span className="kx-agent-picker-description">{ACCESS_LABEL[key].detail}</span>
                </span>
              </div>
            ))}
          </div>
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
    setText(text.slice(0, suggest.start) + text.slice(caret).replace(/^\s*/, ""));
    attach([item]);
    setSuggest(null);
    field.current?.focus();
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
      if (path) items.push({ id: path, kind: "file", title: file.name, href: path, icon: "folder" });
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
        <ModelPicker providers={props.providers} threads={props.threads} lists={props.lists} value={props.picker} inThread={inThread} onChoose={props.onPick} onSetup={props.onSetup} disabled={running} />
        <AccessPicker value={props.access} onChange={props.onAccess} disabled={running} />
        <span className="kx-agent-spring" />
        {running ? (
          <button type="button" className="kx-agent-send is-stop" aria-label="Stop" title="Stop (Esc)" onClick={props.onStop}><Icon name="square" size={10} filled /></button>
        ) : (
          <button type="submit" className="kx-agent-send" aria-label="Send" title="Send (Return)" disabled={!text.trim() || disabled}><Icon name="arrowRight" size={14} /></button>
        )}
      </div>
      {popover}
    </form>
  );
});

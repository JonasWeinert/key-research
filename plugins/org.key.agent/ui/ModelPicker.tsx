// The composer's agent and model picker: a compact button showing the agent and model, and
// a searchable popover grouped by agent. Agents that are not installed show how to set them
// up. In a thread, a model of the thread's agent applies from the next message; another agent
// starts a new thread.
import { useId, useMemo, useRef, useState } from "react";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { PROVIDER_LABEL, type ProviderId, type ProviderStatus, type ThreadSummary } from "./model";
import { modelChoices, modelLabel, PROVIDER_BLURB, takesCustomModel, type ListsByProvider, type ModelChoice } from "./models";
import { Popover } from "./Popover";

export type PickerValue = { provider: ProviderId | null; model: string | null };

type Option = ModelChoice & { key: string; custom?: boolean; newThread?: boolean };

export function ModelPicker({ providers, threads, lists, value, inThread, onChoose, onSetup, disabled }: {
  providers: ProviderStatus[] | null; threads: ThreadSummary[]; lists?: ListsByProvider; value: PickerValue; inThread: boolean;
  onChoose: (choice: { provider: ProviderId; model: string | null }, newThread: boolean) => void;
  onSetup: (provider: ProviderStatus) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const label = value.provider ? `${PROVIDER_LABEL[value.provider]} · ${modelLabel(value.provider, value.model, lists?.[value.provider])}` : "Choose an agent";
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className="kx-agent-pill kx-agent-model-button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Agent and model: ${label}`}
        title={label}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        <Icon name="sparkle" size={12} />
        {value.provider && <span className="kx-agent-pill-provider">{PROVIDER_LABEL[value.provider]}</span>}
        <span className="kx-agent-pill-text">{value.provider ? modelLabel(value.provider, value.model, lists?.[value.provider]) : "Choose an agent"}</span>
        <Icon name="chevronDown" size={12} className="kx-agent-pill-chevron" />
      </button>
      {open && (
        <Popover anchor={anchor} onClose={() => setOpen(false)} label="Agent and model" width={340}>
          <PickerList providers={providers} threads={threads} lists={lists} value={value} inThread={inThread}
            onChoose={(choice, newThread) => { setOpen(false); anchor.current?.focus(); onChoose(choice, newThread); }}
            onSetup={(p) => { setOpen(false); onSetup(p); }} />
        </Popover>
      )}
    </>
  );
}

export function PickerList({ providers, threads, lists, value, inThread, onChoose, onSetup }: {
  providers: ProviderStatus[] | null; threads: ThreadSummary[]; lists?: ListsByProvider; value: PickerValue; inThread: boolean;
  onChoose: (choice: { provider: ProviderId; model: string | null }, newThread: boolean) => void;
  onSetup: (provider: ProviderStatus) => void;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(-1);
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const q = query.trim().toLowerCase();
  // The current agent first.
  const ordered = useMemo(() => [...(providers ?? [])].sort((a, b) => Number(b.id === value.provider) - Number(a.id === value.provider)), [providers, value.provider]);
  const groups = useMemo(() => ordered.map((provider) => {
    const choices = provider.available ? modelChoices(provider.id, threads, lists?.[provider.id]) : [];
    const options: Option[] = choices
      .filter((c) => !q || `${c.label} ${c.model ?? ""} ${c.description} ${provider.label}`.toLowerCase().includes(q))
      .map((c) => ({ ...c, key: `${c.provider}:${c.model ?? ""}`, newThread: inThread && provider.id !== value.provider }));
    const exact = choices.some((c) => (c.model ?? "").toLowerCase() === q || c.label.toLowerCase() === q);
    if (q && provider.available && takesCustomModel(provider.id) && !exact && (provider.id === value.provider || !value.provider)) {
      options.push({ provider: provider.id, model: query.trim(), label: `Use “${query.trim()}”`, description: `A model name ${provider.label} knows`, key: `${provider.id}:custom`, custom: true, newThread: inThread && provider.id !== value.provider });
    }
    return { provider, options };
  }).filter((g) => g.options.length || !g.provider.available || !q), [ordered, threads, lists, q, query, inThread, value.provider]);
  const flat = groups.flatMap((g) => g.options);
  // Until the user moves, the current choice is the active row.
  const chosen = flat.findIndex((o) => o.provider === value.provider && o.model === value.model && !o.custom);
  const current = Math.min(active < 0 ? Math.max(0, chosen) : active, Math.max(0, flat.length - 1));
  const choose = (option: Option) => onChoose({ provider: option.provider, model: option.model }, Boolean(option.newThread));
  const move = (to: number) => {
    const next = (to + flat.length) % Math.max(1, flat.length);
    setActive(next);
    list.current?.querySelector(`[data-index="${next}"]`)?.scrollIntoView?.({ block: "nearest" });
  };
  let index = -1;
  return (
    <div className="kx-agent-picker-body">
      <div className="kx-agent-picker-search">
        <Icon name="search" size={14} />
        <input
          autoFocus
          value={query}
          placeholder="Search models"
          aria-label="Search models"
          role="combobox"
          aria-expanded="true"
          aria-controls={`${id}-list`}
          aria-activedescendant={flat.length ? `${id}-${current}` : undefined}
          onChange={(e) => { setQuery(e.target.value); setActive(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); move(current + 1); }
            else if (e.key === "ArrowUp") { e.preventDefault(); move(current - 1); }
            else if (e.key === "Home" && !query) { e.preventDefault(); move(0); }
            else if (e.key === "End" && !query) { e.preventDefault(); move(flat.length - 1); }
            else if (e.key === "Enter" && flat[current]) { e.preventDefault(); choose(flat[current]); }
          }}
        />
      </div>
      <div ref={list} className="kx-agent-picker-list" role="listbox" id={`${id}-list`} aria-label="Models">
        {!providers && <div className="kx-agent-picker-note">Looking for installed agents…</div>}
        {providers && !flat.length && groups.every((g) => g.provider.available) && <div className="kx-agent-picker-note">No model matches “{query}”</div>}
        {groups.map(({ provider, options }) => (
          <div key={provider.id} role="group" aria-label={provider.label} className="kx-agent-picker-group">
            <div className="kx-agent-picker-header">
              <span className="kx-agent-picker-provider">{provider.label}</span>
              <span className="kx-agent-picker-meta">{provider.available ? (provider.version ? `v${provider.version}` : PROVIDER_BLURB[provider.id]) : provider.problem ?? "Not installed"}</span>
              {!provider.available && <button type="button" className="kx-agent-link" onClick={() => onSetup(provider)}>Set up…</button>}
              {provider.available && inThread && provider.id !== value.provider && <span className="kx-agent-picker-meta is-trailing">New thread</span>}
            </div>
            {options.map((option) => {
              index += 1;
              const i = index;
              const selected = option.provider === value.provider && option.model === value.model && !option.custom;
              return (
                <div
                  key={option.key}
                  id={`${id}-${i}`}
                  data-index={i}
                  role="option"
                  aria-selected={selected}
                  className={`kx-agent-picker-option${i === current ? " is-active" : ""}`}
                  onPointerMove={() => setActive(i)}
                  onClick={() => choose(option)}
                >
                  <span className="kx-agent-picker-check">{selected && <Icon name="check" size={14} />}</span>
                  <span className="kx-agent-picker-text">
                    <span className="kx-agent-picker-label">{option.label}</span>
                    <span className="kx-agent-picker-description">{option.description}</span>
                  </span>
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {inThread && <div className="kx-agent-picker-foot">A new model applies from your next message in this thread.</div>}
    </div>
  );
}

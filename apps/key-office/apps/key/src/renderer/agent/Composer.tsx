import { useLayoutEffect, useRef, useState } from "react";
import { Icon } from "../icons";
import { ACCESS_LABEL, PROVIDER_LABEL, type Access, type ProviderId } from "./model";

/** Message field with the thread's agent and access, Send and Stop. Return sends, Shift-Return breaks. */
export function Composer({ provider, access, model, running, disabled, onSend, onStop, placeholder }: {
  provider: ProviderId | null; access: Access | null; model: string | null; running: boolean; disabled?: boolean;
  onSend: (text: string) => void; onStop: () => void; placeholder?: string;
}) {
  const [text, setText] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);
  const send = () => {
    const message = text.trim();
    if (!message || running || disabled) return;
    onSend(message);
    setText("");
  };
  return (
    <form className="kx-agent-composer" onSubmit={(e) => { e.preventDefault(); send(); }}>
      <textarea
        ref={field}
        rows={1}
        value={text}
        disabled={disabled}
        aria-label="Message"
        placeholder={placeholder ?? "Ask the agent to do something"}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
          if (e.key === "Escape" && running) { e.preventDefault(); onStop(); }
        }}
      />
      <div className="kx-agent-composer-bar">
        {provider && <span className="kx-agent-chip" title={model ? `${PROVIDER_LABEL[provider]} · ${model}` : PROVIDER_LABEL[provider]}>{PROVIDER_LABEL[provider]}{model ? ` · ${model}` : ""}</span>}
        {access && <span className="kx-agent-chip is-quiet" title={ACCESS_LABEL[access].detail}>{ACCESS_LABEL[access].title}</span>}
        <span className="kx-agent-composer-spring" />
        {running ? (
          <button type="button" className="kx-agent-send is-stop" aria-label="Stop" title="Stop (Esc)" onClick={onStop}><Icon name="square" size={12} filled /></button>
        ) : (
          <button type="submit" className="kx-agent-send" aria-label="Send" title="Send (Return)" disabled={!text.trim() || disabled}><Icon name="arrowRight" size={14} /></button>
        )}
      </div>
    </form>
  );
}

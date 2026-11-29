// Message, confirmation, choice and text prompts any part of the editor can await:
//   if (await confirm({ title: "Delete style?", message: "…", ok: "Delete", destructive: true })) …
//   const name = await input({ title: "New Label", label: "Label:" });
// They mount their own sheet over everything (also over an open dialog), so they need no editor.
import type { ReactNode } from "react";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Password, TextInput } from "./fields";
import { Note, Sheet } from "./Sheet";

/** Renders `body` in a sheet of its own until it calls `done`. */
export function showPrompt<T>(body: (done: (value: T) => void) => ReactNode): Promise<T> {
  return new Promise<T>((resolve) => {
    const host = document.createElement("div");
    host.className = "kdx-prompt-host";
    document.body.appendChild(host);
    const root = createRoot(host);
    const done = (value: T) => {
      resolve(value);
      queueMicrotask(() => {
        root.unmount();
        host.remove();
      });
    };
    root.render(<>{body(done)}</>);
  });
}

export interface MessageOptions {
  title: ReactNode;
  message?: ReactNode;
  /** Smaller text under the message. */
  detail?: ReactNode;
  width?: number;
}

/** A message with one button. */
export function alert(options: MessageOptions & { ok?: string; tone?: "warning" | "error" }): Promise<void> {
  return showPrompt<void>((done) => (
    <Sheet title={options.title} width={options.width ?? 400} presentation="dialog" noCancel okLabel={options.ok ?? "OK"} onOk={() => done()} close={() => done()} name="alert">
      <MessageBody {...options} />
    </Sheet>
  ));
}

/** OK/Cancel; resolves true for OK. */
export function confirm(options: MessageOptions & { ok?: string; cancel?: string; destructive?: boolean }): Promise<boolean> {
  return showPrompt<boolean>((done) => (
    <Sheet
      title={options.title}
      width={options.width ?? 420}
      presentation="dialog"
      okLabel={options.ok ?? "OK"}
      cancelLabel={options.cancel ?? "Cancel"}
      onOk={() => done(true)}
      close={() => done(false)}
      name="confirm"
    >
      <MessageBody {...options} />
    </Sheet>
  ));
}

/** Several answers (Yes / No / Cancel; Replace / Keep Both…); resolves with the chosen id, or null when cancelled. */
export function choose(options: MessageOptions & { choices: { id: string; label: string; primary?: boolean; destructive?: boolean }[]; cancel?: string | false }): Promise<string | null> {
  const primary = options.choices.find((c) => c.primary) ?? options.choices[options.choices.length - 1];
  return showPrompt<string | null>((done) => (
    <Sheet
      title={options.title}
      width={options.width ?? 440}
      presentation="dialog"
      noCancel={options.cancel === false}
      cancelLabel={options.cancel || "Cancel"}
      okLabel={primary?.label}
      onOk={primary ? () => done(primary.id) : undefined}
      close={() => done(null)}
      footerEnd={options.choices
        .filter((c) => c !== primary)
        .map((c) => (
          <button key={c.id} type="button" className="kdx-button" data-variant={c.destructive ? "danger" : undefined} onClick={() => done(c.id)}>
            {c.label}
          </button>
        ))}
      name="choose"
    >
      <MessageBody {...options} />
    </Sheet>
  ));
}

/** One line of text; resolves with it, or null when cancelled. `validate` returns an error to show. */
export function input(options: MessageOptions & { label?: string; value?: string; placeholder?: string; ok?: string; validate?: (v: string) => string | null; allowEmpty?: boolean }): Promise<string | null> {
  return showPrompt<string | null>((done) => <InputPrompt options={options} done={done} />);
}

/** A password (open a protected file, encrypt, unprotect); resolves with it, or null when cancelled. `confirm` asks twice. */
export function password(options: MessageOptions & { confirm?: boolean; ok?: string; allowEmpty?: boolean; error?: string }): Promise<string | null> {
  return showPrompt<string | null>((done) => <PasswordPrompt options={options} done={done} />);
}

function MessageBody({ message, detail }: MessageOptions) {
  return (
    <div className="kdx-message">
      {message && <p style={{ margin: "6px 0 0" }}>{message}</p>}
      {detail && <Note>{detail}</Note>}
    </div>
  );
}

function InputPrompt({ options, done }: { options: Parameters<typeof input>[0]; done: (v: string | null) => void }) {
  const [value, setValue] = useState(options.value ?? "");
  const [error, setError] = useState<string | null>(null);
  const ok = () => {
    const problem = options.validate?.(value) ?? null;
    if (problem) return setError(problem);
    done(value);
  };
  return (
    <Sheet title={options.title} width={options.width ?? 420} presentation="dialog" okLabel={options.ok ?? "OK"} okDisabled={!options.allowEmpty && !value.trim()} onOk={ok} close={() => done(null)} error={error} name="input">
      <MessageBody {...options} />
      <label className="kdx-field" style={{ marginTop: 12 }}>
        {options.label && <span>{options.label}</span>}
        <TextInput value={value} onChange={(v) => (setValue(v), setError(null))} placeholder={options.placeholder} autoFocus />
      </label>
    </Sheet>
  );
}

function PasswordPrompt({ options, done }: { options: Parameters<typeof password>[0]; done: (v: string | null) => void }) {
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const mismatch = options.confirm && a !== b;
  return (
    <Sheet
      title={options.title}
      width={options.width ?? 400}
      presentation="dialog"
      okLabel={options.ok ?? "OK"}
      okDisabled={(!options.allowEmpty && !a) || !!mismatch}
      onOk={() => done(a)}
      close={() => done(null)}
      error={options.error}
      name="password"
    >
      <MessageBody {...options} />
      <label className="kdx-field" style={{ marginTop: 12 }}>
        <span>Password</span>
        <Password value={a} onChange={setA} autoFocus />
      </label>
      {options.confirm && (
        <label className="kdx-field" style={{ marginTop: 8 }}>
          <span>Verify password</span>
          <Password value={b} onChange={setB} />
        </label>
      )}
      {options.confirm && b && mismatch && <Note tone="error">The passwords don't match.</Note>}
    </Sheet>
  );
}

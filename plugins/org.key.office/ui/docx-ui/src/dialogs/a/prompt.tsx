// Generic prompts (reusable by every part: import from "../shared" or here) and the engine's
// prompt dialogs: Password (open a protected file, then run a command), Encrypt with Password,
// Discard recovery copy.
import { useState } from "react";
import { registerDialog, type DialogComponent } from "../../state/editor";
import { errorText, Password, Note, Sheet } from "../shared";
export { alert, choose, confirm, input, password, showPrompt } from "../shared";

const str = (v: unknown) => (typeof v === "string" ? v : "");

/** `password {name, then, params}`: asks for the password of `name`, then runs `then` with `params.password`. */
const PasswordDialog: DialogComponent = ({ editor, props, close }) => {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(str(props?.error) || null);
  const then = str(props?.then);
  const ok = async () => {
    try {
      await editor.run(then, { ...((props?.params as object) ?? {}), password: value });
      close();
    } catch (e) {
      const msg = errorText(e);
      setError(/password/i.test(msg) ? "That password isn't right. Check it (passwords are case-sensitive) and try again." : msg);
    }
  };
  return (
    <Sheet title="Password" subtitle={str(props?.name) ? `“${str(props?.name)}” is protected.` : undefined} width={400} presentation="dialog" onOk={ok} okDisabled={!value || !then} close={close} error={error} name="password">
      <label className="kdx-field" style={{ marginTop: 8 }}>
        <span>Enter the password to open the file</span>
        <Password value={value} onChange={(v) => (setValue(v), setError(null))} autoFocus />
      </label>
    </Sheet>
  );
};

/** `encryptPassword`: sets or (empty) clears the document's open password via `file.encrypt`. */
const EncryptDialog: DialogComponent = ({ editor, close }) => {
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const mismatch = a !== b;
  const ok = async () => {
    await editor.run("file.encrypt", { password: a ? a : null });
    editor.host.notify?.(a ? "The document will be saved with a password. Save it to protect it." : "The password is removed. Save the document to keep the change.");
    close();
  };
  return (
    <Sheet title="Encrypt Document" subtitle="Leave the password empty to remove it." width={420} presentation="dialog" onOk={ok} okDisabled={mismatch} close={close} name="encryptPassword">
      <Note tone="warning">If you lose or forget the password, it can't be recovered. Keep it in a safe place; passwords are case-sensitive.</Note>
      <label className="kdx-field" style={{ marginTop: 12 }}>
        <span>Password</span>
        <Password value={a} onChange={setA} autoFocus />
      </label>
      <label className="kdx-field" style={{ marginTop: 8 }}>
        <span>Reenter password</span>
        <Password value={b} onChange={setB} />
      </label>
      {b && mismatch && <Note tone="error">The passwords don't match.</Note>}
    </Sheet>
  );
};

/** `discardRecovery {id, name}`: discards a recovery copy via `file.recover {discard}`. */
const DiscardRecovery: DialogComponent = ({ editor, props, close }) => (
  <Sheet
    title="Discard recovery copy"
    width={420}
    presentation="dialog"
    okLabel="Discard"
    onOk={async () => {
      await editor.run("file.recover", { discard: str(props?.id) });
      close();
    }}
    close={close}
    name="discardRecovery"
  >
    <p style={{ margin: "6px 0 0" }}>Discard the recovery copy of {str(props?.name) || "this document"}?</p>
    <Note>This cannot be undone. Your original file stays unchanged.</Note>
  </Sheet>
);

registerDialog("password", PasswordDialog);
registerDialog("encryptPassword", EncryptDialog);
registerDialog("discardRecovery", DiscardRecovery);

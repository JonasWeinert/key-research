// Review › Track Changes › Lock Tracking… (`lockTracking`): Word's password that keeps Track
// Changes on (`review.restrict {mode: "trackedChanges", password}`); when tracking is locked the
// same entry unlocks it (`review.restrict {stop: true, password}`).
import { useEffect, useState } from "react";
import { registerDialog, type DialogComponent } from "../../state/editor";
import { Field, Note, obj, Password, query, Section, Sheet } from "../shared";

const LockTracking: DialogComponent = ({ editor, close }) => {
  const [locked, setLocked] = useState<boolean | null>(null);
  const [other, setOther] = useState(false);
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  useEffect(() => {
    void query(editor, "protection.state").then(
      (v) => {
        const p = obj(v).protection;
        setLocked(p === "trackedChanges");
        setOther(typeof p === "string" && p !== "trackedChanges");
      },
      () => setLocked(false),
    );
  }, [editor]);
  const mismatch = !locked && again !== "" && again !== password;
  return (
    <Sheet
      title={locked ? "Unlock Tracking" : "Lock Tracking"}
      width={400}
      okDisabled={locked === null || other || (!locked && password !== again)}
      onOk={async () => {
        if (locked) await editor.run("review.restrict", { stop: true, password });
        else {
          await editor.run("review.trackChanges", { value: true });
          await editor.run("review.restrict", password ? { mode: "trackedChanges", password } : { mode: "trackedChanges" });
        }
        close();
      }}
      close={close}
      error={mismatch ? "The passwords don't match." : null}
      name="lockTracking"
    >
      {other ? (
        <Note>The document is protected another way. Stop its protection in Restrict Editing first.</Note>
      ) : (
        <Section plain>
          <Note>{locked ? "Type the password to let others turn off Track Changes again." : "Others can't turn off Track Changes without this password."}</Note>
          <Field label={locked ? "Password" : "Enter password (optional)"}>
            <Password value={password} onChange={setPassword} label="Password" autoFocus />
          </Field>
          {!locked && (
            <Field label="Reenter to confirm">
              <Password value={again} onChange={setAgain} label="Reenter to confirm" />
            </Field>
          )}
        </Section>
      )}
    </Sheet>
  );
};

registerDialog("lockTracking", LockTracking);

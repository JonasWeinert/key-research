// "Link an Overleaf project…" (the Workspace section's create menu): the project's address and
// the name it has in the sidebar. The project opens at once, in a browser tab that is the item.
import { useState } from "react";
import { Button, Input } from "@key/design-system";
import { GlobalDrawer } from "../../../apps/key-office/apps/key/src/renderer/GlobalDrawer";
import { SheetFooter, SheetHeader } from "../../../apps/key-office/apps/key/src/renderer/sheet";
import { parseOverleafLink, webLinks, type WebLink } from "./web-links";
import "./web-links.css";

export function WebLinkSheet({ workspaceId, onClose, onLinked }: { workspaceId: string; onClose(): void; onLinked?(link: WebLink): void }) {
  const [address, setAddress] = useState("");
  const [name, setName] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const parsed = parseOverleafLink(address);
  const problem = "problem" in parsed ? parsed.problem : undefined;
  const submit = async () => {
    setTouched(true);
    if ("problem" in parsed || busy) return;
    setBusy(true);
    setError("");
    try {
      const link = await webLinks.add(workspaceId, { service: "overleaf", url: parsed.url, title: name });
      onClose();
      onLinked?.(link);
      await webLinks.open(workspaceId, link);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <GlobalDrawer presentation="sheet" label="Link an Overleaf project" onClose={onClose} busy={busy}>
      <form
        className="key-property-editor kx-web-link-sheet"
        role="dialog"
        aria-label="Link an Overleaf project"
        data-modal-view="web-link"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <SheetHeader title="Link an Overleaf project" subtitle="It opens in a tab here, signed in like Key’s browser. Already signed in to Overleaf in your browser? Key can bring that sign-in over." onClose={onClose} />
        <div className="key-property-body">
          <label>
            Project address
            <Input autoFocus aria-label="Project address" placeholder="https://www.overleaf.com/project/…" value={address} spellCheck={false} onChange={(e) => setAddress(e.target.value)} onBlur={() => address && setTouched(true)} />
          </label>
          <label>
            Name in the sidebar
            <Input aria-label="Name in the sidebar" placeholder="Overleaf project" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          {touched && problem && address.trim() && <p className="kx-inline-error">{problem}</p>}
          {error && <p className="kx-inline-error">{error}</p>}
        </div>
        <SheetFooter>
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={busy || !!problem}>
            Link project
          </Button>
        </SheetFooter>
      </form>
    </GlobalDrawer>
  );
}

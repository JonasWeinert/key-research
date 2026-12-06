// The Key tab on Word's ribbon runs the editor's References › Citations commands (office-kit's
// `ui.cite.*`) in this page: Word keeps the pane's page running (a shared runtime), so a button
// works with the pane closed, on the same citations. Until Word is connected to Key, a button
// opens the pane, which asks to connect.
import { CHECK_PANE, CITATIONS_PANE, controllerFor } from "@key/office-kit/citations";
import { session, whenConnected } from "./session";
import { notify } from "./toast";

declare const Office: any;

type Controller = NonNullable<ReturnType<typeof controllerFor>>;
/** The editor's References › Citations commands, awaited (its `ui.cite.*` ones run unawaited, so a failure would go unseen). */
const COMMANDS: Record<string, (c: Controller) => Promise<unknown>> = {
  keyInsertCitation: (c) => c.insertCitation(),
  keyBibliography: (c) => c.session.insertBibliography(),
  keyRefresh: (c) => c.session.refresh(true),
};
const PANES: Record<string, string> = { keyCheck: CHECK_PANE, keyCitations: CITATIONS_PANE };

const showPane = () => Office.addin?.showAsTaskpane?.().catch?.(() => undefined);

export function registerRibbon(): void {
  const actions = Office.actions;
  if (!actions?.associate) return;
  const command = (name: string, run: (word: Awaited<ReturnType<typeof whenConnected>>) => Promise<unknown>) =>
    actions.associate(name, async (event: { completed(): void }) => {
      try {
        if (!session()) await showPane();
        await run(await whenConnected());
      } catch (e) {
        // Said in the pane, never lost with the button's event.
        await showPane();
        notify(String((e as Error)?.message ?? e), "error");
      } finally {
        event.completed();
      }
    });
  for (const [name, run] of Object.entries(COMMANDS))
    command(name, async (word) => {
      const c = controllerFor(word.editor);
      if (!c) throw new Error("Citations need Key’s library.");
      await run(c);
    });
  // Convert opens its dialog in the pane.
  command("keyConvert", async (word) => {
    await showPane();
    await word.editor.run("ui.cite.convert");
  });
  for (const [name, pane] of Object.entries(PANES)) {
    actions.associate(name, async (event: { completed(): void }) => {
      try {
        await showPane();
        session()?.editor.togglePane(pane, true);
      } finally {
        event.completed();
      }
    });
  }
}

// Key-style referencing in the office editors, as in Key's notes: `@` while typing or ⌃⌘C cites a
// source from the library; a citation is a link `key://source/<id>?cite=<items>` whose text is
// the formatted citation; every citation and the bibliography are formatted in one batch per
// document whenever they or the style change. Other managers' citations stay as they are until
// converted. Everything Key-specific comes through `HostIntegration.citations`.
import { setInsertHint } from "./hint";
import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useEditor, type EditorController, type EditorRegistry } from "../state/editor";
import { CHECK_PANE, CITATIONS_PANE, controllerFor, releaseController } from "./controller";
import { CitationBubble } from "./ui/bubble";
import { useCiteState, useCiteUi } from "./ui/hooks";
import { flagsOf, ForeignBanner, HoverCard, RoundTripBanner, SuggestMenu } from "./ui/overlays";
import { CitationsPane } from "./ui/pane";
import { CheckPane, CitationsGroup, CONVERT_DIALOG, ConvertDialog } from "./ui/panels";
import "./citations.css";

export { CitationSession, type CitationState, type CiteIssue } from "./session";
export { controllerFor, CHECK_PANE, CITATIONS_PANE } from "./controller";
export { CitationsStatusItem } from "./ui/panels";
export { citationsApi, type CitationsApi, type CitationsSnapshot, type CitationInfo, type WorkInfo, type ConvertMode } from "./api";
export { citationCountLabel, citationsPaneTip, isCitationsPaneKey, CITATIONS_PANE_SHORTCUT } from "./surface";
export { citeHref, parseCiteHref } from "./model";
export type { CitationTarget } from "./model";

/** Gives an editor kind citations: the ribbon's Citations group on `where.tab` (after the group
 *  `where.after`), the Citations and Check References panes, the convert dialog and the `ui.cite*`
 *  commands, all in `registry`. Its `citationTarget` says how its document holds citations. */
export function registerCitations(registry: EditorRegistry, where: { tab: string; after?: string; insertHint?: string }): void {
  if (where.insertHint) setInsertHint(registry, where.insertHint);
  registry.registerRibbonGroup({ tab: where.tab, id: "key-citations", title: "Citations", after: where.after, compact: true, component: CitationsGroup });
  registry.registerPane({ id: CITATIONS_PANE, title: "Citations", side: "right", component: CitationsPane });
  registry.registerPane({ id: CHECK_PANE, title: "Check References", side: "right", component: CheckPane });
  registry.registerDialog(CONVERT_DIALOG, ConvertDialog);

  const withController = (run: (c: NonNullable<ReturnType<typeof controllerFor>>, editor: EditorController, params?: unknown) => unknown) => (editor: EditorController, params?: unknown) => {
    const c = controllerFor(editor);
    if (!c) {
      editor.host.notify?.("Citations need Key’s library.", "info");
      return;
    }
    return void run(c, editor, params);
  };
  registry.registerUiCommand("ui.cite.insert", withController((c) => c.insertCitation()));
  registry.registerUiCommand("ui.cite.bibliography", withController((c) => c.session.insertBibliography()));
  registry.registerUiCommand("ui.cite.refresh", withController((c) => c.session.refresh(true)));
  registry.registerUiCommand("ui.cite.check", withController((_c, editor) => editor.togglePane(CHECK_PANE, true)));
  registry.registerUiCommand("ui.cite.convert", withController((_c, editor) => editor.openDialog(CONVERT_DIALOG)));
  registry.registerUiCommand("ui.cite.pane", withController((_c, editor, params) => editor.togglePane(CITATIONS_PANE, (params as { show?: boolean } | undefined)?.show)));
  /** The context menu's citation entries: the citation right-clicked (or at the caret). */
  const citationFor = async (c: NonNullable<ReturnType<typeof controllerFor>>, params: unknown) => {
    const id = (params as { id?: string } | undefined)?.id;
    const found = (id && c.find(id)) || c.hovered() || c.selectedCitation();
    if (found) return found;
    const at = await c.target.at().catch(() => null);
    return at ? c.find(at.id) : null;
  };
  registry.registerUiCommand(
    "ui.citations.edit",
    withController(async (c, _e, params) => {
      const a = await citationFor(c, params);
      if (a) await c.openBubble(a.c.id, { focus: true });
    }),
  );
  registry.registerUiCommand(
    "ui.citations.open",
    withController(async (c, _e, params) => {
      const a = await citationFor(c, params);
      if (a && !a.foreign && a.c.items[0]) c.openSource(a.c.items[0]);
    }),
  );
  registry.registerUiCommand(
    "ui.citations.remove",
    withController(async (c, _e, params) => {
      const a = await citationFor(c, params);
      if (a) await c.session.remove(a.c.id);
    }),
  );
  registry.registerUiCommand(
    "ui.cite.style",
    withController((c, _e, params) => {
      const style = (params as { value?: string } | undefined)?.value;
      if (style) return c.chooseStyle(style);
    }),
  );
}

const releases = new WeakMap<EditorController, ReturnType<typeof setTimeout>>();

/** Citation behaviour layered on the editor: `@` trigger, hover cards, the citation bubble,
 *  refresh after edits, the banner for other managers' citations. Render it inside the document area. */
export function CitationLayer(): ReactNode {
  const editor = useEditor();
  const c = controllerFor(editor);
  useEffect(() => {
    // Released a moment after unmount, so a remount (React's StrictMode) keeps the same controller.
    const pending = releases.get(editor);
    if (pending) clearTimeout(pending);
    return () => void releases.set(editor, setTimeout(() => releaseController(editor), 0));
  }, [editor]);
  const state = useCiteState(c);
  const ui = useCiteUi(c);
  if (!c || !state || !ui) return null;
  const flags = flagsOf(state);
  return (
    <>
      <RoundTripBanner c={c} state={state} />
      <ForeignBanner c={c} state={state} />
      {createPortal(
        <div className="kd-cite-layer">
          {ui.suggest && <SuggestMenu c={c} state={ui.suggest} />}
          {ui.hover && !ui.bubble && !ui.suggest && !c.hostCards && <HoverCard c={c} hover={ui.hover} flags={flags} />}
          {ui.bubble && <CitationBubble key={ui.bubble.citationId} c={c} bubble={ui.bubble} flags={flags} />}
        </div>,
        document.body,
      )}
    </>
  );
}

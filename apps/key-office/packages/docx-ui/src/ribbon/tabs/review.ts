// References, Mailings, Review, View, Developer and Help
// (crates/ui-egui/src/ribbon/{references,mailings,review,view}.rs).
import type { EditorController } from "../../state/editor";
import { ask } from "@key/office-kit/ribbon/util";
import { big, dialog, dialogFor, heading, ico, item, menu, row, sep, small, split, stack, sub, toggle, valueIs, type CheckControl, type MenuItem, type Read, type TabDef } from "@key/office-kit/ribbon/model";
import { languageMenuItems } from "@key/office-kit/proofing/menu";

const CITATION_STYLES = ["APA", "Chicago", "GB/T 7714", "GOST (name sort)", "GOST (title sort)", "Harvard (Anglia)", "IEEE", "ISO 690 (author-date)", "ISO 690 (numerical)", "MLA", "SIST02", "Turabian"];

/** Whether a document has Word's own citations (`cite.list` kind "word"), per editor; the ribbon refreshes it while References is shown. */
export const wordCitations = new WeakMap<EditorController, boolean>();
export async function detectWordCitations(editor: EditorController): Promise<boolean> {
  try {
    const list = await editor.client.run("cite.list", { doc: editor.state.doc });
    return list.some((c) => c.kind === "word");
  } catch {
    return false;
  }
}

export const tocMenu: MenuItem[] = [
  heading("Built-In"),
  item("references.toc", "Automatic Table 1 (3 levels)", { levels: 3 }, { icon: "toc" }),
  item("references.toc", "Automatic Table 2 (2 levels)", { levels: 2, title: "Table of Contents" }, { icon: "toc" }),
  sep,
  dialog("toc", "Custom Table of Contents…"),
  item("references.removeToc", "Remove Table of Contents"),
];

export const references: TabDef = {
  name: "References",
  keytip: "S",
  groups: [
    {
      id: "toc", title: "Table of Contents", icon: "toc", priority: 2,
      controls: [
        menu("Table of\nContents", tocMenu, { size: "large", icon: "toc", cmd: "references.toc", keytip: "T" }),
        stack(
          menu("Add Text", [item("references.addText", "Do Not Show in Table of Contents", { level: 0 }), ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((l) => item("references.addText", `Level ${l}`, { level: l }))], { size: "small", icon: "addText", cmd: "references.addText", keytip: "A" }),
          small("references.updateToc", { label: "Update Table", keytip: "U" }),
        ),
      ],
    },
    {
      id: "footnotes", title: "Footnotes", icon: "footnote", priority: 1,
      launcher: { cmd: "references.noteOptions", tip: "Footnote and Endnote" },
      controls: [
        big("references.footnote", { label: "Insert\nFootnote", keytip: "F" }),
        stack(
          small("references.endnote", { label: "Insert Endnote", keytip: "E" }),
          split("references.nextFootnote", [item("references.nextFootnote", "Next Footnote"), item("references.convertNotes", "Convert Footnotes to Endnotes", { to: "endnote" }), item("references.convertNotes", "Convert Endnotes to Footnotes", { to: "footnote" }), item("references.convertNotes", "Swap Footnotes and Endnotes", { to: "swap" })], { size: "small", label: "Next Footnote", keytip: "O" }),
          small("references.notes", { label: "Show Notes", keytip: "H" }),
        ),
      ],
    },
    {
      // Word's own citations (b:Sources). Key's Citations group (src/citations) is the one to use;
      // this small group shows only in documents that already have Word citations.
      id: "wordCitations", title: "Word Citations", icon: "citation",
      when: (_s, editor) => wordCitations.get(editor) === true,
      controls: [
        stack(
          menu("Insert Citation", async (_s, editor) => {
            const sources = await ask<{ tag?: string; title?: string; author?: string }[] | null>(editor, "references.sources", {}, []);
            const list = Array.isArray(sources) ? sources : [];
            return [
              ...list.map((src) => item("references.citation", `${src.author ? `${src.author}, ` : ""}${src.title ?? src.tag}`, { tag: src.tag })),
              ...(list.length ? [sep] : []),
              dialogFor("references.sources", "createSource", "Add New Source…"),
            ];
          }, { size: "small", icon: "citation", cmd: "references.citation", keytip: "WC" }),
          small("references.sources", { label: "Manage Sources", cmd: "ui.dialog", params: { name: "sourceManager" }, icon: "manageSources", keytip: "M" }),
        ),
        stack(
          menu("Style", CITATION_STYLES.map((style) => item("references.citationStyle", style, { style }, { checked: valueIs("references.citationStyle", style) })), { size: "small", icon: "citationStyle", cmd: "references.citationStyle", keytip: "L" }),
          small("references.bibliography", { label: "Bibliography", keytip: "B" }),
        ),
      ],
    },
    {
      id: "research", title: "Research", icon: "researcher",
      controls: [big("references.researcher", { label: "Researcher", keytip: "RS" })],
    },
    {
      id: "captions", title: "Captions", icon: "caption", priority: 1,
      controls: [
        big("references.caption", { label: "Insert\nCaption", keytip: "P" }),
        stack(
          small("references.tableOfFigures", { label: "Insert Table of Figures", keytip: "G" }),
          small("references.updateFigures", { label: "Update Table", keytip: "V" }),
          small("insert.crossReference", { label: "Cross-reference", keytip: "RF" }),
        ),
      ],
    },
    {
      id: "index", title: "Index", icon: "insertIndex",
      controls: [
        big("references.markEntry", { label: "Mark\nEntry", keytip: "N" }),
        stack(small("references.index", { label: "Insert Index", keytip: "X" }), small("references.updateIndex", { label: "Update Index", keytip: "D" })),
      ],
    },
    {
      id: "toa", title: "Table of Authorities", icon: "tableOfAuthorities",
      controls: [
        big("references.markCitation", { label: "Mark\nCitation", keytip: "I" }),
        stack(small("references.tableOfAuthorities", { label: "Insert Table of Authorities", keytip: "TA" }), small("references.updateAuthorities", { label: "Update Table", keytip: "UA" })),
      ],
    },
  ],
};

export const mailings: TabDef = {
  name: "Mailings",
  keytip: "M",
  groups: [
    {
      id: "create", title: "Create", icon: "envelopes",
      controls: [big("mailings.envelopes", { label: "Envelopes", cmd: "ui.dialog", params: { name: "envelopes" }, icon: "envelopes", keytip: "E" }), big("mailings.labels", { label: "Labels", cmd: "ui.dialog", params: { name: "labels" }, icon: "labels", keytip: "L" })],
    },
    {
      id: "startMerge", title: "Start Mail Merge", icon: "startMerge", priority: 1,
      controls: [
        menu("Start Mail\nMerge", [
          ...([["letters", "Letters"], ["emails", "E-mail Messages"], ["envelopes", "Envelopes…"], ["labels", "Labels…"], ["directory", "Directory"], ["normal", "Normal Word Document"]] as const).map(([kind, label]) =>
            item("mailings.start", label, { kind }, { checked: valueIs("mailings.start", kind) })),
        ], { size: "large", icon: "startMerge", cmd: "mailings.start", keytip: "S" }),
        menu("Select\nRecipients", [dialogFor("mailings.recipients", "newRecipientList", "Type a New List…"), item("ui.openRecipientList", "Use an Existing List…")], { size: "large", icon: "recipients", cmd: "mailings.recipients", keytip: "R" }),
        big("mailings.editRecipients", { label: "Edit\nRecipient List", cmd: "ui.dialog", params: { name: "recipientList" }, icon: "editRecipients", keytip: "D" }),
      ],
    },
    {
      id: "writeInsert", title: "Write & Insert Fields", icon: "insertMergeField", priority: 2,
      controls: [
        toggle("mailings.highlightFields", { size: "large", label: "Highlight\nMerge Fields", keytip: "H" }),
        big("mailings.addressBlock", { label: "Address\nBlock", keytip: "A" }),
        big("mailings.greetingLine", { label: "Greeting\nLine", keytip: "G" }),
        menu("Insert Merge\nField", async (s) => {
          const fields = (s.commands["mailings.insertField"]?.value as string[] | undefined) ?? [];
          return fields.length ? fields.map((f) => item("mailings.insertField", f, { field: f })) : [heading("Select recipients to list their fields")];
        }, { size: "large", icon: "insertMergeField", cmd: "mailings.insertField", keytip: "I" }),
        stack(
          menu("Rules", ["IF", "SKIPIF", "NEXTIF", "NEXT", "MERGEREC"].map((rule) => (rule === "NEXT" || rule === "MERGEREC" ? item("mailings.rules", rule === "NEXT" ? "Next Record" : "Merge Record #", { rule }) : dialog(rule === "IF" ? "ruleIf" : "ruleSkipIf", rule === "IF" ? "If…Then…Else…" : rule === "SKIPIF" ? "Skip Record If…" : "Next Record If…", { rule }))), { size: "small", icon: "rules", cmd: "mailings.rules", keytip: "RU" }),
          small("mailings.matchFields", { label: "Match Fields", cmd: "ui.dialog", params: { name: "matchFields" }, icon: "matchFields", keytip: "T" }),
        ),
      ],
    },
    {
      id: "previewResults", title: "Preview Results", icon: "previewResults", priority: 2,
      controls: [
        toggle("mailings.preview", { size: "large", label: "Preview\nResults", keytip: "P" }),
        stack(
          row(ico("mailings.first", { label: "First Record" }), ico("mailings.previous", { label: "Previous Record" }), {
            type: "number", cmd: "mailings.goToRecord", label: "Record", unit: "pt", width: 40, step: 1, min: 1,
            value: (s) => { const v = s.commands["mailings.goToRecord"]?.value; return typeof v === "number" ? v + 1 : null; }, apply: (v) => ({ record: Math.round(v) }),
          }, ico("mailings.next", { label: "Next Record" }), ico("mailings.last", { label: "Last Record" })),
          small("mailings.findRecipient", { label: "Find Recipient", cmd: "ui.dialog", params: { name: "findRecipient" }, icon: "findRecipient", keytip: "FR" }),
          small("mailings.checkErrors", { label: "Check for Errors", keytip: "K" }),
        ),
      ],
    },
    {
      id: "finish", title: "Finish", icon: "finishMerge",
      controls: [
        menu("Finish &\nMerge", [item("mailings.finish", "Edit Individual Documents…", {}), item("mailings.printDocuments", "Print Documents…", {})], { size: "large", icon: "finishMerge", cmd: "mailings.finish", keytip: "F" }),
      ],
    },
  ],
};

/** Review › Language, the office kit's (the deck editor's has the same rows). */
export const languageMenu: MenuItem[] = languageMenuItems({ mark: "review.language", extra: [item("file.options", "Language Preferences…", { pane: "language" })] });

/** Check Spelling as You Type (File › Options › Proofing too), as the deck editor's Review tab has it. */
const checkAsYouType: CheckControl = {
  type: "check", cmd: "review.proofing", label: "Check Spelling as You Type", keytip: "Y",
  tip: "Mark misspelt words and grammar issues as you type", enabled: () => true,
  checked: (s) => s.commands["review.proofing"]?.checked ?? s.format.extra?.proofing !== false, apply: (on) => ({ value: on }),
};

export const review: TabDef = {
  name: "Review",
  keytip: "R",
  groups: [
    {
      id: "proofing", title: "Proofing", icon: "spelling", priority: 2,
      controls: [
        big("review.spelling", { label: "Spelling &\nGrammar", icon: "spelling", keytip: "SP" }),
        stack(small("review.thesaurus", { label: "Thesaurus", icon: "thesaurus", keytip: "E" }), small("review.wordCount", { label: "Word Count", cmd: "ui.dialog", params: { name: "wordCount" }, icon: "wordCount", keytip: "W" }), checkAsYouType),
      ],
    },
    {
      id: "speech", title: "Speech", icon: "readAloud",
      controls: [split("review.readAloud", [
        item("readAloud.playPause", "Play/Pause"),
        item("readAloud.previous", "Previous Sentence"),
        item("readAloud.next", "Next Sentence"),
        item("readAloud.stop", "Stop Reading"),
        sep,
        sub("Reading Speed", [0.75, 1, 1.25, 1.5, 2].map((v) => item("readAloud.speed", `${v}×`, { value: v }))),
        item("readAloud.skipCitations", "Skip Citations and Bibliography", undefined, { checked: (s) => !!s.commands["readAloud.skipCitations"]?.checked }),
      ], { size: "large", label: "Read\nAloud", toggle: true, keytip: "RA" })],
    },
    { id: "accessibility", title: "Accessibility", icon: "accessibility", controls: [big("file.accessibility", { label: "Check\nAccessibility", cmd: "view.accessibilityPane", params: { value: true }, icon: "accessibility", keytip: "A1" })] },
    {
      id: "language", title: "Language", icon: "language",
      controls: [
        big("review.translate", { label: "Translate", keytip: "L", when: (s) => "review.translate" in s.commands }),
        menu("Language", languageMenu, { size: "large", icon: "language", keytip: "U" }),
      ],
    },
    {
      id: "comments", title: "Comments", icon: "comment", priority: 3,
      controls: [
        big("review.newComment", { label: "New\nComment", keytip: "C" }),
        stack(
          split("review.deleteComment", [item("review.deleteComment", "Delete"), item("review.deleteComment", "Delete All Comments in Document", { all: true }), item("review.resolveComment", "Resolve")], { size: "small", label: "Delete", keytip: "D" }),
          small("review.previousComment", { label: "Previous", keytip: "V" }),
          small("review.nextComment", { label: "Next", keytip: "N" }),
        ),
        toggle("view.commentsPane", { size: "large", label: "Show\nComments", keytip: "SC", checked: (s) => s.panes.includes("comments") || !!s.commands["view.commentsPane"]?.checked }),
      ],
    },
    {
      id: "tracking", title: "Tracking", icon: "trackChanges", priority: 4,
      launcher: { cmd: "review.trackingOptions", tip: "Track Changes Options" },
      controls: [
        split("review.trackChanges", [item("review.trackChanges", "For Everyone", { value: true }), item("review.trackChanges", "Off", { value: false }), sep, dialog("lockTracking", "Lock Tracking…")], { size: "large", label: "Track\nChanges", toggle: true, keytip: "G" }),
        stack(
          menu("Display for Review", ([["all", "All Markup"], ["simple", "Simple Markup"], ["none", "No Markup"], ["original", "Original"]] as const).map(([value, label]) => item("review.markup", label, { value }, { checked: valueIs("review.markup", value) })), { size: "small", icon: "markup", cmd: "review.markup", keytip: "TD" }),
          menu("Show Markup", [
            item("review.trackingOptions", "Comments", { comments: true }),
            item("review.trackingOptions", "Ink", { ink: true }),
            item("review.trackingOptions", "Insertions and Deletions", { insertionsDeletions: true }),
            item("review.trackingOptions", "Formatting", { formatting: true }),
            sep,
            item("review.trackingOptions", "Show Revisions in Balloons", { balloons: "revisions" }),
            item("review.trackingOptions", "Show All Revisions Inline", { balloons: "inline" }),
            item("review.trackingOptions", "Show Only Comments and Formatting in Balloons", { balloons: "commentsAndFormatting" }),
          ], { size: "small", icon: "markup", cmd: "review.showMarkup", keytip: "TM" }),
          split("review.changes", [item("review.changes", "Reviewing Pane Vertical", { dock: "left" }), item("review.changes", "Reviewing Pane Horizontal", { dock: "bottom" })], { size: "small", label: "Reviewing Pane", keytip: "TP" }),
        ),
      ],
    },
    {
      id: "changes", title: "Changes", icon: "accept", priority: 3,
      controls: [
        split("review.accept", [item("review.accept", "Accept and Move to Next", { next: true }), item("review.accept", "Accept This Change", {}), item("review.acceptAll", "Accept All Changes", {}), item("review.acceptAll", "Accept All Changes and Stop Tracking", { stopTracking: true })], { size: "large", label: "Accept", params: { next: true }, keytip: "A2" }),
        split("review.reject", [item("review.reject", "Reject and Move to Next", { next: true }), item("review.reject", "Reject Change", {}), item("review.rejectAll", "Reject All Changes", {}), item("review.rejectAll", "Reject All Changes and Stop Tracking", { stopTracking: true })], { size: "large", label: "Reject", params: { next: true }, keytip: "J" }),
        stack(small("review.previousChange", { label: "Previous", keytip: "F" }), small("review.nextChange", { label: "Next", keytip: "H" })),
      ],
    },
    {
      id: "compare", title: "Compare", icon: "compare",
      controls: [menu("Compare", [dialogFor("review.compare", "compare", "Compare…", {}, { icon: "compare" }), dialogFor("review.combine", "combine", "Combine…", {}, { icon: "combine" })], { size: "large", icon: "compare", cmd: "review.compare", keytip: "M" })],
    },
    {
      id: "protect", title: "Protect", icon: "restrictEditing",
      controls: [
        big("review.blockAuthors", { label: "Block\nAuthors", keytip: "PB", when: (s) => "review.blockAuthors" in s.commands }),
        big("review.restrict", { label: "Restrict\nEditing", icon: "restrictEditing", keytip: "PE" }),
      ],
    },
    { id: "ink", title: "Ink", icon: "hideInk", controls: [toggle("review.hideInk", { size: "large", label: "Hide\nInk", keytip: "IH" })] },
  ],
};

const viewMode = (mode: string): Read<boolean> => (s) => s.view.mode === mode;

export const view: TabDef = {
  name: "View",
  keytip: "W",
  groups: [
    {
      id: "views", title: "Views", icon: "printLayout", priority: 3,
      controls: [
        toggle("view.readMode", { size: "large", label: "Read\nMode", checked: viewMode("read"), keytip: "F" }),
        toggle("view.printLayout", { size: "large", label: "Print\nLayout", checked: viewMode("print"), keytip: "P" }),
        toggle("view.webLayout", { size: "large", label: "Web\nLayout", checked: viewMode("web"), keytip: "L" }),
        stack(
          toggle("view.outline", { size: "small", label: "Outline", checked: viewMode("outline"), keytip: "U" }),
          toggle("view.draft", { size: "small", label: "Draft", checked: viewMode("draft"), keytip: "E" }),
          toggle("view.markdownSource", { size: "small", label: "Markdown", keytip: "MD" }),
        ),
      ],
    },
    {
      id: "immersive", title: "Immersive", icon: "focus",
      controls: [toggle("view.focus", { size: "large", label: "Focus", checked: (s) => s.view.mode === "focus" || !!s.commands["view.focus"]?.checked, keytip: "O" }), big("view.immersive", { label: "Immersive\nReader", keytip: "I" }), toggle("view.fullScreenView", { size: "large", label: "Full Screen\nView" })],
    },
    {
      id: "pageMovement", title: "Page Movement", icon: "vertical",
      controls: [
        toggle("view.vertical", { size: "large", label: "Vertical", checked: (s) => s.view.pageMovement !== "sideToSide", keytip: "VE" }),
        toggle("view.sideToSide", { size: "large", label: "Side\nto Side", checked: (s) => s.view.pageMovement === "sideToSide", keytip: "S" }),
      ],
    },
    {
      id: "show", title: "Show", icon: "ruler", priority: 2,
      controls: [
        stack(
          { type: "check", cmd: "view.ruler", label: "Ruler", checked: (s) => s.commands["view.ruler"]?.checked ?? s.view.rulers, apply: (on) => ({ value: on }), keytip: "R" },
          { type: "check", cmd: "view.gridlines", label: "Gridlines", checked: (s) => s.commands["view.gridlines"]?.checked ?? s.view.gridlines, apply: (on) => ({ value: on }), keytip: "G" },
          { type: "check", cmd: "view.navigationPane", label: "Navigation Pane", checked: (s) => s.panes.includes("navigation") || (s.commands["view.navigationPane"]?.checked ?? s.view.navigationPane), apply: (on) => ({ value: on }), keytip: "K" },
        ),
        stack(
          { type: "check", cmd: "view.hideWhiteSpace", label: "Hide White Space", checked: (s) => !!s.commands["view.hideWhiteSpace"]?.checked, apply: (on) => ({ value: on }) },
          { type: "check", cmd: "view.fieldCodes", label: "Field Codes", checked: (s) => !!s.commands["view.fieldCodes"]?.checked, apply: (on) => ({ value: on }) },
        ),
      ],
    },
    {
      id: "zoom", title: "Zoom", icon: "zoom", priority: 2,
      controls: [
        big("view.zoom", { label: "Zoom", cmd: "ui.dialog", params: { name: "zoom" }, icon: "zoom", keytip: "Q" }),
        big("view.zoom100", { label: "100%", keytip: "J" }),
        stack(small("view.onePage", { label: "One Page", keytip: "1" }), small("view.multiplePages", { label: "Multiple Pages", keytip: "M" }), small("view.pageWidth", { label: "Page Width", keytip: "I" })),
        stack(small("view.zoomIn", { label: "Zoom In" }), small("view.zoomOut", { label: "Zoom Out" })),
      ],
    },
    {
      id: "darkMode", title: "Dark Mode", icon: "darkMode",
      controls: [
        toggle("view.darkMode", { size: "large", label: "Switch\nModes", checked: (s) => !!s.view.darkPage, keytip: "DM" }),
        menu("Interface\nTheme", ([["system", "Use System Setting"], ["light", "Light"], ["dark", "Dark"]] as const).map(([value, label]) => item("view.interfaceTheme", label, { value }, { checked: valueIs("view.interfaceTheme", value) })), { size: "large", icon: "interfaceTheme", cmd: "view.interfaceTheme" }),
        menu("Paper\nColor", ([["document", "Document"], ["cream", "Cream"], ["green", "Green"], ["gray", "Gray"]] as const).map(([value, label]) => item("view.paperColor", label, { value }, { checked: valueIs("view.paperColor", value) })), { size: "large", icon: "paperColor", cmd: "view.paperColor", keytip: "PC" }),
      ],
    },
    {
      id: "window", title: "Window", icon: "newWindow", priority: 1,
      controls: [
        big("view.newWindow", { label: "New\nWindow", keytip: "N" }),
        big("view.arrangeAll", { label: "Arrange\nAll", keytip: "A" }),
        toggle("view.split", { size: "large", label: "Split", keytip: "SP" }),
        stack(
          toggle("view.sideBySide", { size: "small", label: "View Side by Side", keytip: "B" }),
          toggle("view.syncScroll", { size: "small", label: "Synchronous Scrolling", keytip: "YS" }),
          toggle("view.fullScreen", { size: "small", label: "Full Screen" }),
        ),
        menu("Switch\nWindows", async (_s, editor) => {
          const r = await ask<{ documents?: { id: number; title: string; active: boolean }[] } | null>(editor, "view.switchWindows", {}, null);
          const docs = r?.documents ?? [];
          return docs.length > 1 ? docs.map((d) => item("view.switchWindows", d.title, { id: d.id }, { checked: () => d.active })) : [heading("No other documents are open")];
        }, { size: "large", icon: "switchWindows", cmd: "view.switchWindows", keytip: "W" }),
      ],
    },
    {
      id: "macros", title: "Macros", icon: "macros",
      controls: [split("tools.macros", [dialogFor("tools.macros", "macros", "View Macros…"), item("tools.recordMacro", "Record Macro…", {})], { size: "large", label: "Macros", cmd: "ui.dialog", params: { name: "macros" }, keytip: "MV" })],
    },
    {
      id: "templates", title: "Templates", icon: "templates",
      controls: [big("tools.templates", { label: "Templates", cmd: "ui.dialog", params: { name: "templates" }, icon: "templates", keytip: "TT" })],
    },
  ],
};

export const developer: TabDef = {
  name: "Developer",
  keytip: "L",
  groups: [
    {
      id: "controls", title: "Controls", icon: "richTextControl",
      controls: [
        stack(
          row(ico("developer.richText"), ico("developer.plainText"), ico("developer.picture")),
          row(ico("developer.buildingBlock"), ico("developer.checkBox"), ico("developer.comboBox")),
          row(ico("developer.dropDown"), ico("developer.datePicker"), ico("developer.repeatingSection")),
        ),
        stack(
          toggle("developer.designMode", { size: "small", label: "Design Mode", keytip: "DM" }),
          small("developer.properties", { label: "Properties", cmd: "ui.dialog", params: { name: "controlProperties" }, icon: "controlProperties", keytip: "PR" }),
          small("developer.removeControl", { label: "Remove Control" }),
        ),
      ],
    },
    {
      id: "templates", title: "Templates", icon: "templates",
      controls: [big("tools.templates", { label: "Document\nTemplate", cmd: "ui.dialog", params: { name: "templates" }, icon: "templates" })],
    },
  ],
};

export const help: TabDef = {
  name: "Help",
  keytip: "Y",
  groups: [
    {
      id: "help", title: "Help", icon: "help",
      controls: [
        big("ui.commandSearch", { label: "Search\nCommands", icon: "tellMe", keytip: "Q", tip: "Find any command by name and run it." }),
        big("tools.customizeKeyboard", { label: "Keyboard\nShortcuts", cmd: "ui.dialog", params: { name: "customizeKeyboard" }, icon: "keyboard", keytip: "K" }),
        big("tools.customizeRibbon", { label: "Customize\nRibbon", cmd: "ui.dialog", params: { name: "customizeRibbon" }, icon: "gear", keytip: "C" }),
      ],
    },
  ],
};

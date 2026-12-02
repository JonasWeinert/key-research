// Design, Transitions, Animations, Slide Show, Review and View (crates/ui-egui/src/ribbon/
// {design,transitions,animations,slide_show,review,view}.rs).
import { big, item, menu, sep, small, split, stack, type CheckControl, type MenuItem, type NumberControl, type TabDef } from "@key/office-kit/ribbon/model";
import { animationEffectMenu, colorsMenu, effectsMenu, fontsMenu, transitionEffectMenu } from "../../dialogs/design/effect-menus";
import { languageMenuItems } from "@key/office-kit/proofing/menu";
import { proofingOn } from "../../proofing/state";

const value = <T,>(cmd: string, key: string) => (s: { commands: Record<string, { value?: unknown }> }) => ((s.commands[cmd]?.value as Record<string, unknown> | undefined)?.[key] as T | undefined) ?? null;
const seconds = (ms: number | null) => (ms == null ? null : ms / 1000);

const transitionDuration: NumberControl = {
  type: "number", cmd: "transition.timing", label: "Duration", icon: "rehearse", unit: "pt", step: 0.25, min: 0, max: 59, width: 64,
  value: (s) => seconds(value<number>("transition.timing", "duration")(s)), apply: (sec) => ({ duration: Math.round(sec * 1000) }),
};
const onClick: CheckControl = {
  type: "check", cmd: "transition.timing", label: "On Mouse Click",
  checked: (s) => value<boolean>("transition.timing", "onClick")(s) !== false, apply: (on) => ({ onClick: on }),
};
const afterCheck: CheckControl = {
  type: "check", cmd: "transition.timing", label: "After",
  checked: (s) => value<number>("transition.timing", "after")(s) != null, apply: (on) => ({ after: on ? 0 : null }),
};
const afterTime: NumberControl = {
  type: "number", cmd: "transition.timing", label: "After", unit: "pt", step: 1, min: 0, max: 3599, width: 64,
  value: (s) => seconds(value<number>("transition.timing", "after")(s)), apply: (sec) => ({ after: Math.round(sec * 1000) }),
};
const animStart: MenuItem[] = [
  item("animation.timing", "On Click", { start: "onClick" }),
  item("animation.timing", "With Previous", { start: "withPrevious" }),
  item("animation.timing", "After Previous", { start: "afterPrevious" }),
];
const animDuration: NumberControl = {
  type: "number", cmd: "animation.timing", label: "Duration", unit: "pt", step: 0.25, min: 0.01, max: 59, width: 64,
  value: (s) => seconds(value<number>("animation.timing", "duration")(s)), apply: (sec) => ({ duration: Math.round(sec * 1000) }),
};
const animDelay: NumberControl = {
  type: "number", cmd: "animation.timing", label: "Delay", unit: "pt", step: 0.25, min: 0, max: 59, width: 64,
  value: (s) => seconds(value<number>("animation.timing", "delay")(s)), apply: (sec) => ({ delay: Math.round(sec * 1000) }),
};
const soundMenu: MenuItem[] = [
  item("transition.sound", "[No Sound]", { none: true }),
  item("transition.sound", "[Stop Previous Sound]", { stopPrevious: true }),
  sep,
  ...["chime", "click", "camera", "whoosh", "drumRoll", "laser"].map((builtin) => item("transition.sound", builtin[0].toUpperCase() + builtin.slice(1).replace(/([A-Z])/g, " $1"), { builtin })),
];

export const design: TabDef = {
  name: "Design",
  keytip: "G",
  groups: [
    {
      id: "themes", title: "Themes", icon: "themes", priority: 3,
      controls: [{ type: "gallery", gallery: "pptx.themes", rows: 1, tileWidth: 84, label: "Themes", cmd: "design.theme", footer: [item("design.browseTheme", "Browse for Themes…")] }],
    },
    {
      id: "variants", title: "Variants", icon: "themeColors", priority: 2,
      controls: [
        { type: "gallery", gallery: "pptx.variants", rows: 1, tileWidth: 62, label: "Variants", cmd: "design.variant" },
        stack(
          menu("Colors", colorsMenu, { size: "small", icon: "themeColors", cmd: "design.colors" }),
          menu("Fonts", fontsMenu, { size: "small", icon: "themeFonts", cmd: "design.fonts" }),
          menu("Effects", effectsMenu, { size: "small", icon: "effects", cmd: "design.effects" }),
        ),
      ],
    },
    {
      id: "customize", title: "Customize", icon: "slideSize",
      controls: [
        menu("Slide\nSize", [item("design.slideSize", "Standard (4:3)", { preset: "standard" }), item("design.slideSize", "Widescreen (16:9)", { preset: "widescreen" }), sep, item("design.slideSize", "Custom Slide Size…")], { size: "large", icon: "slideSize", cmd: "design.slideSize", keytip: "S" }),
        big("design.background", { cmd: "ui.pane", params: { id: "formatBackground" }, label: "Format\nBackground", icon: "formatBackground", keytip: "B" }),
      ],
    },
    { id: "designer", title: "Designer", icon: "designer", controls: [big("design.applyIdea", { label: "Design\nIdeas", icon: "designer", keytip: "DE" })] },
  ],
};

export const transitions: TabDef = {
  name: "Transitions",
  keytip: "K",
  groups: [
    { id: "preview", title: "Preview", icon: "play", controls: [big("show.fromCurrent", { label: "Preview", icon: "play", keytip: "P", tip: "Play this slide's transition in the slide show." })] },
    {
      id: "transition", title: "Transition to This Slide", icon: "transition", priority: 3,
      controls: [
        { type: "gallery", gallery: "pptx.transitions", rows: 1, tileWidth: 58, label: "Transitions", cmd: "transition.set" },
        menu("Effect\nOptions", transitionEffectMenu, { size: "large", icon: "effectOptions", cmd: "transition.options", keytip: "E" }),
      ],
    },
    {
      id: "timing", title: "Timing", icon: "rehearse", priority: 2,
      controls: [
        stack(split("transition.sound", soundMenu, { size: "small", label: "Sound", icon: "audio", params: { none: true } }), transitionDuration, small("transition.applyAll", { label: "Apply To All", icon: "transition" })),
        stack(onClick, afterCheck, afterTime),
      ],
    },
  ],
};

export const animations: TabDef = {
  name: "Animations",
  keytip: "A",
  groups: [
    { id: "preview", title: "Preview", icon: "play", controls: [big("show.fromCurrent", { label: "Preview", icon: "play", keytip: "P", tip: "Play this slide's animations in the slide show." })] },
    {
      id: "animation", title: "Animation", icon: "animation", priority: 3,
      controls: [
        { type: "gallery", gallery: "pptx.animations", rows: 1, tileWidth: 58, label: "Animations", cmd: "animation.set" },
        menu("Effect\nOptions", animationEffectMenu, { size: "large", icon: "effectOptions", cmd: "animation.options", keytip: "E" }),
      ],
    },
    {
      id: "advanced", title: "Advanced Animation", icon: "addAnimation", priority: 2,
      controls: [
        menu("Add\nAnimation", [{ kind: "gallery", gallery: "pptx.addAnimation" }], { size: "large", icon: "addAnimation", cmd: "animation.add", keytip: "AA" }),
        stack(
          small("ui.pane", { label: "Animation Pane", icon: "animationPane", params: { id: "animation" }, keytip: "C" }),
          small("animation.timing", { label: "Trigger", icon: "actionButton", params: {} }),
          small("animation.painter", { label: "Animation Painter", icon: "formatPainter", keytip: "AP" }),
        ),
      ],
    },
    {
      id: "timing", title: "Timing", icon: "rehearse", priority: 1,
      controls: [
        stack(menu("Start", animStart, { size: "small", icon: "play", cmd: "animation.timing" }), animDuration, animDelay),
        stack(small("animation.move", { label: "Move Earlier", icon: "moveUp", params: { by: -1 } }), small("animation.move", { label: "Move Later", icon: "moveDown", params: { by: 1 } })),
      ],
    },
  ],
};

export const slideShow: TabDef = {
  name: "Slide Show",
  keytip: "S",
  groups: [
    {
      id: "start", title: "Start Slide Show", icon: "slideShow", priority: 3,
      controls: [
        big("show.fromStart", { label: "From\nBeginning", icon: "slideShow", keytip: "B" }),
        big("show.fromCurrent", { label: "From\nCurrent Slide", icon: "slideShowCurrent", keytip: "C" }),
        menu("Custom\nSlide Show", [item("show.customShow", "Custom Shows…")], { size: "large", icon: "customShow", cmd: "show.customShow", keytip: "W" }),
      ],
    },
    {
      id: "setup", title: "Set Up", icon: "setUpShow", priority: 2,
      controls: [
        big("show.setup", { label: "Set Up\nSlide Show", icon: "setUpShow", keytip: "S" }),
        big("slide.hide", { label: "Hide\nSlide", icon: "hideSlide", toggle: true, keytip: "H" }),
        big("ui.show.rehearse", { label: "Rehearse\nTimings", icon: "rehearse", keytip: "T", tip: "Present from the start and keep how long each slide was shown as its timing." }),
      ],
    },
  ],
};

/** Check Spelling as You Type: the host's `proof.check` (run by the proofing module's UI command;
 *  the host reports it with the commands' states, which the proofing store follows). */
const checkAsYouType: CheckControl = {
  type: "check", cmd: "proof.check", label: "Check Spelling as You Type", keytip: "Y",
  tip: "Mark misspelt words and grammar issues as you type",
  enabled: () => true, checked: (_s, editor) => proofingOn(editor), apply: (on) => ({ value: on }),
};

export const review: TabDef = {
  name: "Review",
  keytip: "R",
  groups: [
    // Proofing and Language as the DOCX editor's Review tab has them (the office kit's pane, menu and labels).
    { id: "proofing", title: "Proofing", icon: "spelling", controls: [big("review.spelling", { label: "Spelling &\nGrammar", icon: "spelling", keytip: "SP" }), stack(small("review.thesaurus", { label: "Thesaurus", icon: "thesaurus", keytip: "E" }), checkAsYouType)] },
    { id: "accessibility", title: "Accessibility", icon: "accessibility", controls: [big("review.accessibility", { cmd: "ui.dialog", params: { name: "accessibility" }, label: "Check\nAccessibility", icon: "accessibility", keytip: "A1" })] },
    { id: "language", title: "Language", icon: "language", controls: [menu("Language", languageMenuItems({ mark: "format.language", all: "format.languageAll", dictionary: "review.dictionary" }), { size: "large", icon: "language", keytip: "U" })] },
    {
      id: "comments", title: "Comments", icon: "comment", priority: 2,
      controls: [
        big("comment.add", { label: "New\nComment", icon: "newComment", keytip: "C" }),
        stack(small("comment.delete", { label: "Delete", icon: "deleteComment" }), small("comment.prev", { label: "Previous", icon: "previousComment" }), small("comment.next", { label: "Next", icon: "nextComment" })),
        big("ui.pane", { label: "Show\nComments", icon: "showComments", params: { id: "comments" }, keytip: "P" }),
      ],
    },
    {
      id: "compare", title: "Compare", icon: "compare",
      controls: [big("review.compare", { label: "Compare", icon: "compare", keytip: "M" }), stack(small("review.accept", { label: "Accept", icon: "accept" }), small("review.reject", { label: "Reject", icon: "reject" }), small("review.endCompare", { label: "End Review", icon: "close" }))],
    },
  ],
};

const modeIs = (m: string) => (s: { view: { mode: string } }) => s.view.mode === m;
export const view: TabDef = {
  name: "View",
  keytip: "W",
  groups: [
    {
      id: "views", title: "Presentation Views", icon: "normalView", priority: 3,
      controls: [
        big("view.normal", { label: "Normal", icon: "normalView", checked: modeIs("normal"), keytip: "I" }),
        big("view.slideSorter", { label: "Slide\nSorter", icon: "slideSorter", checked: modeIs("sorter"), keytip: "D" }),
        big("view.readingView", { label: "Reading\nView", icon: "readingView", checked: modeIs("reading"), keytip: "E" }),
      ],
    },
    {
      id: "masters", title: "Master Views", icon: "slideMaster",
      controls: [
        big("view.slideMaster", { label: "Slide\nMaster", icon: "slideMaster", keytip: "M" }),
        stack(small("view.handoutMaster", { label: "Handout Master", icon: "handoutMaster", keytip: "H" }), small("view.notesMaster", { label: "Notes Master", icon: "notesMaster", keytip: "O" })),
      ],
    },
    {
      id: "show", title: "Show", icon: "ruler", priority: 2, launcher: { cmd: "ui.dialog", params: { name: "gridOptions" }, tip: "Grid and Guides" },
      controls: [
        stack(
          { type: "check", cmd: "view.ruler", label: "Ruler", checked: (s) => s.view.rulers, apply: (on) => ({ value: on }) },
          { type: "check", cmd: "view.gridlines", label: "Gridlines", checked: (s) => s.view.gridlines, apply: (on) => ({ value: on }) },
          { type: "check", cmd: "view.guides", label: "Guides", checked: (s) => !!s.view.extra?.guides, apply: (on) => ({ value: on }) },
        ),
        stack(small("guide.add", { label: "Add Guide", icon: "guides" }), small("ui.dialog", { label: "Grid Settings…", icon: "gridlines", params: { name: "gridOptions" } })),
        big("view.notesPane", { label: "Notes", icon: "notes", checked: (s) => !!s.view.extra?.notesPane, keytip: "N" }),
      ],
    },
    {
      id: "zoom", title: "Zoom", icon: "zoom", priority: 1,
      controls: [big("ui.dialog", { label: "Zoom", icon: "zoom", params: { name: "zoom" }, keytip: "Q" }), big("view.fit", { label: "Fit to\nWindow", icon: "fitWindow", keytip: "W" })],
    },
    { id: "window", title: "Window", icon: "switchWindows", controls: [big("window.next", { label: "Switch\nWindows", icon: "switchWindows" })] },
  ],
};


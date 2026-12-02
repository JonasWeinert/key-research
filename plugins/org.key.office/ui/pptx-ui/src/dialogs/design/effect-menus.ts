// Ribbon menus built from the engine when opened: Transitions' and Animations' Effect Options list
// the current effect's own options (`transition.list` / `animation.list`, egui
// `transition_effect_rows` / `animation_effect_rows`), and Design's Colors, Fonts and Effects the
// theme gallery's schemes (`design.themes`), Colors and Fonts ending with the row that opens their dialog.
import { arr, obj, query, str } from "@key/office-kit/dialogs/engine";
import { heading, item, sep, type MenuItem, type MenuSpec } from "@key/office-kit/ribbon/model";
import type { EditorController } from "@key/office-kit/state/editor";
import { animationInfo, animationList, animationOptionLabel, readAnimations, readTransition, targetAnimation, transitionList, transitionOptionLabel } from "./util";

const selected = (editor: EditorController): number[] => {
  const s = editor.state.selection as { shapes?: unknown };
  return Array.isArray(s.shapes) ? s.shapes.filter((x): x is number => typeof x === "number") : [];
};

/** Rows for a transition's options, the current one checked. */
export function transitionRows(kind: string, options: string[], current: string): MenuItem[] {
  return options.map((o) => item("transition.options", transitionOptionLabel(kind, o), { option: o }, { checked: () => o === current }));
}

export const transitionEffectMenu: MenuSpec = async (_s, editor) => {
  const more = item("transition.options", "Effect Options…");
  try {
    const [list, slide] = await Promise.all([query(editor, "transition.list"), query(editor, "slide.inspect", {})]);
    const t = readTransition(slide);
    const rows = transitionRows(t.kind, transitionList(list).find((x) => x.id === t.kind)?.options ?? [], t.option);
    return rows.length ? [...rows, sep, more] : [heading("This transition has no options"), more];
  } catch {
    return [more];
  }
};

const TEXT_BUILDS: [string, string][] = [["asOne", "As One Object"], ["byParagraph", "By Paragraph"]];

export const animationEffectMenu: MenuSpec = async (_s, editor) => {
  const more = item("animation.options", "Effect Options…");
  try {
    const [anims, list] = await Promise.all([query(editor, "animation.get", {}), query(editor, "animation.list")]);
    const a = targetAnimation(readAnimations(anims), selected(editor));
    if (!a) return [heading("Select an animated object"), more];
    const options = animationInfo(animationList(list), a.effect, a.class)?.options ?? [];
    const rows: MenuItem[] = options.map((o) => item("animation.options", animationOptionLabel(a.effect, o), { option: o }, { checked: () => o === a.option }));
    const builds: MenuItem[] = [heading("Sequence"), ...TEXT_BUILDS.map(([id, label]) => item("animation.options", label, { textBuild: id }, { checked: () => a.textBuild === id }))];
    return [...(rows.length ? [heading("Direction"), ...rows, sep] : []), ...builds, sep, more];
  } catch {
    return [more];
  }
};

export const colorsMenu: MenuSpec = async (_s, editor) => {
  const more = item("design.colors", "Customize Colors…", undefined, { icon: "themeColors" });
  try {
    const names = arr(obj(await query(editor, "design.themes")).colorSchemes).map((n) => str(n)).filter(Boolean);
    return [...names.map((name) => item("design.colors", name, { name }, { preview: true })), sep, more];
  } catch {
    return [more];
  }
};

export const fontsMenu: MenuSpec = async (_s, editor) => {
  const more = item("design.fonts", "Customize Fonts…", undefined, { icon: "themeFonts" });
  try {
    const schemes = arr(obj(await query(editor, "design.themes")).fontSchemes).map(obj);
    return [
      ...schemes.filter((f) => str(f.name)).map((f) => item("design.fonts", str(f.name), { name: str(f.name) }, { preview: true, tip: `${str(f.major)} / ${str(f.minor)}` })),
      sep,
      more,
    ];
  } catch {
    return [more];
  }
};

export const effectsMenu: MenuSpec = async (_s, editor) => {
  try {
    const names = arr(obj(await query(editor, "design.themes")).effectSchemes).map((n) => str(n)).filter(Boolean);
    return names.length ? names.map((name) => item("design.effects", name, { name }, { preview: true })) : [heading("This theme has no effect schemes")];
  } catch {
    return [heading("This theme has no effect schemes")];
  }
};

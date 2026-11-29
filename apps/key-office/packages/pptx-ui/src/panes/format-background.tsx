// Format Background pane (egui panels/background.rs): the current slide's background as a solid
// (colour, transparency), gradient, picture or texture, or pattern fill; Hide background graphics;
// Apply to All and Reset Background. Every change runs `design.background` (one undo step).
//
// The host reports a slide's background as drawn (`slide.inspect`): its solid colour, else only its
// kind. A gradient, pattern or picture made here is remembered for the session so its editor shows
// it; one from the file starts its editor from PowerPoint's defaults.
import { useState } from "react";
import { Check, Radios, Row } from "@key/office-kit/dialogs/form";
import { GradientFill, SolidFill, defaultGradient, type Gradient, type ShapeFill } from "@key/office-kit/panes/fill-line";
import { Notice, PaneButton, Placeholder, read, useLive } from "@key/office-kit/panes/kit";
import type { EditorController } from "@key/office-kit/state/editor";
import { useDeck } from "../state/controller";
import { deckTheme, errorOf, pane, pickPicture, runIn } from "./common";
import { Group } from "./fields";
import { PatternEditor, PictureFillEditor } from "./format-shape";
import { gradientParam, hexParam, type PatternView, type PictureFillView, type Theme } from "./model";

type Kind = "solid" | "gradient" | "picture" | "pattern";
interface Loaded {
  slideId: number;
  kind: Kind | null;
  color: string | null;
  hidden: boolean;
  theme: Theme;
}

/** What this session last set on each slide (by slide id): the editors start from it. */
const made = new Map<number, { gradient?: Gradient; pattern?: PatternView; transparency?: number; picture?: Partial<PictureFillView> }>();

async function load(editor: EditorController): Promise<Loaded> {
  const [slide, theme, states] = await Promise.all([
    read<{ id: number; background?: unknown }>(editor, "slide.inspect"),
    deckTheme(editor),
    editor.client.run("cmd.states", { doc: editor.state.doc, ids: ["design.hideBackgroundGraphics"] }).catch(() => ({}) as Record<string, { checked?: boolean }>),
  ]);
  const bg = slide?.background;
  const color = typeof bg === "string" && bg.startsWith("#") ? bg : null;
  const kind: Kind | null = color ? "solid" : bg === "gradient" || bg === "picture" || bg === "pattern" ? bg : null;
  return { slideId: Number(slide?.id ?? -1), kind, color, hidden: !!(states as Record<string, { checked?: boolean }>)["design.hideBackgroundGraphics"]?.checked, theme };
}

function FormatBackground({ editor }: { editor: EditorController }) {
  const current = useDeck((d) => d.current, editor as never);
  const { data, error, reload } = useLive(editor, () => load(editor), [current]);
  const [failure, setFailure] = useState<string | null>(null);
  const run = async (id: string, params: unknown) => {
    try {
      setFailure(null);
      await runIn(editor, id, params);
    } catch (e) {
      setFailure(errorOf(e));
    }
    reload();
  };
  if (error) return <Notice tone="bad">{error}</Notice>;
  if (!data) return data === undefined ? null : <Placeholder>Open a slide to format its background.</Placeholder>;
  const memo = made.get(data.slideId) ?? {};
  const keep = (m: Partial<typeof memo>) => made.set(data.slideId, { ...memo, ...m });
  const bg = (params: Record<string, unknown>) => run("design.background", params);
  const gradient = memo.gradient ?? { ...defaultGradient(data.theme), rotateWithShape: false };
  const pattern: PatternView = memo.pattern ?? { preset: "pct20", fg: data.theme[4] ?? "#4472C4", bg: data.theme[1] ?? "#FFFFFF", fgRef: { base: { kind: "scheme", slot: "accent1" } }, bgRef: { base: { kind: "scheme", slot: "bg1" } } };
  const picture: PictureFillView = { transparency: 0, tile: false, tx: 0, ty: 0, sx: 100, sy: 100, align: "tl", mirror: "none", stretch: [0, 0, 0, 0], rotateWithShape: false, ...memo.picture };
  const pick = async (k: Kind) => {
    if (k === data.kind) return;
    if (k === "solid") await bg({ color: "bg1" });
    if (k === "gradient") {
      keep({ gradient });
      await bg({ gradient: gradientParam(gradient) });
    }
    if (k === "pattern") {
      keep({ pattern });
      await bg({ pattern: { preset: pattern.preset, fg: "accent1", bg: "bg1" } });
    }
    if (k === "picture") {
      const picked = await pickPicture(editor).catch(() => null);
      if (picked) await bg(picked);
    }
  };
  const solid: ShapeFill = { type: "solid", color: (data.color ?? "#FFFFFF").slice(1), transparency: memo.transparency ?? 0 };
  return (
    <div className="kpxp-format">
      {failure && <Notice tone="bad">{failure}</Notice>}
      <Group title="Fill">
        <Radios
          value={data.kind ?? ("" as Kind)}
          onChange={(k) => void pick(k)}
          options={[
            { value: "solid", label: "Solid fill" },
            { value: "gradient", label: "Gradient fill" },
            { value: "picture", label: "Picture or texture fill" },
            { value: "pattern", label: "Pattern fill" },
          ]}
        />
        {data.kind === "solid" && (
          <SolidFill
            fill={solid}
            label="Background color"
            apply={(f) => {
              if (f?.type !== "solid") return;
              const t = f.transparency ?? 0;
              keep({ transparency: t });
              void bg(f.color.toUpperCase() === solid.color.toUpperCase() ? { transparency: t / 100 } : { color: hexParam(f.color), ...(t ? { transparency: t / 100 } : {}) });
            }}
          />
        )}
        {data.kind === "gradient" && (
          <GradientFill
            g={gradient}
            theme={data.theme}
            rotateWithShape={false}
            apply={(f) => {
              if (f?.type !== "gradient") return;
              keep({ gradient: f });
              void bg({ gradient: gradientParam(f) });
            }}
          />
        )}
        {data.kind === "pattern" && (
          <PatternEditor
            pattern={pattern}
            apply={(p) => {
              const picked = (v: unknown) => typeof v === "string" && v.startsWith("#");
              keep({ pattern: { preset: p.preset, fg: picked(p.fg) ? String(p.fg) : pattern.fg, bg: picked(p.bg) ? String(p.bg) : pattern.bg, fgRef: picked(p.fg) ? { base: { kind: "rgb", rgb: rgbObject(String(p.fg)) } } : pattern.fgRef, bgRef: picked(p.bg) ? { base: { kind: "rgb", rgb: rgbObject(String(p.bg)) } } : pattern.bgRef } });
              void bg({ pattern: p });
            }}
          />
        )}
        {data.kind === "picture" && (
          <PictureFillEditor
            editor={editor}
            pf={picture}
            command="design.background"
            background
            run={async (id, params) => {
              const p = params as Record<string, unknown>;
              const props = p.pictureProps as Partial<PictureFillView & { offsetX: number; offsetY: number; scaleX: number; scaleY: number }> | undefined;
              if (typeof p.transparency === "number") keep({ picture: { ...memo.picture, transparency: Math.round(p.transparency * 100) } });
              if (props) {
                const next: Partial<PictureFillView> = { ...memo.picture };
                if (props.tile !== undefined) next.tile = props.tile;
                if (props.offsetX !== undefined) next.tx = props.offsetX;
                if (props.offsetY !== undefined) next.ty = props.offsetY;
                if (props.scaleX !== undefined) next.sx = Math.round(props.scaleX * 100);
                if (props.scaleY !== undefined) next.sy = Math.round(props.scaleY * 100);
                if (props.align !== undefined) next.align = props.align;
                if (props.mirror !== undefined) next.mirror = props.mirror;
                if (props.stretch !== undefined) next.stretch = (props.stretch as number[]).map((v) => Math.round(v * 100));
                keep({ picture: next });
              }
              await run(id, params);
            }}
          />
        )}
        {!data.kind && <p className="kpxp-hint">This slide's background comes from its layout. Choose a fill to give it one of its own.</p>}
      </Group>
      <Group>
        <Row>
          <Check checked={data.hidden} onChange={(hide) => void run("design.hideBackgroundGraphics", { hide })} label="Hide background graphics" />
        </Row>
      </Group>
      <div className="kdxp-actions">
        <PaneButton title="Give every slide this background" onClick={() => void bg({ copy: true })}>
          Apply to All
        </PaneButton>
        <PaneButton
          title="Use the layout's background again"
          onClick={() => {
            made.delete(data.slideId);
            void bg({ reset: true });
          }}
        >
          Reset Background
        </PaneButton>
      </div>
    </div>
  );
}

const rgbObject = (hex: string) => {
  const n = parseInt(hex.replace("#", ""), 16) || 0;
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 255 };
};

pane({ id: "formatBackground", title: "Format Background", side: "right", width: 300, component: FormatBackground });

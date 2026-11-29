// Format Shape › Effects (egui format_shape.rs `effects_tab`, effect_presets.rs, three_d.rs):
// Shadow, Reflection, Glow and Soft Edges presets with their sliders, 3-D Format and 3-D Rotation.
// Every control runs `shape.effects`; the *Props keys adjust the current effect. The effects are the
// patch's (resolved, a theme's included), nothing pressed where the selected shapes differ.
import { Choice, Row, type Option } from "@key/office-kit/dialogs/form";
import { ColorInput } from "@key/office-kit/dialogs/color";
import { css, PresetSelect } from "@key/office-kit/panes/fill-line";
import { PaneButton } from "@key/office-kit/panes/kit";
import { hexParam, presetLabel, selectionEffects, type Bevel } from "./model";
import { Group, MaybeNum, SliderRow, Strip } from "./fields";
import type { Inspected, Run } from "./format-shape";

const SHADOWS = [
  { value: "none", label: "No shadow" },
  { value: "outer", label: "Outer shadow" },
  { value: "bottom", label: "Bottom shadow" },
  { value: "center", label: "Centered shadow" },
  { value: "inner", label: "Inner shadow" },
  { value: "perspective", label: "Perspective shadow" },
];
const REFLECTIONS = [
  { value: "none", label: "No reflection" },
  { value: "tight", label: "Tight reflection" },
  { value: "half", label: "Half reflection" },
  { value: "full", label: "Full reflection" },
];
/** The glow radii (pt) the ribbon's Glow menu offers; 0 is none. */
const GLOWS = [0, 5, 8, 11, 18];
/** The soft-edge radii (pt) the ribbon's Soft Edges menu offers; 0 is none. */
const SOFT_EDGES = [0, 1, 2.5, 5, 10, 25];

const BEVELS = ["circle", "relaxedInset", "cross", "coolSlant", "angle", "softRound", "convex", "slope", "divot", "riblet", "hardEdge", "artDeco"];
const MATERIALS = ["warmMatte", "matte", "plastic", "metal", "dkEdge", "softEdge", "flat", "legacyWireframe", "powder", "translucentPowder", "clear", "softmetal"];
const LIGHTS = ["threePt", "balanced", "soft", "harsh", "flood", "contrasting", "morning", "sunrise", "sunset", "chilly", "freezing", "flat", "twoPt", "glow", "brightRoom"];
const CAMERAS = [
  "orthographicFront", "isometricTopUp", "isometricTopDown", "isometricBottomUp", "isometricBottomDown", "isometricLeftUp", "isometricLeftDown", "isometricRightUp", "isometricRightDown",
  "obliqueTopLeft", "obliqueTopRight", "obliqueBottomLeft", "obliqueBottomRight", "perspectiveFront", "perspectiveLeft", "perspectiveRight", "perspectiveAbove", "perspectiveBelow",
  "perspectiveAboveLeftFacing", "perspectiveAboveRightFacing", "perspectiveContrastingLeftFacing", "perspectiveContrastingRightFacing", "perspectiveHeroicLeftFacing", "perspectiveHeroicRightFacing",
  "perspectiveHeroicExtremeLeftFacing", "perspectiveHeroicExtremeRightFacing", "perspectiveRelaxed", "perspectiveRelaxedModerately",
];
const named = (list: string[], extra?: string): Option<string>[] => {
  const all = extra && !list.includes(extra) ? [...list, extra] : list;
  return all.map((v) => ({ value: v, label: v === "none" ? "None" : presetLabel(v) }));
};

export function EffectsTab({ data, run }: { data: Inspected; run: Run }) {
  const fx = selectionEffects(data.format, data.shape, data.theme);
  const mixed = fx.mixed;
  const effects = (p: Record<string, unknown>) => void run("shape.effects", p);
  const props = (key: string, p: Record<string, unknown>) => effects({ [key]: p });
  const s = fx.shadow;
  const r = fx.reflection;
  const g = fx.glow;
  return (
    <>
      {mixed && <p className="kpxp-hint">The selected shapes have different effects.</p>}
      <Group title="Shadow">
        <Strip label="Shadow presets" value={mixed ? null : (s?.preset ?? "none")} options={SHADOWS.map((o) => ({ ...o, face: <span className="kpxp-fx" data-shadow={o.value} /> }))} onPick={(shadow) => effects({ shadow })} />
        {s && (
          <>
            <Row label="Color">
              <ColorInput value={css(s.color)} empty={null} label="Shadow color" onChange={(c) => c.startsWith("#") && props("shadowProps", { color: hexParam(c) })} />
            </Row>
            <SliderRow label="Transparency" value={s.transparency} min={0} max={100} unit="%" onCommit={(v) => props("shadowProps", { transparency: v / 100 })} />
            <SliderRow label="Size" value={s.size} min={1} max={200} unit="%" onCommit={(v) => props("shadowProps", { size: v / 100 })} />
            <SliderRow label="Blur" value={s.blur} min={0} max={100} unit="pt" digits={1} onCommit={(v) => props("shadowProps", { blur: v })} />
            <SliderRow label="Angle" value={s.angle} min={0} max={359} unit="°" onCommit={(v) => props("shadowProps", { dir: v })} />
            <SliderRow label="Distance" value={s.distance} min={0} max={200} unit="pt" digits={1} onCommit={(v) => props("shadowProps", { dist: v })} />
          </>
        )}
      </Group>
      <Group title="Reflection">
        <Strip label="Reflection presets" value={mixed ? null : r ? reflectionPreset(r.size) : "none"} options={REFLECTIONS.map((o) => ({ ...o, face: <span className="kpxp-fx" data-reflection={o.value} /> }))} onPick={(reflection) => effects({ reflection })} />
        {r && (
          <>
            <SliderRow label="Transparency" value={r.transparency} min={0} max={100} unit="%" onCommit={(v) => props("reflectionProps", { transparency: v / 100 })} />
            <SliderRow label="Size" value={r.size} min={0} max={100} unit="%" onCommit={(v) => props("reflectionProps", { size: v / 100 })} />
            <SliderRow label="Distance" value={r.distance} min={0} max={100} unit="pt" digits={1} onCommit={(v) => props("reflectionProps", { dist: v })} />
            <SliderRow label="Blur" value={r.blur} min={0} max={100} unit="pt" digits={1} onCommit={(v) => props("reflectionProps", { blur: v })} />
          </>
        )}
      </Group>
      <Group title="Glow">
        <Strip label="Glow presets" value={mixed ? null : g ? (GLOWS.includes(g.radius) ? g.radius : null) : 0} options={GLOWS.map((v) => ({ value: v, label: v ? `${v} pt glow` : "No glow", face: <span className="kpxp-fx" data-glow={v ? "on" : "none"} style={{ ["--kpxp-r" as string]: `${Math.min(6, v / 3)}px` }} /> }))} onPick={(v) => effects(v ? { glowProps: { radius: v } } : { glow: "none" })} />
        {g && (
          <>
            <Row label="Color">
              <ColorInput value={css(g.color)} empty={null} label="Glow color" onChange={(c) => c.startsWith("#") && props("glowProps", { color: hexParam(c) })} />
            </Row>
            <SliderRow label="Size" value={g.radius} min={0} max={150} unit="pt" digits={1} onCommit={(v) => (v ? props("glowProps", { radius: v }) : effects({ glow: "none" }))} />
            <SliderRow label="Transparency" value={g.transparency} min={0} max={100} unit="%" onCommit={(v) => props("glowProps", { transparency: v / 100 })} />
          </>
        )}
      </Group>
      <Group title="Soft Edges">
        <Strip label="Soft edge presets" value={!mixed && SOFT_EDGES.includes(fx.softEdge) ? fx.softEdge : null} options={SOFT_EDGES.map((v) => ({ value: v, label: v ? `${v} pt soft edges` : "No soft edges", face: <span className="kpxp-fx" data-soft={v ? "on" : "none"} style={{ ["--kpxp-r" as string]: `${Math.min(6, v / 2)}px` }} /> }))} onPick={(softEdges) => effects({ softEdges })} />
        {!mixed && <SliderRow label="Size" value={fx.softEdge} min={0} max={100} unit="pt" digits={1} onCommit={(softEdges) => effects({ softEdges })} />}
      </Group>
      <ThreeDSections data={data} run={run} mixed={mixed} />
      <div className="kdxp-actions">
        <PaneButton onClick={() => effects({ reset: true })}>Reset Effects</PaneButton>
      </div>
    </>
  );
}

/** Reflection's preset from its size (Tight 1/3 or so, Half about a half, Full the whole shape). */
function reflectionPreset(size: number): string | null {
  if (size <= 40) return "tight";
  if (size <= 75) return "half";
  return "full";
}

/** 3-D Format and 3-D Rotation from the first shape's model (the patch says only whether there is
 *  3-D); blank and "Mixed" where the selected shapes' effects differ. */
function ThreeDSections({ data, run, mixed }: { data: Inspected; run: Run; mixed: boolean }) {
  const t = selectionEffects(data.format, data.shape, data.theme).threeD;
  const three = (p: Record<string, unknown>) => void run("shape.effects", { threeD: p });
  const num = (label: string, value: number, key: string, unit: string, min = -4000, max = 4000) => (
    <Row label={label}>
      <MaybeNum value={mixed ? null : value} onChange={(v) => (mixed || v !== value) && three({ [key]: v })} min={min} max={max} step={1} unit={unit} digits={1} width={60} />
    </Row>
  );
  const select = (value: string, options: Option<string>[], apply: (v: string) => void) =>
    mixed ? <PresetSelect value="" options={options} mixed onChange={apply} /> : <Choice value={value} options={options} onChange={apply} />;
  const bevel = (label: string, key: "bevelTop" | "bevelBottom", b: Bevel | null) => (
    <>
      <Row label={label}>{select(b?.preset ?? "none", named(["none", ...BEVELS], b?.preset), (v) => three({ [key]: v }))}</Row>
      {b && !mixed && (
        <>
          {num("Width", b.w, `${key}W`, "pt", 0, 1584)}
          {num("Height", b.h, `${key}H`, "pt", 0, 1584)}
        </>
      )}
    </>
  );
  return (
    <>
      <Group title="3-D Format">
        {bevel("Top bevel", "bevelTop", t.top)}
        {bevel("Bottom bevel", "bevelBottom", t.bottom)}
        {num("Depth", t.depth, "depth", "pt", 0, 1584)}
        {num("Contour", t.contour, "contour", "pt", 0, 1584)}
        <Row label="Material">{select(t.material, named(MATERIALS, t.material), (material) => three({ material }))}</Row>
        <Row label="Lighting">{select(t.lighting, named(LIGHTS, t.lighting), (lighting) => three({ lighting }))}</Row>
      </Group>
      <Group title="3-D Rotation">
        <Row label="Presets">{select(t.camera, named(CAMERAS, t.camera), (camera) => three({ camera }))}</Row>
        {num("X Rotation", t.rotX, "rotX", "°", 0, 359.9)}
        {num("Y Rotation", t.rotY, "rotY", "°", 0, 359.9)}
        {num("Z Rotation", t.rotZ, "rotZ", "°", 0, 359.9)}
        {num("Distance from ground", t.z, "z", "pt")}
        <Row>
          <PaneButton disabled={!t.present && !mixed} onClick={() => three({ reset: true })}>
            Reset 3-D
          </PaneButton>
        </Row>
      </Group>
    </>
  );
}

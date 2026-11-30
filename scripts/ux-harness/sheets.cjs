// Contact sheets: one image per surface (and per scheme when it has both), each tile labelled
// with its arrangement and pane width. Uses ImageMagick's `magick montage` when it is installed;
// without it the sheets are skipped and the single screenshots remain.
const { execFileSync } = require("node:child_process");
const { mkdir } = require("node:fs/promises");
const path = require("node:path");

async function contactSheets(shots, dir) {
  await mkdir(dir, { recursive: true });
  const groups = new Map();
  for (const s of shots) {
    const key = `${s.surface}${s.file.includes("/overlays/") ? "--overlays" : s.scheme === "dark" ? "--dark" : "--light"}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  const written = [];
  for (const [key, list] of groups) {
    const out = path.join(dir, `${key}.png`);
    const args = [];
    for (const s of list) args.push("-label", s.label.replace(/·/g, "|"), s.file);
    try {
      execFileSync("magick", ["montage", ...args, "-tile", "4x", "-geometry", "720x450+8+8", "-pointsize", "18", "-background", "#e2e2e6", out], { stdio: "ignore" });
      written.push(out);
    } catch {}
  }
  return written;
}

module.exports = { contactSheets };

// `node scripts/ux-harness/sheets.cjs [out-dir]` rebuilds the sheets from the screenshots
// already in panes/, overlays/ and modals/ (file names are <surface>--<config>--<rest>.png).
if (require.main === module) {
  const { readdirSync, existsSync } = require("node:fs");
  const out = path.resolve(process.argv[2] || path.join(__dirname, "../../target/ux-review"));
  const shots = [];
  for (const sub of ["panes", "overlays", "modals"]) {
    const dir = path.join(out, sub);
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".png")).sort()) {
      const [surface, config, rest = ""] = f.replace(/\.png$/, "").split("--");
      const scheme = rest === "dark" ? "dark" : "light";
      const group = sub === "modals" && surface.startsWith("settings-") ? surface.split("-").slice(0, 2).join("-") : surface;
      const label = sub === "modals" && group !== surface ? `${surface.slice(group.length + 1)} | ${config}` : `${config}${sub === "overlays" ? ` | ${rest}` : ""}`;
      shots.push({ surface: group, file: path.join(dir, f), label, scheme });
    }
  }
  contactSheets(shots, path.join(out, "sheets")).then((w) => console.log(`${w.length} sheets in ${path.join(out, "sheets")}`));
}

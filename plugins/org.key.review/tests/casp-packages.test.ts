// The CASP packages' builder (scripts/casp-packages.mjs): questions, hints and answer options
// are taken verbatim from the form, numbered as the form numbers them (Word's list numbers and
// typed ones), sub-questions keep their stem, and the shipped packages match the downloaded forms.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

type Para = { text: string; label: string | null; bullet: boolean };
type Item = { id: string; wording: string; hints: string[]; stem?: string; answers: string };
type Built = { package: { title: string; version: string; citation: { token: string }; domains: { label: string; intro?: string[]; items: Item[] }[]; answers: Record<string, { id: string; label: string }[]>; instructions: string[]; summary: string[] }; cites: string };
const casp = (await import("../scripts/casp-packages.mjs" as string)) as {
  parse(paras: Para[], o: Record<string, string>): Built;
  folderParts(folder: string): { id: string; version: string };
  names(cited: string, title: string): boolean;
};

// An invented form laid out as CASP's are (no CASP wording).
const p = (text: string, label: string | null = null, bullet = false): Para => ({ text, label, bullet });
const boxes = p(" FORMCHECKBOX Yes  FORMCHECKBOX  No  FORMCHECKBOX  Can’t Tell".replace(/\s+/g, " ").trim());
const form: Para[] = [
  p("123CASP Checklist:"),
  p("For invented studies"),
  p("Reviewer Name:"),
  p("Read the invented paper twice."),
  p("Section A: Is the invented study sound?"),
  p("Was the invented question clear?", "1."),
  boxes,
  p("CONSIDER:"),
  p("a hint in a list", null, true),
  p("Was the invented method"),
  p("fit for purpose?"),
  boxes,
  p("(a) Did the invented authors count?", "3."),
  boxes,
  p("b) Did they count twice?"),
  boxes,
  p("Section B: What came out?"),
  p("Were all invented parts there?", "4."),
  p("Part one", "a)"),
  boxes,
  p("Part two", "b)"),
  boxes,
  p("4.1 A typed number"),
  boxes,
  p("a closing hint", null, true),
  p("An unnumbered last question?"),
  boxes,
  p("APPRAISAL SUMMARY: Sum it up."),
  p("Referencing recommendation:"),
  p("Critical Appraisal Skills Programme (2024). CASP (insert name of checklist i.e. other invented Checklist.) [online] Available at: insert URL. Accessed: insert date accessed."),
  p("©CASP this work is licensed under the Creative Commons Attribution – Non-Commercial- Share A like. To view a copy of this licence, visit https://creativecommons.org/licenses/by-nc-sa/4.0/"),
];

it("takes each question, its hints and its answer options as the form words and numbers them", () => {
  const built = casp.parse(form, { id: "casp-invented", folder: "casp-invented-2024", version: "2024", url: "https://casp-uk.net/x/", document: "https://casp-uk.net/x.docx", retrieved: "2026-12-01" });
  const pkg = built.package;
  expect(pkg.title).toBe("CASP Checklist: For invented studies");
  expect(pkg.instructions).toEqual(["Read the invented paper twice."]);
  expect(pkg.summary).toEqual(["APPRAISAL SUMMARY: Sum it up."]);
  expect(pkg.answers.YNCT.map((a) => a.label)).toEqual(["Yes", "No", "Can’t Tell"]);
  const items = pkg.domains.flatMap((d) => d.items);
  expect(items.map((i) => i.id)).toEqual(["1", "2", "3a", "3b", "4a", "4b", "4.1", "5"]);
  expect(items[0].hints).toEqual(["CONSIDER:", "a hint in a list"]);
  // A question over two paragraphs is one question; typed letters stay in its wording.
  expect(items[1].wording).toBe("Was the invented method fit for purpose?");
  expect(items[2].wording).toBe("(a) Did the invented authors count?");
  expect(items[4]).toMatchObject({ wording: "Part one", stem: "Were all invented parts there?" });
  expect(items[6].hints).toEqual(["a closing hint"]);
  expect(items[7].wording).toBe("An unnumbered last question?");
  expect(pkg.domains.map((d) => d.label)).toEqual(["Section A: Is the invented study sound?", "Section B: What came out?"]);
  // The form's citation example names another checklist: reported, not used.
  expect(built.cites).toBe("other invented");
  expect(casp.names(built.cites, pkg.title)).toBe(false);
  expect(pkg.citation.token).toBe("[@casp-invented-2024]");
});

it("reads a checklist's id and version from its download folder", () => {
  expect(casp.folderParts("casp-cohort-study-2024")).toEqual({ id: "casp-cohort-study", version: "2024" });
  expect(casp.folderParts("casp-clinical-prediction-rule-2024")).toEqual({ id: "casp-clinical-prediction-rule", version: "2024" });
  expect(casp.folderParts("casp-case-control-study-october-2026")).toEqual({ id: "casp-case-control-study", version: "October 2026" });
  expect(casp.folderParts("casp-systematic-reviews-checklist-2024")).toEqual({ id: "casp-systematic-reviews", version: "2024" });
  expect(casp.names("case-control study", "CASP Checklist: For case control studies")).toBe(true);
});

const downloads = fileURLToPath(new URL("../crates/key-review/rob-tools/downloads/casp-cohort-study-2024/checklist.docx", import.meta.url));
it.skipIf(!existsSync(downloads))("ships packages that match the downloaded forms word for word", () => {
  const script = fileURLToPath(new URL("../scripts/casp-packages.mjs", import.meta.url));
  expect(() => execFileSync(process.execPath, [script, "--check"], { stdio: "pipe" })).not.toThrow();
});

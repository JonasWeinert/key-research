// Headless (no Electron): the DOCX engine's Language data in Key. key-office-host, built with
// craft-i18n's language-data (CRAFT_I18N_DIR, build-backend.mjs) and given Key's bundled
// Language packs (KEY_DOCX_LANGUAGE_PACKS, vendor/craft-i18n/language-packs), marks misspelled
// words in English, Spanish and Polish paragraphs with the right suggestions, leaves correct
// German alone (its only dictionary is GPL and not bundled: LICENSES.md), and hyphenates
// German, Polish and Spanish automatically once Layout › Hyphenation is on. Prints the host's
// RSS after each language, and fails above KEY_DOCX_LANGUAGE_RSS_MB (default 400).
//
//   node scripts/smoke-docx-language.cjs [--json]
//
// KEY_OFFICE_HOST_EXECUTABLE picks the host (default: the debug build).
const { spawn, execFileSync } = require("node:child_process");
const { existsSync } = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const root = path.resolve(__dirname, "../../../../..");
const host = process.env.KEY_OFFICE_HOST_EXECUTABLE ?? path.join(root, "apps/key/src-tauri/target/debug/key-office-host");
const packs = process.env.KEY_DOCX_LANGUAGE_PACKS ?? path.join(root, "vendor/craft-i18n/language-packs");
if (!existsSync(host)) throw Error(`key-office-host is not built (${host}); run npm run build:backend`);
if (!existsSync(packs)) throw Error(`no Language packs at ${packs}; run node tools/vendor-update.mjs fetch craft-i18n`);
const RSS_LIMIT_MB = Number(process.env.KEY_DOCX_LANGUAGE_RSS_MB ?? 400);

const child = spawn(host, [], { stdio: ["pipe", "pipe", "inherit"], env: { ...process.env, KEY_DOCX_LANGUAGE_PACKS: packs, KEY_DOCX_RECOVERY_DIR: "" } });
let buffer = Buffer.alloc(0);
let next = 1;
const pending = new Map();
child.stdout.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  for (;;) {
    if (buffer.length < 4) return;
    const n = buffer.readUInt32LE(0);
    if (buffer.length < 4 + n) return;
    const header = JSON.parse(buffer.subarray(4, 4 + n));
    const total = 4 + n + (header.binaryLength ?? 0);
    if (buffer.length < total) return;
    const body = buffer.subarray(4 + n, total);
    buffer = buffer.subarray(total);
    const p = pending.get(header.id);
    if (!p) continue; // events
    pending.delete(header.id);
    const result = header.json ? JSON.parse(body) : header.result;
    header.ok ? p.resolve(result) : p.reject(new Error(`${p.command}: ${header.error}`));
  }
});
const call = (command, args = {}) =>
  new Promise((resolve, reject) => {
    const id = next++;
    pending.set(id, { resolve, reject, command });
    const header = Buffer.from(JSON.stringify({ id, command, args, headers: {}, binaryLength: 0 }));
    const prefix = Buffer.alloc(4);
    prefix.writeUInt32LE(header.length);
    child.stdin.write(Buffer.concat([prefix, header]));
  });
const run = async (doc, id, params = {}) => (await call("cmd.run", { doc, id, params })).value;
const rssMb = () => Math.round(Number(execFileSync("ps", ["-o", "rss=", "-p", String(child.pid)], { encoding: "utf8" }).trim()) / 1024);

/** A new document in `lang` holding `text` (one paragraph). */
async function document(lang, text) {
  const { doc } = await call("doc.new", {});
  await run(doc, "text.insert", { text });
  await run(doc, "review.language", { lang, scope: "document" });
  return doc;
}

/** Where each line of the first paragraph ends (the engine's offsets: UTF-8 bytes), and its text. */
async function lineEnds(doc) {
  await run(doc, "select.all");
  const { text } = await call("query", { doc, name: "selection" });
  const ends = [];
  let at = { block: 0, off: 0 };
  for (let guard = 0; guard < 500; guard++) {
    const line = await run(doc, "select.line", { pos: at });
    const end = Math.max(line.anchor.off, line.focus.off);
    if (end <= at.off || end >= Buffer.byteLength(text)) break;
    ends.push(end);
    at = { block: 0, off: end };
  }
  return { text, ends };
}
const letter = (c) => !!c && /\p{L}/u.test(c);
/** Text before and after a byte offset. */
const around = (text, off) => [Buffer.from(text).subarray(0, off).toString(), Buffer.from(text).subarray(off).toString()];
/** Lines that end inside a word: hyphenated (or a word longer than the line). */
const midWord = ({ text, ends }) =>
  ends.filter((e) => {
    const [before, after] = around(text, e);
    return letter(before.at(-1)) && letter(after[0]);
  });
/** The part of the word a hyphenated line ends with. */
const brokenAt = (text, e) => `${around(text, e)[0].split(/\s/).at(-1)}-`;

const CASES = [
  {
    lang: "en-US",
    text: "We recieve the results tomorrow and the commitee will meet afterwards to discuss them.",
    wrong: { recieve: "receive", commitee: "committee" },
    correct: ["results", "tomorrow", "afterwards"],
  },
  {
    lang: "es-ES",
    text: "La escuella de la ciudad tiene un libbro nuevo para los niños y una canción para trabajar.",
    wrong: { escuella: "escuela", libbro: "libro" },
    correct: ["ciudad", "niños", "canción", "trabajar"],
  },
  {
    lang: "pl-PL",
    text: "W naszym mieście jest nowa szkkoła, a w domu leży ksiąąka o wodzie i pracy.",
    wrong: { szkkoła: "szkoła", ksiąąka: "książka" },
    correct: ["mieście", "nowa", "domu", "leży", "wodzie"],
  },
  {
    // No German dictionary is bundled (GPL only), so nothing is marked; English must not be applied.
    lang: "de-DE",
    text: "Die Gesellschaft untersucht die Wirtschaftlichkeit der Energieversorgung in den Bundesländern.",
    wrong: {},
    correct: ["Gesellschaft", "Wirtschaftlichkeit", "Energieversorgung", "Bundesländern"],
  },
];

const HYPHENATION = {
  "de-DE":
    "Die Bundesregierung veröffentlichte gestern umfangreiche Untersuchungsergebnisse zur Wirtschaftlichkeit erneuerbarer Energieversorgungsunternehmen, zur Verkehrsinfrastrukturfinanzierung und zur Wettbewerbsfähigkeit mittelständischer Maschinenbaubetriebe. Die Arbeitsgemeinschaft der Verbraucherzentralen kritisierte die Versicherungsgesellschaften wegen undurchsichtiger Vertragsbedingungen und forderte Verbraucherschutzmaßnahmen sowie Informationsveranstaltungen in allen Landeshauptstädten.",
  "pl-PL":
    "Przedstawiciele samorządów województwa przedstawili szczegółowe sprawozdanie dotyczące niedofinansowania publicznych przedsiębiorstw komunikacyjnych, nieprzewidywalności przepisów podatkowych oraz konkurencyjności przedsiębiorstw przemysłowych. Stowarzyszenie konsumentów skrytykowało ubezpieczycieli za niezrozumiałe warunki umów i domagało się przeprowadzenia kampanii informacyjnych we wszystkich miastach wojewódzkich.",
  "es-ES":
    "Los representantes gubernamentales presentaron extraordinariamente detalladas investigaciones sobre la rentabilidad de las infraestructuras energéticas, la internacionalización de las pequeñas empresas manufactureras y la competitividad de los establecimientos comerciales. Las asociaciones de consumidores criticaron a las compañías aseguradoras por condiciones contractuales incomprensibles y reclamaron campañas informativas en todas las comunidades autónomas.",
};

(async () => {
  const report = { host, packs, rss: { start: rssMb() }, spelling: {}, hyphenation: {} };
  const packsList = await call("doc.new", {}).then(({ doc }) => run(doc, "proof.packs").catch((e) => ({ error: String(e) })));
  report.packsCommand = packsList;
  for (const c of CASES) {
    const doc = await document(c.lang, c.text);
    const issues = (await run(doc, "review.issues")).filter((i) => i.kind === "spelling");
    const marked = issues.map((i) => i.text);
    for (const [word, fix] of Object.entries(c.wrong)) {
      const issue = issues.find((i) => i.text === word);
      assert.ok(issue, `${c.lang}: "${word}" is not marked (marked: ${marked.join(", ") || "nothing"})`);
      const s = await run(doc, "review.suggestions", { pos: issue.start });
      assert.ok(s?.suggestions?.includes(fix), `${c.lang}: "${word}" suggests ${JSON.stringify(s?.suggestions)}, not "${fix}"`);
    }
    for (const word of c.correct) assert.ok(!marked.includes(word), `${c.lang}: the correct word "${word}" is marked`);
    report.spelling[c.lang] = { marked, suggestions: Object.fromEntries(await Promise.all(issues.map(async (i) => [i.text, (await run(doc, "review.suggestions", { pos: i.start }))?.suggestions?.slice(0, 3)]))) };
    report.rss[c.lang] = rssMb();
    await call("doc.close", { doc });
  }
  for (const [lang, text] of Object.entries(HYPHENATION)) {
    const doc = await document(lang, text);
    await run(doc, "layout.hyphenation", { value: false });
    const off = midWord(await lineEnds(doc));
    const settings = await run(doc, "layout.hyphenation", { value: true });
    assert.equal(settings.value, true, `${lang}: hyphenation did not turn on`);
    const lines = await lineEnds(doc);
    const on = midWord(lines);
    assert.equal(off.length, 0, `${lang}: lines end inside words with hyphenation off`);
    assert.ok(on.length > 0, `${lang}: no line is hyphenated with automatic hyphenation on (${lines.ends.length + 1} lines)`);
    report.hyphenation[lang] = { lines: lines.ends.length + 1, hyphenated: on.map((e) => brokenAt(lines.text, e)) };
    report.rss[`hyphenation ${lang}`] = rssMb();
    await call("doc.close", { doc });
  }
  report.rss.end = rssMb();
  const peak = Math.max(...Object.values(report.rss));
  assert.ok(peak <= RSS_LIMIT_MB, `key-office-host RSS ${peak} MB is over ${RSS_LIMIT_MB} MB`);
  if (process.argv.includes("--json")) console.log(JSON.stringify(report, null, 2));
  else {
    for (const [lang, r] of Object.entries(report.spelling)) console.log(`spelling ${lang}: marked ${r.marked.join(", ") || "nothing"}; ${Object.entries(r.suggestions).map(([w, s]) => `${w} → ${s?.join("/")}`).join(", ")}`);
    for (const [lang, r] of Object.entries(report.hyphenation)) console.log(`hyphenation ${lang}: ${r.hyphenated.length} of ${r.lines} lines hyphenated (${r.hyphenated.slice(0, 3).join(", ")})`);
    console.log(`RSS MB: ${Object.entries(report.rss).map(([k, v]) => `${k} ${v}`).join(", ")}`);
  }
  console.log("smoke-docx-language: ok");
  child.stdin.end();
})().catch((error) => {
  console.error(error);
  child.kill();
  process.exit(1);
});

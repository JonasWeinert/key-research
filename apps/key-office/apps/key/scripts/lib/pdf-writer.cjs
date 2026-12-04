// Small deterministic PDF writer for test fixtures, in the spirit of scripts/create-test-pdf.rs
// and create-scientific-test-pdf.rs (hand-written objects, no dependencies): text pages in
// Helvetica with real, extractable text, and image-only "scanned" pages (a grey raster with
// text-like strokes and no text layer). Used by large-library-fixtures.cjs.
const { deflateSync } = require("node:zlib");

const esc = (t) => String(t).replace(/[\\()]/g, (c) => `\\${c}`).replace(/[^\x20-\x7e]/g, "?");

/** A page of text lines: a heading, then body lines in 10 pt with 13 pt leading. */
function textPage(heading, lines, footer) {
  let s = `BT /F2 15 Tf 72 740 Td (${esc(heading)}) Tj ET\nBT /F1 10 Tf 13 TL 72 712 Td\n`;
  for (const line of lines) s += `(${esc(line)}) '\n`;
  s += "ET\n";
  if (footer) s += `BT /F1 8 Tf 290 36 Td (${esc(footer)}) Tj ET\n`;
  return s;
}

/** A grey 8-bit raster (w×h) with dark strokes laid out like lines of print, seeded per page. */
function scanRaster(w, h, seed) {
  const px = Buffer.alloc(w * h, 0xf2);
  let s = seed >>> 0 || 1;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let y = 60; y < h - 60; y += 18) {
    let x = 50;
    while (x < w - 50) {
      const word = 10 + Math.floor(rnd() * 50);
      for (let yy = y; yy < y + 9; yy++) for (let xx = x; xx < Math.min(w - 50, x + word); xx++) if (rnd() > 0.25) px[yy * w + xx] = 0x30;
      x += word + 6;
    }
  }
  // A row filter byte (0) per scanline, as FlateDecode with no predictor expects plain bytes.
  return deflateSync(px);
}

/**
 * Writes a PDF to a Buffer. `pages` is a list of { text: { heading, lines, footer } } or
 * { scan: { seed } }. `info` lands in the Info dictionary (Title, Author …), which also makes
 * two otherwise equal documents hash differently.
 */
function buildPdf(pages, info = {}) {
  const objects = []; // index i → object number i + 1
  const add = (body) => objects.push(body) && objects.length;
  const catalog = add(null);
  const pagesObj = add(null);
  const font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const bold = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const kids = [];
  const W = 612, H = 792;
  for (const page of pages) {
    let content;
    let resources;
    if (page.scan) {
      const iw = 850, ih = 1100;
      const data = scanRaster(iw, ih, page.scan.seed);
      const image = add({ dict: `<< /Type /XObject /Subtype /Image /Width ${iw} /Height ${ih} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${data.length} >>`, data });
      content = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
      resources = `<< /XObject << /Im0 ${image} 0 R >> >>`;
    } else {
      content = textPage(page.text.heading, page.text.lines, page.text.footer);
      resources = `<< /Font << /F1 ${font} 0 R /F2 ${bold} 0 R >> >>`;
    }
    const data = deflateSync(Buffer.from(content, "latin1"));
    const stream = add({ dict: `<< /Filter /FlateDecode /Length ${data.length} >>`, data });
    kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${W} ${H}] /Resources ${resources} /Contents ${stream} 0 R >>`));
  }
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  objects[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
  const infoObj = add(`<< ${Object.entries(info).map(([k, v]) => `/${k} (${esc(v)})`).join(" ")} /Producer (Key large-library fixtures) >>`);

  const chunks = [Buffer.from("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  let offset = chunks[0].length;
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(offset);
    const parts = typeof body === "string"
      ? [Buffer.from(`${i + 1} 0 obj\n${body}\nendobj\n`, "latin1")]
      : [Buffer.from(`${i + 1} 0 obj\n${body.dict}\nstream\n`, "latin1"), body.data, Buffer.from("\nendstream\nendobj\n", "latin1")];
    for (const p of parts) {
      chunks.push(p);
      offset += p.length;
    }
  });
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) xref += `${String(o).padStart(10, "0")} 00000 n \n`;
  xref += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${infoObj} 0 R >>\nstartxref\n${offset}\n%%EOF\n`;
  chunks.push(Buffer.from(xref, "latin1"));
  return Buffer.concat(chunks);
}

module.exports = { buildPdf };

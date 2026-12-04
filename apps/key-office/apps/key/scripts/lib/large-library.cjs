// A fixture library of N references for smokes and (later) the large-library performance
// suite. `KEY_SMOKE_LIBRARY_SIZE=<n>` makes the core-flows smoke seed one before its flows, so
// every core flow also runs against a big library. Deterministic: the same n gives the same
// titles, authors, years and tags.
const FAMILIES = ["Doe", "Lee", "Okafor", "Sato", "Müller", "García", "Nguyen", "Kowalski", "Haddad", "Silva"];
const TOPICS = ["attention", "growth", "malaria", "reading", "climate", "inequality", "protein folding", "migration", "sleep", "trust"];
const KINDS = ["article", "book", "chapter", "report", "thesis"];

/** The i-th fixture reference (0-based). */
function reference(i) {
  const topic = TOPICS[i % TOPICS.length];
  return {
    kind: "reference",
    itemType: KINDS[i % KINDS.length],
    title: `Fixture study ${i + 1} on ${topic}`,
    creators: [{ family: FAMILIES[i % FAMILIES.length], given: "A.", role: "author" }, { family: FAMILIES[(i * 7 + 3) % FAMILIES.length], given: "B.", role: "author" }],
    year: 1990 + (i % 35),
    containerTitle: `Journal of ${topic[0].toUpperCase()}${topic.slice(1)}`,
    tags: [topic, `batch-${Math.floor(i / 1000)}`],
  };
}

/** Seeds `n` references through `store_create`, `batch` calls in flight at a time; returns the count. */
async function seedLibrary(call, n, { batch = 16, onProgress } = {}) {
  for (let start = 0; start < n; start += batch) {
    const end = Math.min(n, start + batch);
    await Promise.all(Array.from({ length: end - start }, (_, k) => call("store_create", { source: reference(start + k) })));
    onProgress?.(end, n);
  }
  return n;
}

module.exports = { reference, seedLibrary };

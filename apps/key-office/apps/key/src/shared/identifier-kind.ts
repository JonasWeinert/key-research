// What a pasted line is, for the launcher's and the menu bar's add field (main/add-identifier.ts).
/** A DOI ("10.…/…", "doi:10.…", a doi.org link), an arXiv id, a PMID/PMCID, an ISBN or a web link. */
export function identifierKind(text: string): "doi" | "arxiv" | "pmcid" | "isbn" | "url" | null {
  const t = text.trim();
  if (!t || /\s/.test(t)) return null;
  if (/^(doi:\s*)?10\.\d{4,9}\/\S+$/i.test(t) || /^https?:\/\/(dx\.)?doi\.org\/10\.\d{4,9}\/\S+$/i.test(t)) return "doi";
  if (/^(arxiv:)?\d{4}\.\d{4,5}(v\d+)?$/i.test(t)) return "arxiv";
  if (/^PMC\d+$/i.test(t)) return "pmcid";
  if (/^(97[89][-\d]{10,14})$/.test(t)) return "isbn";
  if (/^https?:\/\/\S+$/i.test(t)) return "url";
  return null;
}

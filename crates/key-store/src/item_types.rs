//! The item types Key knows (roadmap F1): one table for the type picker, search, the source
//! page's fields, CSL, and the Zotero, BibTeX, RIS and EndNote importers and exporters.
//!
//! The app and the browser extension read it from `item-types.json` and
//! `apps/key-office/extensions/key-browser/src/item-types.js`, written from this table by
//! `cargo run --manifest-path crates/key-store/Cargo.toml --example item-types`; a test fails
//! when they are out of date. `library.itemType.list` answers with it.
use serde::Serialize;

/// A field the source page shows for a type: the source's key, its label there, and how it is
/// edited (`url`, `doi`, `number`, `long`; plain text when none).
#[derive(Debug, Clone, Copy, Serialize)]
pub struct Field {
    pub key: &'static str,
    pub label: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<&'static str>,
}

/// A format's names for a type: the one written, and those read as this type.
#[derive(Debug, Clone, Copy, Serialize)]
pub struct Names<T: 'static> {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub write: Option<&'static str>,
    pub read: &'static [T],
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemType {
    pub id: &'static str,
    pub label: &'static str,
    /// Offered in the type pickers and search (the others are kept when imported).
    pub listed: bool,
    /// Its CSL type.
    pub csl: &'static str,
    /// The kind of source a reference of this type is when it has no file.
    pub kind: &'static str,
    /// Scholarly work: the browser extension looks for its full text.
    pub academic: bool,
    /// Zotero's item types read as it; the first is written.
    pub zotero: &'static [&'static str],
    /// BibTeX/BibLaTeX entry types read as it (writing depends on the dialect: key-biblio).
    pub bibtex: &'static [&'static str],
    pub ris: Names<&'static str>,
    /// EndNote's reference type names with their numbers.
    pub endnote: Names<(&'static str, u32)>,
    /// The source page's fields for it, in order (none: [`DEFAULT_FIELDS`]).
    pub fields: &'static [Field],
}

const fn f(key: &'static str, label: &'static str) -> Field {
    Field { key, label, kind: None }
}
const fn k(key: &'static str, label: &'static str, kind: &'static str) -> Field {
    Field { key, label, kind: Some(kind) }
}
const DOI: Field = k("doi", "DOI", "doi");
const URL: Field = k("url", "URL", "url");
const YEAR: Field = k("year", "Year", "number");

const fn names<T>(write: &'static str, read: &'static [T]) -> Names<T> {
    Names { write: Some(write), read }
}
const NONE_RIS: Names<&str> = Names { write: None, read: &[] };
const NONE_EN: Names<(&str, u32)> = Names { write: None, read: &[] };

/// A type with no field list or format names of its own: the ones an importer keeps.
const fn kept(id: &'static str, label: &'static str, zotero: &'static [&'static str], bibtex: &'static [&'static str]) -> ItemType {
    ItemType { id, label, listed: false, csl: "document", kind: "reference", academic: false, zotero, bibtex, ris: NONE_RIS, endnote: NONE_EN, fields: &[] }
}

pub const TYPES: &[ItemType] = &[
    ItemType {
        id: "article", label: "Journal article", listed: true, csl: "article-journal", kind: "reference", academic: true,
        zotero: &["journalArticle"], bibtex: &["article"],
        ris: names("JOUR", &["JOUR", "EJOUR", "JFULL", "ABST", "INPR"]),
        endnote: names("Journal Article", &[("Journal Article", 17), ("Electronic Article", 43)]),
        fields: &[f("containerTitle", "Journal"), YEAR, f("volume", "Volume"), f("issue", "Issue"), f("pages", "Pages"), DOI, URL, f("issn", "ISSN"), f("pmid", "PMID")],
    },
    ItemType {
        id: "book", label: "Book", listed: true, csl: "book", kind: "reference", academic: true,
        zotero: &["book"], bibtex: &["book", "mvbook", "proceedings", "mvproceedings", "reference"],
        ris: names("BOOK", &["BOOK", "EBOOK"]),
        endnote: names("Book", &[("Book", 6), ("Electronic Book", 44)]),
        fields: &[f("publisher", "Publisher"), f("place", "Place"), YEAR, f("edition", "Edition"), f("series", "Series"), f("isbn", "ISBN"), DOI, URL],
    },
    ItemType {
        id: "chapter", label: "Book chapter", listed: true, csl: "chapter", kind: "reference", academic: true,
        zotero: &["bookSection"], bibtex: &["inbook", "incollection", "bookinbook", "suppbook", "suppcollection", "inreference"],
        ris: names("CHAP", &["CHAP", "ECHAP"]),
        endnote: names("Book Section", &[("Book Section", 5), ("Electronic Book Section", 60)]),
        fields: &[f("containerTitle", "Book"), f("publisher", "Publisher"), f("place", "Place"), YEAR, f("pages", "Pages"), f("isbn", "ISBN"), DOI, URL],
    },
    ItemType {
        id: "conference-paper", label: "Conference paper", listed: true, csl: "paper-conference", kind: "reference", academic: true,
        zotero: &["conferencePaper"], bibtex: &["inproceedings", "conference"],
        ris: names("CPAPER", &["CONF", "CPAPER"]),
        endnote: names("Conference Proceedings", &[("Conference Proceedings", 10), ("Conference Paper", 47)]),
        fields: &[f("containerTitle", "Proceedings"), f("publisher", "Publisher"), YEAR, f("pages", "Pages"), DOI, URL],
    },
    ItemType {
        id: "report", label: "Report", listed: true, csl: "report", kind: "reference", academic: true,
        zotero: &["report"], bibtex: &["techreport", "report"],
        ris: names("RPRT", &["RPRT"]),
        endnote: names("Report", &[("Report", 27), ("Government Document", 46)]),
        fields: &[f("institution", "Institution"), f("genre", "Report type"), f("place", "Place"), YEAR, DOI, URL],
    },
    ItemType {
        id: "thesis", label: "Thesis", listed: true, csl: "thesis", kind: "reference", academic: true,
        zotero: &["thesis"], bibtex: &["phdthesis", "mastersthesis", "thesis"],
        ris: names("THES", &["THES"]),
        endnote: names("Thesis", &[("Thesis", 32)]),
        fields: &[f("institution", "University"), f("genre", "Thesis type"), f("place", "Place"), YEAR, DOI, URL],
    },
    ItemType {
        id: "preprint", label: "Preprint", listed: true, csl: "article", kind: "reference", academic: true,
        zotero: &["preprint"], bibtex: &[],
        ris: Names { write: Some("JOUR"), read: &[] },
        endnote: Names { write: Some("Manuscript"), read: &[] },
        fields: &[f("containerTitle", "Repository"), YEAR, f("arxivId", "arXiv ID"), DOI, URL],
    },
    ItemType {
        id: "webpage", label: "Web page", listed: true, csl: "webpage", kind: "web", academic: false,
        zotero: &["webpage"], bibtex: &["online", "electronic", "www", "webpage"],
        ris: names("ELEC", &["ELEC", "WEB"]),
        endnote: names("Web Page", &[("Web Page", 12), ("Online Database", 45)]),
        fields: &[f("containerTitle", "Website"), f("date", "Date"), f("accessed", "Accessed"), URL],
    },
    ItemType {
        id: "blog-post", label: "Blog post", listed: true, csl: "post-weblog", kind: "web", academic: false,
        zotero: &["blogPost"], bibtex: &[],
        ris: names("BLOG", &["BLOG"]),
        endnote: names("Blog", &[("Blog", 56)]),
        fields: &[f("containerTitle", "Blog"), f("date", "Date"), f("accessed", "Accessed"), URL],
    },
    ItemType {
        id: "dataset", label: "Dataset", listed: true, csl: "dataset", kind: "reference", academic: false,
        zotero: &["dataset"], bibtex: &["dataset", "data"],
        ris: names("DATA", &["DATA", "DBASE"]),
        endnote: names("Dataset", &[("Dataset", 59)]),
        fields: &[f("publisher", "Repository"), YEAR, f("genre", "Version"), DOI, URL],
    },
    ItemType {
        id: "software", label: "Software", listed: true, csl: "software", kind: "reference", academic: false,
        zotero: &["computerProgram"], bibtex: &["software"],
        ris: names("COMP", &["COMP"]),
        endnote: names("Computer Program", &[("Computer Program", 9)]),
        fields: &[f("publisher", "Company"), YEAR, f("genre", "Version"), URL],
    },
    ItemType {
        id: "video", label: "Video", listed: true, csl: "motion_picture", kind: "video", academic: false,
        zotero: &["videoRecording", "film", "tvBroadcast"], bibtex: &[],
        ris: names("VIDEO", &["VIDEO"]),
        endnote: names("Film or Broadcast", &[("Film or Broadcast", 21), ("Audiovisual Material", 3)]),
        fields: &[f("publisher", "Studio / channel"), f("date", "Date"), k("durationSeconds", "Length (s)", "number"), URL],
    },
    ItemType {
        id: "audio", label: "Audio", listed: true, csl: "song", kind: "audio", academic: false,
        zotero: &["audioRecording", "podcast", "radioBroadcast"], bibtex: &[],
        ris: names("SOUND", &["SOUND"]),
        endnote: names("Music", &[("Music", 61)]),
        fields: &[f("publisher", "Label / show"), f("date", "Date"), k("durationSeconds", "Length (s)", "number"), URL],
    },
    ItemType {
        id: "image", label: "Image", listed: true, csl: "graphic", kind: "image", academic: false,
        zotero: &["artwork"], bibtex: &[],
        ris: names("ART", &["ART"]),
        endnote: names("Artwork", &[("Artwork", 2), ("Figure", 37)]),
        fields: &[],
    },
    ItemType {
        id: "magazine-article", label: "Magazine article", listed: true, csl: "article-magazine", kind: "reference", academic: false,
        zotero: &["magazineArticle"], bibtex: &[],
        ris: names("MGZN", &["MGZN"]),
        endnote: names("Magazine Article", &[("Magazine Article", 19)]),
        fields: &[f("containerTitle", "Magazine"), f("date", "Date"), f("pages", "Pages"), DOI, URL],
    },
    ItemType {
        id: "newspaper-article", label: "Newspaper article", listed: true, csl: "article-newspaper", kind: "reference", academic: false,
        zotero: &["newspaperArticle"], bibtex: &[],
        ris: names("NEWS", &["NEWS"]),
        endnote: names("Newspaper Article", &[("Newspaper Article", 23)]),
        fields: &[f("containerTitle", "Newspaper"), f("date", "Date"), f("pages", "Pages"), DOI, URL],
    },
    ItemType {
        id: "presentation", label: "Presentation", listed: true, csl: "speech", kind: "reference", academic: false,
        zotero: &["presentation"], bibtex: &[],
        ris: names("SLIDE", &["SLIDE"]),
        endnote: Names { write: Some("Conference Proceedings"), read: &[] },
        fields: &[],
    },
    ItemType {
        id: "manuscript", label: "Manuscript", listed: true, csl: "manuscript", kind: "reference", academic: true,
        zotero: &["manuscript"], bibtex: &["unpublished"],
        ris: names("UNPB", &["UNPB", "MANSCPT"]),
        endnote: names("Manuscript", &[("Manuscript", 36), ("Unpublished Work", 34)]),
        fields: &[],
    },
    ItemType {
        id: "edited-volume", label: "Edited volume", listed: true, csl: "book", kind: "reference", academic: true,
        zotero: &[], bibtex: &["collection", "mvcollection"],
        ris: names("EDBOOK", &["EDBOOK"]),
        endnote: names("Edited Book", &[("Edited Book", 28)]),
        fields: &[f("publisher", "Publisher"), f("place", "Place"), YEAR, f("edition", "Edition"), f("series", "Series"), f("isbn", "ISBN"), DOI, URL],
    },
    ItemType {
        id: "forum-post", label: "Forum post", listed: true, csl: "post", kind: "web", academic: false,
        zotero: &["forumPost"], bibtex: &[],
        ris: Names { write: Some("ELEC"), read: &[] },
        endnote: Names { write: Some("Web Page"), read: &[] },
        fields: &[f("containerTitle", "Forum"), f("genre", "Post type"), f("date", "Date"), URL],
    },
    // X, LinkedIn, Reddit, Instagram and the like: the platform is the container.
    ItemType {
        id: "social-post", label: "Social media post", listed: true, csl: "post", kind: "web", academic: false,
        zotero: &[], bibtex: &[],
        ris: Names { write: Some("ELEC"), read: &[] },
        endnote: Names { write: Some("Web Page"), read: &[] },
        fields: &[f("containerTitle", "Platform"), f("date", "Date"), URL],
    },
    ItemType {
        id: "performance", label: "Performance", listed: true, csl: "performance", kind: "reference", academic: false,
        zotero: &[], bibtex: &[],
        ris: NONE_RIS, endnote: NONE_EN,
        fields: &[f("genre", "Kind of performance"), f("containerTitle", "Venue or festival"), f("place", "Place"), f("date", "Date"), URL],
    },
    ItemType {
        id: "musical-score", label: "Sheet music", listed: true, csl: "musical_score", kind: "reference", academic: false,
        zotero: &[], bibtex: &[],
        ris: names("MUSIC", &["MUSIC"]), endnote: NONE_EN,
        fields: &[f("publisher", "Publisher"), f("place", "Place"), YEAR, f("edition", "Edition"), f("genre", "Instrumentation"), URL],
    },
    // Legal: the court, docket, reporter and jurisdiction are properties ([`LEGAL_PROPERTIES`]).
    ItemType {
        id: "case", label: "Legal case", listed: true, csl: "legal_case", kind: "reference", academic: false,
        zotero: &["case"], bibtex: &["jurisdiction"],
        ris: names("CASE", &["CASE"]), endnote: names("Case", &[("Case", 7)]),
        fields: &[f("date", "Date decided"), f("volume", "Reporter volume"), f("pages", "First page"), URL],
    },
    ItemType {
        id: "statute", label: "Statute", listed: true, csl: "legislation", kind: "reference", academic: false,
        zotero: &["statute"], bibtex: &["legislation"],
        ris: names("STAT", &["STAT"]), endnote: names("Statute", &[("Statute", 31)]),
        fields: &[f("date", "Date enacted"), f("volume", "Code volume"), f("pages", "Pages"), f("section", "Section"), URL],
    },
    ItemType {
        id: "bill", label: "Bill", listed: true, csl: "bill", kind: "reference", academic: false,
        zotero: &["bill"], bibtex: &[],
        ris: names("BILL", &["BILL"]), endnote: names("Bill", &[("Bill", 4)]),
        fields: &[f("date", "Date"), f("volume", "Code volume"), f("pages", "Pages"), f("section", "Section"), URL],
    },
    ItemType {
        id: "hearing", label: "Hearing", listed: true, csl: "hearing", kind: "reference", academic: false,
        zotero: &["hearing"], bibtex: &[],
        ris: names("HEAR", &["HEAR"]), endnote: names("Hearing", &[("Hearing", 14)]),
        fields: &[f("date", "Date"), f("publisher", "Publisher"), f("place", "Place"), f("pages", "Pages"), URL],
    },
    ItemType {
        id: "document", label: "Document", listed: true, csl: "document", kind: "reference", academic: false,
        zotero: &["document"], bibtex: &["misc", "manual", "booklet", "periodical"],
        ris: names("GEN", &["GEN"]),
        endnote: names("Generic", &[("Generic", 13)]),
        fields: &[],
    },
    // Kept as imported; not offered in the pickers yet.
    ItemType { ris: names("PAT", &["PAT"]), endnote: names("Patent", &[("Patent", 25)]), ..kept("patent", "Patent", &["patent"], &["patent"]) },
    ItemType { ris: names("STAND", &["STAND"]), endnote: names("Standard", &[("Standard", 58)]), ..kept("standard", "Standard", &["standard"], &["standard"]) },
    kept("entry", "Encyclopedia entry", &["encyclopediaArticle", "dictionaryEntry"], &[]),
    kept("map", "Map", &["map"], &[]),
    kept("letter", "Letter", &["letter"], &[]),
    kept("interview", "Interview", &["interview"], &[]),
    kept("email", "Email", &["email"], &[]),
];

/// Legal sources' fields kept as properties (as the Zotero import names them), with the CSL
/// variable each fills; the first one a source has fills a variable.
pub const LEGAL_PROPERTIES: &[(&str, &str)] = &[
    ("Court", "authority"),
    ("Legislative body", "authority"),
    ("Docket number", "number"),
    ("Public law number", "number"),
    ("Bill number", "number"),
    ("Code number", "number"),
    ("Document number", "number"),
    ("Reporter", "container-title"),
    ("Code", "container-title"),
    ("Jurisdiction", "jurisdiction"),
];

/// The fields of a type without a list of its own.
pub const DEFAULT_FIELDS: &[Field] = &[f("containerTitle", "Published in"), f("publisher", "Publisher"), YEAR, DOI, URL];
/// The fields "More fields" adds to any type.
pub const MORE_FIELDS: &[Field] = &[
    f("shortTitle", "Short title"),
    f("originalTitle", "Original title"),
    f("containerShort", "Journal abbr."),
    f("language", "Language"),
    f("citationKey", "Citation key"),
    f("pmcid", "PMCID"),
    f("rights", "Rights"),
    k("extra", "Extra", "long"),
];

const fn listed_count() -> usize {
    let (mut i, mut n) = (0, 0);
    while i < TYPES.len() {
        if TYPES[i].listed {
            n += 1;
        }
        i += 1;
    }
    n
}

/// The listed types as `(id, label)`, in order: search's `type:` options.
pub const LISTED: [(&str, &str); listed_count()] = {
    let mut out = [("", ""); listed_count()];
    let (mut i, mut j) = (0, 0);
    while i < TYPES.len() {
        if TYPES[i].listed {
            out[j] = (TYPES[i].id, TYPES[i].label);
            j += 1;
        }
        i += 1;
    }
    out
};

pub fn get(id: &str) -> Option<&'static ItemType> {
    TYPES.iter().find(|t| t.id == id)
}

/// The CSL type of an item type (`document` when unknown).
pub fn csl(id: &str) -> &'static str {
    get(id).map_or("document", |t| t.csl)
}

/// The item type of a CSL type, where one has it as its own.
pub fn from_csl(csl: &str) -> Option<&'static str> {
    TYPES.iter().find(|t| t.csl == csl).map(|t| t.id)
}

/// The item type and source kind of a Zotero item type.
pub fn from_zotero(zotero: &str) -> Option<&'static ItemType> {
    TYPES.iter().find(|t| t.zotero.contains(&zotero))
}

/// The item type of a BibTeX entry type (lowercase).
pub fn from_bibtex(entry: &str) -> Option<&'static str> {
    TYPES.iter().find(|t| t.bibtex.contains(&entry)).map(|t| t.id)
}

/// The item type of an RIS `TY` (uppercase).
pub fn from_ris(ty: &str) -> Option<&'static str> {
    TYPES.iter().find(|t| t.ris.read.contains(&ty)).map(|t| t.id)
}

/// The RIS `TY` an item type is written as (`GEN` when it has none).
pub fn ris(id: &str) -> &'static str {
    get(id).and_then(|t| t.ris.write).unwrap_or("GEN")
}

/// The item type of an EndNote reference type name (any case).
pub fn from_endnote(name: &str) -> Option<&'static str> {
    let name = name.trim();
    TYPES.iter().find(|t| t.endnote.read.iter().any(|(n, _)| n.eq_ignore_ascii_case(name))).map(|t| t.id)
}

/// The EndNote reference type name an item type is written as (`Generic` when it has none).
pub fn endnote(id: &str) -> &'static str {
    get(id).and_then(|t| t.endnote.write).unwrap_or("Generic")
}

/// EndNote's number for a reference type name (13, Generic, when unknown).
pub fn endnote_number(name: &str) -> u32 {
    TYPES.iter().flat_map(|t| t.endnote.read).find(|(n, _)| n.eq_ignore_ascii_case(name)).map_or(13, |(_, number)| *number)
}

/// The table as the app and `library.itemType.list` read it.
pub fn registry() -> serde_json::Value {
    serde_json::json!({ "types": TYPES, "defaultFields": DEFAULT_FIELDS, "moreFields": MORE_FIELDS })
}

/// A field any type may show, by its key: the type's own label first.
pub fn field(type_id: &str, key: &str) -> Option<Field> {
    let own = get(type_id).map_or(DEFAULT_FIELDS, |t| if t.fields.is_empty() { DEFAULT_FIELDS } else { t.fields });
    own.iter().chain(DEFAULT_FIELDS).chain(MORE_FIELDS).chain(TYPES.iter().flat_map(|t| t.fields)).find(|f| f.key == key).copied()
}

/// A type's main fields in a workspace's order (L2): the ordered keys first, then the type's
/// other main fields as Key orders them. A "more" field placed in the order joins the main ones.
pub fn ordered_fields(type_id: &str, order: &[String]) -> Vec<Field> {
    let own = get(type_id).map_or(DEFAULT_FIELDS, |t| if t.fields.is_empty() { DEFAULT_FIELDS } else { t.fields });
    let mut out: Vec<Field> = Vec::new();
    for key in order {
        if let Some(f) = field(type_id, key).filter(|f| !out.iter().any(|o| o.key == f.key)) {
            out.push(f);
        }
    }
    out.extend(own.iter().filter(|f| !out.iter().any(|o| o.key == f.key)).copied().collect::<Vec<_>>());
    out
}

const ORDER_PLUGIN: &str = "org.key.library";
const ORDER_COLLECTION: &str = "fieldOrder";

/// The workspace's field orders, one plugin record of org.key.library per item type.
pub struct FieldOrder<'a>(pub &'a crate::Store);

impl FieldOrder<'_> {
    fn plugin() -> crate::plugin_data::PluginId {
        crate::plugin_data::PluginId::new(ORDER_PLUGIN).expect("the library's plugin id")
    }

    /// org.key.library's `data` section (its manifest says the same).
    pub fn declaration() -> crate::plugin_data::Declaration {
        serde_json::from_value(serde_json::json!({ "version": 1, "collections": [{ "name": ORDER_COLLECTION, "scope": "plugin", "schema": { "type": "object" } }] }))
            .expect("the library's data declaration")
    }

    fn ensure(&self) -> crate::Result<()> {
        let current = self.0.plugin_data_declaration(&Self::plugin())?;
        if current.as_ref().is_none_or(|(state, d)| state != "active" || *d != Self::declaration()) {
            self.0.declare_plugin_data(&Self::plugin(), &Self::declaration())?;
        }
        Ok(())
    }

    /// Each reordered type's keys.
    pub fn all(&self) -> crate::Result<std::collections::BTreeMap<String, Vec<String>>> {
        self.ensure()?;
        let mut out = std::collections::BTreeMap::new();
        let mut cursor: Option<String> = None;
        loop {
            let page = self.0.list_plugin_records(&Self::plugin(), ORDER_COLLECTION, None, Some(200), cursor.as_deref(), &crate::plugin_data::NoUpgrader)?;
            for record in page.records {
                let keys: Vec<String> = serde_json::from_value(record.data["fields"].clone()).unwrap_or_default();
                if !keys.is_empty() {
                    out.insert(record.id, keys);
                }
            }
            match page.cursor {
                Some(next) => cursor = Some(next),
                None => break,
            }
        }
        Ok(out)
    }

    /// Sets a type's order (`None` or empty: Key's order again); answers its fields as they now are.
    pub fn set(&self, type_id: &str, keys: Option<Vec<String>>) -> crate::Result<Vec<Field>> {
        if get(type_id).is_none() {
            return Err(format!("Unknown item type: {type_id}"));
        }
        let keys = keys.unwrap_or_default();
        if let Some(unknown) = keys.iter().find(|k| field(type_id, k).is_none()) {
            return Err(format!("Unknown field: {unknown}"));
        }
        self.ensure()?;
        let write = crate::plugin_data::RecordWrite { collection: ORDER_COLLECTION.into(), id: Some(type_id.into()), item: None, data: serde_json::json!({ "fields": keys }), expected_revision: None };
        self.0.put_plugin_records(&Self::plugin(), &[write], true)?;
        Ok(ordered_fields(type_id, &keys))
    }

    /// The table with the workspace's orders applied (`ordered` marks a reordered type).
    pub fn registry(&self) -> crate::Result<serde_json::Value> {
        let orders = self.all()?;
        let mut table = registry();
        for t in table["types"].as_array_mut().into_iter().flatten() {
            let id = t["id"].as_str().unwrap_or_default().to_string();
            if let Some(order) = orders.get(&id) {
                t["fields"] = serde_json::json!(ordered_fields(&id, order));
                t["ordered"] = serde_json::json!(true);
            }
        }
        Ok(table)
    }
}

/// `item-types.json`, as written.
pub fn registry_json() -> String {
    serde_json::to_string_pretty(&registry()).unwrap() + "\n"
}

/// The browser extension's copy (`src/item-types.js`).
pub fn extension_js() -> String {
    let types: Vec<_> = TYPES.iter().map(|t| serde_json::json!({ "id": t.id, "label": t.label, "csl": t.csl, "academic": t.academic, "zotero": t.zotero })).collect();
    format!(
        "/* Generated from crates/key-store/src/item_types.rs (cargo run --manifest-path crates/key-store/Cargo.toml --example item-types): do not edit. */\n(function (root) {{\n  const K = root.KeyBrowser ??= {{}};\n  K.keyItemTypes = {};\n}})(globalThis);\n",
        serde_json::to_string(&types).unwrap()
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn written_copies_are_current() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"));
        let regenerate = "stale: run cargo run --manifest-path crates/key-store/Cargo.toml --example item-types";
        // Compared as JSON: key order follows serde_json's features (a workspace build that turns
        // on `preserve_order` writes keys in insertion order), the data does not.
        let json = |text: &str| serde_json::from_str::<serde_json::Value>(text).unwrap_or_default();
        let written = std::fs::read_to_string(root.join("item-types.json")).unwrap_or_default();
        assert_eq!(json(&written), json(&registry_json()), "item-types.json is {regenerate}");
        // The extension's copy: the same wrapper around the types' JSON.
        let split = |text: &str| {
            let (head, rest) = text.split_once("K.keyItemTypes = ").unwrap_or((text, ""));
            let (types, tail) = rest.split_once(";\n").unwrap_or((rest, ""));
            (head.to_string(), json(types), tail.to_string())
        };
        let js = std::fs::read_to_string(root.join("../../apps/key-office/extensions/key-browser/src/item-types.js")).unwrap_or_default();
        let (written, generated) = (split(&js), split(&extension_js()));
        assert!(!generated.1.is_null());
        assert_eq!(written, generated, "the extension's item-types.js is {regenerate}");
    }

    #[test]
    fn a_workspace_reorders_a_types_fields_and_can_pull_in_a_more_field() {
        let dir = tempfile::tempdir().unwrap();
        let store = crate::Store::open(dir.path()).unwrap();
        let order = FieldOrder(&store);
        let keys = |fields: &[Field]| fields.iter().map(|f| f.key).collect::<Vec<_>>();
        let set = order.set("book", Some(vec!["originalTitle".into(), "year".into(), "publisher".into()])).unwrap();
        assert_eq!(keys(&set), ["originalTitle", "year", "publisher", "place", "edition", "series", "isbn", "doi", "url"]);
        let table = order.registry().unwrap();
        let book = table["types"].as_array().unwrap().iter().find(|t| t["id"] == "book").unwrap();
        assert_eq!((book["ordered"].as_bool(), book["fields"][0]["label"].as_str()), (Some(true), Some("Original title")));
        assert!(order.set("book", Some(vec!["nonsense".into()])).is_err());
        assert_eq!(keys(&order.set("book", None).unwrap()), keys(get("book").unwrap().fields));
        assert!(order.all().unwrap().is_empty());
    }

    #[test]
    fn each_format_reads_back_what_it_writes() {
        let ids: Vec<_> = TYPES.iter().map(|t| t.id).collect();
        assert_eq!(ids.len(), ids.iter().collect::<std::collections::HashSet<_>>().len(), "ids are unique");
        assert_eq!(LISTED.len(), 28);
        assert_eq!(LISTED[0], ("article", "Journal article"));
        for t in TYPES {
            for alias in t.zotero {
                assert_eq!(from_zotero(alias).map(|t| t.id), Some(t.id), "zotero {alias}");
            }
            // A type that reads names reads the one it writes back as itself.
            if let (Some(written), false) = (t.ris.write, t.ris.read.is_empty()) {
                assert_eq!(from_ris(written), Some(t.id), "ris {written}");
            }
            if let (Some(written), false) = (t.endnote.write, t.endnote.read.is_empty()) {
                assert_eq!(from_endnote(written), Some(t.id), "endnote {written}");
            }
        }
        assert_eq!((ris("preprint"), from_ris("JOUR")), ("JOUR", Some("article")));
        assert_eq!((endnote("presentation"), endnote_number("conference proceedings")), ("Conference Proceedings", 10));
        assert_eq!((csl("patent"), from_csl("article")), ("document", Some("preprint")));
    }
}

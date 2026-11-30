// Pseudo-code for the Springer Link extractor, a WASM component built with wit-bindgen
// against ../../wit/key-plugin.wit (world `extractor`). Not compiled. It has no sockets, no
// files, no clock beyond WASI's and no access to the page: the browser add-on ran the granted
// capabilities and Key hands their results in as `page-snapshot`.
wit_bindgen::generate!({ world: "extractor", path: "../../wit" });

use exports::key::plugin::extract::Guest;
use key::plugin::{net, secrets, types::{ExtractError, PageSnapshot, Proposal}};

struct Springer;

impl Guest for Springer {
    fn extract(page: PageSnapshot) -> Result<Vec<Proposal>, ExtractError> {
        // 1. citation_* meta tags cover journal articles; chapters need the book fields too.
        let meta = |name: &str| page.meta.iter().find(|m| m.name == name).map(|m| m.content.clone());
        let doi = meta("citation_doi").or_else(|| page.identifiers.iter().find(|i| i.kind == "doi").map(|i| i.value.clone()));
        let mut fields = serde_json::json!({
            "title": meta("citation_title"),
            "containerTitle": meta("citation_journal_title").or_else(|| meta("citation_inbook_title")),
            "authors": page.meta.iter().filter(|m| m.name == "citation_author").map(|m| &m.content).collect::<Vec<_>>(),
            "doi": doi,
        });
        if let Some(isbn) = meta("citation_isbn") {
            fields["kind"] = "chapter".into();
            fields["isbn"] = isbn.into();
        }
        // 2. JSON-LD carries editors and the book series, which meta tags omit.
        if let Some(ld) = page.json_ld.iter().find(|j| j.contains("\"@type\":\"Chapter\"")) {
            merge_editors(&mut fields, ld);
        }
        // 3. Optional: the API, only when the user granted network and stored a key. The plugin
        //    never reads the key: it names the secret and the kernel puts it into the request.
        //    A refused grant or a missing key is an ordinary error value, not a trap.
        if let (Some(doi), true) = (fields["doi"].as_str(), secrets::has("api-key")) {
            let request = net::Request {
                method: net::Method::Get,
                url: format!("https://api.springernature.com/meta/v2/json?q=doi:{doi}"),
                headers: vec![],
                body: None,
                secret: Some(net::SecretPlacement { name: "api-key".into(), query: Some("api_key".into()), header: None }),
            };
            if let Ok(resp) = net::fetch(&request) {
                merge_api(&mut fields, &resp.body);
            }
        }
        // The metadata core plugin merges proposals from every chain provider (the
        // `metadata.merge` hook) and shows them in the usual metadata review sheet.
        Ok(vec![Proposal { source: "springer".into(), confidence: 0.9, fields: fields.to_string() }])
    }
}

export!(Springer);

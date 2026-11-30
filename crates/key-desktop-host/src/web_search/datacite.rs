//! DataCite DOI records, read from their documented JSON API; original implementation.
use super::{WebSearch, http::Base, types::WebResult};
use serde_json::{Value, json};
pub fn record(body: &Value) -> Option<(WebResult, Value)> {
    let a = &body["data"]["attributes"];
    let title = a["titles"]
        .as_array()?
        .iter()
        .find_map(|v| v["title"].as_str())
        .filter(|s| !s.trim().is_empty())?;
    let doi = key_store::normalize::doi(a["doi"].as_str()?)?;
    let authors = a["creators"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|v| {
                    v["name"].as_str().map(str::to_string).or_else(|| {
                        let name = [v["givenName"].as_str(), v["familyName"].as_str()]
                            .into_iter()
                            .flatten()
                            .collect::<Vec<_>>()
                            .join(" ");
                        (!name.is_empty()).then_some(name)
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    let abstract_ = a["descriptions"]
        .as_array()
        .and_then(|a| {
            a.iter().find(|v| {
                v["descriptionType"]
                    .as_str()
                    .is_some_and(|s| s.eq_ignore_ascii_case("Abstract"))
            })
        })
        .and_then(|v| v["description"].as_str())
        .map(str::to_string);
    let kind = match a["types"]["resourceTypeGeneral"].as_str().unwrap_or("") {
        "Dataset" => "dataset",
        "Software" => "software",
        "Book" => "book",
        "BookChapter" => "book-chapter",
        "Dissertation" => "dissertation",
        "Preprint" => "preprint",
        _ => "article",
    };
    let date = a["dates"]
        .as_array()
        .and_then(|a| a.iter().find(|v| v["dateType"] == "Issued"))
        .and_then(|v| v["date"].as_str());
    let publisher = a["publisher"]
        .as_str()
        .or_else(|| a["publisher"]["name"].as_str());
    Some((
        WebResult {
            provider: "datacite".into(),
            provider_id: doi.clone(),
            doi: Some(doi),
            title: title.into(),
            authors,
            year: a["publicationYear"].as_i64(),
            landing_url: a["url"].as_str().map(str::to_string),
            abstract_,
            kind: Some(kind.into()),
            ..Default::default()
        },
        json!({"date":date,"publisher":publisher,"language":a["language"].as_str(),"version":a["version"].as_str()}),
    ))
}
pub fn resolve(web: &WebSearch, doi: &str) -> Result<Option<(WebResult, Value)>, String> {
    let base = Base::from_env("KEY_WEB_DATACITE_URL", "https://api.datacite.org");
    super::identifiers::get_json(web, &base, &format!("dois/{doi}"), &[], "DataCite")
        .map(|body| body.as_ref().and_then(record))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn doi_resolution_falls_back_to_datacite_without_a_socket() {
        use crate::backend::web_search::tests::Recorded;
        let (calls,web)=Recorded::routed(|url| {
            if url.host_str()==Some("api.datacite.org") {(200,json!({"data":{"attributes":{"doi":"10.1234/data","titles":[{"title":"Dataset"}],"publicationYear":2024,"types":{"resourceTypeGeneral":"Dataset"}}}}).to_string())}else{(404,"{}".into())}
        }).search();
        let (work, _) = super::super::identifiers::resolve(
            &web,
            &key_store::smart_query::Identifier {
                kind: "doi",
                value: "10.1234/data".into(),
            },
        )
        .unwrap()
        .unwrap();
        assert_eq!(work.provider, "datacite");
        assert!(
            calls
                .lock()
                .unwrap()
                .urls
                .iter()
                .any(|u| u.host_str() == Some("api.datacite.org"))
        );
    }
    #[test]
    fn a_dataset_keeps_its_creators_publisher_date_and_abstract() {
        let (w,extra)=record(&json!({"data":{"attributes":{"doi":"10.1234/DATA","titles":[{"title":"Dataset"}],"creators":[{"givenName":"Jane","familyName":"Doe"},{"name":"Research Group"}],"publicationYear":2024,"types":{"resourceTypeGeneral":"Dataset"},"publisher":{"name":"Archive"},"dates":[{"dateType":"Issued","date":"2024-02-01"}],"descriptions":[{"descriptionType":"Abstract","description":"Evidence."}]}}})).unwrap();
        assert_eq!(w.doi.as_deref(), Some("10.1234/data"));
        assert_eq!(w.authors, ["Jane Doe", "Research Group"]);
        assert_eq!(w.kind.as_deref(), Some("dataset"));
        assert_eq!(extra["publisher"], "Archive");
        assert_eq!(extra["date"], "2024-02-01");
        assert!(record(&json!({})).is_none());
    }
}

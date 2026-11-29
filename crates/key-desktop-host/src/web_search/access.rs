// Signed-in routes to an article through the reader's institution (crates/key-scholar-access):
// institution search, the ordered routes for one address (library proxy, the publisher's
// institutional sign-in, direct) and the pause to keep between two fetches from a publisher.
//
// The crate asks three services, each through the bounded client and each redirectable to a
// local mock: SeamlessAccess (KEY_WEB_SEAMLESSACCESS_URL), the UK federation's sign-in
// address generator (KEY_WEB_WUGEN_URL) and doi.org's record of a DOI (KEY_WEB_DOI_URL). The
// publisher itself is never fetched here. Answers are kept in memory for a while; nothing
// is written to disk.
use super::WebSearch;
use super::http::{Base, SendError};
use crate::ipc::{Output, arg, json_output};
use key_safe_http::CancellationToken;
use key_scholar_access::{AccessOverride, Endpoint, Institution, PaceOverrides, Request, Response, pace};
use serde_json::{Value as Json, json};

fn base(endpoint: Endpoint) -> Base {
    let var = match endpoint {
        Endpoint::SeamlessAccess => "KEY_WEB_SEAMLESSACCESS_URL",
        Endpoint::Wugen => "KEY_WEB_WUGEN_URL",
        Endpoint::DoiHandle => "KEY_WEB_DOI_URL",
    };
    Base::from_env(var, endpoint.base())
}

/// One of the crate's requests, through the web search's transport; a good answer is remembered.
fn send(web: &WebSearch, request: &Request) -> Result<Response, String> {
    let base = base(request.endpoint);
    let query: Vec<(&str, &str)> = request.query.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();
    let url = base.url(&request.path, &query)?;
    let key = format!("{url}\n{}", request.body.as_deref().map(String::from_utf8_lossy).unwrap_or_default());
    if let Some(body) = web.access_cache.get(&key) {
        return Ok(Response { status: 200, body });
    }
    let cancel = CancellationToken::active();
    let answer = match &request.body {
        Some(body) => (web.post)(&base, &url, &[], body, &cancel),
        None => (web.transport)(&base, &url, &[], &cancel),
    };
    let answer = answer.map_err(|e| match e {
        SendError::Cancelled => "Cancelled".to_string(),
        SendError::Timeout => "The request timed out".to_string(),
        SendError::Failed(message) => message,
    })?;
    if (200..300).contains(&answer.status) {
        web.access_cache.set(key, answer.body.clone());
    }
    Ok(Response { status: answer.status, body: answer.body })
}

fn pair(pace: (f64, f64)) -> Json {
    json!([pace.0, pace.1])
}

/// The `web_access_*` commands.
pub fn dispatch(web: &WebSearch, command: &str, args: &Json) -> Option<Result<Output, String>> {
    let transport = |request: &Request| send(web, request);
    let result = match command {
        // { query, locale? } → { institutions: [{ entityId, name, domain, logo }] }
        "web_access_institutions" => (|| {
            let query = arg::<Option<String>>(args, "query")?.unwrap_or_default();
            let locale = arg::<Option<String>>(args, "locale")?.unwrap_or_else(|| "en".into());
            json_output(json!({ "institutions": key_scholar_access::search_institutions(&transport, &query, &locale)? }))
        })(),
        // { url, institution?, proxy?, pace? } → { target, platform?, routes, notes?, pace: { min, max } }
        "web_access_routes" => (|| {
            let url: String = arg(args, "url")?;
            if key_scholar_access::urls::safe_url(url.trim()).is_none() {
                return Err("Only http and https addresses can be routed".into());
            }
            let institution: Option<Institution> = arg(args, "institution")?;
            let proxy: Option<AccessOverride> = arg(args, "proxy")?;
            let overrides = arg::<Option<PaceOverrides>>(args, "pace")?.unwrap_or_default();
            let routes = key_scholar_access::routes(&transport, &url, institution.as_ref(), proxy.as_ref());
            let (min, max) = pace(routes.platform.as_ref().map(|p| p.id.as_str()), &overrides);
            let mut answer = serde_json::to_value(&routes).map_err(|e| e.to_string())?;
            answer["pace"] = json!({ "min": min, "max": max });
            json_output(answer)
        })(),
        // {} → { platforms: [{ id, name }], pace: { default, publishers }, signInHosts, signInEndpoints }
        "web_access_platforms" => {
            let platforms: Vec<Json> = key_scholar_access::platforms().iter().map(|p| json!({ "id": p.id, "name": p.name })).collect();
            let publishers: serde_json::Map<String, Json> = key_scholar_access::pace::PUBLISHER_PACE.iter().map(|(id, p)| (id.to_string(), pair(*p))).collect();
            json_output(json!({
                "platforms": platforms,
                "pace": { "default": pair(key_scholar_access::pace::DEFAULT_PACE), "publishers": publishers },
                // A saved library proxy must never be applied to a sign-in address.
                "signInHosts": key_scholar_access::sign_in_hosts(),
                "signInEndpoints": key_scholar_access::sign_in_endpoints(),
            }))
        }
        _ => return None,
    };
    Some(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backend::web_search::tests::Recorded;
    use crate::backend::web_search::{Library, dispatch as web_dispatch};

    struct NoLibrary;
    impl Library for NoLibrary {
        fn find(&self, _: &str) -> Vec<crate::backend::web_search::library::Stored> {
            Vec::new()
        }
        fn source(&self, _: &str) -> Result<Json, String> {
            Err("no library".into())
        }
        fn create(&self, input: Json) -> Result<Json, String> {
            Ok(input)
        }
        fn attach(&self, _: &str, _: &std::path::Path) -> Result<Json, String> {
            Err("no library".into())
        }
    }

    fn call(web: &WebSearch, command: &str, args: Json) -> Result<Json, String> {
        match web_dispatch(web, &NoLibrary, command, &args).expect("a web_access command") {
            Ok(Output::Json(value)) => Ok(value),
            Ok(Output::Binary(_)) => panic!("binary"),
            Err(e) => Err(e),
        }
    }

    const IDP: &str = "https://lse.ac.uk/idp";

    fn seamless() -> String {
        json!([
            { "entityID": IDP, "type": "idp", "auth": "saml", "title": "LSE", "domain": "lse.ac.uk", "entity_icon_url": { "url": "https://logos.example/lse.png" } },
            { "entityID": "https://idp.lse.ac.uk/idp/shibboleth", "type": "idp", "auth": "saml", "title": "LSE Test IdP - DO NOT USE", "hidden": "true" }
        ])
        .to_string()
    }

    #[test]
    fn access_institutions_searches_seamless_access_once_and_remembers() {
        let (calls, web) = Recorded::routed(|url| if url.host_str() == Some("md.seamlessaccess.org") { (200, seamless()) } else { (404, String::new()) }).search();
        let answer = call(&web, "web_access_institutions", json!({ "query": "london school" })).unwrap();
        assert_eq!(answer, json!({ "institutions": [{ "entityId": IDP, "name": "LSE", "domain": "lse.ac.uk", "logo": "https://logos.example/lse.png" }] }));
        call(&web, "web_access_institutions", json!({ "query": "london school" })).unwrap();
        let urls = calls.lock().unwrap().urls.clone();
        assert_eq!(urls.len(), 1, "the second search is answered from memory");
        assert_eq!(urls[0].as_str(), "https://md.seamlessaccess.org/entities/?q=london+school");
        // Too short to ask anyone.
        assert_eq!(call(&web, "web_access_institutions", json!({ "query": "l" })).unwrap(), json!({ "institutions": [] }));
        assert_eq!(calls.lock().unwrap().urls.len(), 1);
    }

    #[test]
    fn access_institutions_reports_a_failed_search() {
        let (_, web) = Recorded::routed(|_| (503, String::new())).search();
        assert!(call(&web, "web_access_institutions", json!({ "query": "oxford" })).unwrap_err().starts_with("Institution search failed"));
    }

    #[test]
    fn access_routes_orders_saved_proxy_registry_proxy_sign_in_and_direct() {
        let (calls, web) = Recorded::new(Vec::new()).search();
        let target = "https://www.sciencedirect.com/science/article/pii/S0092867420300015";
        let answer = call(
            &web,
            "web_access_routes",
            json!({
                "url": target,
                "institution": { "entityId": IDP, "name": "LSE", "domain": "lse.ac.uk" },
                "proxy": { "type": "ezproxy", "loginUrl": "https://ezproxy.example.edu/login" },
                "pace": { "publishers": { "elsevier": [9, 12] } }
            }),
        )
        .unwrap();
        assert_eq!(answer["target"], target);
        assert_eq!(answer["platform"], json!({ "id": "elsevier", "name": "ScienceDirect" }));
        let routes = answer["routes"].as_array().unwrap();
        assert_eq!(routes.iter().map(|r| r["kind"].as_str().unwrap()).collect::<Vec<_>>(), ["proxy", "proxy", "saml", "direct"]);
        assert!(routes[0]["url"].as_str().unwrap().starts_with("https://ezproxy.example.edu/login?url="));
        assert_eq!(routes[1]["url"], format!("https://lse.idm.oclc.org/login?url={target}"));
        assert!(routes[2]["url"].as_str().unwrap().starts_with("https://auth.elsevier.com/ShibAuth/institutionLogin?entityID="));
        assert_eq!(routes[3]["url"], target);
        for route in routes {
            assert!(route["label"].is_string() && route["evidence"].is_string());
            assert!(route.get("loginUrl").is_none());
        }
        assert_eq!(answer["pace"], json!({ "min": 9.0, "max": 12.0 }));
        assert!(calls.lock().unwrap().urls.is_empty(), "nothing is asked for a platform whose address is built here");

        // Without the settings' pair: Elsevier's built-in pause; an OpenAthens proxy; no institution.
        let answer = call(&web, "web_access_routes", json!({ "url": target, "proxy": { "type": "openathens", "domain": "example.ac.uk" } })).unwrap();
        assert_eq!(answer["pace"], json!({ "min": 5.0, "max": 7.0 }));
        assert_eq!(answer["routes"].as_array().unwrap().len(), 2);
        assert!(answer["routes"][0]["url"].as_str().unwrap().starts_with("https://go.openathens.net/redirector/example.ac.uk?url="));
    }

    #[test]
    fn access_routes_for_an_unknown_host_are_direct_only_and_bad_input_is_refused() {
        let (_, web) = Recorded::new(Vec::new()).search();
        let answer = call(&web, "web_access_routes", json!({ "url": "https://repository.example.org/p.pdf", "institution": { "entityId": IDP, "name": "LSE" }, "pace": { "default": [0, 500] } })).unwrap();
        assert!(answer.get("platform").is_none());
        assert_eq!(answer["routes"].as_array().unwrap().len(), 2, "LSE's proxy and the address itself");
        assert_eq!(answer["routes"][1]["kind"], "direct");
        assert_eq!(answer["pace"], json!({ "min": 0.5, "max": 120.0 }));
        let answer = call(&web, "web_access_routes", json!({ "url": "https://repository.example.org/p.pdf" })).unwrap();
        assert_eq!(answer["routes"].as_array().unwrap().iter().map(|r| r["kind"].as_str().unwrap()).collect::<Vec<_>>(), ["direct"]);
        assert_eq!(answer["pace"], json!({ "min": 2.0, "max": 3.0 }));
        assert!(call(&web, "web_access_routes", json!({ "url": "javascript:alert(1)" })).is_err());
        assert!(call(&web, "web_access_routes", json!({})).is_err());
        assert!(call(&web, "web_access_routes", json!({ "url": "https://x.example/", "proxy": { "type": "other" } })).is_err());
    }

    #[test]
    fn access_routes_asks_the_federation_generator_for_its_platforms() {
        let target = "https://direct.mit.edu/neco/article-pdf/1/2/3.pdf";
        let generated = format!("https://sp.silverchair.com/mitp/production/Shibboleth.sso/Login?entityID=x&target={}", url::form_urlencoded::byte_serialize(target.as_bytes()).collect::<String>());
        let body = json!([{ "strength": 9, "url": generated }]).to_string();
        let recorded = Recorded::routed(move |url| if url.host_str() == Some("wugen.ukfederation.org.uk") { (200, body.clone()) } else { (404, String::new()) });
        let (calls, web) = recorded.search();
        let args = json!({ "url": target, "institution": { "entityId": "https://idp.uni-tuebingen.de/shibboleth", "name": "Tübingen" } });
        let answer = call(&web, "web_access_routes", args.clone()).unwrap();
        assert_eq!(answer["platform"]["id"], "mit");
        assert_eq!(answer["routes"][0], json!({ "kind": "saml", "url": generated, "label": "Institutional sign-in (SAML)", "evidence": answer["routes"][0]["evidence"] }));
        assert_eq!(answer["routes"][1]["kind"], "direct");
        call(&web, "web_access_routes", args).unwrap();
        let calls = calls.lock().unwrap();
        assert_eq!(calls.urls.len(), 1, "asked once, then remembered");
        assert_eq!(calls.urls[0].as_str(), "https://wugen.ukfederation.org.uk/api/GenerateUrls/");
        assert_eq!(calls.bodies[0], json!({ "IDPEntityId": "https://idp.uni-tuebingen.de/shibboleth", "SPEntityId": "https://sp.silverchair.com/mitp/production/shibboleth", "targetURL": target }));
    }

    #[test]
    fn access_routes_takes_a_doi_link_one_hop_and_never_asks_the_publisher() {
        let hop = "https://linkinghub.elsevier.com/retrieve/pii/S0092867420300015";
        let record = json!({ "responseCode": 1, "values": [{ "index": 1, "type": "URL", "data": { "format": "string", "value": hop } }] }).to_string();
        let (calls, web) = Recorded::routed(move |url| if url.host_str() == Some("doi.org") && url.path().starts_with("/api/handles/") { (200, record.clone()) } else { (500, String::new()) }).search();
        let answer = call(&web, "web_access_routes", json!({ "url": "https://doi.org/10.1016/j.cell.2020.01.001", "institution": { "entityId": IDP, "name": "LSE" } })).unwrap();
        assert_eq!(answer["target"], hop);
        assert_eq!(answer["platform"]["id"], "elsevier");
        let routes = answer["routes"].as_array().unwrap();
        assert_eq!(routes.iter().map(|r| r["kind"].as_str().unwrap()).collect::<Vec<_>>(), ["proxy", "saml", "direct"]);
        assert_eq!(routes[0]["url"], format!("https://lse.idm.oclc.org/login?url={hop}"));
        assert_eq!(routes[2]["url"], hop);
        assert_eq!(answer["pace"], json!({ "min": 5.0, "max": 7.0 }));
        let urls = calls.lock().unwrap().urls.clone();
        assert_eq!(urls.iter().map(|u| u.as_str()).collect::<Vec<_>>(), ["https://doi.org/api/handles/10.1016/j.cell.2020.01.001?type=URL"]);
    }

    #[test]
    fn access_routes_falls_back_to_the_doi_link_when_it_cannot_be_resolved() {
        let (_, web) = Recorded::routed(|_| (404, String::new())).search();
        let link = "https://dx.doi.org/10.1016/j.cell.2020.01.001";
        let answer = call(&web, "web_access_routes", json!({ "url": link, "institution": { "entityId": IDP, "name": "LSE" }, "proxy": { "type": "openathens", "domain": "example.ac.uk" } })).unwrap();
        assert_eq!(answer["target"], link);
        assert!(answer.get("platform").is_none());
        assert_eq!(answer["routes"], json!([{ "kind": "direct", "url": link, "label": answer["routes"][0]["label"], "evidence": answer["routes"][0]["evidence"] }]));
        assert_eq!(answer["notes"].as_array().unwrap().len(), 1);
        assert_eq!(answer["pace"], json!({ "min": 2.0, "max": 3.0 }));
    }

    #[test]
    fn access_platforms_lists_publishers_built_in_pauses_and_sign_in_hosts() {
        let (calls, web) = Recorded::new(Vec::new()).search();
        let answer = call(&web, "web_access_platforms", json!({})).unwrap();
        let platforms = answer["platforms"].as_array().unwrap();
        assert_eq!(platforms.len(), 41);
        assert!(platforms.contains(&json!({ "id": "elsevier", "name": "ScienceDirect" })));
        assert!(platforms.contains(&json!({ "id": "tandf", "name": "Taylor & Francis" })));
        assert_eq!(answer["pace"], json!({ "default": [2.0, 3.0], "publishers": { "elsevier": [5.0, 7.0] } }));
        let hosts: Vec<&str> = answer["signInHosts"].as_array().unwrap().iter().map(|h| h.as_str().unwrap()).collect();
        assert!(hosts.contains(&"auth.elsevier.com") && hosts.contains(&"fsso.springer.com") && hosts.contains(&"oup-sp.sams-sigma.com"));
        assert!(hosts.iter().all(|h| *h == h.to_lowercase()));
        assert!(answer["signInEndpoints"].as_array().unwrap().contains(&json!("https://auth.elsevier.com/ShibAuth/institutionLogin")));
        assert!(calls.lock().unwrap().urls.is_empty());
    }
}

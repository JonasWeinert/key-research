// org.key.access over a workspace host's real dispatch and seams (docs/architecture/
// plugin-packages.md, "Tests"): its typed actions reach the package through the host's plugin
// list, and its routing reaches the network only through the host's `metadata.scholarAccess` seam
// (web search's bounded client and memory cache, here over a recorded transport). The host
// compiles this file under cfg(test) from its generated registration list (plugins.rs).
mod tests {
    use crate::actions::tests::with_workspace_action_host;
    use crate::backend::lookups::Lookups;
    use crate::backend::seams;
    use crate::backend::web_search::{WebSearch, tests::Recorded};
    use key_plugin::{Host, Plugins};
    use serde_json::{Value as Json, json};
    use std::sync::Arc;

    #[test]
    fn access_actions_answer_through_the_hosts_scholar_access_seam() {
        with_workspace_action_host(false, |_, legacy, reply| {
            // The publishers Key knows, with their pauses, offline.
            let platforms = reply("access.platform.list", json!({}));
            assert_eq!(platforms["ok"], true, "{platforms}");
            assert!(platforms["result"]["platforms"].as_array().is_some_and(|p| p.iter().any(|p| p["id"] == "elsevier")));
            assert_eq!(platforms["result"]["pace"]["publishers"]["elsevier"], json!([5.0, 7.0]));
            assert_eq!(platforms["result"], legacy("web_access_platforms", json!({})), "the command main used answers the same");
            // An address that is not the web is refused before anything is asked.
            let refused = reply("access.route.list", json!({"url": "javascript:alert(1)"}));
            assert_eq!(refused["ok"], false, "{refused}");
            // Too short a name finds no institution and asks nobody.
            let none = reply("access.institution.list", json!({"query": "l"}));
            assert_eq!(none["result"], json!({"institutions": []}), "{none}");
        });
    }

    /// The plugin over the host's real seam, its web search sending everything to `web`'s
    /// recorded transport (moved from the host's web_search/access.rs with the routing).
    struct Access {
        plugins: Plugins,
        _metadata: Arc<Plugins>,
        _dir: tempfile::TempDir,
    }

    fn access(web: WebSearch) -> Access {
        let dir = tempfile::tempdir().unwrap();
        let store = key_store::Store::open(dir.path()).unwrap();
        // The PDF address is org.key.metadata's, through the host's lookups.
        let (metadata, lookups) = Lookups::with_metadata(store.clone());
        let plugins = Plugins::new(vec![key_access::plugin()], Host::new(store).provide("metadata.scholarAccess", seams::scholar_access(Arc::new(web), lookups)));
        Access { plugins, _metadata: metadata, _dir: dir }
    }

    fn call(access: &Access, command: &str, args: Json) -> Result<Json, String> {
        access.plugins.dispatch(command, &args).expect("a web_access command")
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
        let web = access(web);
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
        let web = access(web);
        assert!(call(&web, "web_access_institutions", json!({ "query": "oxford" })).unwrap_err().starts_with("Institution search failed"));
    }

    #[test]
    fn access_routes_orders_saved_proxy_registry_proxy_sign_in_and_direct() {
        let (calls, web) = Recorded::new(Vec::new()).search();
        let web = access(web);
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
        // The article's PDF, from org.key.metadata's addresses (direct_pdf, through the seam).
        assert_eq!(answer["pdf"], "https://www.sciencedirect.com/science/article/pii/S0092867420300015/pdfft?isDTMRedir=true&download=true");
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
        let web = access(web);
        let answer = call(&web, "web_access_routes", json!({ "url": "https://repository.example.org/p.pdf", "institution": { "entityId": IDP, "name": "LSE" }, "pace": { "default": [0, 500] } })).unwrap();
        assert!(answer.get("platform").is_none());
        assert!(answer.get("pdf").is_none());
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
        let web = access(web);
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
        let web = access(web);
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
        let web = access(web);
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
        let web = access(web);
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

    #[test]
    fn the_seam_reaches_only_institutional_access_services_and_lends_the_pdf_address() {
        let (calls, web) = Recorded::routed(|_| (200, "{}".into())).search();
        let dir = tempfile::tempdir().unwrap();
        let (metadata, lookups) = Lookups::with_metadata(key_store::Store::open(dir.path()).unwrap());
        let scholar = seams::scholar_access(Arc::new(web), lookups);
        let other = scholar("send", &json!({ "service": "publisher", "base": "https://www.sciencedirect.com", "path": "x" }));
        assert!(other.is_err(), "only the three services are reached");
        let plain = scholar("send", &json!({ "service": "doiHandle", "base": "http://doi.org/api/handles", "path": "10.1/x" }));
        assert!(plain.is_err(), "a service's address is https");
        assert!(calls.lock().unwrap().urls.is_empty());
        assert_eq!(scholar("directPdf", &json!({ "url": "https://arxiv.org/abs/1706.03762v7" })).unwrap(), json!("https://arxiv.org/pdf/1706.03762v7"));
        assert_eq!(scholar("directPdf", &json!({ "url": "https://example.org/" })).unwrap(), Json::Null);
        assert!(scholar("routes", &json!({})).is_err(), "the routing is the plugin's");
        // With Metadata turned off the seam lends no PDF address, and access goes on without it.
        metadata.set_disabled(&["org.key.metadata".into()]);
        assert_eq!(scholar("directPdf", &json!({ "url": "https://arxiv.org/abs/1706.03762v7" })).unwrap(), Json::Null);
    }
}

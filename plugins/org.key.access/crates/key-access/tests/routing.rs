use key_access::{
    AccessOverride, Endpoint, Institution, PaceOverrides, Request, Response, RouteKind, auth, doi, institution, pace, platform_for, platforms, routes, search_institutions, sign_in_endpoints,
    sign_in_hosts,
    urls::{query_url, safe_url},
};
use serde_json::json;
use std::cell::RefCell;
use url::Url;

const DOI: &str = "10.1080/10810730.2011.571340";
const IDP: &str = "https://lse.ac.uk/idp";
const TUEBINGEN: &str = "https://idp.uni-tuebingen.de/shibboleth";

fn q(url: &str, key: &str) -> String {
    Url::parse(url).unwrap().query_pairs().find(|(k, _)| k == key).unwrap_or_else(|| panic!("no {key} in {url}")).1.into_owned()
}

fn lse() -> Institution {
    Institution { entity_id: IDP.into(), name: "LSE".into(), ..Default::default() }
}

fn tuebingen() -> Institution {
    Institution { entity_id: TUEBINGEN.into(), name: "Tübingen".into(), ..Default::default() }
}

/// A transport that must not be asked.
fn offline(request: &Request) -> Result<Response, String> {
    panic!("unexpected request to {}", request.url())
}

/// Answers every request with one body and records what was asked.
struct Mock {
    status: u16,
    body: String,
    asked: RefCell<Vec<Request>>,
}

impl Mock {
    fn new(status: u16, body: impl ToString) -> Self {
        Self { status, body: body.to_string(), asked: RefCell::new(Vec::new()) }
    }
}

impl key_access::Transport for Mock {
    fn send(&self, request: &Request) -> Result<Response, String> {
        self.asked.borrow_mut().push(request.clone());
        Ok(Response { status: self.status, body: self.body.clone().into_bytes() })
    }
}

fn kinds(r: &key_access::Routes) -> Vec<RouteKind> {
    r.routes.iter().map(|r| r.kind).collect()
}

// --- registry -------------------------------------------------------------------------

#[test]
fn no_suffix_host_spoofing() {
    assert!(platform_for("https://www.tandfonline.com.evil.test/x").is_none());
    assert!(platform_for("https://evil-tandfonline.com/x").is_none());
    assert_eq!(platform_for("https://journals.lww.com/x").unwrap().id, "lww");
    assert_eq!(platform_for("https://linkinghub.elsevier.com/retrieve/pii/S1").unwrap().id, "elsevier");
    assert!(platform_for("ftp://www.tandfonline.com/x").is_none());
}

#[test]
fn registry_contracts() {
    let p = platforms();
    assert_eq!(p.len(), 41);
    let mut ids = std::collections::HashSet::new();
    for x in p {
        assert!(ids.insert(&x.id));
        assert!(!x.hosts.is_empty());
        assert!(safe_url(&x.source).is_some());
        if x.auth == "template" {
            assert!(safe_url(&x.endpoint).is_some());
            assert!(!x.target_param.is_empty());
        }
        if x.auth == "wugen" {
            assert!(institution::valid_entity(&x.sp));
        }
    }
}

#[test]
fn copied_publisher_records_carry_sign_in_fields_only() {
    let records: Vec<serde_json::Map<String, serde_json::Value>> = serde_json::from_str(include_str!("../data/publishers.json")).unwrap();
    for record in records {
        let mut keys: Vec<&str> = record.keys().map(String::as_str).collect();
        keys.sort_unstable();
        assert_eq!(keys, ["auth", "endpoint", "entity_param", "evidence", "hosts", "id", "name", "notes", "relative", "source", "sp", "target_param"]);
    }
}

#[test]
fn sign_in_hosts_are_distinct_lower_case_and_cover_the_fixed_bridges() {
    let hosts = sign_in_hosts();
    for host in ["auth.elsevier.com", "fsso.springer.com", "oup-sp.sams-sigma.com", "shibboleth.cambridge.org", "shibboleth.ebscohost.com", "openathens.ovid.com", "shibbolethsp.jstor.org", "sso.apa.org"] {
        assert!(hosts.iter().any(|h| h == host), "{host}");
    }
    let mut sorted = hosts.clone();
    sorted.sort();
    sorted.dedup();
    assert_eq!(hosts, sorted);
    assert!(hosts.iter().all(|h| *h == h.to_lowercase() && !h.contains('/')));
    assert!(sign_in_endpoints().contains(&"https://www.tandfonline.com/action/ssostart".to_string()));
    // Every route built without the network starts at one of these hosts.
    for target in ["https://www.sciencedirect.com/science/article/pii/S1", "https://academic.oup.com/a/b", "https://www.cambridge.org/core/x", "https://www.jstor.org/stable/1", "https://research.ebsco.com/x"] {
        let route = auth::direct_route(target, IDP).unwrap();
        let host = Url::parse(&route).unwrap().host_str().unwrap().to_string();
        assert!(hosts.contains(&host), "{host}");
    }
}

// --- sign-in addresses ----------------------------------------------------------------

#[test]
fn auth_targets_survive_reserved_characters() {
    let target = format!("https://www.tandfonline.com/doi/pdf/{DOI}?download=1&x=a%2Bb");
    let u = auth::direct_route(&target, IDP).unwrap();
    assert_eq!(q(&u, "idp"), IDP);
    assert_eq!(q(&u, "redirectUri"), format!("/doi/pdf/{DOI}?download=1&x=a%2Bb"));
    let w = auth::direct_route("https://link.springer.com/content/pdf/10.1007/x.pdf", IDP).unwrap();
    assert_eq!(q(&w, "entityId"), IDP);
    assert_eq!(q(&w, "returnUrl"), "https://link.springer.com/content/pdf/10.1007/x.pdf");
}

#[test]
fn oup_nested_route_roundtrip() {
    let t = "https://academic.oup.com/journal/article-pdf/1/2/3.pdf?a=1&b=2";
    let u = auth::direct_route(t, IDP).unwrap();
    assert_eq!(Url::parse(&u).unwrap().host_str(), Some("oup-sp.sams-sigma.com"));
    assert_eq!(q(&u, "entityID"), IDP);
    let inner = q(&u, "target");
    assert_eq!(Url::parse(&inner).unwrap().host_str(), Some("oup-sp.sams-sigma.com"));
    assert_eq!(Url::parse(&inner).unwrap().path(), "/shib");
    let dest = q(&inner, "dest");
    assert_eq!(q(&dest, "dest"), "/journal/article-pdf/1/2/3.pdf?a=1&b=2");
}

#[test]
fn nejm_initiates_at_publisher_with_encoded_relative_target() {
    let target = "https://www.nejm.org/doi/pdf/10.1056/example?download=1&x=a%2Bb";
    let route = auth::direct_route(target, IDP).unwrap();
    let parsed = Url::parse(&route).unwrap();
    assert_eq!(parsed.host_str(), Some("www.nejm.org"));
    assert_eq!(parsed.path(), "/action/ssostart");
    assert_eq!(q(&route, "idp"), IDP);
    assert_eq!(q(&route, "redirectUri"), "/doi/pdf/10.1056/example?download=1&x=a%2Bb");
}

#[test]
fn cambridge_session_bridge_preserves_pdf_and_article_targets() {
    for idp in [IDP, TUEBINGEN] {
        for resource in [
            "https://www.cambridge.org/core/services/aop-cambridge-core/content/view/1E4368D610A957B84F6DA3A58B8BF164/S0021875810001738a.pdf/article.pdf?x=a%26b&download=1",
            "https://www.cambridge.org/core/journals/example/article/123?x=a%26b",
        ] {
            let route = auth::direct_route(resource, idp).unwrap();
            assert_eq!(q(&route, "entityID"), idp);
            let receiver = q(&route, "target");
            assert_eq!(Url::parse(&receiver).unwrap().path(), "/CJOShibb2/index");
            let core = q(&receiver, "app");
            assert_eq!(Url::parse(&core).unwrap().path(), "/core/shibboleth/seamless-access");
            let original = Url::parse(resource).unwrap();
            assert_eq!(q(&core, "ref"), format!("{}?{}", original.path(), original.query().unwrap()));
        }
    }
}

#[test]
fn invalid_identity_providers_and_targets_get_no_sign_in_address() {
    assert!(auth::direct_route("https://www.tandfonline.com/x", "javascript:bad").is_none());
    assert!(auth::direct_route("https://www.tandfonline.com/x", "has space").is_none());
    assert!(auth::direct_route("javascript:alert(1)", IDP).is_none());
    assert!(auth::direct_route("https://user:pw@www.tandfonline.com/x", IDP).is_none());
}

#[test]
fn rejects_wrong_federation_target() {
    let target = "https://direct.mit.edu/test.pdf";
    let v = json!([{"strength":10,"url":"https://idp.example/login?target=https%3A%2F%2Felsewhere.org"},{"strength":3,"url":query_url("https://idp.example/login",&[("target",target)])}]);
    assert_eq!(q(&auth::choose_wugen(&v, target).unwrap(), "target"), target);
    assert!(auth::choose_wugen(&v, "https://other.test/").is_none())
}

#[test]
fn all_live_generated_federation_routes_preserve_targets() {
    let data: serde_json::Value = serde_json::from_str(include_str!("fixtures/federation-live.json")).unwrap();
    for r in data["results"].as_array().unwrap() {
        let target = r["request"]["targetURL"].as_str().unwrap();
        let route = auth::choose_wugen(&r["response"], target);
        assert!(route.is_some(), "{}", r["platform"]);
        assert!(route.unwrap().starts_with("https://"));
    }
}

#[test]
fn proquest_rejected_sp_recipe_uses_target_preserving_fallback() {
    let target = "https://www.proquest.com/docview/251755786?x=a%20b&y=2";
    let direct = query_url("https://shibboleth-sp.prod.proquest.com/Shibboleth.sso/DS", &[("SAMLDS", "1"), ("entityID", IDP), ("target", target)]);
    let fallback = query_url("https://gate.library.lse.ac.uk/idp/profile/SAML2/Unsolicited/SSO", &[("providerId", "https://shibboleth-sp.prod.proquest.com/shibboleth"), ("target", target)]);
    let choices = json!([{"strength":10,"url":direct},{"strength":3,"url":fallback}]);
    let chosen = auth::choose_wugen(&choices, target).unwrap();
    assert_eq!(chosen, fallback);
    assert_eq!(q(&chosen, "target"), target);
    assert!(auth::choose_wugen(&json!([{"strength":10,"url":direct}]), target).is_none());
}

#[test]
fn login_evidence_is_institution_specific_and_not_entitlement() {
    assert!(auth::sample_evidence("apa", IDP).contains("publisher-error"));
    assert!(auth::sample_evidence("apa", TUEBINGEN).contains("sp-login-initiation"));
    assert!(auth::sample_evidence("acs", TUEBINGEN).contains("idp-login-only"));
    assert!(auth::sample_evidence("oup", "https://unknown.example/idp").starts_with("Not checked"));
    for p in platforms().iter().filter(|p| p.auth != "none") {
        for idp in [IDP, TUEBINGEN] {
            let evidence = auth::sample_evidence(&p.id, idp);
            assert!(!evidence.starts_with("Not checked"), "{}", p.id);
            assert!(evidence.contains("Sample results do not establish access to every resource"));
        }
    }
}

#[test]
fn configured_access_preserves_full_target() {
    let t = "https://www.tandfonline.com/doi/pdf/10.1234/a?x=1&y=2";
    let u = auth::configured_route(t, &AccessOverride::Ezproxy { login_url: "https://lse.idm.oclc.org/login?url=".into() }).unwrap();
    assert_eq!(q(&u, "url"), t);
    let a = auth::configured_route(t, &AccessOverride::Openathens { domain: "example.openathens.net".into() }).unwrap();
    assert_eq!(q(&a, "url"), t);
    assert!(auth::configured_route(t, &AccessOverride::Openathens { domain: "a/b?bad".into() }).is_err());
    assert!(auth::configured_route(t, &AccessOverride::Ezproxy { login_url: "http://proxy.example/login".into() }).is_err());
    assert!(auth::configured_route("data:text/html,x", &AccessOverride::Openathens { domain: "example.openathens.net".into() }).is_err());
}

// --- routes ---------------------------------------------------------------------------

#[test]
fn elsevier_routes_through_its_institution_login_with_the_whole_address() {
    let target = "https://www.sciencedirect.com/science/article/pii/S0092867420300015?via%3Dihub";
    let r = routes(&offline, target, Some(&tuebingen()), None);
    assert_eq!(r.target, target);
    assert_eq!(r.platform.as_ref().unwrap().id, "elsevier");
    assert_eq!(r.platform.as_ref().unwrap().name, "ScienceDirect");
    assert_eq!(kinds(&r), [RouteKind::Saml, RouteKind::Direct], "Tübingen has no proxy in the registry");
    let saml = &r.routes[0];
    assert!(saml.url.starts_with("https://auth.elsevier.com/ShibAuth/institutionLogin?"));
    assert_eq!(q(&saml.url, "entityID"), TUEBINGEN);
    assert_eq!(q(&saml.url, "appReturnURL"), target);
    assert!(saml.evidence.starts_with("documented; Sample check"));
    assert_eq!(r.routes[1].url, target);
}

#[test]
fn taylor_and_francis_orders_proxy_then_saml_then_direct() {
    let target = "https://www.tandfonline.com/doi/pdf/10.1080/example?download=1&x=two#page=2";
    let r = routes(&offline, target, Some(&lse()), None);
    assert_eq!(r.platform.as_ref().unwrap().id, "tandf");
    assert_eq!(kinds(&r), [RouteKind::Proxy, RouteKind::Saml, RouteKind::Direct]);
    assert_eq!(r.routes[0].url, format!("https://lse.idm.oclc.org/login?url={target}"));
    assert_eq!(r.routes[0].label, "Library proxy · LSE");
    assert_eq!(q(&r.routes[1].url, "idp"), IDP);
    assert_eq!(q(&r.routes[1].url, "redirectUri"), "/doi/pdf/10.1080/example?download=1&x=two");
    assert_eq!(r.routes[2].url, target);
    assert!(r.routes.iter().all(|route| route.login_url.is_none()));
}

#[test]
fn wiley_and_springer_build_their_own_sign_in_addresses() {
    let wiley = "https://onlinelibrary.wiley.com/doi/pdfdirect/10.1111/abc.123?download=true";
    let r = routes(&offline, wiley, Some(&tuebingen()), None);
    assert_eq!(r.platform.as_ref().unwrap().id, "wiley");
    assert!(r.routes[0].url.starts_with("https://onlinelibrary.wiley.com/action/ssostart?"));
    assert_eq!(q(&r.routes[0].url, "idp"), TUEBINGEN);
    assert_eq!(q(&r.routes[0].url, "redirectUri"), "/doi/pdfdirect/10.1111/abc.123?download=true");

    let springer = "https://link.springer.com/content/pdf/10.1007/s00134-020-1.pdf";
    let r = routes(&offline, springer, Some(&tuebingen()), None);
    assert_eq!(r.platform.as_ref().unwrap().id, "springer");
    assert_eq!(kinds(&r), [RouteKind::Saml, RouteKind::Direct]);
    assert!(r.routes[0].url.starts_with("https://fsso.springer.com/federation/init?"));
    assert_eq!(q(&r.routes[0].url, "entityId"), TUEBINGEN);
    assert_eq!(q(&r.routes[0].url, "returnUrl"), springer);
}

#[test]
fn a_federation_platform_asks_the_generator_and_keeps_the_target() {
    let target = "https://direct.mit.edu/neco/article-pdf/1/2/3.pdf?x=1";
    let generated = query_url("https://sp.silverchair.com/mitp/production/Shibboleth.sso/Login", &[("entityID", TUEBINGEN), ("target", target)]);
    let mock = Mock::new(200, json!([{ "strength": 3, "url": "https://idp.example/x?target=https%3A%2F%2Felsewhere.org" }, { "strength": 9, "url": generated }]));
    let r = routes(&mock, target, Some(&tuebingen()), None);
    assert_eq!(r.platform.as_ref().unwrap().id, "mit");
    assert_eq!(kinds(&r), [RouteKind::Saml, RouteKind::Direct]);
    assert_eq!(r.routes[0].url, generated);
    assert!(r.routes[0].evidence.starts_with("federation-generated (not login-tested); "));
    let asked = mock.asked.borrow();
    assert_eq!(asked.len(), 1);
    assert_eq!(asked[0].endpoint, Endpoint::Wugen);
    assert_eq!(asked[0].url(), "https://wugen.ukfederation.org.uk/api/GenerateUrls/");
    let body: serde_json::Value = serde_json::from_slice(asked[0].body.as_ref().unwrap()).unwrap();
    assert_eq!(body, json!({ "IDPEntityId": TUEBINGEN, "SPEntityId": "https://sp.silverchair.com/mitp/production/shibboleth", "targetURL": target }));
}

#[test]
fn a_failed_or_useless_generator_answer_leaves_the_other_routes_and_says_why() {
    let target = "https://direct.mit.edu/neco/article-pdf/1/2/3.pdf";
    let down = Mock::new(503, "");
    let r = routes(&down, target, Some(&lse()), None);
    assert_eq!(kinds(&r), [RouteKind::Proxy, RouteKind::Direct]);
    assert!(r.notes[0].starts_with("Federation route unavailable"), "{:?}", r.notes);
    let elsewhere = Mock::new(200, json!([{ "strength": 9, "url": "https://idp.example/x?target=https%3A%2F%2Felsewhere.org" }]));
    let r = routes(&elsewhere, target, Some(&tuebingen()), None);
    assert_eq!(kinds(&r), [RouteKind::Direct]);
    assert!(r.notes[0].contains("did not yield a route"));
    let refused = |_: &Request| Err::<Response, String>("offline".into());
    assert_eq!(kinds(&routes(&refused, target, Some(&tuebingen()), None)), [RouteKind::Direct]);
}

#[test]
fn the_saved_proxy_comes_first_and_is_not_repeated() {
    let target = "https://www.tandfonline.com/doi/pdf/10.1234/a?x=1&y=2";
    let own = AccessOverride::Ezproxy { login_url: "https://ezproxy.example.edu/login?qurl=old&url=https://old.example/".into() };
    let r = routes(&offline, target, Some(&lse()), Some(&own));
    assert_eq!(kinds(&r), [RouteKind::Proxy, RouteKind::Proxy, RouteKind::Saml, RouteKind::Direct]);
    assert_eq!(r.routes[0].label, "Library proxy (saved)");
    assert_eq!(Url::parse(&r.routes[0].url).unwrap().host_str(), Some("ezproxy.example.edu"));
    assert_eq!(q(&r.routes[0].url, "url"), target);
    assert_eq!(Url::parse(&r.routes[1].url).unwrap().host_str(), Some("lse.idm.oclc.org"));

    // Without an institution: the saved proxy, then direct.
    let athens = AccessOverride::Openathens { domain: "example.ac.uk".into() };
    let r = routes(&offline, target, None, Some(&athens));
    assert_eq!(kinds(&r), [RouteKind::Proxy, RouteKind::Direct]);
    assert!(r.routes[0].url.starts_with("https://go.openathens.net/redirector/example.ac.uk?url="));
    assert_eq!(r.routes[0].label, "OpenAthens (saved)");

    // A saved proxy that cannot be used is left out, with a word why.
    let bad = AccessOverride::Ezproxy { login_url: "http://plain.example/login".into() };
    let r = routes(&offline, target, None, Some(&bad));
    assert_eq!(kinds(&r), [RouteKind::Direct]);
    assert!(r.notes[0].starts_with("Saved proxy not used"));
}

#[test]
fn an_unknown_host_is_direct_only() {
    let target = "https://repository.example.org/p.pdf";
    let r = routes(&offline, target, Some(&tuebingen()), None);
    assert!(r.platform.is_none());
    assert_eq!(kinds(&r), [RouteKind::Direct]);
    assert_eq!(r.routes[0].url, target);
    let r = routes(&offline, target, None, None);
    assert_eq!(kinds(&r), [RouteKind::Direct]);
    assert!(r.notes.is_empty());
}

#[test]
fn nothing_is_built_for_an_address_that_is_not_http() {
    let own = AccessOverride::Openathens { domain: "example.ac.uk".into() };
    for target in ["javascript:alert(1)", "file:///etc/passwd", "ftp://www.tandfonline.com/x", "", "https://user:pw@www.tandfonline.com/x"] {
        let r = routes(&offline, target, Some(&lse()), Some(&own));
        assert!(r.routes.is_empty(), "{target}");
        assert!(r.platform.is_none());
    }
}

#[test]
fn a_sign_in_that_cannot_return_is_a_separate_first_step() {
    let target = "https://www.reaxys.com/resource/example";
    let r = routes(&offline, target, Some(&tuebingen()), None);
    assert_eq!(kinds(&r), [RouteKind::Saml, RouteKind::Direct]);
    assert_eq!(r.routes[0].url, target);
    assert_eq!(q(r.routes[0].login_url.as_ref().unwrap(), "appReturnURL"), "https://www.reaxys.com/services/oauth/shibboleth-sso");
    assert_eq!(q(r.routes[0].login_url.as_ref().unwrap(), "entityID"), TUEBINGEN);
    assert!(r.notes.iter().any(|n| n.contains("Sign in to Reaxys first")));
}

#[test]
fn a_platform_without_a_sign_in_says_so() {
    let r = routes(&offline, "https://journals.lww.com/x/fulltext/1", Some(&tuebingen()), None);
    assert_eq!(r.platform.as_ref().unwrap().id, "lww");
    assert_eq!(kinds(&r), [RouteKind::Direct]);
    assert_eq!(r.notes.len(), 1);
}

// --- DOI links ------------------------------------------------------------------------

fn handle(url: &str) -> serde_json::Value {
    json!({ "responseCode": 1, "handle": "10.1016/j.cell.2020.01.001", "values": [
        { "index": 100, "type": "HS_ADMIN", "data": { "format": "admin", "value": {} } },
        { "index": 1, "type": "URL", "data": { "format": "string", "value": url } }
    ] })
}

#[test]
fn a_doi_link_is_routed_by_where_it_points_first() {
    assert_eq!(doi::doi_path("https://doi.org/10.1016/j.cell.2020.01.001").as_deref(), Some("10.1016/j.cell.2020.01.001"));
    assert_eq!(doi::doi_path("http://dx.doi.org/10.1002/(SICI)1097-0258%3A1").as_deref(), Some("10.1002/(SICI)1097-0258%3A1"));
    assert!(doi::doi_path("https://doi.org/").is_none());
    assert!(doi::doi_path("https://doi.org.evil.test/10.1/x").is_none());
    assert!(doi::doi_path("https://www.sciencedirect.com/10.1/x").is_none());

    let hop = "https://linkinghub.elsevier.com/retrieve/pii/S0092867420300015";
    let mock = Mock::new(200, handle(hop));
    let r = routes(&mock, "https://doi.org/10.1016/j.cell.2020.01.001", Some(&tuebingen()), None);
    assert_eq!(r.target, hop, "the redirector is one of Elsevier's hosts and is used as it is");
    assert_eq!(r.platform.as_ref().unwrap().id, "elsevier");
    assert_eq!(kinds(&r), [RouteKind::Saml, RouteKind::Direct]);
    assert_eq!(q(&r.routes[0].url, "appReturnURL"), hop);
    assert_eq!(r.routes[1].url, hop);
    let asked = mock.asked.borrow();
    assert_eq!(asked.len(), 1, "one request to doi.org and none to the publisher");
    assert_eq!(asked[0].endpoint, Endpoint::DoiHandle);
    assert_eq!(asked[0].url(), "https://doi.org/api/handles/10.1016/j.cell.2020.01.001?type=URL");
    assert!(asked[0].body.is_none());
}

#[test]
fn a_doi_link_that_cannot_be_resolved_is_direct_only() {
    let link = "https://doi.org/10.1080/10810730.2011.571340";
    let own = AccessOverride::Openathens { domain: "example.ac.uk".into() };
    let not_found = Mock::new(404, json!({ "responseCode": 100 }));
    let no_address = Mock::new(200, json!({ "responseCode": 1, "values": [{ "type": "URL", "data": { "value": "javascript:alert(1)" } }] }));
    let unreadable = Mock::new(200, "<html>");
    for mock in [&not_found, &no_address, &unreadable] {
        let r = routes(mock, link, Some(&lse()), Some(&own));
        assert_eq!(r.target, link);
        assert!(r.platform.is_none());
        assert_eq!(kinds(&r), [RouteKind::Direct]);
        assert_eq!(r.routes[0].url, link);
        assert_eq!(r.notes.len(), 1);
    }
    let refused = |_: &Request| Err::<Response, String>("offline".into());
    assert_eq!(kinds(&routes(&refused, link, Some(&lse()), None)), [RouteKind::Direct]);
}

// --- institutions ---------------------------------------------------------------------

#[test]
fn real_institution_fixture_filters_hidden_idp() {
    let v = serde_json::from_str(include_str!("fixtures/seamless-lse.json")).unwrap();
    let r = institution::parse(&v, "en-GB");
    assert!(r.iter().any(|i| i.entity_id == IDP && i.logo.is_some()));
    assert!(r.iter().all(|i| !i.name.to_lowercase().contains("do not use")));
}

#[test]
fn institutional_language_and_visibility() {
    let v = json!([{"entityID":IDP,"type":"idp","auth":"saml","title_langs":{"en":"English","de":"Deutsch"}},{"entityID":"https://test","type":"idp","auth":"saml","hidden":"true"},{"entityID":"javascript:bad","type":"idp","auth":"saml"}]);
    let r = institution::parse(&v, "de-DE");
    assert_eq!(r.len(), 1);
    assert_eq!(r[0].name, "Deutsch");
    assert_eq!(r[0].domain, None);
}

#[test]
fn institution_search_asks_seamless_access_and_reads_its_answer() {
    let mock = Mock::new(200, include_str!("fixtures/seamless-lse.json"));
    let found = search_institutions(&mock, "  london school ", "en").unwrap();
    assert_eq!(found.len(), 1, "the hidden test provider is left out");
    assert_eq!(found[0].entity_id, IDP);
    assert_eq!(found[0].name, "LSE - London School of Economics and Political Science");
    assert_eq!(found[0].domain.as_deref(), Some("lse.ac.uk"));
    assert!(found[0].logo.as_deref().unwrap().starts_with("https://"));
    let asked = mock.asked.borrow();
    assert_eq!(asked[0].endpoint, Endpoint::SeamlessAccess);
    assert_eq!(asked[0].url(), "https://md.seamlessaccess.org/entities/?q=london+school");
    assert_eq!(serde_json::to_value(&found[0]).unwrap()["entityId"], IDP);
}

#[test]
fn institution_search_needs_two_characters_and_reports_failures() {
    assert!(search_institutions(&offline, " l ", "en").unwrap().is_empty());
    assert!(search_institutions(&offline, &"x".repeat(201), "en").is_err());
    assert!(search_institutions(&Mock::new(500, ""), "lse", "en").unwrap_err().starts_with("Institution search failed"));
    let v = json!([{"entityID":"https://b.example/idp","type":"idp","auth":"saml","title":"University of Oxford"},{"entityID":"https://a.example/idp","type":"idp","auth":"saml","title":"Oxford Brookes"}]);
    let names: Vec<String> = search_institutions(&Mock::new(200, v), "oxford", "en").unwrap().into_iter().map(|i| i.name).collect();
    assert_eq!(names, ["Oxford Brookes", "University of Oxford"], "names starting with the query come first");
}

// --- pace -----------------------------------------------------------------------------

#[test]
fn pace_defaults() {
    let none = PaceOverrides::default();
    assert_eq!(pace(None, &none), (2.0, 3.0));
    assert_eq!(pace(Some("wiley"), &none), (2.0, 3.0));
    assert_eq!(pace(Some("elsevier"), &none), (5.0, 7.0));
}

#[test]
fn pace_overrides_most_specific_first() {
    let settings: PaceOverrides = serde_json::from_value(json!({ "default": [4, 6.5], "publishers": { "wiley": [1, 2], "elsevier": [10, 20] } })).unwrap();
    assert_eq!(pace(None, &settings), (4.0, 6.5));
    assert_eq!(pace(Some("springer"), &settings), (4.0, 6.5));
    assert_eq!(pace(Some("wiley"), &settings), (1.0, 2.0));
    assert_eq!(pace(Some("elsevier"), &settings), (10.0, 20.0));
    // A default alone leaves a publisher's built-in pause.
    let only_default: PaceOverrides = serde_json::from_value(json!({ "default": [1, 1] })).unwrap();
    assert_eq!(pace(Some("elsevier"), &only_default), (5.0, 7.0));
    assert_eq!(pace(Some("tandf"), &only_default), (1.0, 1.0));
}

#[test]
fn pace_validation() {
    let with = |pair: (f64, f64)| pace(Some("wiley"), &PaceOverrides { default: None, publishers: [("wiley".to_string(), pair)].into() });
    assert_eq!(with((0.0, 0.1)), (0.5, 0.5), "never less than half a second");
    assert_eq!(with((-3.0, 4.0)), (0.5, 4.0));
    assert_eq!(with((8.0, 2.0)), (8.0, 8.0), "max is at least min");
    assert_eq!(with((100.0, 900.0)), (100.0, 120.0), "capped at two minutes");
    assert_eq!(with((500.0, 900.0)), (120.0, 120.0));
    assert_eq!(with((f64::NAN, 3.0)), (2.0, 3.0), "an unreadable pair is ignored");
    assert_eq!(pace(None, &PaceOverrides { default: Some((f64::INFINITY, 1.0)), ..Default::default() }), (2.0, 3.0));
    assert_eq!(pace(Some("elsevier"), &PaceOverrides { default: None, publishers: [("elsevier".to_string(), (f64::NAN, 1.0))].into() }), (5.0, 7.0));
}

#[test]
fn an_old_http_landing_page_is_routed_over_https() {
    // Older DOIs still point to http landing pages; a proxy given one serves it on its http
    // host (a dotted name it has no certificate for), which browsers warn about.
    let hop = "http://archpedi.jamanetwork.com/article.aspx?doi=10.1001/jamapediatrics.2013.2795";
    let mock = Mock::new(200, handle(hop));
    let r = routes(&mock, "https://doi.org/10.1001/jamapediatrics.2013.2795", Some(&lse()), None);
    assert_eq!(r.target, "https://archpedi.jamanetwork.com/article.aspx?doi=10.1001/jamapediatrics.2013.2795");
    assert!(r.routes.iter().all(|route| !route.url.contains("http://") && !route.url.contains("http%3A")), "{:?}", r.routes);
    let saved = routes(&offline, "http://example.org/a?b=1", None, Some(&AccessOverride::Ezproxy { login_url: "https://lse.idm.oclc.org/login?url=".into() }));
    assert_eq!(q(&saved.routes[0].url, "url"), "https://example.org/a?b=1");
    assert_eq!(key_access::urls::https("http://example.org:8080/a"), "http://example.org:8080/a", "a site on its own port keeps it");
}

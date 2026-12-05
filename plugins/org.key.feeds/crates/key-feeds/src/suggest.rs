// What to follow, found from what the user types: journals, people and topics from OpenAlex's
// sources/authors/topics search (with how many of each the library has), arXiv categories, a
// saved OpenAlex or PubMed search, and a page or feed address; the library's own top journals,
// people and topics; and a preview of any of them before it is followed (the latest items,
// how often it posts). PubMed searches are asked through NCBI's E-utilities.
use super::{EXTRA_FIELDS, Failure, Inner, Response, address, author_position_ok, civil, config_text, delivered_work, parse, short};
use crate::text::fold;
use key_safe_http::CancellationToken;
use crate::subscriptions::{Subscription, Subscriptions};
use serde_json::{Map, Value as Json, json};
use url::Url;

/// arXiv's listings: code and name (the common ones; any code can be typed).
pub const ARXIV: &[(&str, &str)] = &[
    ("cs.AI", "Artificial Intelligence"),
    ("cs.CL", "Computation and Language"),
    ("cs.CV", "Computer Vision and Pattern Recognition"),
    ("cs.CY", "Computers and Society"),
    ("cs.DS", "Data Structures and Algorithms"),
    ("cs.HC", "Human-Computer Interaction"),
    ("cs.IR", "Information Retrieval"),
    ("cs.LG", "Machine Learning"),
    ("cs.RO", "Robotics"),
    ("cs.SE", "Software Engineering"),
    ("stat.ML", "Machine Learning (Statistics)"),
    ("stat.ME", "Statistics Methodology"),
    ("math.PR", "Probability"),
    ("math.ST", "Statistics Theory"),
    ("math.OC", "Optimization and Control"),
    ("physics.soc-ph", "Physics and Society"),
    ("quant-ph", "Quantum Physics"),
    ("cond-mat", "Condensed Matter"),
    ("astro-ph", "Astrophysics"),
    ("hep-th", "High Energy Physics – Theory"),
    ("gr-qc", "General Relativity and Quantum Cosmology"),
    ("q-bio.NC", "Neurons and Cognition"),
    ("q-bio.PE", "Populations and Evolution"),
    ("q-bio.GN", "Genomics"),
    ("q-fin.GN", "General Finance"),
    ("econ.EM", "Econometrics"),
    ("econ.GN", "General Economics"),
    ("eess.SP", "Signal Processing"),
    ("eess.IV", "Image and Video Processing"),
];

pub fn arxiv_feed(code: &str) -> String {
    format!("https://rss.arxiv.org/rss/{code}")
}

fn pubmed_base() -> String {
    std::env::var("KEY_FEEDS_PUBMED_URL").ok().filter(|u| !u.trim().is_empty()).unwrap_or_else(|| "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/".into())
}

/// Text that reads as an address rather than words: "nature.com/nature.rss", "https://…".
pub fn looks_like_address(text: &str) -> bool {
    let t = text.trim();
    if t.contains("://") {
        return true;
    }
    !t.contains(char::is_whitespace) && t.contains('.') && t.rsplit('.').next().is_some_and(|tld| tld.len() >= 2 && tld.chars().all(|c| c.is_ascii_alphanumeric() || c == '/'))
        || (!t.contains(char::is_whitespace) && t.contains('/') && t.contains('.'))
}

/// Items per week from their dates (YYYY-MM-DD), newest to oldest.
pub fn per_week(dates: &[String]) -> Option<f64> {
    let mut days: Vec<i64> = dates.iter().filter_map(|d| day_number(d)).collect();
    if days.len() < 2 {
        return None;
    }
    days.sort_unstable();
    let span = (days[days.len() - 1] - days[0]).max(1) as f64;
    Some(((days.len() - 1) as f64 * 7.0 / span * 10.0).round() / 10.0)
}

fn day_number(date: &str) -> Option<i64> {
    let mut parts = date.get(..10)?.split('-').map(|p| p.parse::<i64>().ok());
    let (y, m, d) = (parts.next()??, parts.next()??, parts.next()??);
    let (y, m) = if m <= 2 { (y - 1, m + 9) } else { (y, m - 3) };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * m + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    Some(era * 146097 + doe - 719468)
}

/// Weekly counts asked again after this long.
const WEEKS_FOR_MS: i64 = 6 * 60 * 60_000;
const DAY_MS: i64 = 86_400_000;

/// The last 12 weeks' counts (oldest first) from dates (YYYY-MM-DD), the 12th week ending
/// `today`. `total`: how many there are in all when `dates` are only the newest of them; the
/// weeks older than the oldest date share what the dates leave out.
pub fn weekly_counts(dates: &[String], today: i64, total: Option<i64>) -> Vec<i64> {
    let mut weeks = vec![0i64; 12];
    let mut oldest_week = 12usize;
    for day in dates.iter().filter_map(|d| day_number(d)) {
        let ago = today - day;
        if (0..84).contains(&ago) {
            let week = 11 - (ago / 7) as usize;
            weeks[week] += 1;
            oldest_week = oldest_week.min(week);
        }
    }
    let counted: i64 = weeks.iter().sum();
    if let Some(total) = total.filter(|t| *t > counted) {
        // The sample stopped part way into week `oldest_week`: what is left spreads over the
        // weeks before it, that one included.
        let rest = total - counted;
        let spread = (oldest_week + 1).min(12) as i64;
        for week in weeks.iter_mut().take(spread as usize) {
            *week += rest / spread;
        }
        weeks[0] += rest % spread;
    }
    weeks
}

/// What a failing subscription's error means, as a code the app explains with a fix.
pub fn problem(error: &str) -> &'static str {
    let e = error.to_lowercase();
    if e.contains("limiting") {
        "limited"
    } else if e.contains("did not answer") || e.contains("couldn't reach") {
        "unreachable"
    } else if e.contains("no longer has") {
        "gone"
    } else if e.contains("http 401") || e.contains("http 403") {
        "blocked"
    } else if e.contains("does not serve a feed") || e.contains("no feed found") {
        "not-a-feed"
    } else if e.contains("no openalex") || e.contains("no words") || e.contains("none of these sources") || e.contains("no pubmed search") {
        "nothing-to-follow"
    } else {
        "other"
    }
}

fn s(v: &Json, key: &str) -> Option<String> {
    v.get(key).and_then(Json::as_str).map(str::trim).filter(|s| !s.is_empty()).map(String::from)
}

impl Inner {
    fn following(&self, kind: &str, config: &Map<String, Json>) -> bool {
        self.store.find_feed_subscription(kind, config).ok().flatten().is_some()
    }

    fn suggestion(&self, kind: &str, title: &str, config: Json, extra: Json) -> Json {
        let config = config.as_object().cloned().unwrap_or_default();
        let mut out = json!({ "kind": kind, "title": title, "following": self.following(kind, &config), "config": config });
        if let (Some(out), Some(extra)) = (out.as_object_mut(), extra.as_object()) {
            for (k, v) in extra {
                if !v.is_null() {
                    out.insert(k.clone(), v.clone());
                }
            }
        }
        out
    }

    fn openalex_search(&self, path: &str, query: &str, select: &str, per_page: &str, cancel: &CancellationToken) -> Result<Vec<Json>, String> {
        let body = self.web.openalex_json(path, &[("search", query), ("per-page", per_page), ("select", select)], cancel).map_err(|e| e.message)?;
        Ok(body["results"].as_array().cloned().unwrap_or_default())
    }

    /// Everything that could be followed for what was typed.
    pub(super) fn suggest(&self, text: &str) -> Result<Json, String> {
        let query = text.trim();
        if query.chars().count() < 2 {
            return Ok(json!({ "query": query, "journals": [], "people": [], "topics": [], "arxiv": [], "searches": [] }));
        }
        if looks_like_address(query) {
            return Ok(json!({ "query": query, "address": true }));
        }
        let cancel = CancellationToken::active();
        let (journals, people, topics) = std::thread::scope(|scope| {
            let journals = scope.spawn(|| self.openalex_search("sources", query, "id,display_name,host_organization_name,issn_l,issn,works_count,homepage_url,type", "6", &cancel));
            let people = scope.spawn(|| self.openalex_search("authors", query, "id,display_name,orcid,works_count,last_known_institutions", "5", &cancel));
            let topics = scope.spawn(|| self.openalex_search("topics", query, "id,display_name,works_count,field,subfield", "4", &cancel));
            let join = |h: std::thread::ScopedJoinHandle<'_, Result<Vec<Json>, String>>| h.join().unwrap_or_else(|_| Err("The search stopped".into()));
            (join(journals), join(people), join(topics))
        });
        let error = [&journals, &people, &topics].iter().find_map(|r| r.as_ref().err().cloned());
        let (journals, people, topics) = (journals.unwrap_or_default(), people.unwrap_or_default(), topics.unwrap_or_default());
        let ids: Vec<String> = journals.iter().chain(&people).filter_map(|v| s(v, "id")).map(|id| short(&id)).collect();
        let counts = self.store.library_counts_for_openalex(&ids).unwrap_or_default();
        let in_library = |id: &str| counts.get(id).and_then(Json::as_i64).unwrap_or(0);
        let journals: Vec<Json> = journals
            .iter()
            .filter_map(|v| {
                let id = short(&s(v, "id")?);
                let name = s(v, "display_name")?;
                let mut config = json!({ "openalexId": id, "issn": s(v, "issn_l"), "homepage": s(v, "homepage_url") });
                if let Some(c) = config.as_object_mut() {
                    c.retain(|_, v| !v.is_null());
                }
                Some(self.suggestion(
                    "venue",
                    &name,
                    config,
                    json!({ "publisher": s(v, "host_organization_name"), "issn": s(v, "issn_l"), "worksCount": v["works_count"], "type": s(v, "type"), "inLibrary": in_library(&id), "homepage": s(v, "homepage_url") }),
                ))
            })
            .collect();
        let people: Vec<Json> = people
            .iter()
            .filter_map(|v| {
                let id = short(&s(v, "id")?);
                let name = s(v, "display_name")?;
                let orcid = s(v, "orcid").map(|o| o.rsplit('/').next().unwrap_or(&o).to_string());
                let affiliation = v["last_known_institutions"].as_array().and_then(|a| a.first()).and_then(|i| s(i, "display_name"));
                Some(self.suggestion("author", &name, json!({ "openalexId": id }), json!({ "affiliation": affiliation, "orcid": orcid, "worksCount": v["works_count"], "inLibrary": in_library(&id) })))
            })
            .collect();
        let topics: Vec<Json> = topics
            .iter()
            .filter_map(|v| {
                let id = short(&s(v, "id")?);
                let name = s(v, "display_name")?;
                let field = v.get("subfield").and_then(|f| s(f, "display_name")).or_else(|| v.get("field").and_then(|f| s(f, "display_name")));
                Some(self.suggestion("topic", &name, json!({ "openalexId": id }), json!({ "field": field, "worksCount": v["works_count"] })))
            })
            .collect();
        let folded = fold(query);
        let arxiv: Vec<Json> = ARXIV
            .iter()
            .filter(|(code, name)| fold(code).contains(&folded) || fold(name).contains(&folded) || folded.split(' ').all(|w| w.len() > 2 && fold(name).contains(w)))
            .take(4)
            .map(|(code, name)| self.suggestion("rss", &format!("arXiv {code}: {name}"), json!({ "url": arxiv_feed(code), "arxiv": code }), json!({ "code": code, "name": name })))
            .collect();
        let searches = vec![
            self.suggestion("openalex", query, json!({ "query": query }), json!({})),
            self.suggestion("pubmed", &format!("PubMed: {query}"), json!({ "query": query }), json!({})),
        ];
        Ok(json!({ "query": query, "journals": journals, "people": people, "topics": topics, "arxiv": arxiv, "searches": searches, "error": error }))
    }

    /// The library's most frequent journals, people and topics, ready to follow.
    pub(super) fn from_library(&self) -> Result<Json, String> {
        let picks = self.store.followable_in_library(6)?;
        let list = |key: &str| picks[key].as_array().cloned().unwrap_or_default();
        let mut out = Vec::new();
        for v in list("journals") {
            let (Some(name), count) = (s(&v, "name"), v["count"].clone()) else { continue };
            let config = match (s(&v, "openalexId"), s(&v, "detail")) {
                (Some(id), _) => json!({ "openalexId": short(&id) }),
                (None, Some(issn)) => json!({ "issn": issn }),
                _ => continue,
            };
            out.push(self.suggestion("venue", &name, config, json!({ "count": count, "issn": s(&v, "detail") })));
        }
        for v in list("people") {
            let (Some(name), count) = (s(&v, "name"), v["count"].clone()) else { continue };
            let config = match (s(&v, "openalexId"), s(&v, "detail")) {
                (Some(id), _) => json!({ "openalexId": short(&id) }),
                (None, Some(orcid)) => json!({ "orcid": orcid }),
                _ => continue,
            };
            out.push(self.suggestion("author", &name, config, json!({ "count": count, "orcid": s(&v, "detail") })));
        }
        for v in list("topics") {
            let (Some(name), Some(id)) = (s(&v, "name"), s(&v, "id")) else { continue };
            out.push(self.suggestion("topic", &name, json!({ "openalexId": id }), json!({ "count": v["count"], "level": s(&v, "detail") })));
        }
        Ok(json!(out))
    }

    /// A feed from an address: itself, or the first one the page links to. Answers the
    /// feed's address, the response and the parsed feed, and the page when it was one.
    pub(super) fn resolve_feed(&self, typed: &str, cancel: &CancellationToken) -> Result<(Url, Response, parse::Feed, Option<String>), String> {
        let url = address(typed)?;
        let response = self.get(&url, None, None, cancel).map_err(|f| f.message)?;
        let body = String::from_utf8_lossy(&response.body).into_owned();
        if let Some(feed) = parse::feed(&body, Some(&url)) {
            return Ok((url, response, feed, None));
        }
        let found = parse::discover(&body, &url);
        let (feed_url, _) = found.first().ok_or("No feed found at this address")?;
        let feed_url = address(feed_url)?;
        let (response, feed) = self.fetch_feed(&feed_url, None, None, cancel).map_err(|f| f.message)?;
        Ok((feed_url, response, feed.ok_or("No feed found at this address")?, Some(url.to_string())))
    }

    /// What following this would bring: the latest few items, how often it posts, and for a
    /// journal its own feed when its home page offers one.
    pub(super) fn preview(&self, kind: &str, config: &Map<String, Json>) -> Result<Json, String> {
        let cancel = CancellationToken::active();
        let latest = |items: &[Json]| items.iter().filter_map(|i| s(i, "published")).max();
        if kind == "rss" {
            let typed = config_text(config, "url").ok_or("Enter a feed or page address")?;
            let (url, _, feed, site) = self.resolve_feed(&typed, &cancel)?;
            let dates: Vec<String> = feed.items.iter().filter_map(|i| s(i, "published")).collect();
            let items: Vec<Json> = feed.items.iter().take(5).cloned().collect();
            let title = feed.title.clone().or_else(|| url.host_str().map(String::from));
            let mut out_config = config.clone();
            out_config.insert("url".into(), json!(url.to_string()));
            if let Some(site) = &site {
                out_config.insert("site".into(), json!(site));
            }
            let today = day_number(&civil(key_store::now_ms())).unwrap_or(0);
            let weeks = weekly_counts(&dates, today, None);
            let fit_share = self.fit_share(&feed.items);
            return Ok(json!({
                "kind": "rss", "title": title, "config": out_config, "items": items, "count": feed.items.len(),
                "perWeek": per_week(&dates), "latest": latest(&feed.items), "following": self.following("rss", &out_config),
                "weeks": weeks, "fitShare": fit_share,
            }));
        }
        let probe = Subscription { id: String::new(), kind: kind.into(), title: String::new(), config: config.clone(), interval_minutes: 0, paused: false, created_at: 0, checked_at: None, next_at: None, failures: 0, last_error: None, etag: None, last_modified: None, cursor: None, unread: 0, total: 0, last_item_at: None, recent: Default::default(), journal_feed: Default::default() };
        let year_ago = civil(key_store::now_ms() - 365 * 86_400_000);
        let now = key_store::now_ms();
        let today = day_number(&civil(now)).unwrap_or(0);
        let mut narrow: Vec<Json> = Vec::new();
        let (latest_items, per_year, weeks) = if kind == "pubmed" {
            let query = config_text(config, "query").ok_or("This PubMed search has no words")?;
            let (items, count) = self.pubmed(&query, 5, Some(365), &cancel).map_err(|f| f.message)?;
            if count.is_some_and(|n| n >= NARROW_PER_YEAR) {
                narrow = narrow_by_title_words(&items, &query);
            }
            (items, count, None)
        } else {
            let (query, requests) = self.openalex_query(&probe)?;
            let select = format!("{},{EXTRA_FIELDS},keywords", self.web.fields());
            let base_filters = requests.into_iter().next().unwrap_or_default();
            let mut filters = base_filters.clone();
            filters.push(format!("from_publication_date:{year_ago}"));
            let filter = filters.join(",");
            // The latest 25: five are shown, all of them say how much fits the library.
            let mut params: Vec<(&str, &str)> = vec![("filter", &filter), ("sort", "publication_date:desc"), ("per-page", "25"), ("select", &select)];
            if let Some(q) = &query {
                params.push(("search", q));
            }
            let body = self.web.openalex_json("works", &params, &cancel).map_err(|e| e.message)?;
            let items: Vec<Json> = body["results"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|raw| author_position_ok(&probe, raw))
                .filter_map(|raw| Some(delivered_work(raw, self.web.parse_work(raw)?)))
                .collect();
            let weeks = self.openalex_weeks(&base_filters, query.as_deref(), &probe, now, today, &cancel);
            let per_year = body["meta"]["count"].as_i64();
            if per_year.is_some_and(|n| n >= NARROW_PER_YEAR) {
                narrow = narrow_suggestions(kind, config, body["results"].as_array().map(Vec::as_slice).unwrap_or_default());
            }
            (items, per_year, weeks)
        };
        let fit_share = self.fit_share(&latest_items);
        let weeks = weeks.unwrap_or_else(|| {
            let dates: Vec<String> = latest_items.iter().filter_map(|i| s(i, "published")).collect();
            weekly_counts(&dates, today, None)
        });
        // "Only what fits my library": the estimate and the samples are of what would come.
        let (weeks, latest_items) = match (config.get("onlyFits").and_then(Json::as_bool) == Some(true), fit_share, self.store.fit_library()) {
            (true, Some(share), Ok(library)) => (
                weeks.iter().map(|w| (*w as f64 * share).round() as i64).collect(),
                latest_items.into_iter().filter(|w| library.fit_delivered(w).is_some()).collect(),
            ),
            _ => (weeks, latest_items),
        };
        // Signals stay with the works the kernel scores, not in what is shown.
        let items: Vec<Json> = latest_items
            .iter()
            .take(5)
            .map(|w| {
                let mut w = w.clone();
                if let Some(o) = w.as_object_mut() {
                    o.remove(key_store::inbox_fit::SIGNALS_KEY);
                }
                w
            })
            .collect();
        // A journal's own table-of-contents feed, when its home page links to one.
        let alternative = (kind == "venue")
            .then(|| config_text(config, "homepage"))
            .flatten()
            .and_then(|home| self.resolve_feed(&home, &cancel).ok())
            .map(|(url, _, feed, _)| json!({ "url": url.to_string(), "title": feed.title, "count": feed.items.len() }));
        Ok(json!({
            "kind": kind, "config": config, "items": items, "perYear": per_year,
            "perWeek": per_year.map(|n| (n as f64 / 52.0 * 10.0).round() / 10.0), "latest": latest(&items),
            "alternative": alternative, "following": self.following(kind, config),
            "weeks": weeks, "fitShare": fit_share, "narrow": narrow,
        }))
    }

    /// The share of `works` (as a feed delivers them) that fit the library; `None` with no works
    /// or an empty library.
    fn fit_share(&self, works: &[Json]) -> Option<f64> {
        if works.is_empty() {
            return None;
        }
        let library = self.store.fit_library().ok().filter(|l| !l.is_empty())?;
        let fits = works.iter().filter(|w| library.fit_delivered(w).is_some()).count();
        Some((fits as f64 / works.len() as f64 * 100.0).round() / 100.0)
    }

    /// The last 12 weeks' counts for an OpenAlex query: one request for the newest 200 dates
    /// (and how many there are in all), at background priority like every alert, kept for six
    /// hours. `None` when OpenAlex did not answer.
    fn openalex_weeks(&self, filters: &[String], query: Option<&str>, probe: &Subscription, now: i64, today: i64, cancel: &CancellationToken) -> Option<Vec<i64>> {
        let since = civil(now - 83 * DAY_MS);
        let key = format!("{}|{}|{}|{since}", filters.join(","), query.unwrap_or(""), config_text(&probe.config, "position").unwrap_or_default());
        if let Some((at, weeks)) = self.weeks.lock().unwrap_or_else(|e| e.into_inner()).get(&key) {
            if now - at < WEEKS_FOR_MS {
                return Some(weeks.clone());
            }
        }
        let mut all = filters.to_vec();
        all.push(format!("from_publication_date:{since}"));
        let filter = all.join(",");
        let positioned = config_text(&probe.config, "position").is_some_and(|p| p == "first" || p == "last") && probe.kind == "author";
        let select = if positioned { "publication_date,authorships" } else { "publication_date" };
        let mut params: Vec<(&str, &str)> = vec![("filter", &filter), ("sort", "publication_date:desc"), ("per-page", "200"), ("select", select)];
        if let Some(q) = query {
            params.push(("search", q));
        }
        let body = self.web.openalex_json("works", &params, cancel).ok()?;
        let results: Vec<&Json> = body["results"].as_array().into_iter().flatten().collect();
        let kept: Vec<&&Json> = results.iter().filter(|raw| author_position_ok(probe, raw)).collect();
        let dates: Vec<String> = kept.iter().filter_map(|raw| raw["publication_date"].as_str().map(String::from)).collect();
        // Past the sample, the share kept by the position filter is assumed to hold.
        let total = body["meta"]["count"].as_i64().map(|n| if results.is_empty() { n } else { n * kept.len() as i64 / results.len() as i64 });
        let weeks = weekly_counts(&dates, today, total);
        self.weeks.lock().unwrap_or_else(|e| e.into_inner()).insert(key, (now, weeks.clone()));
        Some(weeks)
    }

    /// A PubMed search's newest records (within `days` when given) and how many match.
    pub(super) fn pubmed(&self, query: &str, max: usize, days: Option<i64>, cancel: &CancellationToken) -> Result<(Vec<Json>, Option<i64>), Failure> {
        let base = pubmed_base();
        let max = max.to_string();
        let days = days.map(|d| d.to_string());
        let mut pairs: Vec<(&str, &str)> = vec![("db", "pubmed"), ("term", query), ("sort", "pub_date"), ("retmax", &max), ("retmode", "json"), ("tool", "Key")];
        if let Some(days) = &days {
            pairs.extend([("datetype", "edat"), ("reldate", days.as_str())]);
        }
        let search = Url::parse_with_params(&format!("{base}esearch.fcgi"), &pairs).map_err(|e| Failure::from(e.to_string()))?;
        let found: Json = serde_json::from_slice(&self.get(&search, None, None, cancel)?.body).map_err(|_| Failure::from("PubMed sent something Key could not read".to_string()))?;
        let count = found["esearchresult"]["count"].as_str().and_then(|c| c.parse().ok());
        let ids: Vec<String> = found["esearchresult"]["idlist"].as_array().into_iter().flatten().filter_map(Json::as_str).map(String::from).collect();
        if ids.is_empty() {
            return Ok((Vec::new(), count));
        }
        std::thread::sleep(std::time::Duration::from_millis(350));
        let joined = ids.join(",");
        let summary = Url::parse_with_params(&format!("{base}esummary.fcgi"), &[("db", "pubmed"), ("id", joined.as_str()), ("retmode", "json"), ("tool", "Key")]).map_err(|e| Failure::from(e.to_string()))?;
        let body: Json = serde_json::from_slice(&self.get(&summary, None, None, cancel)?.body).map_err(|_| Failure::from("PubMed sent something Key could not read".to_string()))?;
        Ok((ids.iter().filter_map(|id| pubmed_work(&body["result"][id])).collect(), count))
    }
}

/// One esummary record as a web-search-shaped work.
pub fn pubmed_work(r: &Json) -> Option<Json> {
    let uid = s(r, "uid")?;
    let title = s(r, "title")?.trim_end_matches('.').to_string();
    let authors: Vec<String> = r["authors"].as_array().into_iter().flatten().filter(|a| a["authtype"].as_str().is_none_or(|t| t == "Author")).filter_map(|a| s(a, "name")).collect();
    let doi = r["articleids"].as_array().into_iter().flatten().find(|a| a["idtype"] == "doi").and_then(|a| s(a, "value"));
    let published = s(r, "sortpubdate").and_then(|d| d.get(..10).map(|d| d.replace('/', "-")));
    let year = s(r, "pubdate").and_then(|d| d.get(..4).and_then(|y| y.parse::<i64>().ok()));
    Some(json!({
        "provider": "pubmed", "title": title, "authors": authors, "year": year, "venue": s(r, "fulljournalname").or_else(|| s(r, "source")),
        "doi": doi.map(|d| d.to_lowercase()), "ids": { "pmid": uid }, "landingUrl": format!("https://pubmed.ncbi.nlm.nih.gov/{uid}/"), "published": published,
    }))
}

/// A follow busier than this (works a year, about 12 a week) is offered ways to narrow it.
const NARROW_PER_YEAR: i64 = 600;

/// "That's a lot. Narrow it": for a busy search (`openalex`) or topic, what recurs in its latest
/// works (OpenAlex's keywords and topics of the sample) that would narrow it. A search gets
/// keywords to add to its words (`{label, query}`); a broad topic (a subfield, field or domain)
/// gets the specific topics within it (`{label, config}`), and a specific topic keywords to
/// require (`{label, config}` with `query`). Terms every sample has, or that the search already
/// says, narrow nothing and are left out.
pub(crate) fn narrow_suggestions(kind: &str, config: &Map<String, Json>, results: &[Json]) -> Vec<Json> {
    if results.len() < 4 || !(kind == "openalex" || kind == "topic") {
        return Vec::new();
    }
    let said = fold(&format!("{} {}", config_text(config, "query").unwrap_or_default(), config_text(config, "title").unwrap_or_default()));
    let followed = config_text(config, "openalexId").map(|i| short(&i)).unwrap_or_default();
    let broad_topic = kind == "topic" && !followed.starts_with('T');
    // (id, label) → in how many of the sample works it appears.
    let mut counts: Vec<((String, String), usize)> = Vec::new();
    for work in results {
        let mut seen = std::collections::HashSet::new();
        let terms: Vec<(String, String)> = if broad_topic {
            // Only the topics within the one followed.
            let level = match followed.get(..1) {
                Some("D") => "domain",
                Some("F") => "field",
                _ => "subfield",
            };
            let within = |t: &Json| t[level]["id"].as_str().is_some_and(|id| id.rsplit('/').next() == followed.get(1..));
            work["topics"].as_array().into_iter().flatten().filter(|t| within(t)).filter_map(|t| Some((short(t["id"].as_str()?), t["display_name"].as_str()?.to_string()))).collect()
        } else {
            work["keywords"].as_array().into_iter().flatten().filter_map(|k| Some((k["id"].as_str().unwrap_or_default().to_string(), k["display_name"].as_str()?.to_string()))).collect()
        };
        for (id, label) in terms {
            let key = fold(&label);
            if label.trim().is_empty() || id == followed || !seen.insert(key.clone()) {
                continue;
            }
            // Already in the words: adding it narrows nothing.
            if !broad_topic && key.split_whitespace().all(|w| said.split_whitespace().any(|s| s == w)) {
                continue;
            }
            match counts.iter_mut().find(|((_, l), _)| fold(l) == key) {
                Some((_, n)) => *n += 1,
                None => counts.push(((id, label), 1)),
            }
        }
    }
    let n = results.len();
    counts.retain(|(_, c)| *c >= 2 && *c < n);
    counts.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.1.cmp(&b.0.1)));
    counts
        .into_iter()
        .take(4)
        .map(|((id, label), _)| match kind {
            "openalex" => json!({ "label": label, "query": label }),
            _ if broad_topic => json!({ "label": label, "config": { "openalexId": id } }),
            _ => {
                let mut narrowed = config.clone();
                narrowed.insert("query".into(), json!(label));
                json!({ "label": label, "config": narrowed })
            }
        })
        .collect()
}

/// Common words that narrow nothing.
const STOP: &[&str] = &[
    "about", "after", "among", "and", "are", "based", "between", "from", "have", "into", "more", "over", "such", "than", "that", "their", "them", "these", "this",
    "through", "under", "using", "with", "what", "when", "where", "which", "while", "within", "without", "study", "studies", "effect", "effects", "evidence",
    "analysis", "review", "results", "data", "new", "case",
];

/// Where there are no keywords (a PubMed search): the longer words its latest titles share
/// that the search does not say yet, as words to add (`{label, query}`).
pub(crate) fn narrow_by_title_words(items: &[Json], query: &str) -> Vec<Json> {
    let said = fold(query);
    let mut counts: Vec<(String, usize)> = Vec::new();
    for item in items {
        let title = fold(&s(item, "title").unwrap_or_default());
        let mut seen = std::collections::HashSet::new();
        for word in title.split_whitespace().filter(|w| w.chars().count() >= 5 && w.chars().all(char::is_alphabetic)) {
            if STOP.contains(&word) || said.split_whitespace().any(|s| s == word) || !seen.insert(word.to_string()) {
                continue;
            }
            match counts.iter_mut().find(|(w, _)| w == word) {
                Some((_, n)) => *n += 1,
                None => counts.push((word.to_string(), 1)),
            }
        }
    }
    counts.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    counts.into_iter().take(3).map(|(w, _)| json!({ "label": w, "query": w })).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn busy_follows_are_offered_what_recurs_in_their_latest_works() {
        let kw = |names: &[&str]| json!({ "keywords": names.iter().map(|n| json!({ "id": format!("https://openalex.org/keywords/{n}"), "display_name": n })).collect::<Vec<_>>() });
        let works = vec![kw(&["Coral reef", "Bleaching", "Heat stress"]), kw(&["Coral reef", "Bleaching", "Symbiosis"]), kw(&["Coral reef", "Heat stress"]), kw(&["Coral reef", "Fisheries"])];
        let config: Map<String, Json> = serde_json::from_value(json!({ "query": "coral" })).unwrap();
        let words = narrow_suggestions("openalex", &config, &works);
        // "Coral reef" is in every one; "Symbiosis" and "Fisheries" in one each.
        assert_eq!(words, vec![json!({ "label": "Bleaching", "query": "Bleaching" }), json!({ "label": "Heat stress", "query": "Heat stress" })]);
        let topic = |id: &str, name: &str, sub: &str| json!({ "id": format!("https://openalex.org/{id}"), "display_name": name, "subfield": { "id": format!("https://openalex.org/subfields/{sub}") } });
        let works: Vec<Json> = (0..4).map(|i| json!({ "topics": [topic("T1", "Reef ecology", "2303"), topic(if i < 2 { "T2" } else { "T3" }, if i < 2 { "Coral symbiosis" } else { "Fish stocks" }, if i < 2 { "2303" } else { "1104" })] })).collect();
        let config: Map<String, Json> = serde_json::from_value(json!({ "openalexId": "S2303" })).unwrap();
        assert_eq!(narrow_suggestions("topic", &config, &works), vec![json!({ "label": "Coral symbiosis", "config": { "openalexId": "T2" } })]);
        assert!(narrow_suggestions("author", &config, &works).is_empty());
        let titles = vec![json!({ "title": "Coral bleaching under marine heatwaves" }), json!({ "title": "Heatwaves and coral recovery" })];
        assert_eq!(narrow_by_title_words(&titles, "coral")[0], json!({ "label": "heatwaves", "query": "heatwaves" }));
    }

    #[test]
    fn addresses_dates_and_problems() {
        assert!(looks_like_address("https://x.org/feed"));
        assert!(looks_like_address("nature.com/nature.rss"));
        assert!(looks_like_address("journalofecology.org"));
        assert!(!looks_like_address("journal of ecology"));
        assert!(!looks_like_address("Bengio"));
        assert_eq!(per_week(&["2025-01-15".into(), "2025-01-08".into(), "2025-01-01".into()]), Some(1.0));
        assert_eq!(per_week(&["2025-01-15".into()]), None);
        let today = day_number("2025-03-31").unwrap();
        let weeks = weekly_counts(&["2025-03-31".into(), "2025-03-25".into(), "2025-03-24".into(), "2024-01-01".into()], today, None);
        assert_eq!((weeks.len(), weeks[11], weeks[10], weeks.iter().sum::<i64>()), (12, 2, 1, 3));
        // 10 in all, 3 in the sample (back to week 10): 7 more over weeks 0..=10.
        let weeks = weekly_counts(&["2025-03-31".into(), "2025-03-25".into(), "2025-03-24".into()], today, Some(10));
        assert_eq!(weeks.iter().sum::<i64>(), 10);
        assert_eq!(problem("journal.org is limiting requests"), "limited");
        assert_eq!(problem("Couldn't reach x.org: dns"), "unreachable");
        assert_eq!(problem("x.org no longer has this feed (HTTP 404)"), "gone");
        assert_eq!(problem("This address does not serve a feed"), "not-a-feed");
    }

    #[test]
    fn reads_pubmed_summaries() {
        let body: Json = serde_json::from_str(include_str!("fixtures/pubmed-esummary.json")).unwrap();
        let uid = body["result"]["uids"][0].as_str().unwrap();
        let work = pubmed_work(&body["result"][uid]).unwrap();
        assert!(work["title"].as_str().unwrap().starts_with("Five-year monitoring of coral nursery"));
        assert!(!work["title"].as_str().unwrap().ends_with('.'));
        assert_eq!(work["authors"][0], "Nazurally N");
        assert_eq!(work["venue"], "Marine pollution bulletin");
        assert_eq!(work["ids"]["pmid"], uid);
        assert_eq!(work["year"], 2027);
    }
}

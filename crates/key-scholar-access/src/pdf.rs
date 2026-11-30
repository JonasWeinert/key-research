//! The address of an article's PDF, built from the address of its page where the publisher's
//! own addresses make that possible.
//!
//! Each rule is the publisher's public address scheme as its site shows it (the link behind
//! its own "Download PDF" button), written here from those sites. Nothing is asked of anyone:
//! the answer is a candidate, and whoever fetches it checks that a PDF came back. A page
//! with no rule gets no answer, and the page itself stays the way to the PDF.
use crate::urls::safe_url;
use url::Url;

/// Sites on the Atypon platform, whose articles live at `/doi/<abs|full|epdf|…>/<DOI>` and
/// their PDFs at `/doi/pdf/<DOI>`.
const DOI_PATH_HOSTS: &[&str] = &[
    "www.tandfonline.com",
    "journals.sagepub.com",
    "pubs.acs.org",
    "www.science.org",
    "www.pnas.org",
    "www.journals.uchicago.edu",
    "dl.acm.org",
    "www.annualreviews.org",
    "royalsocietypublishing.org",
    "journals.asm.org",
    "www.liebertpub.com",
    "ascelibrary.org",
    "journals.physiology.org",
    "www.ahajournals.org",
    "www.nejm.org",
    "pubsonline.informs.org",
    "www.worldscientific.com",
    "epubs.siam.org",
    "www.cell.com",
    "journals.aom.org",
    "arc.aiaa.org",
    "www.icevirtuallibrary.com",
    "www.neurology.org",
    "ajph.aphapublications.org",
    "www.atsjournals.org",
    "www.ajronline.org",
    "pubs.rsna.org",
    "www.healthaffairs.org",
];

/// ScienceDirect's own "View PDF" address for an article id; the site sends it on to the file.
fn sciencedirect_pdf(pii: &str) -> String {
    format!("https://www.sciencedirect.com/science/article/pii/{pii}/pdfft?isDTMRedir=true&download=true")
}

/// The DOI in a `/doi/…` path: what follows the last segment that is not part of it.
fn doi_in_path(path: &str) -> Option<&str> {
    let at = path.find("/10.")?;
    let doi = path[at + 1..].trim_end_matches('/');
    (doi.contains('/') && path[..at].starts_with("/doi")).then_some(doi)
}

fn segments(url: &Url) -> Vec<&str> {
    url.path_segments().map(|s| s.filter(|p| !p.is_empty()).collect()).unwrap_or_default()
}

/// The PDF of the article whose page is at `page`, when its site's addresses give it.
pub fn direct_pdf(page: &str) -> Option<String> {
    let url = safe_url(page.trim())?;
    let host = url.host_str()?.to_ascii_lowercase();
    let path = url.path();
    let parts = segments(&url);
    // Already a PDF's address.
    if path.to_ascii_lowercase().ends_with(".pdf") || path.contains("/doi/pdf/") || path.contains("/doi/pdfdirect/") {
        return None;
    }
    let origin = format!("https://{host}");
    match host.as_str() {
        "arxiv.org" | "www.arxiv.org" => match parts.as_slice() {
            ["abs", id @ ..] if !id.is_empty() => Some(format!("https://arxiv.org/pdf/{}", id.join("/"))),
            _ => None,
        },
        "www.biorxiv.org" | "www.medrxiv.org" => (parts.first() == Some(&"content") && path.contains("/10.1101/"))
            .then(|| format!("{origin}{}.full.pdf", path.trim_end_matches('/').trim_end_matches(".full").trim_end_matches(".abstract").trim_end_matches(".full-text"))),
        "onlinelibrary.wiley.com" | "agupubs.onlinelibrary.wiley.com" | "besjournals.onlinelibrary.wiley.com" | "bpspubs.onlinelibrary.wiley.com" | "febs.onlinelibrary.wiley.com" => {
            doi_in_path(path).map(|doi| format!("{origin}/doi/pdfdirect/{doi}?download=true"))
        }
        "link.springer.com" => match parts.as_slice() {
            ["article" | "chapter" | "book", doi @ ..] if doi.len() >= 2 && doi[0].starts_with("10.") => Some(format!("{origin}/content/pdf/{}.pdf", doi.join("/"))),
            _ => None,
        },
        "www.nature.com" => match parts.as_slice() {
            ["articles", id] => Some(format!("{origin}/articles/{id}.pdf")),
            _ => None,
        },
        "journals.plos.org" => match parts.as_slice() {
            [journal, "article"] => url.query_pairs().find(|(k, _)| k == "id").map(|(_, id)| format!("{origin}/{journal}/article/file?id={id}&type=printable")),
            _ => None,
        },
        "www.mdpi.com" => match parts.as_slice() {
            // /<issn>/<volume>/<issue>/<article>, with or without /htm.
            [issn, volume, issue, article, rest @ ..] if issn.contains('-') && rest.iter().all(|r| *r == "htm") => Some(format!("{origin}/{issn}/{volume}/{issue}/{article}/pdf")),
            _ => None,
        },
        "www.frontiersin.org" => {
            let at = parts.iter().position(|p| *p == "articles")?;
            let doi = &parts[at + 1..];
            let doi = doi.strip_suffix(&["full"]).or_else(|| doi.strip_suffix(&["abstract"])).unwrap_or(doi);
            (doi.len() == 2 && doi[0].starts_with("10.")).then(|| format!("{origin}/{}/{}/pdf", parts[..=at].join("/"), doi.join("/")))
        }
        "www.sciencedirect.com" | "sciencedirect.com" => match parts.as_slice() {
            ["science", "article", kind @ ("pii" | "abs"), rest @ ..] => {
                let pii = if *kind == "abs" { rest.get(1).copied() } else { rest.first().copied() }?;
                Some(sciencedirect_pdf(pii))
            }
            _ => None,
        },
        // Where an Elsevier DOI points first: the article by its id, before ScienceDirect's page.
        "linkinghub.elsevier.com" => match parts.as_slice() {
            ["retrieve", "pii", pii] => Some(sciencedirect_pdf(pii)),
            _ => None,
        },
        "ieeexplore.ieee.org" => {
            let number = match parts.as_slice() {
                ["document", number] | ["abstract", "document", number] => Some(number.to_string()),
                _ => url.query_pairs().find(|(k, _)| k == "arnumber").map(|(_, v)| v.into_owned()),
            }?;
            (!number.is_empty() && number.chars().all(|c| c.is_ascii_digit())).then(|| format!("{origin}/stampPDF/getPDF.jsp?tp=&arnumber={number}&ref="))
        }
        "muse.jhu.edu" => match parts.as_slice() {
            ["article" | "pub", number] if number.chars().all(|c| c.is_ascii_digit()) => Some(format!("{origin}/article/{number}/pdf")),
            _ => None,
        },
        "pubs.rsc.org" => {
            let lower = path.to_ascii_lowercase();
            let at = lower.find("/articlelanding/")?;
            Some(format!("{origin}{}/articlepdf/{}", &path[..at], &path[at + "/articlelanding/".len()..]))
        }
        "www.degruyterbrill.com" | "www.degruyter.com" => (parts.first() == Some(&"document") && parts.get(1) == Some(&"doi"))
            .then(|| format!("{origin}{}/pdf", path.trim_end_matches('/').trim_end_matches("/html"))),
        host if host.ends_with(".biomedcentral.com") => match parts.as_slice() {
            ["articles", doi @ ..] if doi.len() == 2 && doi[0].starts_with("10.") => Some(format!("{origin}/counter/pdf/{}.pdf", doi.join("/"))),
            _ => None,
        },
        "www.jstor.org" => match parts.as_slice() {
            ["stable", id @ ..] if !id.is_empty() && id[0] != "pdf" => Some(format!("{origin}/stable/pdf/{}.pdf", id.join("/"))),
            _ => None,
        },
        "journals.aps.org" => match parts.as_slice() {
            [journal, "abstract", doi @ ..] if doi.len() == 2 => Some(format!("{origin}/{journal}/pdf/{}", doi.join("/"))),
            _ => None,
        },
        "iopscience.iop.org" => match parts.as_slice() {
            ["article", doi @ ..] if doi.len() >= 2 && doi[0].starts_with("10.") && doi.last() != Some(&"pdf") => Some(format!("{origin}/article/{}/pdf", doi.iter().filter(|p| **p != "meta").copied().collect::<Vec<_>>().join("/"))),
            _ => None,
        },
        "www.emerald.com" => path.strip_suffix("/full/html").map(|article| format!("{origin}{article}/full/pdf")),
        "www.nber.org" => match parts.as_slice() {
            ["papers", id] => Some(format!("{origin}/system/files/working_papers/{id}/{id}.pdf")),
            _ => None,
        },
        "openreview.net" => (parts.as_slice() == ["forum"]).then(|| url.query_pairs().find(|(k, _)| k == "id").map(|(_, id)| format!("{origin}/pdf?id={id}"))).flatten(),
        "aclanthology.org" => match parts.as_slice() {
            [id] if id.contains('.') || id.contains('-') => Some(format!("{origin}/{id}.pdf")),
            _ => None,
        },
        "www.bmj.com" => (parts.first() == Some(&"content") && parts.len() >= 3).then(|| format!("{origin}{}.full.pdf", path.trim_end_matches('/').trim_end_matches(".full").trim_end_matches(".long").trim_end_matches(".abstract"))),
        host if DOI_PATH_HOSTS.contains(&host) => doi_in_path(path).map(|doi| format!("{origin}/doi/pdf/{doi}?download=true")),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::direct_pdf;

    #[test]
    fn builds_the_pdf_address_where_the_site_has_one() {
        for (page, pdf) in [
            ("https://arxiv.org/abs/1706.03762v7", "https://arxiv.org/pdf/1706.03762v7"),
            ("https://www.biorxiv.org/content/10.1101/2020.01.01.123456v2.full", "https://www.biorxiv.org/content/10.1101/2020.01.01.123456v2.full.pdf"),
            ("https://onlinelibrary.wiley.com/doi/full/10.1111/ecoj.12345", "https://onlinelibrary.wiley.com/doi/pdfdirect/10.1111/ecoj.12345?download=true"),
            ("https://onlinelibrary.wiley.com/doi/10.1002/hec.4321", "https://onlinelibrary.wiley.com/doi/pdfdirect/10.1002/hec.4321?download=true"),
            ("https://www.tandfonline.com/doi/abs/10.1080/00220388.2020.1715943?journalCode=fjds20", "https://www.tandfonline.com/doi/pdf/10.1080/00220388.2020.1715943?download=true"),
            ("https://journals.sagepub.com/doi/10.1177/0022002719838123", "https://journals.sagepub.com/doi/pdf/10.1177/0022002719838123?download=true"),
            ("https://www.science.org/doi/full/10.1126/science.abc1234", "https://www.science.org/doi/pdf/10.1126/science.abc1234?download=true"),
            ("https://link.springer.com/article/10.1007/s10887-020-09183-6", "https://link.springer.com/content/pdf/10.1007/s10887-020-09183-6.pdf"),
            ("https://www.nature.com/articles/s41586-020-2649-2", "https://www.nature.com/articles/s41586-020-2649-2.pdf"),
            ("https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0123456", "https://journals.plos.org/plosone/article/file?id=10.1371/journal.pone.0123456&type=printable"),
            ("https://www.mdpi.com/2071-1050/12/3/1234/htm", "https://www.mdpi.com/2071-1050/12/3/1234/pdf"),
            ("https://www.frontiersin.org/articles/10.3389/fpsyg.2020.01234/full", "https://www.frontiersin.org/articles/10.3389/fpsyg.2020.01234/pdf"),
            ("https://www.frontiersin.org/journals/psychology/articles/10.3389/fpsyg.2020.01234/full", "https://www.frontiersin.org/journals/psychology/articles/10.3389/fpsyg.2020.01234/pdf"),
            ("https://www.sciencedirect.com/science/article/pii/S0304387820300523", "https://www.sciencedirect.com/science/article/pii/S0304387820300523/pdfft?isDTMRedir=true&download=true"),
            ("https://www.sciencedirect.com/science/article/abs/pii/S0304387820300523?via%3Dihub", "https://www.sciencedirect.com/science/article/pii/S0304387820300523/pdfft?isDTMRedir=true&download=true"),
            ("https://www.jstor.org/stable/2937954", "https://www.jstor.org/stable/pdf/2937954.pdf"),
            ("https://journals.aps.org/prl/abstract/10.1103/PhysRevLett.116.061102", "https://journals.aps.org/prl/pdf/10.1103/PhysRevLett.116.061102"),
            ("https://iopscience.iop.org/article/10.1088/1748-9326/ab1234/meta", "https://iopscience.iop.org/article/10.1088/1748-9326/ab1234/pdf"),
            ("https://www.nber.org/papers/w27000", "https://www.nber.org/system/files/working_papers/w27000/w27000.pdf"),
            ("https://openreview.net/forum?id=abc123", "https://openreview.net/pdf?id=abc123"),
            ("https://aclanthology.org/N19-1423/", "https://aclanthology.org/N19-1423.pdf"),
            ("https://linkinghub.elsevier.com/retrieve/pii/0304405X93900235", "https://www.sciencedirect.com/science/article/pii/0304405X93900235/pdfft?isDTMRedir=true&download=true"),
            ("https://ieeexplore.ieee.org/document/8578166", "https://ieeexplore.ieee.org/stampPDF/getPDF.jsp?tp=&arnumber=8578166&ref="),
            ("https://ieeexplore.ieee.org/abstract/document/8578166", "https://ieeexplore.ieee.org/stampPDF/getPDF.jsp?tp=&arnumber=8578166&ref="),
            ("https://muse.jhu.edu/article/712345", "https://muse.jhu.edu/article/712345/pdf"),
            ("https://pubs.rsc.org/en/content/articlelanding/2020/sc/d0sc01234a", "https://pubs.rsc.org/en/content/articlepdf/2020/sc/d0sc01234a"),
            ("https://www.degruyterbrill.com/document/doi/10.1515/ger-2020-0012/html", "https://www.degruyterbrill.com/document/doi/10.1515/ger-2020-0012/pdf"),
            ("https://bmcpublichealth.biomedcentral.com/articles/10.1186/s12889-020-08912-4", "https://bmcpublichealth.biomedcentral.com/counter/pdf/10.1186/s12889-020-08912-4.pdf"),
            ("https://journals.aom.org/doi/abs/10.5465/amj.2018.0123", "https://journals.aom.org/doi/pdf/10.5465/amj.2018.0123?download=true"),
        ] {
            assert_eq!(direct_pdf(page).as_deref(), Some(pdf), "{page}");
        }
    }

    #[test]
    fn gives_nothing_for_other_pages_and_for_pdfs() {
        for page in [
            "https://doi.org/10.1016/j.jdeveco.2020.102467",
            "https://academic.oup.com/qje/article/135/2/645/5687353",
            "https://www.cambridge.org/core/journals/x/article/y/ABC",
            "https://www.nature.com/nature/volumes/580",
            "https://www.tandfonline.com/toc/fjds20/current",
            "https://www.tandfonline.com/doi/pdf/10.1080/00220388.2020.1715943",
            "https://link.springer.com/content/pdf/10.1007/s10887-020-09183-6.pdf",
            "https://www.mdpi.com/journal/sustainability",
            "https://www.jstor.org/stable/pdf/2937954.pdf",
            "https://linkinghub.elsevier.com/retrieve/articleSelectSinglePerm?Redirect=x",
            "https://ieeexplore.ieee.org/document/not-a-number",
            "https://muse.jhu.edu/book/1234",
            "https://www.degruyterbrill.com/journal/key/ger/html",
            "https://www.biomedcentral.com/about",
            "ftp://arxiv.org/abs/1706.03762",
            "not an address",
        ] {
            assert_eq!(direct_pdf(page), None, "{page}");
        }
    }
}

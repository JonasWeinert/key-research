// Files read for indexing through the host's `pdf.text` seam: a PDF page by page (so indexing
// reports its progress and makes way for the person's work between pages), its layout analysis
// (with the helper's progress read while it runs), its first and last pages for identifying it,
// and a Word, OpenDocument or RTF document's text by heading. Without the seam (a store on its
// own, tests) only text files are read.
use key_index::{DocumentInfo, DocumentText, Layout, PageText, PdfText, TextChar};
use key_store::priority::Class;
use key_plugin::Service;
use serde_json::{Value as Json, json};
use std::path::Path;
use std::time::Duration;

pub struct SeamText(pub Option<Service>);

impl SeamText {
    fn call(&self, method: &str, args: Json) -> Result<Json, String> {
        let seam = self.0.as_ref().ok_or("This host reads no PDFs")?;
        seam(method, &args).map_err(|e| e.message)
    }
}

fn page(value: &Json) -> PageText {
    let chars = value["chars"]
        .as_array()
        .map(|chars| {
            chars
                .iter()
                .map(|c| TextChar {
                    value: c["value"].as_str().unwrap_or_default().to_string(),
                    bounds: serde_json::from_value::<Option<[f32; 4]>>(c["bounds"].clone()).ok().flatten(),
                })
                .collect()
        })
        .unwrap_or_default();
    PageText { page: value["page"].as_i64(), chars }
}

impl PdfText for SeamText {
    fn pages(&self, path: &Path, _hash: &str, progress: &dyn Fn(usize, usize)) -> Result<Vec<PageText>, String> {
        let open = self.call("open", json!({ "path": path }))?;
        let id = open["id"].as_str().ok_or("Unexpected PDF open reply")?.to_string();
        let total = open["pages"].as_u64().unwrap_or(0) as usize;
        let mut pages = Vec::with_capacity(total);
        let mut result = Ok(());
        for number in 0..total {
            key_index::checkpoint();
            progress(number, total);
            match self.call("page", json!({ "id": id, "page": number })) {
                Ok(Json::Null) => {}
                Ok(text) => pages.push(page(&text)),
                Err(error) => {
                    result = Err(error);
                    break;
                }
            }
        }
        let _ = self.call("close", json!({ "id": id }));
        result.map(|()| pages)
    }

    fn layout(&self, path: &Path, hash: &str, model: bool) -> Result<Option<Layout>, String> {
        self.layout_with_progress(path, hash, model, &|_, _, _| {})
    }

    fn layout_with_progress(&self, path: &Path, hash: &str, model: bool, progress: &dyn Fn(&str, usize, usize)) -> Result<Option<Layout>, String> {
        let class = key_store::priority::current();
        self.layout_with_class(path, hash, model, progress, &|| class)
    }

    fn layout_with_class(&self, path: &Path, _hash: &str, model: bool, progress: &dyn Fn(&str, usize, usize), class_now: &(dyn Fn() -> Class + Sync)) -> Result<Option<Layout>, String> {
        if self.0.is_none() {
            return Ok(None);
        }
        // The helper reports per page to the host; its progress is read here while it runs.
        // The call keeps this job's priority class (bulk indexing is background work: its helper
        // is lowered, and frozen while the person reads); a new thread would be foreground.
        let class = key_store::priority::current();
        let layout = std::thread::scope(|scope| {
            let running = scope.spawn(|| key_store::priority::with_class(class, || self.call("layout", json!({ "path": path, "model": model }))));
            let mut told = class;
            while !running.is_finished() {
                std::thread::sleep(Duration::from_millis(200));
                // The person moved on from this document (or came back to it): the host demotes
                // its helper (or lifts it) while it runs, keeping what it has done.
                let now = class_now();
                if now != told && self.call("layoutClass", json!({ "path": path, "class": now.name() })).is_ok() {
                    told = now;
                }
                if let Ok(found) = self.call("layoutProgress", json!({ "path": path }))
                    && let (Some(phase), Some(at), Some(total)) = (found["phase"].as_str(), found["done"].as_u64(), found["total"].as_u64())
                {
                    progress(phase, at as usize, total as usize);
                }
            }
            running.join().unwrap_or_else(|_| Err("Layout analysis stopped".into()))
        });
        let layout = layout?;
        if layout.is_null() {
            return Ok(None);
        }
        serde_json::from_value(layout).map(Some).map_err(|e| e.to_string())
    }

    fn layout_model_ready(&self) -> bool {
        self.0.is_some() && self.call("layoutModelReady", json!({})).ok().and_then(|v| v.as_bool()).unwrap_or(false)
    }

    fn document_info(&self, path: &Path) -> Result<Option<DocumentInfo>, String> {
        if self.0.is_none() {
            return Ok(None);
        }
        let info = self.call("documentInfo", json!({ "path": path }))?;
        Ok(Some(DocumentInfo {
            title: info["title"].as_str().map(String::from),
            metadata: serde_json::from_value(info["metadata"].clone()).unwrap_or_default(),
            pages: info["pages"].as_array().map(|p| p.iter().map(page).collect()).unwrap_or_default(),
            page_count: info["pageCount"].as_u64().unwrap_or(0) as usize,
        }))
    }

    fn document_text(&self, path: &Path) -> Result<Option<DocumentText>, String> {
        if self.0.is_none() {
            return Ok(None);
        }
        let text = self.call("documentText", json!({ "path": path }))?;
        if text.is_null() {
            return Ok(None);
        }
        serde_json::from_value(text).map(Some).map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use key_store::priority::{Class, current, with_class};
    use std::sync::{Arc, Mutex};

    #[test]
    fn the_layout_call_keeps_the_jobs_priority_class() {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let record = seen.clone();
        let seam: Service = Arc::new(move |method: &str, _: &Json| {
            if method == "layout" {
                record.lock().unwrap().push(current());
                return Ok(Json::Null);
            }
            Ok(json!({}))
        });
        let text = SeamText(Some(seam));
        for class in [Class::Background, Class::Foreground] {
            with_class(class, || text.layout(Path::new("/x.pdf"), "h", true)).unwrap();
        }
        // Bulk indexing's helper stays background (lowered, frozen while the person reads).
        assert_eq!(*seen.lock().unwrap(), [Class::Background, Class::Foreground]);
    }

    #[test]
    fn a_document_the_person_moves_on_from_is_demoted_while_its_layout_runs() {
        let told = Arc::new(Mutex::new(Vec::new()));
        let record = told.clone();
        let seam: Service = Arc::new(move |method: &str, args: &Json| {
            match method {
                "layout" => std::thread::sleep(Duration::from_millis(700)),
                "layoutClass" => record.lock().unwrap().push(args["class"].as_str().unwrap().to_string()),
                _ => {}
            }
            Ok(Json::Null)
        });
        let text = SeamText(Some(seam));
        let started = std::time::Instant::now();
        // Opened at first; after 300 ms the person opens another document.
        let class = || if started.elapsed() < Duration::from_millis(300) { Class::Foreground } else { Class::Background };
        with_class(Class::Foreground, || text.layout_with_class(Path::new("/x.pdf"), "h", true, &|_, _, _| {}, &class)).unwrap();
        assert_eq!(*told.lock().unwrap(), ["background"], "told once, when it changed");
    }
}

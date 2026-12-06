// Tesseract, the fallback where macOS Vision is not there: an on-demand engine (key-models
// `engines[]`, F8) run through the kernel's process.run, writing its words as TSV. Until Key
// mirrors a build for a platform, a tesseract the person installed themselves (Homebrew, a
// package manager) is used when it is on the usual paths.
use crate::recognized::{Line, Word};
use key_models::Models;
use std::path::{Path, PathBuf};

/// The program and the folder with its language data (`TESSDATA_PREFIX`), when Key keeps one.
#[derive(Clone, Debug, PartialEq)]
pub struct Tesseract {
    pub binary: PathBuf,
    pub tessdata: Option<PathBuf>,
}

/// Where tesseract is: the model store's engine (downloaded and verified on first need) or the
/// one installed on this computer.
pub trait Resolver: Send + Sync {
    fn tesseract(&self) -> Result<Tesseract, String>;
}

/// The model store's engine, else an installed one.
pub struct StoreResolver(pub Models);

impl Resolver for StoreResolver {
    fn tesseract(&self) -> Result<Tesseract, String> {
        match self.0.engine_binary(key_models::OCR_ENGINE) {
            Ok(binary) => {
                // The mirrored build keeps its language data beside the program's folder.
                let tessdata = binary.parent().and_then(Path::parent).map(|d| d.join("share/tessdata")).filter(|d| d.is_dir());
                Ok(Tesseract { binary, tessdata })
            }
            Err(store) => installed().map(|binary| Tesseract { binary, tessdata: None }).ok_or_else(|| format!("Text recognition needs Tesseract on this computer ({store})")),
        }
    }
}

/// A tesseract on PATH or in the usual install folders.
pub fn installed() -> Option<PathBuf> {
    let name = if cfg!(windows) { "tesseract.exe" } else { "tesseract" };
    let path = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect::<Vec<_>>()).unwrap_or_default();
    let usual = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "C:\\Program Files\\Tesseract-OCR"].map(PathBuf::from);
    path.into_iter().chain(usual).map(|d| d.join(name)).find(|p| p.is_file())
}

/// Tesseract's language data names for BCP 47 codes (`eng` when none is asked for); unknown
/// codes pass as they are, so `-l` can take a traineddata name too.
pub fn languages(codes: &[String]) -> String {
    let named: Vec<&str> = codes
        .iter()
        .map(|code| match code.to_ascii_lowercase().as_str() {
            "en" | "en-us" | "en-gb" => "eng",
            "de" | "de-de" => "deu",
            "fr" | "fr-fr" => "fra",
            "es" | "es-es" => "spa",
            "it" | "it-it" => "ita",
            "pt" | "pt-br" | "pt-pt" => "por",
            "nl" => "nld",
            "pl" => "pol",
            "tr" => "tur",
            "ru" | "ru-ru" => "rus",
            "uk" | "uk-ua" => "ukr",
            "el" => "ell",
            "ar" | "ars" => "ara",
            "he" => "heb",
            "hi" => "hin",
            "th" => "tha",
            "vi" => "vie",
            "ja" | "ja-jp" => "jpn",
            "ko" | "ko-kr" => "kor",
            "zh" | "zh-hans" | "zh-cn" => "chi_sim",
            "zh-hant" | "zh-tw" | "yue" => "chi_tra",
            _ => code.as_str(),
        })
        .collect();
    if named.is_empty() { "eng".into() } else { named.join("+") }
}

/// The program's arguments for recognising `image` into `<out>.tsv`.
pub fn argv(tesseract: &Tesseract, image: &Path, out: &Path, codes: &[String]) -> Vec<String> {
    vec![
        tesseract.binary.to_string_lossy().into_owned(),
        image.to_string_lossy().into_owned(),
        out.to_string_lossy().into_owned(),
        "-l".into(),
        languages(codes),
        "--psm".into(),
        "3".into(),
        "tsv".into(),
    ]
}

/// Tesseract's TSV (`level page block par line word left top width height conf text`): its
/// words, by line in reading order, as fractions of a `width` × `height` image.
pub fn parse_tsv(tsv: &str, width: u32, height: u32) -> Vec<Line> {
    let (w, h) = (width.max(1) as f32, height.max(1) as f32);
    let mut lines: Vec<((u32, u32, u32), Line)> = Vec::new();
    for row in tsv.lines().skip(1) {
        let cells: Vec<&str> = row.splitn(12, '\t').collect();
        if cells.len() < 12 || cells[0] != "5" {
            continue;
        }
        let number = |i: usize| cells[i].trim().parse::<f32>().unwrap_or(0.0);
        let text = cells[11].trim();
        if text.is_empty() || number(10) < 0.0 {
            continue;
        }
        let key = (number(2) as u32, number(3) as u32, number(4) as u32);
        let (left, top) = (number(6), number(7));
        let word = Word { text: text.to_string(), bounds: [left / w, top / h, (left + number(8)) / w, (top + number(9)) / h] };
        match lines.last_mut() {
            Some((k, line)) if *k == key => line.words.push(word),
            _ => lines.push((key, Line { words: vec![word] })),
        }
    }
    lines.into_iter().map(|(_, line)| line).collect()
}

// macOS Vision's text recognition (VNRecognizeTextRequest, accurate level, language
// correction on): the first engine, on the computer and with no download. It finds the
// language itself where macOS can (`automaticallyDetectsLanguage`, macOS 13) and takes the
// languages the person names among those it supports: Latin and Cyrillic scripts, Chinese
// (Simplified and Traditional, Cantonese), Japanese, Korean, Thai, Vietnamese and Arabic,
// depending on the macOS version. Each word's box comes from Vision's range boxes; a line
// whose words it cannot box shares its own box out.
use crate::recognized::{Line, Word, spread, word_spans};
use objc2::encode::{Encode, Encoding};
use objc2::rc::{Allocated, Retained, autoreleasepool};
use objc2::runtime::{AnyClass, AnyObject, Bool};
use objc2::{msg_send, sel};
use objc2_foundation::{NSArray, NSDictionary, NSError, NSString, NSURL};
use std::path::Path;
use std::ptr;

#[link(name = "Vision", kind = "framework")]
unsafe extern "C" {}

#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
struct CGPoint {
    x: f64,
    y: f64,
}
#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
struct CGSize {
    width: f64,
    height: f64,
}
#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
struct CGRect {
    origin: CGPoint,
    size: CGSize,
}
#[repr(C)]
#[derive(Clone, Copy, Debug)]
struct NSRange {
    location: usize,
    length: usize,
}
unsafe impl Encode for CGPoint {
    const ENCODING: Encoding = Encoding::Struct("CGPoint", &[f64::ENCODING, f64::ENCODING]);
}
unsafe impl Encode for CGSize {
    const ENCODING: Encoding = Encoding::Struct("CGSize", &[f64::ENCODING, f64::ENCODING]);
}
unsafe impl Encode for CGRect {
    const ENCODING: Encoding = Encoding::Struct("CGRect", &[CGPoint::ENCODING, CGSize::ENCODING]);
}
unsafe impl Encode for NSRange {
    const ENCODING: Encoding = Encoding::Struct("_NSRange", &[usize::ENCODING, usize::ENCODING]);
}

/// Vision's normalised box (origin bottom left) as page fractions from the top left.
fn page_box(rect: CGRect) -> [f32; 4] {
    let clamp = |v: f64| v.clamp(0.0, 1.0) as f32;
    [clamp(rect.origin.x), clamp(1.0 - rect.origin.y - rect.size.height), clamp(rect.origin.x + rect.size.width), clamp(1.0 - rect.origin.y)]
}

fn class(name: &std::ffi::CStr) -> Result<&'static AnyClass, String> {
    AnyClass::get(name).ok_or_else(|| "Text recognition needs macOS 10.15 or later".to_string())
}

/// Whether this Mac has Vision's text recognition.
pub fn available() -> bool {
    AnyClass::get(c"VNRecognizeTextRequest").is_some()
}

fn error_text(error: *mut NSError) -> String {
    if error.is_null() {
        "Vision could not read the page".into()
    } else {
        // SAFETY: Vision handed back an autoreleased NSError.
        unsafe { &*error }.localizedDescription().to_string()
    }
}

/// The languages Vision reads at the accurate level on this Mac (BCP 47).
pub fn supported_languages() -> Vec<String> {
    autoreleasepool(|_| unsafe {
        let Ok(cls) = class(c"VNRecognizeTextRequest") else { return Vec::new() };
        let alloc: Allocated<AnyObject> = msg_send![cls, alloc];
        let request: Retained<AnyObject> = msg_send![alloc, init];
        let _: () = msg_send![&*request, setRecognitionLevel: 0isize];
        let mut error: *mut NSError = ptr::null_mut();
        let found: Option<Retained<NSArray<NSString>>> = msg_send![&*request, supportedRecognitionLanguagesAndReturnError: &mut error as *mut *mut NSError];
        found.map(|list| list.iter().map(|s| s.to_string()).collect()).unwrap_or_default()
    })
}

/// The text in the image at `image`, by line in Vision's reading order. `languages` (BCP 47)
/// are tried first among those Vision supports; it finds the language itself where it can.
pub fn recognize(image: &Path, languages: &[String]) -> Result<Vec<Line>, String> {
    let supported = supported_languages();
    autoreleasepool(|_| unsafe {
        let url = NSURL::fileURLWithPath(&NSString::from_str(&image.to_string_lossy()));
        let options = NSDictionary::<AnyObject, AnyObject>::new();
        let alloc: Allocated<AnyObject> = msg_send![class(c"VNImageRequestHandler")?, alloc];
        let handler: Retained<AnyObject> = msg_send![alloc, initWithURL: &*url, options: &*options];
        let alloc: Allocated<AnyObject> = msg_send![class(c"VNRecognizeTextRequest")?, alloc];
        let request: Retained<AnyObject> = msg_send![alloc, init];
        // VNRequestTextRecognitionLevelAccurate.
        let _: () = msg_send![&*request, setRecognitionLevel: 0isize];
        let _: () = msg_send![&*request, setUsesLanguageCorrection: Bool::YES];
        let detects: Bool = msg_send![&*request, respondsToSelector: sel!(setAutomaticallyDetectsLanguage:)];
        if detects.as_bool() {
            let _: () = msg_send![&*request, setAutomaticallyDetectsLanguage: Bool::YES];
        }
        let wanted: Vec<Retained<NSString>> = languages
            .iter()
            .filter_map(|code| supported.iter().find(|s| s.eq_ignore_ascii_case(code) || s.split('-').next().is_some_and(|base| base.eq_ignore_ascii_case(code))))
            .map(|code| NSString::from_str(code))
            .collect();
        if !wanted.is_empty() {
            let list = NSArray::from_retained_slice(&wanted);
            let _: () = msg_send![&*request, setRecognitionLanguages: &*list];
        }
        let requests = NSArray::from_retained_slice(std::slice::from_ref(&request));
        let mut error: *mut NSError = ptr::null_mut();
        let done: Bool = msg_send![&*handler, performRequests: &*requests, error: &mut error as *mut *mut NSError];
        if !done.as_bool() {
            return Err(error_text(error));
        }
        let results: Option<Retained<NSArray<AnyObject>>> = msg_send![&*request, results];
        let mut lines = Vec::new();
        for observation in results.iter().flat_map(|r| r.iter()) {
            let candidates: Retained<NSArray<AnyObject>> = msg_send![&*observation, topCandidates: 1usize];
            let Some(candidate) = candidates.firstObject() else { continue };
            let text: Retained<NSString> = msg_send![&*candidate, string];
            let text = text.to_string();
            let line_box: CGRect = msg_send![&*observation, boundingBox];
            let mut words = Vec::new();
            for (word, start, length) in word_spans(&text) {
                let mut error: *mut NSError = ptr::null_mut();
                let range = NSRange { location: start, length };
                let boxed: Option<Retained<AnyObject>> = msg_send![&*candidate, boundingBoxForRange: range, error: &mut error as *mut *mut NSError];
                let Some(boxed) = boxed else {
                    words.clear();
                    break;
                };
                let rect: CGRect = msg_send![&*boxed, boundingBox];
                words.push(Word { text: word, bounds: page_box(rect) });
            }
            lines.push(if words.is_empty() { spread(&text, page_box(line_box)) } else { Line { words } });
        }
        Ok(lines)
    })
}

//! `cargo run -p key-favicons --example normalise -- <store dir> <icon file>...`: runs each
//! file through the real pipeline into a store and prints `{file, hash, tone}` per line.
//! The renderer's icon specimen uses it, so its icons are what Key would store.
fn main() {
    let mut args = std::env::args().skip(1);
    let store = key_favicons::IconStore::new(args.next().expect("store directory"));
    for file in args {
        let bytes = std::fs::read(&file).expect("readable icon");
        let mime = if file.ends_with(".svg") { Some("image/svg+xml") } else { None };
        match key_favicons::normalise(&bytes, mime) {
            Ok(icon) => {
                store.put(&icon).expect("stored");
                println!("{{\"file\":{file:?},\"hash\":\"{}\",\"tone\":\"{}\"}}", icon.hash, icon.tone.as_str());
            }
            Err(error) => eprintln!("{file}: {error}"),
        }
    }
}

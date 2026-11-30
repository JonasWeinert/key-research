fn main() {
    println!(
        "{}",
        serde_json::to_string_pretty(&key_actions::desktop_catalogue()).unwrap()
    );
}

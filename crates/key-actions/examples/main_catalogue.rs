fn main() {
    println!(
        "{}",
        serde_json::to_string_pretty(&key_actions::main_catalogue()).unwrap()
    );
}

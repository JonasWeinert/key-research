// The host workspace also builds the PDF runtime. Compile its pure scheduling table here
// against the same key-store class so citation latency can be checked without native engines.
#[path = "../../key-desktop-host/src/priority.rs"]
#[allow(dead_code)]
mod host_priority;

#[test]
fn citation_links_bypass_background_work() {
    use key_store::priority::Class;
    let table = host_priority::table();
    for command in ["store_cite_links", "store_cite_resolve"] {
        assert_eq!(host_priority::class_of(command), Class::Interactive);
        assert!(!host_priority::is_slow(command));
        assert_eq!(table["classes"][command], "interactive");
    }
}

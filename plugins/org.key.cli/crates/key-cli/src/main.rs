fn main() {
    // `key search … | head` should end quietly, as other Unix tools do.
    unsafe {
        libc::signal(libc::SIGPIPE, libc::SIG_DFL);
    }
    let code = key_cli::main_with(std::env::args().collect());
    std::process::exit(code.into());
}

//! Finding the running app. Key's local API writes a connection file while it listens
//! (`<Key user data>/plugins/org.key.api/connection.json`); the CLI reads it, then falls back
//! to the configured port in that folder's settings.json and finally to the default port.

use crate::error::{Class, CliError, Result};
use crate::http::{self, Request};
use crate::store;
use serde_json::Value;
use std::net::{Ipv4Addr, SocketAddr};
use std::path::PathBuf;
use std::time::{Duration, Instant};

pub const DEFAULT_PORT: u16 = 47616;
pub const BUNDLE_ID: &str = "dev.key.workspace";

#[derive(Clone, Debug)]
pub struct Endpoint {
    pub addr: SocketAddr,
    /// Where the address came from: `--url`, `KEY_API_URL`, `connection file`, `settings`, `default`.
    pub source: &'static str,
}

impl Endpoint {
    pub fn url(&self) -> String {
        format!("http://{}", self.addr)
    }
}

/// What `GET /v1/info` says about the app.
#[derive(Clone, Debug, Default)]
pub struct AppInfo {
    pub name: String,
    pub version: Option<String>,
    pub api: Option<u64>,
    pub pairing: bool,
}

fn api_dir() -> PathBuf {
    store::key_user_data().join("plugins").join("org.key.api")
}

fn read_json(path: PathBuf) -> Option<Value> {
    serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()
}

/// Accepts `http://127.0.0.1:PORT[/path]`, `127.0.0.1:PORT`, `localhost:PORT` or a bare port.
pub fn parse_url(value: &str) -> Result<SocketAddr> {
    let bad = || {
        CliError::usage(format!(
            "`{value}` isn't a local API address; use http://127.0.0.1:<port>"
        ))
    };
    let rest = value.trim().strip_prefix("http://").unwrap_or(value.trim());
    let authority = rest.split('/').next().unwrap_or_default();
    let (host, port) = match authority.rsplit_once(':') {
        Some((host, port)) => (host, port),
        None if authority.bytes().all(|b| b.is_ascii_digit()) && !authority.is_empty() => {
            ("127.0.0.1", authority)
        }
        None => return Err(bad()),
    };
    if host != "127.0.0.1" && host != "localhost" {
        return Err(CliError::usage(format!(
            "Key's local API listens on 127.0.0.1 only, not `{host}`"
        )));
    }
    let port: u16 = port.parse().map_err(|_| bad())?;
    if port == 0 {
        return Err(bad());
    }
    Ok(SocketAddr::from((Ipv4Addr::LOCALHOST, port)))
}

fn pid_alive(pid: i64) -> bool {
    pid > 0
        && pid < i32::MAX as i64
        && (unsafe { libc::kill(pid as i32, 0) } == 0
            || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM))
}

pub fn discover(flag: Option<&str>) -> Result<Endpoint> {
    if let Some(url) = flag {
        return Ok(Endpoint {
            addr: parse_url(url)?,
            source: "--url",
        });
    }
    if let Ok(url) = std::env::var("KEY_API_URL")
        && !url.trim().is_empty()
    {
        return Ok(Endpoint {
            addr: parse_url(&url)?,
            source: "KEY_API_URL",
        });
    }
    if let Some(file) = read_json(api_dir().join("connection.json"))
        && let Some(port) = file
            .get("port")
            .and_then(Value::as_u64)
            .and_then(|p| u16::try_from(p).ok())
        && file
            .get("pid")
            .and_then(Value::as_i64)
            .is_none_or(pid_alive)
    {
        return Ok(Endpoint {
            addr: SocketAddr::from((Ipv4Addr::LOCALHOST, port)),
            source: "connection file",
        });
    }
    if let Some(settings) = read_json(api_dir().join("settings.json"))
        && let Some(port) = settings
            .get("port")
            .and_then(Value::as_u64)
            .and_then(|p| u16::try_from(p).ok())
    {
        return Ok(Endpoint {
            addr: SocketAddr::from((Ipv4Addr::LOCALHOST, port)),
            source: "settings",
        });
    }
    Ok(Endpoint {
        addr: SocketAddr::from((Ipv4Addr::LOCALHOST, DEFAULT_PORT)),
        source: "default",
    })
}

/// Whether Key's settings say the local API is off (None when there are no settings).
fn api_enabled_in_settings() -> Option<bool> {
    read_json(api_dir().join("settings.json"))?
        .get("enabled")?
        .as_bool()
}

fn app_process_running() -> bool {
    std::process::Command::new("/usr/bin/pgrep")
        .args(["-x", "Key"])
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .is_ok_and(|s| s.success())
}

/// The error for "nothing answers": explains whether Key is closed or its API is off.
pub fn not_running(endpoint: &Endpoint) -> CliError {
    if endpoint.source == "--url" || endpoint.source == "KEY_API_URL" {
        return CliError::new(
            Class::NotRunning,
            "not_running",
            format!("Key isn't running at {}", endpoint.url()),
        )
        .hint(format!(
            "Check that Key is open with its local API on, and the address ({}).",
            endpoint.source
        ));
    }
    let running = app_process_running();
    let enabled = api_enabled_in_settings();
    if running && enabled != Some(true) {
        return CliError::new(
            Class::NotRunning,
            "api_off",
            "Key is running, but its local API is off",
        )
        .hint("Turn it on in Key Settings → Local API → Allow local connections.");
    }
    if running {
        return CliError::new(
            Class::NotRunning,
            "unreachable",
            format!("Key is running, but nothing answers on {}", endpoint.url()),
        )
        .hint("Check the port in Key Settings → Local API, or pass --url.");
    }
    let mut error = CliError::new(Class::NotRunning, "not_running", "Key isn't running");
    error.hint = Some(if enabled == Some(false) {
        "Open Key and turn on Settings → Local API → Allow local connections.".into()
    } else {
        "Open Key, or run the command again with --launch.".into()
    });
    error
}

/// `GET /v1/info`: unauthenticated, says the app's name, version and API level.
pub fn info(endpoint: &Endpoint) -> Result<AppInfo> {
    let response = http::send(
        endpoint.addr,
        &Request {
            read_timeout: Some(Duration::from_secs(5)),
            ..Request::new("GET", "/v1/info")
        },
    )
    .map_err(|_| not_running(endpoint))?;
    if response.status == 404 {
        // A Key from before the info endpoint: running, version unknown.
        return Ok(AppInfo {
            name: "Key".into(),
            ..AppInfo::default()
        });
    }
    let value: Value = serde_json::from_slice(&response.body).unwrap_or(Value::Null);
    if response.status != 200 {
        return Err(CliError::new(
            Class::NotRunning,
            "unexpected_server",
            format!(
                "{} answered HTTP {} to /v1/info",
                endpoint.url(),
                response.status
            ),
        ));
    }
    Ok(AppInfo {
        name: value
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("Key")
            .to_string(),
        version: value
            .get("version")
            .and_then(Value::as_str)
            .map(str::to_string),
        api: value.get("api").and_then(Value::as_u64),
        pairing: value
            .get("pairing")
            .and_then(Value::as_bool)
            .unwrap_or(false),
    })
}

/// Starts Key in the background and waits until its local API answers.
pub fn launch(flag: Option<&str>, quiet: bool) -> Result<(Endpoint, AppInfo)> {
    if let Ok(endpoint) = discover(flag)
        && let Ok(info) = info(&endpoint)
    {
        return Ok((endpoint, info));
    }
    let mut open = std::process::Command::new("/usr/bin/open");
    open.arg("-g");
    match std::env::var_os("KEY_APP_PATH") {
        Some(path) => open.arg("-a").arg(path),
        None => open.args(["-b", BUNDLE_ID]),
    };
    let status = open
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status();
    if !status.is_ok_and(|s| s.success()) {
        return Err(CliError::new(
            Class::NotRunning,
            "launch_failed",
            "Couldn't find Key to open",
        )
        .hint("Install Key in /Applications, or set KEY_APP_PATH to Key.app."));
    }
    if !quiet {
        eprintln!("Opening Key…");
    }
    let deadline = Instant::now() + Duration::from_secs(45);
    loop {
        // The connection file appears once the API listens, so discover again each time.
        let endpoint = discover(flag)?;
        match info(&endpoint) {
            Ok(info) => return Ok((endpoint, info)),
            Err(error) if Instant::now() >= deadline => return Err(error),
            Err(error)
                if error.code == "api_off"
                    && Instant::now() + Duration::from_secs(35) > deadline =>
            {
                return Err(error);
            }
            Err(_) => std::thread::sleep(Duration::from_millis(400)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_local_urls() {
        assert_eq!(
            parse_url("http://127.0.0.1:47616/mcp").unwrap().port(),
            47616
        );
        assert_eq!(parse_url("127.0.0.1:5000").unwrap().port(), 5000);
        assert_eq!(parse_url("localhost:5001").unwrap().port(), 5001);
        assert_eq!(parse_url("47620").unwrap().port(), 47620);
        assert!(parse_url("http://example.com:80").is_err());
        assert!(parse_url("http://127.0.0.1:0").is_err());
        assert!(parse_url("nonsense").is_err());
    }
}

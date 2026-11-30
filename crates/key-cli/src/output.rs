//! Output: tables and colour on a terminal, tab-separated plain text when piped, stable JSON
//! with `--json`, and nothing but errors with `--quiet`.

use serde_json::Value;
use std::io::{IsTerminal, Write};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    Human,
    Json,
    Quiet,
}

#[derive(Clone, Debug)]
pub struct Output {
    pub mode: Mode,
    /// Colour and aligned, truncated tables (stdout is a terminal).
    pub tty: bool,
    pub color: bool,
    pub width: usize,
}

fn terminal_width() -> usize {
    if let Some(columns) = std::env::var("COLUMNS").ok().and_then(|c| c.parse().ok()) {
        return columns;
    }
    let mut size: libc::winsize = unsafe { std::mem::zeroed() };
    if unsafe { libc::ioctl(libc::STDOUT_FILENO, libc::TIOCGWINSZ, &mut size) } == 0
        && size.ws_col > 0
    {
        return size.ws_col as usize;
    }
    100
}

#[derive(Clone, Copy)]
pub enum Style {
    Bold,
    Dim,
    Red,
    Green,
    Yellow,
    Cyan,
}

impl Output {
    pub fn new(json: bool, quiet: bool, no_color: bool) -> Output {
        let tty = std::io::stdout().is_terminal();
        let color = tty
            && !no_color
            && std::env::var_os("NO_COLOR").is_none()
            && std::env::var("TERM").map_or(true, |t| t != "dumb");
        let mode = if json {
            Mode::Json
        } else if quiet {
            Mode::Quiet
        } else {
            Mode::Human
        };
        Output {
            mode,
            tty,
            color,
            width: if tty { terminal_width() } else { usize::MAX },
        }
    }
    /// Plain, predictable output (tests and pipes).
    pub fn plain(mode: Mode) -> Output {
        Output {
            mode,
            tty: false,
            color: false,
            width: usize::MAX,
        }
    }
    pub fn human(&self) -> bool {
        self.mode == Mode::Human
    }
    pub fn paint(&self, style: Style, text: &str) -> String {
        if !self.color {
            return text.to_string();
        }
        let code = match style {
            Style::Bold => "1",
            Style::Dim => "2",
            Style::Red => "31",
            Style::Green => "32",
            Style::Yellow => "33",
            Style::Cyan => "36",
        };
        format!("\x1b[{code}m{text}\x1b[0m")
    }
    /// Prints a line in human mode.
    pub fn line(&self, text: impl AsRef<str>) {
        if self.human() {
            println!("{}", text.as_ref());
        }
    }
    /// Prints the `--json` value (pretty on a terminal, one line when piped).
    pub fn json(&self, value: &Value) {
        if self.mode == Mode::Json {
            println!("{}", json_text(value, self.tty));
        }
    }
    /// A progress or status note on stderr (never in JSON or quiet mode).
    pub fn note(&self, text: impl AsRef<str>) {
        if self.human() {
            eprintln!("{}", text.as_ref());
        }
    }
    pub fn success(&self, text: impl AsRef<str>) {
        if self.human() {
            println!("{} {}", self.paint(Style::Green, "✓"), text.as_ref());
        }
    }
    /// A table: aligned and truncated to the terminal on a TTY, tab-separated when piped.
    pub fn table(&self, headers: &[&str], rows: &[Vec<String>]) {
        if !self.human() {
            return;
        }
        print!("{}", self.render_table(headers, rows));
        let _ = std::io::stdout().flush();
    }
    pub fn render_table(&self, headers: &[&str], rows: &[Vec<String>]) -> String {
        let mut out = String::new();
        if !self.tty {
            for row in rows {
                out.push_str(
                    &row.iter()
                        .map(|c| strip_ansi(c).replace(['\t', '\n'], " "))
                        .collect::<Vec<_>>()
                        .join("\t"),
                );
                out.push('\n');
            }
            return out;
        }
        let columns = headers.len();
        let mut widths: Vec<usize> = headers.iter().map(|h| width(h)).collect();
        for row in rows {
            for (i, cell) in row.iter().enumerate().take(columns) {
                widths[i] = widths[i].max(width(cell));
            }
        }
        // Shrink the widest columns until the table fits; keep each at least 6 wide.
        let gap = 2;
        let total = |w: &[usize]| w.iter().sum::<usize>() + gap * (columns.saturating_sub(1));
        while total(&widths) > self.width {
            let (index, widest) = widths
                .iter()
                .copied()
                .enumerate()
                .max_by_key(|(_, w)| *w)
                .unwrap();
            if widest <= 6 {
                break;
            }
            widths[index] = widest - 1;
        }
        let header: Vec<String> = headers
            .iter()
            .enumerate()
            .map(|(i, h)| pad(&truncate(h, widths[i]), widths[i]))
            .collect();
        out.push_str(&self.paint(Style::Dim, header.join(&" ".repeat(gap)).trim_end()));
        out.push('\n');
        for row in rows {
            let cells: Vec<String> = (0..columns)
                .map(|i| {
                    let cell = truncate(row.get(i).map(String::as_str).unwrap_or(""), widths[i]);
                    let padded = pad(&cell, widths[i]);
                    // Ids are for copying, not reading: dim them.
                    if i == 0 && headers[0] == "ID" {
                        self.paint(Style::Dim, &padded)
                    } else {
                        padded
                    }
                })
                .collect();
            out.push_str(cells.join(&" ".repeat(gap)).trim_end());
            out.push('\n');
        }
        out
    }
}

pub fn json_text(value: &Value, pretty: bool) -> String {
    if pretty {
        serde_json::to_string_pretty(value).unwrap()
    } else {
        serde_json::to_string(value).unwrap()
    }
}

/// Text without ANSI colour codes.
pub fn strip_ansi(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars();
    while let Some(c) = chars.next() {
        if c == '\x1b' {
            for c in chars.by_ref() {
                if c.is_ascii_alphabetic() {
                    break;
                }
            }
        } else {
            out.push(c);
        }
    }
    out
}

fn width(text: &str) -> usize {
    if text.contains('\x1b') {
        strip_ansi(text).chars().count()
    } else {
        text.chars().count()
    }
}

pub fn truncate(text: &str, max: usize) -> String {
    let text = text.replace(['\n', '\t'], " ");
    if width(&text) <= max {
        return text;
    }
    let text = strip_ansi(&text);
    let mut out: String = text.chars().take(max.saturating_sub(1)).collect();
    out.push('…');
    out
}

fn pad(text: &str, to: usize) -> String {
    let w = width(text);
    if w >= to {
        text.to_string()
    } else {
        format!("{text}{}", " ".repeat(to - w))
    }
}

/// Shows any JSON value readably for people: strings as they are, the rest pretty-printed.
/// An action result with nothing to show: null, an empty string or an empty object.
pub fn no_content(value: &Value) -> bool {
    match value {
        Value::Null => true,
        Value::String(text) => text.trim().is_empty(),
        Value::Object(map) => map.is_empty(),
        _ => false,
    }
}

pub fn human_value(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Null => "null".into(),
        other => serde_json::to_string_pretty(other).unwrap(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tty(width: usize) -> Output {
        Output {
            mode: Mode::Human,
            tty: true,
            color: false,
            width,
        }
    }

    #[test]
    fn tables_align_on_a_terminal() {
        let rows = vec![
            vec!["s1".into(), "2019".into(), "Sleep and memory".into()],
            vec!["s22".into(), "".into(), "Dreams".into()],
        ];
        assert_eq!(
            tty(80).render_table(&["ID", "YEAR", "TITLE"], &rows),
            "ID   YEAR  TITLE\ns1   2019  Sleep and memory\ns22        Dreams\n"
        );
    }

    #[test]
    fn tables_truncate_to_width() {
        let rows = vec![vec![
            "s1".into(),
            "A very long title that will not fit in the space".into(),
        ]];
        let text = tty(24).render_table(&["ID", "TITLE"], &rows);
        assert!(text.lines().all(|l| l.chars().count() <= 24), "{text}");
        assert!(text.contains('…'));
    }

    #[test]
    fn tables_are_tab_separated_when_piped() {
        let rows = vec![vec!["s1".into(), "Tab\there".into()]];
        assert_eq!(
            Output::plain(Mode::Human).render_table(&["ID", "TITLE"], &rows),
            "s1\tTab here\n"
        );
    }

    #[test]
    fn coloured_cells_align() {
        let mut out = tty(80);
        out.color = true;
        let rows = vec![
            vec!["a".into(), out.paint(Style::Red, "write")],
            vec!["bb".into(), "read".into()],
        ];
        let text = strip_ansi(&out.render_table(&["NAME", "ACCESS"], &rows));
        assert_eq!(text, "NAME  ACCESS\na     write\nbb    read\n");
    }

    #[test]
    fn colour_only_when_enabled() {
        let mut out = tty(80);
        assert_eq!(out.paint(Style::Bold, "x"), "x");
        out.color = true;
        assert_eq!(out.paint(Style::Bold, "x"), "\x1b[1mx\x1b[0m");
    }
}

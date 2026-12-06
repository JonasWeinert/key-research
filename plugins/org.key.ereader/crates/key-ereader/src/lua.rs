//! A reader for the Lua data KOReader writes (`<book>.sdr/metadata.<ext>.lua`): one `return`
//! of a table literal with strings, numbers, booleans, `nil` and nested tables. Nothing is ever
//! run: anything outside that data subset (calls, operators, names as values) is an error.
//! Tables keep their entries in the order written, with their keys as written (strings or
//! numbers), so a table keyed by page number keeps its page numbers.

/// A table key.
#[derive(Clone, Debug, PartialEq)]
pub enum Key {
    Str(String),
    Num(f64),
}

/// A value of the data subset.
#[derive(Clone, Debug, PartialEq)]
pub enum Lua {
    Nil,
    Bool(bool),
    Num(f64),
    Str(String),
    Table(Vec<(Key, Lua)>),
}

/// Deeper nesting than this is refused (KOReader's files go five or six levels down).
const MAX_DEPTH: usize = 64;
/// A file larger than this is not KOReader metadata.
pub const MAX_BYTES: usize = 32 * 1024 * 1024;

impl Lua {
    /// The value under a string key (`t["name"]`, `t.name`).
    pub fn get(&self, name: &str) -> Option<&Lua> {
        match self {
            Lua::Table(entries) => entries.iter().find(|(k, _)| matches!(k, Key::Str(s) if s == name)).map(|(_, v)| v),
            _ => None,
        }
    }

    pub fn str(&self) -> Option<&str> {
        match self {
            Lua::Str(s) => Some(s),
            _ => None,
        }
    }

    pub fn num(&self) -> Option<f64> {
        match self {
            Lua::Num(n) => Some(*n),
            Lua::Str(s) => s.trim().parse().ok(),
            _ => None,
        }
    }

    pub fn bool(&self) -> Option<bool> {
        match self {
            Lua::Bool(b) => Some(*b),
            _ => None,
        }
    }

    /// A table's entries (none for another value).
    pub fn entries(&self) -> &[(Key, Lua)] {
        match self {
            Lua::Table(entries) => entries,
            _ => &[],
        }
    }

    /// A table's values ordered by numeric key, then the others as written (`ipairs`-like, for
    /// lists written with explicit `[1] = …` keys in any order).
    pub fn items(&self) -> Vec<&Lua> {
        let mut numbered: Vec<(f64, &Lua)> = Vec::new();
        let mut rest = Vec::new();
        for (key, value) in self.entries() {
            match key {
                Key::Num(n) => numbered.push((*n, value)),
                Key::Str(_) => rest.push(value),
            }
        }
        numbered.sort_by(|a, b| a.0.total_cmp(&b.0));
        numbered.into_iter().map(|(_, v)| v).chain(rest).collect()
    }

    /// The value as JSON (tables as objects keyed as written), for keeping KOReader's own fields.
    pub fn to_json(&self) -> serde_json::Value {
        use serde_json::{Value, json};
        match self {
            Lua::Nil => Value::Null,
            Lua::Bool(b) => json!(b),
            Lua::Num(n) if n.fract() == 0.0 && n.abs() < 9.0e15 => json!(*n as i64),
            Lua::Num(n) => serde_json::Number::from_f64(*n).map(Value::Number).unwrap_or(Value::Null),
            Lua::Str(s) => json!(s),
            Lua::Table(entries) => Value::Object(
                entries
                    .iter()
                    .map(|(k, v)| {
                        let key = match k {
                            Key::Str(s) => s.clone(),
                            Key::Num(n) if n.fract() == 0.0 => format!("{}", *n as i64),
                            Key::Num(n) => n.to_string(),
                        };
                        (key, v.to_json())
                    })
                    .collect(),
            ),
        }
    }
}

struct Parser<'a> {
    src: &'a [u8],
    at: usize,
}

/// Parses a KOReader metadata file: comments, then `return <table>` (or the bare table).
pub fn parse(text: &str) -> Result<Lua, String> {
    if text.len() > MAX_BYTES {
        return Err("The file is too large to be KOReader metadata".into());
    }
    let mut p = Parser { src: text.as_bytes(), at: 0 };
    // A UTF-8 byte order mark.
    if p.src.starts_with(&[0xEF, 0xBB, 0xBF]) {
        p.at = 3;
    }
    p.skip()?;
    if p.word("return") {
        p.skip()?;
    }
    let value = p.value(0)?;
    p.skip()?;
    if p.peek() == Some(b';') {
        p.at += 1;
        p.skip()?;
    }
    if p.at != p.src.len() {
        return Err(p.error("Unexpected text after the table"));
    }
    Ok(value)
}

impl Parser<'_> {
    fn peek(&self) -> Option<u8> {
        self.src.get(self.at).copied()
    }

    fn error(&self, what: &str) -> String {
        let line = self.src[..self.at.min(self.src.len())].iter().filter(|b| **b == b'\n').count() + 1;
        format!("{what} (line {line})")
    }

    /// Skips whitespace and comments (`-- line`, `--[[ block ]]`, `--[==[ block ]==]`).
    fn skip(&mut self) -> Result<(), String> {
        loop {
            match self.peek() {
                Some(b' ' | b'\t' | b'\r' | b'\n' | 0x0B | 0x0C) => self.at += 1,
                Some(b'-') if self.src.get(self.at + 1) == Some(&b'-') => {
                    self.at += 2;
                    if self.peek() == Some(b'[') {
                        if let Some(level) = self.long_bracket_level() {
                            self.long_string(level)?;
                            continue;
                        }
                    }
                    while let Some(c) = self.peek() {
                        if c == b'\n' {
                            break;
                        }
                        self.at += 1;
                    }
                }
                _ => return Ok(()),
            }
        }
    }

    /// A keyword at the cursor, not followed by a name character; taken when there.
    fn word(&mut self, word: &str) -> bool {
        let end = self.at + word.len();
        if self.src.get(self.at..end) == Some(word.as_bytes()) && !self.src.get(end).is_some_and(|c| c.is_ascii_alphanumeric() || *c == b'_') {
            self.at = end;
            true
        } else {
            false
        }
    }

    fn value(&mut self, depth: usize) -> Result<Lua, String> {
        if depth > MAX_DEPTH {
            return Err(self.error("The tables nest too deeply"));
        }
        match self.peek() {
            Some(b'{') => self.table(depth),
            Some(b'"' | b'\'') => self.quoted().map(Lua::Str),
            Some(b'[') => match self.long_bracket_level() {
                Some(level) => self.long_string(level).map(Lua::Str),
                None => Err(self.error("Unexpected [")),
            },
            Some(b'-' | b'.' | b'0'..=b'9') => self.number().map(Lua::Num),
            Some(c) if c.is_ascii_alphabetic() || c == b'_' => {
                if self.word("true") {
                    Ok(Lua::Bool(true))
                } else if self.word("false") {
                    Ok(Lua::Bool(false))
                } else if self.word("nil") {
                    Ok(Lua::Nil)
                } else {
                    Err(self.error("Only data is read here, not Lua code"))
                }
            }
            Some(_) => Err(self.error("Unexpected character")),
            None => Err(self.error("The file ends too early")),
        }
    }

    fn table(&mut self, depth: usize) -> Result<Lua, String> {
        self.at += 1; // {
        let mut entries = Vec::new();
        let mut next_index = 1.0;
        loop {
            self.skip()?;
            match self.peek() {
                Some(b'}') => {
                    self.at += 1;
                    return Ok(Lua::Table(entries));
                }
                None => return Err(self.error("A table is not closed")),
                _ => {}
            }
            let key = if self.peek() == Some(b'[') && self.long_bracket_level().is_none() {
                // [key] = value
                self.at += 1;
                self.skip()?;
                let key = match self.value(depth + 1)? {
                    Lua::Str(s) => Key::Str(s),
                    Lua::Num(n) => Key::Num(n),
                    Lua::Bool(_) | Lua::Nil | Lua::Table(_) => return Err(self.error("A table key must be a string or a number")),
                };
                self.skip()?;
                if self.peek() != Some(b']') {
                    return Err(self.error("Expected ]"));
                }
                self.at += 1;
                self.skip()?;
                if self.peek() != Some(b'=') {
                    return Err(self.error("Expected ="));
                }
                self.at += 1;
                Some(key)
            } else if self.peek().is_some_and(|c| c.is_ascii_alphabetic() || c == b'_') && self.name_then_equals() {
                // name = value
                let start = self.at;
                while self.peek().is_some_and(|c| c.is_ascii_alphanumeric() || c == b'_') {
                    self.at += 1;
                }
                let name = String::from_utf8_lossy(&self.src[start..self.at]).into_owned();
                self.skip()?;
                self.at += 1; // =
                Some(Key::Str(name))
            } else {
                None
            };
            self.skip()?;
            let value = self.value(depth + 1)?;
            let key = match key {
                Some(key) => key,
                None => {
                    let key = Key::Num(next_index);
                    next_index += 1.0;
                    key
                }
            };
            // As Lua: a later entry for the same key replaces the earlier one; nil removes it.
            entries.retain(|(k, _)| *k != key);
            if value != Lua::Nil {
                entries.push((key, value));
            }
            self.skip()?;
            match self.peek() {
                Some(b',' | b';') => self.at += 1,
                Some(b'}') => {}
                _ => return Err(self.error("Expected , or }")),
            }
        }
    }

    /// Whether a name at the cursor is followed by `=` (not `==`).
    fn name_then_equals(&self) -> bool {
        let mut i = self.at;
        while self.src.get(i).is_some_and(|c| c.is_ascii_alphanumeric() || *c == b'_') {
            i += 1;
        }
        while self.src.get(i).is_some_and(|c| c.is_ascii_whitespace()) {
            i += 1;
        }
        self.src.get(i) == Some(&b'=') && self.src.get(i + 1) != Some(&b'=')
    }

    /// At `[`: the level of a long bracket (`[[` is 0, `[==[` is 2), `None` when it is not one.
    fn long_bracket_level(&self) -> Option<usize> {
        let mut i = self.at + 1;
        let mut level = 0;
        while self.src.get(i) == Some(&b'=') {
            level += 1;
            i += 1;
        }
        (self.src.get(i) == Some(&b'[')).then_some(level)
    }

    fn long_string(&mut self, level: usize) -> Result<String, String> {
        self.at += level + 2;
        // A newline right after the opening bracket is not part of the string.
        if self.peek() == Some(b'\r') {
            self.at += 1;
        }
        if self.peek() == Some(b'\n') {
            self.at += 1;
        }
        let close = format!("]{}]", "=".repeat(level));
        let rest = &self.src[self.at..];
        let end = rest.windows(close.len()).position(|w| w == close.as_bytes()).ok_or_else(|| self.error("A long string is not closed"))?;
        let text = String::from_utf8_lossy(&rest[..end]).into_owned();
        self.at += end + close.len();
        Ok(text)
    }

    fn quoted(&mut self) -> Result<String, String> {
        let quote = self.src[self.at];
        self.at += 1;
        let mut out: Vec<u8> = Vec::new();
        loop {
            let c = self.peek().ok_or_else(|| self.error("A string is not closed"))?;
            self.at += 1;
            match c {
                c if c == quote => break,
                b'\n' => return Err(self.error("A string is not closed")),
                b'\\' => {
                    let e = self.peek().ok_or_else(|| self.error("A string is not closed"))?;
                    self.at += 1;
                    match e {
                        b'n' => out.push(b'\n'),
                        b't' => out.push(b'\t'),
                        b'r' => out.push(b'\r'),
                        b'a' => out.push(0x07),
                        b'b' => out.push(0x08),
                        b'f' => out.push(0x0C),
                        b'v' => out.push(0x0B),
                        b'\\' | b'"' | b'\'' => out.push(e),
                        b'\n' => out.push(b'\n'),
                        b'\r' => {
                            if self.peek() == Some(b'\n') {
                                self.at += 1;
                            }
                            out.push(b'\n');
                        }
                        b'z' => {
                            while self.peek().is_some_and(|c| c.is_ascii_whitespace()) {
                                self.at += 1;
                            }
                        }
                        b'x' => {
                            let hex = self.src.get(self.at..self.at + 2).and_then(|h| std::str::from_utf8(h).ok()).and_then(|h| u8::from_str_radix(h, 16).ok());
                            out.push(hex.ok_or_else(|| self.error("A \\x escape needs two hex digits"))?);
                            self.at += 2;
                        }
                        b'u' => {
                            if self.peek() != Some(b'{') {
                                return Err(self.error("A \\u escape needs braces"));
                            }
                            let close = self.src[self.at..].iter().position(|c| *c == b'}').ok_or_else(|| self.error("A \\u escape is not closed"))?;
                            let digits = std::str::from_utf8(&self.src[self.at + 1..self.at + close]).map_err(|_| self.error("Bad \\u escape"))?;
                            let ch = u32::from_str_radix(digits, 16).ok().and_then(char::from_u32).ok_or_else(|| self.error("Bad \\u escape"))?;
                            let mut buf = [0; 4];
                            out.extend_from_slice(ch.encode_utf8(&mut buf).as_bytes());
                            self.at += close + 1;
                        }
                        b'0'..=b'9' => {
                            // Up to three decimal digits: a byte.
                            let mut n: u32 = (e - b'0') as u32;
                            for _ in 0..2 {
                                match self.peek() {
                                    Some(d @ b'0'..=b'9') => {
                                        n = n * 10 + (d - b'0') as u32;
                                        self.at += 1;
                                    }
                                    _ => break,
                                }
                            }
                            out.push(u8::try_from(n).map_err(|_| self.error("A decimal escape is above 255"))?);
                        }
                        _ => return Err(self.error("Unknown escape in a string")),
                    }
                }
                c => out.push(c),
            }
        }
        Ok(String::from_utf8_lossy(&out).into_owned())
    }

    fn number(&mut self) -> Result<f64, String> {
        let start = self.at;
        let negative = self.peek() == Some(b'-');
        if negative {
            self.at += 1;
            // `--` is a comment, never a number.
            if self.peek() == Some(b'-') {
                return Err(self.error("Unexpected comment"));
            }
        }
        if self.src.get(self.at..self.at + 2).is_some_and(|p| p.eq_ignore_ascii_case(b"0x")) {
            self.at += 2;
            let digits = self.at;
            while self.peek().is_some_and(|c| c.is_ascii_hexdigit()) {
                self.at += 1;
            }
            let text = std::str::from_utf8(&self.src[digits..self.at]).unwrap_or("");
            let n = u64::from_str_radix(text, 16).map_err(|_| self.error("Bad hex number"))? as f64;
            return Ok(if negative { -n } else { n });
        }
        while self.peek().is_some_and(|c| c.is_ascii_digit() || c == b'.') {
            self.at += 1;
        }
        if self.peek().is_some_and(|c| c == b'e' || c == b'E') {
            self.at += 1;
            if self.peek().is_some_and(|c| c == b'+' || c == b'-') {
                self.at += 1;
            }
            while self.peek().is_some_and(|c| c.is_ascii_digit()) {
                self.at += 1;
            }
        }
        let text = std::str::from_utf8(&self.src[start..self.at]).unwrap_or("");
        match text {
            "-inf" => Ok(f64::NEG_INFINITY),
            _ => text.parse::<f64>().map_err(|_| self.error("Bad number")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_data_subset_and_refuses_code() {
        let v = parse("-- we can read Lua syntax here!\nreturn {\n [\"a\"] = \"x\\ny\\65\\u{e9}\", b = -1.5e2, [3] = true, 'list', [[long\nstring]], [\"t\"] = { [1] = 0x10, }; --[[ block ]] c = nil,\n}\n").unwrap();
        assert_eq!(v.get("a").and_then(Lua::str), Some("x\nyAé"));
        assert_eq!(v.get("b").and_then(Lua::num), Some(-150.0));
        assert_eq!(v.get("t").unwrap().items()[0].num(), Some(16.0));
        assert_eq!(v.items().len(), 6);
        assert_eq!(v.items()[0].str(), Some("list"), "numbered entries first, by key");
        assert_eq!(v.entries().iter().find(|(k, _)| *k == Key::Num(3.0)).map(|(_, v)| v), Some(&Lua::Bool(true)));
        assert_eq!(v.entries().iter().find(|(k, _)| *k == Key::Num(1.0)).map(|(_, v)| v.str()), Some(Some("list")));
        assert_eq!(v.entries().iter().find(|(k, _)| *k == Key::Num(2.0)).map(|(_, v)| v.str()), Some(Some("long\nstring")));
        assert!(v.get("c").is_none());
        for code in ["return os.execute('rm -rf /')", "return { a = f() }", "return { a = 1 + 2 }", "return {} x", "return { a = 'open", "return { [{}] = 1 }"] {
            assert!(parse(code).is_err(), "{code}");
        }
        let deep = format!("return {}{}", "{".repeat(100), "}".repeat(100));
        assert!(parse(&deep).is_err());
    }
}

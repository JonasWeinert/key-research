use std::fmt;

/// A normalized relative path inside a plugin package: `/`-separated segments of letters,
/// digits, `.`, `_` and `-`, never empty, `.` or `..`, never absolute, at most 255 bytes.
#[derive(Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
pub struct PackagePath(String);

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct InvalidPackagePath;

impl fmt::Display for InvalidPackagePath {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("invalid package path")
    }
}

impl std::error::Error for InvalidPackagePath {}

impl PackagePath {
    pub fn parse(value: impl Into<String>) -> Result<Self, InvalidPackagePath> {
        let value = value.into();
        let valid = !value.is_empty()
            && value.len() <= 255
            && value.split('/').all(|segment| {
                !segment.is_empty()
                    && segment != "."
                    && segment != ".."
                    && segment
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
            });
        if valid { Ok(Self(value)) } else { Err(InvalidPackagePath) }
    }

    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Display for PackagePath {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.0)
    }
}

#[cfg(test)]
mod tests {
    use super::PackagePath;

    #[test]
    fn only_plain_relative_paths_parse() {
        for ok in ["manifest.json", "assets/icon.png", "a/b-c_d.wasm"] {
            assert!(PackagePath::parse(ok).is_ok(), "{ok}");
        }
        for bad in ["", "/abs", "a/../b", "./a", "a//b", "a\\b", "ü.txt", "a/"] {
            assert!(PackagePath::parse(bad).is_err(), "{bad}");
        }
    }
}

use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Encoding {
    Utf8,
    Utf8Bom,
    Utf16Le,
    Utf16Be,
}

/// Detect content, not filename. An incomplete final scalar is allowed only for a probe.
pub fn detect(bytes: &[u8], complete: bool) -> Result<Encoding, String> {
    let encoding = if bytes.starts_with(&[0xff, 0xfe]) {
        Encoding::Utf16Le
    } else if bytes.starts_with(&[0xfe, 0xff]) {
        Encoding::Utf16Be
    } else if bytes.starts_with(&[0xef, 0xbb, 0xbf]) {
        Encoding::Utf8Bom
    } else {
        Encoding::Utf8
    };
    let mut probe = bytes;
    if !complete {
        match encoding {
            Encoding::Utf8 | Encoding::Utf8Bom => {
                if let Err(e) = std::str::from_utf8(bytes) {
                    if e.error_len().is_none() {
                        probe = &bytes[..e.valid_up_to()];
                    }
                }
            }
            _ => {
                probe = &bytes[..bytes.len() - bytes.len() % 2];
                if probe.len() >= 4 {
                    let end = &probe[probe.len() - 2..];
                    let word = if encoding == Encoding::Utf16Le {
                        u16::from_le_bytes([end[0], end[1]])
                    } else {
                        u16::from_be_bytes([end[0], end[1]])
                    };
                    if (0xd800..=0xdbff).contains(&word) {
                        probe = &probe[..probe.len() - 2];
                    }
                }
            }
        }
    }
    let text = decode(probe, encoding, true)?;
    if text.chars().any(|c| {
        c == '\0' || (c.is_control() && !matches!(c, '\n' | '\r' | '\t' | '\u{c}' | '\u{1b}'))
    }) {
        return Err("The file is binary, not editable text".into());
    }
    Ok(encoding)
}

pub fn decode(bytes: &[u8], encoding: Encoding, at_start: bool) -> Result<String, String> {
    let skip = if at_start {
        match encoding {
            Encoding::Utf8 => 0,
            Encoding::Utf8Bom => 3,
            _ => 2,
        }
    } else {
        0
    };
    let bytes = bytes.get(skip..).ok_or("Incomplete text BOM")?;
    match encoding {
        Encoding::Utf8 | Encoding::Utf8Bom => std::str::from_utf8(bytes)
            .map(str::to_owned)
            .map_err(|_| "Not valid UTF-8 text".into()),
        Encoding::Utf16Le | Encoding::Utf16Be => {
            if bytes.len() % 2 != 0 {
                return Err("Incomplete UTF-16 code unit".into());
            }
            let words: Vec<u16> = bytes
                .chunks_exact(2)
                .map(|b| {
                    if encoding == Encoding::Utf16Le {
                        u16::from_le_bytes([b[0], b[1]])
                    } else {
                        u16::from_be_bytes([b[0], b[1]])
                    }
                })
                .collect();
            String::from_utf16(&words).map_err(|_| "Not valid UTF-16 text".into())
        }
    }
}

pub fn encode(text: &str, encoding: Encoding) -> Vec<u8> {
    match encoding {
        Encoding::Utf8 => text.as_bytes().to_vec(),
        Encoding::Utf8Bom => [vec![0xef, 0xbb, 0xbf], text.as_bytes().to_vec()].concat(),
        Encoding::Utf16Le | Encoding::Utf16Be => {
            let mut bytes = if encoding == Encoding::Utf16Le {
                vec![0xff, 0xfe]
            } else {
                vec![0xfe, 0xff]
            };
            for word in text.encode_utf16() {
                bytes.extend(if encoding == Encoding::Utf16Le {
                    word.to_le_bytes()
                } else {
                    word.to_be_bytes()
                });
            }
            bytes
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn content_detects_bytes_without_extension() {
        for name in ["Dockerfile", "script.qmd", "wrong.png", "data.jl"] {
            let bytes = format!("# {name}\r\nα = 1\r\n").into_bytes();
            assert_eq!(detect(&bytes, true).unwrap(), Encoding::Utf8);
        }
        for bytes in [b"binary\0file".as_slice(), &[0xff, 4, 5], b"\x01\x02"] {
            assert!(detect(bytes, true).is_err());
        }
        assert_eq!(
            detect(b"\x1b[31mred\x1b[0m\n", true).unwrap(),
            Encoding::Utf8
        );
    }
    #[test]
    fn content_preserves_boms_and_line_endings() {
        for encoding in [
            Encoding::Utf8,
            Encoding::Utf8Bom,
            Encoding::Utf16Le,
            Encoding::Utf16Be,
        ] {
            let text = "α🦀\r\nsecond\n";
            let bytes = encode(text, encoding);
            assert_eq!(detect(&bytes, true).unwrap(), encoding);
            assert_eq!(decode(&bytes, encoding, true).unwrap(), text);
            assert_eq!(
                encode(&decode(&bytes, encoding, true).unwrap(), encoding),
                bytes
            );
        }
    }
    #[test]
    fn content_probe_handles_partial_scalars_but_complete_read_rejects_them() {
        assert!(detect(&[b'a', 0xe2, 0x82], false).is_ok());
        assert!(detect(&[b'a', 0xe2, 0x82], true).is_err());
        assert!(detect(&[0xff, 0xfe, 0x3e, 0xd8], false).is_ok());
        assert!(detect(&[0xff, 0xfe, 0x3e, 0xd8], true).is_err());
    }
}

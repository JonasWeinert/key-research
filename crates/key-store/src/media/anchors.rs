//! Anchors are expressed in source coordinates, independent of zoom and rotation.
use crate::Result;
use serde::{Deserialize, Serialize};
use url::Url;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Anchor {
    Time {
        start: f64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        end: Option<f64>,
    },
    Region {
        x: f64,
        y: f64,
        width: f64,
        height: f64,
    },
}
impl Anchor {
    pub fn validate(&self) -> Result<()> {
        match *self {
            Self::Time { start, end } => {
                if !start.is_finite()
                    || start < 0.0
                    || end.is_some_and(|e| !e.is_finite() || e < start)
                {
                    return Err(
                        "Time anchor needs finite nonnegative start and end >= start".into(),
                    );
                }
            }
            Self::Region {
                x,
                y,
                width,
                height,
            } => {
                if ![x, y, width, height].iter().all(|v| v.is_finite())
                    || x < 0.0
                    || y < 0.0
                    || width <= 0.0
                    || height <= 0.0
                    || x + width > 1.0 + 1e-12
                    || y + height > 1.0 + 1e-12
                {
                    return Err(
                        "Image region must have positive size inside normalized image bounds"
                            .into(),
                    );
                }
            }
        }
        Ok(())
    }
    pub fn fragment(&self) -> Result<String> {
        self.validate()?;
        Ok(match self {
            Self::Time { start, end } => format!(
                "t={start}{}",
                end.map(|e| format!(",{e}")).unwrap_or_default()
            ),
            Self::Region {
                x,
                y,
                width,
                height,
            } => format!("region={x},{y},{width},{height}"),
        })
    }
    pub fn from_fragment(fragment: &str) -> Result<Self> {
        let (kind, raw) = fragment
            .strip_prefix('#')
            .unwrap_or(fragment)
            .split_once('=')
            .ok_or("Missing media anchor")?;
        let numbers = raw
            .split(',')
            .map(|s| {
                s.parse::<f64>()
                    .map_err(|_| "Invalid media anchor number".to_string())
            })
            .collect::<Result<Vec<_>>>()?;
        let anchor = match (kind, numbers.as_slice()) {
            ("t", [start]) => Self::Time {
                start: *start,
                end: None,
            },
            ("t", [start, end]) => Self::Time {
                start: *start,
                end: Some(*end),
            },
            ("region", [x, y, width, height]) => Self::Region {
                x: *x,
                y: *y,
                width: *width,
                height: *height,
            },
            _ => return Err("Unknown media anchor or wrong coordinate count".into()),
        };
        anchor.validate()?;
        Ok(anchor)
    }
    pub fn source_link(&self, source_id: &str) -> Result<String> {
        if source_id.trim().is_empty() {
            return Err("Source id is empty".into());
        }
        let id: String = url::form_urlencoded::byte_serialize(source_id.as_bytes()).collect();
        Ok(format!(
            "key://source/{}#{}",
            id.replace('+', "%20"),
            self.fragment()?
        ))
    }
}
pub fn parse_source_link(link: &str) -> Result<(String, Anchor)> {
    let url = Url::parse(link).map_err(|_| "Invalid source link")?;
    let path = url.path().strip_prefix('/').ok_or("Missing source id")?;
    if url.scheme() != "key"
        || url.host_str() != Some("source")
        || url.query().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || path.is_empty()
        || path.contains('/')
    {
        return Err("Invalid media source link".into());
    }
    let id = crate::normalize::percent_decode(path);
    let anchor = Anchor::from_fragment(url.fragment().ok_or("Missing source anchor")?)?;
    Ok((id, anchor))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn links_round_trip() {
        for a in [
            Anchor::Time {
                start: 12.125,
                end: Some(30.5),
            },
            Anchor::Time {
                start: 0.0,
                end: None,
            },
            Anchor::Region {
                x: 0.1,
                y: 0.2,
                width: 0.3,
                height: 0.4,
            },
        ] {
            let link = a.source_link("source /#é").unwrap();
            assert_eq!(parse_source_link(&link).unwrap(), ("source /#é".into(), a));
        }
    }
    #[test]
    fn invalid_anchors() {
        for fragment in [
            "t=-1",
            "t=NaN",
            "t=inf",
            "t=2,1",
            "t=1,2,3",
            "region=0,0,0,1",
            "region=0.8,0,0.3,1",
            "region=0,-0.1,1,1",
            "region=0,0,1,NaN",
            "page=1",
        ] {
            assert!(Anchor::from_fragment(fragment).is_err(), "{fragment}");
        }
        for link in [
            "https://source/a#t=1",
            "key://source/a/b#t=1",
            "key://source/a?x=1#t=1",
            "key://user@source/a#t=1",
            "key://source/a",
        ] {
            assert!(parse_source_link(link).is_err(), "{link}");
        }
        assert!(
            Anchor::Time {
                start: f64::NAN,
                end: None
            }
            .validate()
            .is_err()
        );
        assert!(
            Anchor::Time {
                start: 1.0,
                end: None
            }
            .source_link("")
            .is_err()
        );
    }
}

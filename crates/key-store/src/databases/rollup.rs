//! Aggregation for database rollups. Target resolution is performed by the caller.
use super::{Json, column_type};
use std::cmp::Ordering;

/// Aggregate values from existing targets. Null entries represent empty fields.
/// For `count`, callers supply one entry per existing target, regardless of field.
pub fn aggregate_rollup(function: &str, values: &[Json]) -> Result<Json, String> {
    let nonempty = |v: &&Json| {
        !v.is_null() && v.as_str() != Some("") && !v.as_array().is_some_and(Vec::is_empty)
    };
    match function {
        "count" => Ok(Json::from(values.len())),
        "countValues" => Ok(Json::from(values.iter().filter(nonempty).count())),
        "percentChecked" => Ok(serde_json::json!({
            "done": values.iter().filter(|v| v.as_bool() == Some(true)).count(),
            "total": values.len(),
        })),
        "sum" | "average" | "min" | "max" => {
            let numbers: Vec<_> = values.iter().filter_map(Json::as_f64).collect();
            if numbers.is_empty() {
                return Ok(Json::Null);
            }
            let value = match function {
                "sum" => numbers.iter().sum(),
                "average" => numbers.iter().sum::<f64>() / numbers.len() as f64,
                "min" => numbers.iter().copied().fold(f64::INFINITY, f64::min),
                _ => numbers.iter().copied().fold(f64::NEG_INFINITY, f64::max),
            };
            Ok(serde_json::Number::from_f64(value)
                .map(Json::Number)
                .unwrap_or(Json::Null))
        }
        "earliest" | "latest" => {
            let date = column_type("date").expect("date column type");
            let config = Json::Null;
            let mut dates = values
                .iter()
                .filter(|v| !v.is_null() && date.valid(v, &config));
            let Some(mut selected) = dates.next() else {
                return Ok(Json::Null);
            };
            for value in dates {
                let order = date.compare(value, selected, &config);
                if (function == "earliest" && order == Ordering::Less)
                    || (function == "latest" && order == Ordering::Greater)
                {
                    selected = value;
                }
            }
            Ok(selected.clone())
        }
        _ => Err(format!("Unknown rollup function: {function}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn aggregates_counts_numbers_and_empty_values() {
        let values = vec![json!(2), Json::Null, json!(4), json!(""), json!([])];
        for (function, expected) in [
            ("count", json!(5)),
            ("countValues", json!(2)),
            ("sum", json!(6.0)),
            ("average", json!(3.0)),
            ("min", json!(2.0)),
            ("max", json!(4.0)),
        ] {
            assert_eq!(aggregate_rollup(function, &values).unwrap(), expected);
        }
        assert_eq!(
            aggregate_rollup("average", &[Json::Null]).unwrap(),
            Json::Null
        );
        assert!(aggregate_rollup("unknown", &values).is_err());
    }

    #[test]
    fn aggregates_dates_on_the_existing_civil_timeline_and_checkbox_progress() {
        let dates = vec![
            json!("2024-01-01T01:00:00+02:00"),
            json!("2024-01-01T00:00:00Z"),
            json!("invalid"),
            Json::Null,
        ];
        assert_eq!(aggregate_rollup("earliest", &dates).unwrap(), dates[0]);
        assert_eq!(aggregate_rollup("latest", &dates).unwrap(), dates[1]);
        assert_eq!(
            aggregate_rollup("percentChecked", &[json!(true), json!(false), Json::Null]).unwrap(),
            json!({"done":1,"total":3})
        );
    }
}

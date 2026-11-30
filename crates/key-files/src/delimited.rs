use crate::windows;
use serde::Serialize;
use std::path::Path;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Table {
    pub rows: Vec<Vec<String>>,
    pub truncated: bool,
    pub columns: usize,
}

pub fn read(path: &Path, delimiter: u8) -> Result<Table, String> {
    if !matches!(delimiter, b',' | b'\t') {
        return Err("Only CSV and TSV delimiters are supported".into());
    }
    let window = windows::read(path, 0, windows::WINDOW_LIMIT, None)?;
    let mut reader = csv::ReaderBuilder::new()
        .delimiter(delimiter)
        .has_headers(false)
        .flexible(true)
        .from_reader(window.text.as_bytes());
    let mut out = Table {
        rows: Vec::new(),
        truncated: !window.complete,
        columns: 0,
    };
    let mut record = csv::StringRecord::new();
    for _ in 0..201 {
        if !reader.read_record(&mut record).map_err(|e| e.to_string())? {
            break;
        }
        // The last record of a partial window may be cut inside a quoted field.
        if !window.complete && reader.position().byte() >= window.text.len() as u64 {
            break;
        }
        if out.rows.len() == 200 {
            out.truncated = true;
            break;
        }
        let mut row = Vec::new();
        if record.len() > 100 {
            out.truncated = true;
        }
        for cell in record.iter().take(100) {
            let value: String = cell.chars().take(4096).collect();
            if value.len() != cell.len() {
                out.truncated = true;
            }
            row.push(value);
        }
        out.columns = out.columns.max(row.len());
        out.rows.push(row);
    }
    Ok(out)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn delimited_handles_quotes_newlines_boms_and_tsv() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("table");
        std::fs::write(
            &p,
            "\u{feff}name,value\r\n\"a,b\",\"two\nlines\"\r\n\"say \"\"hi\"\"\",3",
        )
        .unwrap();
        let table = read(&p, b',').unwrap();
        assert_eq!(
            table.rows,
            vec![
                vec!["name", "value"],
                vec!["a,b", "two\nlines"],
                vec!["say \"hi\"", "3"]
            ]
        );
        assert!(!table.truncated);
        std::fs::write(&p, "a\tb\n1\t2\n").unwrap();
        assert_eq!(read(&p, b'\t').unwrap().rows[1], ["1", "2"]);
    }
    #[test]
    fn delimited_bounds_rows_columns_and_cells() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("table");
        std::fs::write(&p, "x,y\n".repeat(201)).unwrap();
        let table = read(&p, b',').unwrap();
        assert!(table.truncated);
        assert_eq!(table.rows.len(), 200);
        std::fs::write(&p, vec!["α".repeat(5000); 101].join(",")).unwrap();
        let table = read(&p, b',').unwrap();
        assert!(table.truncated);
        assert_eq!(table.columns, 100);
        assert_eq!(table.rows[0][0].chars().count(), 4096);
    }
}

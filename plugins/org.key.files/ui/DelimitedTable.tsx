import { useEffect, useState } from "react";
import "./actions";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
export interface TableData { rows: string[][]; columns: number; truncated: boolean }
export function TableContents({ table }: { table: TableData }) {
  return <><div className="kx-file-table"><table aria-label="Delimited file preview"><tbody>{table.rows.map((row, i) => <tr key={i}><th scope="row">{i + 1}</th>{Array.from({ length: table.columns }, (_, j) => <td key={j}>{row[j] ?? ""}</td>)}</tr>)}</tbody></table></div>{table.truncated && <p className="kx-file-status">Table preview limited to 200 rows, 100 columns and 4,096 characters per cell. Open Source for the file text.</p>}</>;
}
export default function DelimitedTable({ workspaceId, id, delimiter, version }: { workspaceId: string; id: string; delimiter: "csv" | "tsv"; version: string }) {
  const [table, setTable] = useState<TableData>(); const [error, setError] = useState("");
  useEffect(() => { let current = true; setError(""); void libraryAction("library.file.table.read", { workspaceId, id, delimiter }).then((value) => { if (current) setTable(value); }, (e) => { if (current) setError(String(e)); }); return () => { current = false; }; }, [workspaceId, id, delimiter, version]);
  return error ? <p role="alert">{error}</p> : table ? <TableContents table={table} /> : null;
}

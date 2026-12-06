import { Button, Input } from "@key/design-system";
import { useCallback, useEffect, useState } from "react";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { databaseCommands, type DatabaseTask, type DatabaseTasks } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import type { RecordItem } from "../../../apps/key-office/apps/key/src/renderer/WorkspaceContent";
import "./tasks-page.css";

/** Today as `YYYY-MM-DD` in local time, the form date cells hold. */
export function localDay(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** The headings tasks fall under: overdue, today, later, no date, then done. */
export function groupTasks(tasks: DatabaseTask[], today: string): { title: string; tasks: DatabaseTask[] }[] {
  const day = (task: DatabaseTask) => task.due?.slice(0, 10);
  const groups = [
    { title: "Overdue", tasks: tasks.filter(t => !t.done && day(t) !== undefined && day(t)! < today) },
    { title: "Today", tasks: tasks.filter(t => !t.done && day(t) === today) },
    { title: "Later", tasks: tasks.filter(t => !t.done && day(t) !== undefined && day(t)! > today) },
    { title: "No due date", tasks: tasks.filter(t => !t.done && day(t) === undefined) },
    { title: "Done", tasks: tasks.filter(t => t.done) },
  ];
  return groups.filter(group => group.tasks.length > 0);
}

/** The built-in Tasks view (B2): every row of a database with a done role, across the
 *  workspace, from the task index. Ticking a task off writes its done cell; its title opens
 *  the row in its database. */
export function TasksPage({ workspaceId }: { workspaceId: string }) {
  const [found, setFound] = useState<DatabaseTasks>();
  const [showDone, setShowDone] = useState(false);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    let live = true;
    void databaseCommands(workspaceId).tasks({ includeDone: showDone })
      .then(result => { if (live) { setFound(result); setFailed(false); } })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [workspaceId, showDone]);
  useEffect(() => {
    const stop = load();
    const changed = () => void load();
    window.addEventListener("key:records-changed", changed);
    return () => { stop(); window.removeEventListener("key:records-changed", changed); };
  }, [load]);
  const toggle = async (task: DatabaseTask) => {
    if (!task.doneColumn) return;
    try {
      await databaseCommands(workspaceId).apply(task.databaseId, task.databaseRevision, [{ type: "setCell", rowId: task.rowId, columnId: task.doneColumn, value: !task.done }]);
      load();
    } catch {
      toast("Could not change the task. Try again.");
    }
  };
  const open = (task: DatabaseTask) => {
    const record = found?.databases.find(database => database.id === task.databaseId) as RecordItem | undefined;
    if (record) void shellUi.openContent({ section: "record", workspaceId, record: { ...record, workspaceId }, rowReveal: { rowId: task.rowId, token: `${task.rowId}:${Date.now()}` } });
  };
  const groups = found ? groupTasks(found.tasks, localDay()) : [];
  return <div className="key-tasks">
    <header className="key-tasks-head">
      <h1>Tasks</h1>
      <label className="key-tasks-done"><Input type="checkbox" checked={showDone} onChange={event => setShowDone(event.target.checked)} />Show done</label>
    </header>
    {failed && <p className="key-tasks-empty">Could not load tasks. <Button type="button" onClick={() => void load()}>Try again</Button></p>}
    {!failed && found && groups.length === 0 && <p className="key-tasks-empty">No tasks. A database's rows become tasks once it has a Done column.</p>}
    {groups.map(group => <section key={group.title} className="key-tasks-group" aria-label={group.title}>
      <h2>{group.title}</h2>
      <ul>
        {group.tasks.map(task => <li key={`${task.databaseId}:${task.rowId}`} className="key-tasks-row" data-done={task.done || undefined}>
          <Input type="checkbox" aria-label={`Done: ${task.title || "Untitled"}`} checked={task.done} disabled={!task.doneColumn} onChange={() => void toggle(task)} />
          <Button type="button" className="key-tasks-title" onClick={() => open(task)}>{task.title || "Untitled"}</Button>
          <span className="key-tasks-meta">{[task.assignees?.join(", "), task.due?.slice(0, 10), task.databaseTitle].filter(Boolean).join(" · ")}</span>
        </li>)}
      </ul>
    </section>)}
  </div>;
}

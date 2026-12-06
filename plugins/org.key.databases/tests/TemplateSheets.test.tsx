// @vitest-environment jsdom
// B4's editors: a template's cells are typed with placeholders by the new row's column names
// and stored by id, as key-store fills them; Templates… saves one; a database's When a Row Is
// Added… sets the rule in one apply.
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DatabaseColumn } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import { addTemplateOp, cellInput, cellValue, placeholdersById, placeholdersByName, templateProblem, templateToSave } from "../ui/template-model";

const calls = vi.hoisted(() => ({ templates: vi.fn(), saveTemplate: vi.fn(), deleteTemplate: vi.fn(), records: vi.fn(), open: vi.fn() }));
vi.mock("../../../apps/key-office/apps/key/src/renderer/database-client", async (original) => ({
  ...(await original<object>()),
  databaseCommands: () => calls,
}));
vi.mock("../../../apps/key-office/apps/key/src/renderer/GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
import { AddTemplateSheet, TemplatesSheet } from "../ui/TemplateSheets";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div");
document.body.appendChild(host);
const root = createRoot(host);
afterEach(async () => {
  await act(async () => root.render(null));
  vi.clearAllMocks();
});

const projects: DatabaseColumn[] = [
  { id: "p_title", name: "Name", type: "title", config: {} },
  { id: "p_venue", name: "Venue", type: "text", config: {} },
];
const tasks: DatabaseColumn[] = [
  { id: "t_title", name: "Task", type: "title", config: {} },
  { id: "t_due", name: "Due", type: "date", config: {} },
  { id: "t_hours", name: "Hours", type: "number", config: {} },
  { id: "t_done", name: "Done", type: "checkbox", config: {} },
  { id: "t_project", name: "Project", type: "relation", config: {} },
  { id: "t_made", name: "Created", type: "createdAt", config: {} },
];
const setValue = (el: HTMLInputElement | HTMLSelectElement, value: string) => {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
};
const field = <T extends Element = HTMLInputElement>(label: string) => host.querySelector<T & Element>(`[aria-label="${label}"]`)!;
const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === text)!;

describe("template model", () => {
  it("shows placeholders by column name and stores them by id", () => {
    expect(placeholdersById("Review {{parent.Venue}} for {{ parent.Name }} by {{today+7}}", projects)).toBe("Review {{parent.p_venue}} for {{parent.title}} by {{today+7}}");
    expect(placeholdersByName("Review {{parent.p_venue}} ({{parent.title}})", projects)).toBe("Review {{parent.Venue}} ({{parent.title}})");
    // A name no column has is kept as typed.
    expect(placeholdersById("{{parent.Nope}}", projects)).toBe("{{parent.Nope}}");
  });
  it("types cells by their column and keeps spaces until saving", () => {
    expect(cellValue(tasks[2], "3", [])).toBe(3);
    expect(cellValue(tasks[3], "false", [])).toBe(false);
    expect(cellValue(tasks[1], "{{today+3}}", [])).toBe("{{today+3}}");
    expect(cellValue(tasks[0], "Read ", [])).toBe("Read ");
    expect(cellValue(tasks[0], "  ", [])).toBeUndefined();
    expect(cellInput(tasks[1], { start: "2026-12-24", end: "" }, [])).toBe("2026-12-24");
    expect(templateToSave({ name: " Kick-off ", database: "tasks", rows: [{ cells: { t_title: "Read ", t_due: "" } }] })).toEqual({ name: "Kick-off", database: "tasks", rows: [{ cells: { t_title: "Read" } }] });
    expect(templateProblem({ name: "K", database: "tasks", rows: [] })).toBe("A template makes 1 to 200 rows");
    expect(addTemplateOp(null)).toEqual({ type: "setAddTemplate", templateId: null });
  });
});

describe("the sheets", () => {
  it("saves a template that makes linked task rows, with placeholders by name", async () => {
    calls.templates.mockResolvedValue([]);
    calls.records.mockResolvedValue([
      { id: "projects", kind: "database", title: "Projects", properties: { table: true } },
      { id: "tasks", kind: "database", title: "Tasks", properties: { table: true } },
      { id: "saved", kind: "database", title: "A saved view", properties: {} },
    ]);
    calls.open.mockImplementation(async (id: string) => ({ schema: { columns: id === "tasks" ? tasks : projects } }));
    calls.saveTemplate.mockResolvedValue({ id: "tp", name: "Kick-off", database: "tasks", rows: [], revision: 1 });
    await act(async () => root.render(<TemplatesSheet workspaceId="w" parent="projects" onClose={() => {}} />));
    await act(async () => button("New Template").click());
    // Only table databases are offered.
    expect([...field<HTMLSelectElement>("Makes rows in").options].map((o) => o.textContent)).toEqual(["Projects", "Tasks"]);
    await act(async () => setValue(field("Template name"), "Kick-off"));
    await act(async () => setValue(field<HTMLSelectElement>("Makes rows in"), "tasks"));
    await act(async () => setValue(field<HTMLSelectElement>("Linked to the new row by"), "t_project"));
    // Relations and computed columns are not cells a template fills.
    expect(field("Row 1 Project")).toBeNull();
    expect(field("Row 1 Created")).toBeNull();
    await act(async () => setValue(field("Row 1 Task"), "Book {{parent.Venue}}"));
    await act(async () => setValue(field("Row 1 Due"), "{{today+7}}"));
    await act(async () => button("Add Row").click());
    await act(async () => setValue(field("Row 2 Task"), "Write up {{parent.title}}"));
    await act(async () => host.querySelector("form")!.requestSubmit());
    expect(calls.saveTemplate).toHaveBeenCalledWith({
      name: "Kick-off", database: "tasks", relation: "t_project",
      rows: [{ cells: { t_title: "Book {{parent.p_venue}}", t_due: "{{today+7}}" } }, { cells: { t_title: "Write up {{parent.title}}" } }],
    }, undefined);
  });

  it("sets the template each new row makes, in one apply", async () => {
    calls.records.mockResolvedValue([{ id: "tasks", kind: "database", title: "Tasks", properties: { table: true } }]);
    calls.templates.mockResolvedValue([{ id: "tp", name: "Kick-off", database: "tasks", relation: "t_project", rows: [{ cells: {} }, { cells: {} }], revision: 1 }]);
    const apply = vi.fn(async (_ops: unknown[]) => undefined);
    await act(async () => root.render(<AddTemplateSheet workspaceId="w" databaseId="projects" databaseTitle="Projects" current={null} onApply={apply} onClose={() => {}} />));
    await act(async () => setValue(field<HTMLSelectElement>("Make"), "tp"));
    expect(host.textContent).toContain("2 rows in Tasks, linked to the new row.");
    await act(async () => host.querySelector("form")!.requestSubmit());
    expect(apply).toHaveBeenCalledWith([{ type: "setAddTemplate", templateId: "tp" }]);
  });
});

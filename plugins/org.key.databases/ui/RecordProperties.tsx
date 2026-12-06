import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { Button, Input, Select } from "@key/design-system";
import { useEffect, useId, useState } from "react";
import { formulaEvaluator, useFormulaPreview, type FormulaEval } from "../../../apps/key-office/apps/key/src/renderer/formula";
import PropertyEditor, { type PropertyDraft } from "../../../apps/key-office/apps/key/src/renderer/PropertyEditor";
import "./record-properties.css";
import { couldNot } from "../../../apps/key-office/apps/key/src/shared/plain-error";

type Definition = {
  name: string;
  type?: string;
  options?: string[];
  formula?: string;
};
type Props = {
  value: Record<string, unknown>;
  onChange: (value: Record<string, unknown>) => void;
  onRename?: (
    name: string,
    newName: string,
  ) => Promise<{ attribute?: Omit<Definition, "name"> | null }>;
  workspaceId?: string;
  disabled?: boolean;
  invoke: <T>(
    command: string,
    args?: Record<string, unknown>,
    workspaceId?: string,
  ) => Promise<T>;
};
const reserved = new Set([
  "view",
  "path",
  "editor",
  "sourceType",
  "contentMode",
  "contentHash",
  "pdfHash",
  // The page header (icon, cover), edited above the title.
  "appearance",
]);
const own = (value: object, name: string) =>
  Object.prototype.hasOwnProperty.call(value, name);

/** Item values remain part of the parent's revision-checked save, including calculated values. */
export function RecordProperties({
  value,
  onChange,
  onRename,
  workspaceId,
  disabled,
  invoke,
}: Props) {
  const instanceId = useId();
  const [definitions, setDefinitions] = useState<Definition[]>([]);
  const [editor, setEditor] = useState<{
    draft: PropertyDraft;
    editing: boolean;
  } | null>(null);
  const [savingDefinition, setSavingDefinition] = useState(false);
  const [error, setError] = useState("");
  const evaluate = formulaEvaluator(invoke as Parameters<typeof formulaEvaluator>[0], workspaceId, { properties: value });

  useEffect(() => {
    let active = true;
    if (!workspaceId) return;
    const load = () => {
      void libraryAction("library.property.list", { workspaceId })
        .then((rows) => {
          if (active) setDefinitions(rows);
        })
        .catch((reason) => {
          if (active)
            setError(couldNot("load this workspace’s properties", reason));
        });
    };
    load();
    const unsubscribe = (
      window as unknown as {
        key?: {
          on?: (
            event: string,
            callback: (payload: { workspaceId?: string }) => void,
          ) => () => void;
        };
      }
    ).key?.on?.("property-definitions-changed", (payload) => {
      if (payload?.workspaceId === workspaceId) load();
    });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [invoke, workspaceId]);
  const names = [
    ...new Set([...Object.keys(value), ...definitions.map((d) => d.name)]),
  ].filter((n) => !reserved.has(n));
  const update = (key: string, next: unknown) => {
    onChange({ ...value, [key]: next });
  };
  const remove = (key: string) => {
    const next = { ...value };
    delete next[key];
    onChange(next);
  };
  const edit = (key?: string) => {
    const definition = definitions.find((d) => d.name === key);
    const raw = key ? value[key] : undefined;
    setError("");
    setEditor({
      editing: !!key,
      draft: {
        name: key || "",
        type:
          definition?.type ||
          (typeof raw === "number"
            ? "number"
            : typeof raw === "boolean"
              ? "boolean"
              : "text"),
        value: raw == null ? "" : String(raw),
        options: definition?.options || [],
        formula: definition?.formula || "",
        applyValues: false,
      },
    });
  };
  const saveDefinition = async (draft: PropertyDraft) => {
    const key = draft.name.trim();
    if (
      !workspaceId ||
      !key ||
      key.length > 128 ||
      reserved.has(key) ||
      ["__proto__", "constructor", "prototype"].includes(key)
    ) {
      setError(
        "Choose a property name of 1–128 characters, excluding reserved names.",
      );
      return;
    }
    if (
      !editor?.editing &&
      (own(value, key) || definitions.some((d) => d.name === key))
    ) {
      setError("That property already exists. Edit it below.");
      return;
    }
    if (!own(value, key) && Object.keys(value).length >= 64) {
      setError("This editor supports up to 64 properties per item.");
      return;
    }
    const originalName = editor?.editing ? editor.draft.name : key;
    const renaming = originalName !== key;
    if (renaming && draft.applyValues) {
      setError(
        "Save value changes first, then rename the property separately.",
      );
      return;
    }
    if (
      renaming &&
      draft.type === "formula" &&
      draft.formula !== editor?.draft.formula
    ) {
      setError(
        "Save formula changes first, then rename so references can be updated safely.",
      );
      return;
    }
    setSavingDefinition(true);
    setError("");
    try {
      let next: unknown = draft.value;
      const options = [
        ...new Set(draft.options.map((v) => v.trim()).filter(Boolean)),
      ];
      if (draft.applyValues) {
        if (draft.type === "number") {
          if (!draft.value.trim() || !Number.isFinite(Number(draft.value)))
            throw Error("Enter a finite number.");
          next = Number(draft.value);
        }
        if (draft.type === "boolean") next = draft.value === "true";
        if (draft.type === "select" && !options.includes(draft.value))
          throw Error("Choose one of the select options.");
        if (draft.type === "formula") {
          const result = await evaluate(draft.formula);
          if (result.error) throw Error(result.error);
          next = result.value;
        }
      }
      let renamedFormula = draft.formula;
      if (renaming) {
        if (!onRename)
          throw Error(
            "This editor cannot rename properties yet. Reopen the item and try again.",
          );
        const result = await onRename(originalName, key);
        if (
          draft.type === "formula" &&
          typeof result.attribute?.formula === "string"
        )
          renamedFormula = result.attribute.formula;
      }
      const latestDefinitions = await libraryAction("library.property.list", { workspaceId });
      const { name: _existingName, ...existingConfig } = latestDefinitions.find(
        (d) => d.name === key,
      ) ?? { name: key };
      const config = {
        ...existingConfig,
        type: draft.type,
        ...(draft.type === "select" ? { options } : {}),
        ...(draft.type === "formula" ? { formula: renamedFormula } : {}),
      };
      await libraryAction("library.property.save", { name: key, config, workspaceId });
      setDefinitions((old) => [
        ...old.filter((d) => d.name !== key && d.name !== originalName),
        { name: key, ...config },
      ]);
      if (draft.applyValues) update(key, next);
      setEditor(null);
    } catch (reason) {
      setError(String(reason));
    } finally {
      setSavingDefinition(false);
    }
  };
  return (
    <section className="key-record-properties" aria-label="Item properties">
      <header>
        <div>
          <h3>Properties</h3>
          <p>
            Values are saved with this item. Property definitions are shared
            across the workspace and saved immediately.
          </p>
        </div>
        <Button type="button" disabled={disabled} onClick={() => edit()}>
          <Icon name="plus" size={12} aria-hidden /> Add property
        </Button>
      </header>
      {error && <p role="alert">{error}</p>}
      {!names.length && (
        <p className="key-record-property-empty">
          Add details such as status, priority, or a reference number.
        </p>
      )}
      {names.map((key) => {
        const definition = definitions.find((d) => d.name === key);
        const raw = value[key];
        const kind =
          definition?.type ||
          (typeof raw === "number"
            ? "number"
            : typeof raw === "boolean"
              ? "boolean"
              : raw !== null && typeof raw === "object"
                ? "structured"
                : "text");
        return (
          <div className="key-record-property-row" key={key}>
            <label htmlFor={`${instanceId}-property-${key}`} title={key}>
              <Button
                type="button"
                className="key-record-property-name"
                disabled={disabled}
                onClick={() => edit(key)}
              >
                {key}
              </Button>
              <small>{kind === "boolean" ? "Checkbox" : kind}</small>
            </label>
            <div className="key-record-property-value">
              {kind === "formula" ? (
                <RecordFormula
                  formula={definition?.formula || ""}
                  evaluate={evaluate}
                  inputs={value}
                  disabled={disabled}
                  onUse={(result) => update(key, result)}
                />
              ) : kind === "boolean" ? (
                <Input
                  id={`${instanceId}-property-${key}`}
                  aria-label={key}
                  type="checkbox"
                  checked={raw === true}
                  disabled={disabled}
                  onChange={(e) => update(key, e.target.checked)}
                />
              ) : kind === "select" ? (
                <Select
                  id={`${instanceId}-property-${key}`}
                  value={typeof raw === "string" ? raw : ""}
                  disabled={disabled}
                  onChange={(e) => update(key, e.target.value || null)}
                >
                  <option value="">Empty</option>
                  {typeof raw === "string" &&
                    raw &&
                    !definition?.options?.includes(raw) && (
                      <option value={raw}>{raw} (existing)</option>
                    )}
                  {definition?.options?.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </Select>
              ) : kind === "number" ? (
                <Input
                  id={`${instanceId}-property-${key}`}
                  type="number"
                  step="any"
                  value={typeof raw === "number" ? raw : ""}
                  disabled={disabled}
                  onChange={(e) => {
                    if (!e.target.value) {
                      update(key, null);
                      return;
                    }
                    const number = Number(e.target.value);
                    if (Number.isFinite(number)) update(key, number);
                  }}
                />
              ) : kind === "structured" ? (
                <details>
                  <summary>Structured value · preserved</summary>
                  <pre>{JSON.stringify(raw, null, 2)}</pre>
                  <small>
                    Nested objects and arrays are retained. Relation and rollup
                    editors are not available yet.
                  </small>
                </details>
              ) : (
                <Input
                  id={`${instanceId}-property-${key}`}
                  type="text"
                  maxLength={4096}
                  value={
                    typeof raw === "string"
                      ? raw
                      : raw == null
                        ? ""
                        : String(raw)
                  }
                  placeholder="Empty"
                  disabled={disabled}
                  onChange={(e) => update(key, e.target.value)}
                />
              )}
            </div>
            <Button
              className="key-record-property-clear"
              type="button"
              title={`Clear ${key} on this item`}
              aria-label={`Clear ${key} on this item`}
              disabled={disabled || !own(value, key)}
              onClick={() => remove(key)}
            >
              <Icon name="close" size={11} aria-hidden />
            </Button>
          </div>
        );
      })}
      {editor && (
        <PropertyEditor
          initial={editor.draft}
          editing={editor.editing}
          busy={savingDefinition}
          error={error}
          targetCount={1}
          properties={value}
          evaluate={evaluate}
          previewTitle="This item"
          allowAgent={false}
          targetLabel="item"
          onClose={() => {
            setEditor(null);
            setError("");
          }}
          onSave={(draft) => {
            void saveDefinition(draft);
          }}
        />
      )}
    </section>
  );
}

/** A formula property's current result (worked out by the host) and "Use result". */
function RecordFormula({ formula, evaluate, inputs, disabled, onUse }: { formula: string; evaluate: FormulaEval; inputs: unknown; disabled?: boolean; onUse: (value: unknown) => void }) {
  const result = useFormulaPreview(evaluate, formula, inputs);
  return (
    <div className="key-record-formula">
      <code>{formula}</code>
      <output>{result?.error || (result ? result.text || "Empty" : "…")}</output>
      <Button type="button" disabled={disabled || !result || !!result.error} onClick={() => onUse(result?.value)}>
        Use result
      </Button>
      <small>Recalculate after changing inputs. The result is saved with this item.</small>
    </div>
  );
}

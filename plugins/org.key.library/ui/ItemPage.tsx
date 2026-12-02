// The page frame lives in the shell (item-page-frame.tsx); this module adds the properties
// block of a page item that is not a source (a note), built from the source fields.
import { useState } from "react";
import type { Creator } from "../../org.key.citations/ui/citation";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import type { PropertyDefinition } from "../../../apps/key-office/apps/key/src/renderer/PropertySheets";
import { Creators, DEFAULT_FIELDS, FIELDS, FieldRow, MORE_FIELDS, TypedProperties, type FieldSpec } from "./SourceInspector";
import { Popover } from "../../../apps/key-office/apps/key/src/renderer/item-page-frame";
export { ItemPage, titleSize, type AppearancePatch, type ItemKind, type PageMedia } from "../../../apps/key-office/apps/key/src/renderer/item-page-frame";

/** Every standard field once, under the label it has on most sources. */
export const ALL_FIELDS: FieldSpec[] = (() => {
  const seen = new Map<string, FieldSpec>();
  for (const spec of [...DEFAULT_FIELDS, ...Object.values(FIELDS).flat(), ...MORE_FIELDS]) if (!seen.has(spec[0])) seen.set(spec[0], spec);
  return [...seen.values()];
})();

/**
 * The property block of a page item that is not a source (a note): Author first, then the
 * standard fields and properties it has. "Add a property" offers any standard field, any
 * workspace property, or a new one. Emptied rows stay until removed.
 */
export function ItemProperties({
  id,
  fields,
  properties,
  definitions,
  onFields,
  onProperties,
  onEditDefinition,
  onNewProperty,
}: {
  id: string;
  fields: Record<string, unknown>;
  properties: Record<string, unknown>;
  definitions: PropertyDefinition[];
  /** Patches; null removes a key. */
  onFields: (patch: Record<string, unknown>) => void;
  onProperties: (patch: Record<string, unknown>) => void;
  onEditDefinition: (definition: PropertyDefinition) => void;
  onNewProperty: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const shownFields = ALL_FIELDS.filter(([key]) => key in fields);
  const shownDefinitions = definitions.filter((d) => d.name in properties);
  const freeForm = Object.fromEntries(Object.entries(properties).filter(([key]) => !definitions.some((d) => d.name === key)));
  const addableFields = ALL_FIELDS.filter(([key]) => !(key in fields));
  const addableDefinitions = definitions.filter((d) => !(d.name in properties));
  const creators = Array.isArray(fields.creators) ? (fields.creators as Creator[]) : [];
  return (
    <section className="kx-page-properties kx-item-properties" aria-label="Properties">
      <div className="kx-field-row kx-page-chips kx-page-author">
        <span>Author</span>
        <Creators creators={creators} onCommit={(next) => onFields({ creators: next })} />
      </div>
      {shownFields.map(([key, label, kind]) => (
        <div className="kx-page-field" key={key}>
          <FieldRow
            label={label}
            kind={kind}
            value={fields[key] as string | number | undefined}
            onCommit={(value) => onFields({ [key]: kind === "number" ? (value === "" ? "" : Number(value)) : value })}
          />
          <button className="kx-row-remove" title={`Remove “${label}”`} aria-label={`Remove ${label}`} onClick={() => onFields({ [key]: null })}>
            <Icon name="close" size={10} />
          </button>
        </div>
      ))}
      <TypedProperties
        source={{ id, properties: { ...freeForm, ...Object.fromEntries(shownDefinitions.map((d) => [d.name, properties[d.name]])) } }}
        definitions={shownDefinitions}
        onCommit={onProperties}
        onEdit={onEditDefinition}
        formula={() => ""}
      />
      <div className="kx-page-properties-foot">
        <div className="kx-menu">
          <button aria-haspopup="menu" aria-expanded={adding} onClick={() => setAdding(!adding)}>
            <Icon name="plus" size={11} /> Add a property
          </button>
          {adding && (
            <Popover onClose={() => setAdding(false)} className="kx-add-property">
              {addableDefinitions.length > 0 && <h4>Properties</h4>}
              {addableDefinitions.map((d) => (
                <button
                  key={d.name}
                  role="menuitem"
                  onClick={() => {
                    onProperties({ [d.name]: d.type === "boolean" ? false : "" });
                    setAdding(false);
                  }}
                >
                  {d.name}
                </button>
              ))}
              <h4>Fields</h4>
              {addableFields.map(([key, label]) => (
                <button
                  key={key}
                  role="menuitem"
                  onClick={() => {
                    onFields({ [key]: "" });
                    setAdding(false);
                  }}
                >
                  {label}
                </button>
              ))}
              <button
                role="menuitem"
                className="kx-add-property-new"
                onClick={() => {
                  setAdding(false);
                  onNewProperty();
                }}
              >
                <Icon name="plus" size={11} /> New property…
              </button>
            </Popover>
          )}
        </div>
      </div>
    </section>
  );
}


// The Add sheet's right side once a reference manager is chosen: what Key can do with that
// app, and the way in. The tiles are contributions (contributions/add-managers.tsx): Zotero,
// EndNote and the .bib link come from their plugins and leave with them; Mendeley and the others,
// which only export a file to drop here, are the library's own, here.
import { useEffect, useRef, type ReactNode } from "react";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { ChooseExported, Note, Steps, contributeAddManager, type AddManager, type AddManagerPanel, type PanelProps } from "../../../apps/key-office/apps/key/src/renderer/contributions/add-managers";

function MendeleyPanel({ onImportFile }: PanelProps) {
  return (
    <>
      <p>Mendeley has no library file Key can read, so the way across is an export.</p>
      <Steps>
        <li>In Mendeley Reference Manager, open All References and select the references you want.</li>
        <li>
          Choose <b>Export</b> in the bar that appears above the list, or <b>File › Export All</b> for the whole library.
        </li>
        <li>
          Pick <b>BibTeX</b>, <b>RIS</b> or <b>EndNote XML</b> and save the file.
        </li>
        <li>Drop the saved file here, or choose it below.</li>
      </Steps>
      <Note>Mendeley’s export holds the references, not the PDFs. Add the PDFs afterwards by dropping them here.</Note>
      <div className="kx-add-actions">
        <ChooseExported onImportFile={onImportFile} />
      </div>
    </>
  );
}

const OTHERS: { name: string; steps: ReactNode }[] = [
  {
    name: "Citavi",
    steps: (
      <>
        <b>File › Export › Export…</b>, choose the references, then <b>RIS</b> or <b>BibTeX</b> and <b>Save to text file</b>. In Citavi Web: <b>More › Export › Save as text file</b>.
      </>
    ),
  },
  {
    name: "Paperpile",
    steps: (
      <>
        <b>Settings › Data and files › Export data</b>, or the three-dot menu in the sidebar and <b>Export</b>. Pick <b>BibTeX</b> or <b>RIS</b>.
      </>
    ),
  },
  {
    name: "Papers (ReadCube)",
    steps: (
      <>
        Select the references, right-click and export them as <b>BibTeX</b> (.bib) or <b>RIS</b> (.ris).
      </>
    ),
  },
  {
    name: "RefWorks",
    steps: (
      <>
        <b>Share › Export references</b>, then <b>RIS Format</b> or <b>BibTeX</b>.
      </>
    ),
  },
  {
    name: "EndNote Online",
    steps: (
      <>
        <b>Format › Export References</b>, choose the export style <b>RefMan (RIS) Export</b> and save. It saves a .txt file: use Choose exported file below.
      </>
    ),
  },
  {
    name: "Anything else",
    steps: <>Look for Export in the File or Share menu and pick RIS or BibTeX. EndNote XML, CSL-JSON, .enw, .nbib and CSV files work too.</>,
  },
];

function OtherPanel({ onImportFile }: PanelProps) {
  return (
    <>
      <p>Any reference manager that can export a file works. Prefer RIS or BibTeX: they carry the most across.</p>
      <dl className="kx-add-others">
        {OTHERS.map((o) => (
          <div key={o.name}>
            <dt>{o.name}</dt>
            <dd>{o.steps}</dd>
          </div>
        ))}
      </dl>
      <Note>PDFs travel separately unless the export includes their file paths. Add them afterwards by dropping them here.</Note>
      <div className="kx-add-actions">
        <ChooseExported onImportFile={onImportFile} />
      </div>
    </>
  );
}

const OWNER = "org.key.library";
contributeAddManager(OWNER, { id: "mendeley", order: 40, badge: "M", name: "Mendeley", detail: "Export, then drop the file", title: "Bring your library from Mendeley" }, { Panel: MendeleyPanel });
contributeAddManager(OWNER, { id: "other", order: 50, badge: "···", name: "Other reference managers", detail: "Citavi, Paperpile, Papers, RefWorks…", icon: "more", title: "Other reference managers" }, { Panel: OtherPanel });

/** The chosen manager's panel: a way back to the drop zone, its heading (focused when the
 *  panel opens, so a screen reader says where it is) and its body. */
export function ManagerPanel({ manager, onBack, ...props }: PanelProps & { manager: { data: AddManager; native: AddManagerPanel }; onBack: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const id = manager.data.id;
  useEffect(() => heading.current?.focus({ preventScroll: true }), [id]);
  const { Panel: Body } = manager.native;
  return (
    <section className="kx-add-panel" id="kx-add-side" data-manager={id} aria-labelledby="kx-add-panel-title">
      <header>
        <button type="button" className="kx-add-back" onClick={onBack}>
          <Icon name="chevronLeft" size={12} aria-hidden /> Files
        </button>
        <h3 id="kx-add-panel-title" ref={heading} tabIndex={-1}>
          {manager.data.title}
        </h3>
      </header>
      <div className="kx-add-panel-body">
        <Body {...props} />
      </div>
    </section>
  );
}

import {Button} from "@key/design-system";
import type {SourceCandidate} from "../../../apps/key-office/apps/key/src/renderer/source-move";
import "./citation-link.css";
export interface CitationResolution {sourceId:string|null;anchor?:string;sourceWorkspaceId:string;publicId:string;title:string;candidate:SourceCandidate;canAdd:boolean}
export function CitationOffer({resolution,busy,error,onAdd,onClose}:{resolution:CitationResolution;busy:boolean;error?:string;onAdd:()=>void;onClose:()=>void}) {
  return <div className="key-property-editor key-citation-link" role="dialog" aria-label="Add cited source" data-modal-view="citation-link">
    <header><h2>Add this source to your library?</h2><p>This citation’s source is not in this workspace. Key can add its shared reference details.</p></header>
    <div className="key-property-body"><h3>{resolution.title}</h3><p className="key-citation-identifier">{resolution.publicId === '-' ? 'No public identifier' : resolution.publicId}</p><p>Notes and attached files from the original workspace are not shared.</p>{!resolution.canAdd && <p>This link has no reference details to add. Ask the sender for a fresh link.</p>}{error && <p role="alert">{error}</p>}</div>
    <footer><Button disabled={busy} onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy || !resolution.canAdd} onClick={onAdd}>Add to library</Button></footer>
  </div>;
}

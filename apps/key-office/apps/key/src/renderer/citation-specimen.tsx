// Static fixture: the production offer component, with a mocked source-move intent.
import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {CitationOffer} from '../../../../../../plugins/org.key.citations/ui/citation-offer';
import './chrome-tokens.css';
import '@key/design-system/styles.css';
import './native.css';
import './citation-specimen.css';
document.documentElement.dataset.theme = new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light';
function Specimen() {
  const [done,setDone]=useState('');
  const resolution={sourceId:null,sourceWorkspaceId:'original-workspace',publicId:'doi:10.1001/jamacardio.2021.0185',title:'Utility of a deep-learning algorithm to guide novices to acquire echocardiograms for limited diagnostic use',candidate:{csl:{title:'A shared source'}},canAdd:true};
  return <main className="key-ui-root key-citation-specimen"><div className="key-citation-specimen-frame">{done ? <p role="status">{done}</p> : <CitationOffer resolution={resolution} busy={false} onAdd={()=>setDone('Added to library')} onClose={()=>setDone('Cancelled')}/>}</div></main>;
}
createRoot(document.getElementById('root')!).render(<Specimen/>);

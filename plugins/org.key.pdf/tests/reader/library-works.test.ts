import { describe, expect, it } from 'vitest';
import { LibraryWorks, workKey } from '../../ui/reader/pdfjs/library-works';

const work = { title: 'Advocating for sexual rights at the UN', authors: ['Saida Ali'], year: 2015 };
const settled = () => new Promise(resolve => setTimeout(resolve, 60));

describe('library works', () => {
  it('follows what the host learns after it answered (a likely match turned down, then confirmed)', async () => {
    const works = new LibraryWorks({ match: async () => ({ [workKey(work)]: { sourceId: 's1', certain: false } }), add: async () => null, open: () => {} });
    works.check(work);
    await settled();
    expect(works.state(workKey(work))).toEqual({ status: 'possible', sourceId: 's1' });
    works.settle(work, null);
    expect(works.state(workKey(work))).toEqual({ status: 'absent' });
    works.settle(work, { sourceId: 's1', certain: true });
    expect(works.state(workKey(work))).toEqual({ status: 'present', sourceId: 's1' });
  });

  it('leaves works it was never asked about, and failed adds, as they are', () => {
    const works = new LibraryWorks({ match: async () => ({}), add: async () => null, open: () => {} });
    works.settle(work, null);
    expect(works.state(workKey(work))).toEqual({ status: 'checking' });
  });
});

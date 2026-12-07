import test from 'node:test';
import assert from 'node:assert/strict';
import {
  groupPagesIntoBatches,
  reconstructPageTextFromItems,
  type PdfTextItemLike,
} from '../src/utils/pdfColumnLayout.ts';

test('reconstructPageTextFromItems reads spanning header then left column completely before right column', () => {
  const twoColItems: PdfTextItemLike[] = [
    // Top spanning title & abstract (crosses center x=300)
    { str: 'Exact Holographic Duality in AdS3', x: 70, y: 760, width: 460, height: 14, fontSize: 14 },
    { str: 'Abstract: We analyze bulk-boundary correlation functions.', x: 70, y: 735, width: 460, height: 10, fontSize: 10 },

    // Two columns side-by-side at same Y coordinates (left x: 50..275, right x: 325..550)
    { str: 'Left col line 1 introduces the action.', x: 50, y: 690, width: 220, height: 10, fontSize: 10 },
    { str: 'Right col line 1 evaluates the saddle point.', x: 325, y: 690, width: 220, height: 10, fontSize: 10 },

    { str: 'Left col line 2 derives Euler-Lagrange.', x: 50, y: 676, width: 220, height: 10, fontSize: 10 },
    { str: 'Right col line 2 matches the Ward identity.', x: 325, y: 676, width: 220, height: 10, fontSize: 10 },

    { str: 'Left col line 3 imposes gauge fixing.', x: 50, y: 662, width: 220, height: 10, fontSize: 10 },
    { str: 'Right col line 3 proves UV finiteness.', x: 325, y: 662, width: 220, height: 10, fontSize: 10 },

    { str: 'Left col line 4 integrates Faddeev-Popov.', x: 50, y: 648, width: 220, height: 10, fontSize: 10 },
    { str: 'Right col line 4 concludes Section I.', x: 325, y: 648, width: 220, height: 10, fontSize: 10 },
  ];

  const res = reconstructPageTextFromItems(twoColItems);
  assert.equal(res.isTwoColumn, true);

  const idxTitle = res.text.indexOf('Exact Holographic Duality');
  const idxLeft1 = res.text.indexOf('Left col line 1');
  const idxLeft4 = res.text.indexOf('Left col line 4');
  const idxRight1 = res.text.indexOf('Right col line 1');
  const idxRight4 = res.text.indexOf('Right col line 4');

  assert.ok(idxTitle >= 0 && idxTitle < idxLeft1);
  assert.ok(idxLeft1 < idxLeft4);
  assert.ok(idxLeft4 < idxRight1, 'Entire left column must precede start of right column');
  assert.ok(idxRight1 < idxRight4);
});

test('groupPagesIntoBatches splits long page arrays into bounded batches cleanly', () => {
  const pages = Array.from({ length: 10 }, (_, idx) => ({
    pageNumber: idx + 1,
    text: `Page ${idx + 1} ` + 'A'.repeat(2800),
  }));
  const batches = groupPagesIntoBatches(pages, 6000, 6);
  assert.equal(batches.length, 5);
  assert.equal(batches[0].pageStart, 1);
  assert.equal(batches[0].pageEnd, 2);
  assert.equal(batches[4].pageStart, 9);
  assert.equal(batches[4].pageEnd, 10);
});

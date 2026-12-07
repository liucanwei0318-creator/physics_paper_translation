import { normalizeExtractedPdfText } from './arxivParser.ts';

export interface PdfTextItemLike {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize?: number;
  hasEOL?: boolean;
}

interface MergedLineSegment {
  text: string;
  xStart: number;
  xEnd: number;
  y: number;
  height: number;
  fontSize: number;
  column: 'left' | 'right' | 'spanning';
}

function joinColumnLines(lines: MergedLineSegment[], medianStep: number): string {
  if (lines.length === 0) return '';
  const sorted = [...lines].sort((a, b) => b.y - a.y || a.xStart - b.xStart);
  const out: string[] = [sorted[0].text];
  const paraThreshold = Math.max(14, medianStep * 1.6);

  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    const dy = prev.y - curr.y;
    out.push(dy >= paraThreshold ? `\n\n${curr.text}` : `\n${curr.text}`);
  }
  return out.join('');
}

function computeMedian(values: number[], fallback: number): number {
  if (values.length === 0) return fallback;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/**
 * Reconstructs coherent reading-order text from coordinate-tagged PDF items.
 * Detects APS/IEEE/Science two-column geometry (via X gutter gaps at matching Y coordinates)
 * and reads each two-column vertical band left-column top-to-bottom before right-column top-to-bottom,
 * while keeping spanning titles, abstracts, and wide equations in place.
 */
export function reconstructPageTextFromItems(items: PdfTextItemLike[]): {
  text: string;
  isTwoColumn: boolean;
} {
  const valid = (items || []).filter(
    (it) => it && typeof it.str === 'string' && it.str.trim().length > 0
  );
  if (valid.length === 0) {
    return { text: '', isTwoColumn: false };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  const fontSizes: number[] = [];

  for (const it of valid) {
    const w = Math.max(0, Number.isFinite(it.width) ? it.width : 0);
    if (it.x < minX) minX = it.x;
    if (it.x + w > maxX) maxX = it.x + w;
    const fs = Number.isFinite(it.fontSize) && (it.fontSize || 0) > 0
      ? it.fontSize!
      : Number.isFinite(it.height) && it.height > 0
      ? it.height
      : 10;
    fontSizes.push(fs);
  }

  const pageWidth = Math.max(100, maxX - minX);
  const midX = (minX + maxX) / 2;
  const gutterHalfWidth = Math.max(4, pageWidth * 0.018);
  const medianFont = computeMedian(fontSizes, 10);

  // 1. Sort top-to-bottom (y desc in PDF space) then left-to-right (x asc)
  const byY = [...valid].sort((a, b) => b.y - a.y || a.x - b.x);
  const rowBands: PdfTextItemLike[][] = [];

  for (const item of byY) {
    const lastBand = rowBands[rowBands.length - 1];
    if (!lastBand) {
      rowBands.push([item]);
      continue;
    }
    const bandY = lastBand[0].y;
    const bandHeight = Math.max(8, lastBand[0].height || lastBand[0].fontSize || medianFont);
    const yTolerance = Math.max(2.5, bandHeight * 0.48);
    if (Math.abs(item.y - bandY) <= yTolerance) {
      lastBand.push(item);
    } else {
      rowBands.push([item]);
    }
  }

  // 2. Merge horizontally adjacent tokens only if they do NOT cross a wide column gutter gap
  const segments: MergedLineSegment[] = [];
  for (const band of rowBands) {
    band.sort((a, b) => a.x - b.x);
    let currText = band[0].str.trim();
    let currStart = band[0].x;
    let currEnd = band[0].x + Math.max(1, band[0].width || 0);
    let currY = band[0].y;
    let currHeight = Math.max(6, band[0].height || band[0].fontSize || medianFont);
    let currFont = band[0].fontSize || currHeight;

    const flushSegment = () => {
      const cleaned = currText.trim();
      if (!cleaned) return;
      const segWidth = currEnd - currStart;
      const center = (currStart + currEnd) / 2;
      const spansAcrossCenter =
        currStart < midX - gutterHalfWidth &&
        currEnd > midX + gutterHalfWidth &&
        (segWidth > pageWidth * 0.44 || currFont >= medianFont * 1.15);

      const column: MergedLineSegment['column'] = spansAcrossCenter
        ? 'spanning'
        : center < midX
        ? 'left'
        : 'right';

      segments.push({
        text: cleaned,
        xStart: currStart,
        xEnd: currEnd,
        y: currY,
        height: currHeight,
        fontSize: currFont,
        column,
      });
    };

    for (let i = 1; i < band.length; i++) {
      const next = band[i];
      const nextText = next.str.trim();
      if (!nextText) continue;

      const gap = next.x - currEnd;
      const gutterThreshold = Math.max(18, currFont * 1.9);
      const nextEnd = next.x + Math.max(1, next.width || 0);

      if (gap > gutterThreshold) {
        flushSegment();
        currText = nextText;
        currStart = next.x;
        currEnd = nextEnd;
        currY = next.y;
        currHeight = Math.max(6, next.height || next.fontSize || medianFont);
        currFont = next.fontSize || currHeight;
      } else {
        const needsSpace =
          gap > Math.max(1.2, currFont * 0.14) &&
          !/[-/(]$/.test(currText) &&
          !/^[.,;:!?)\]]/.test(nextText);
        currText += needsSpace ? ` ${nextText}` : nextText;
        currEnd = Math.max(currEnd, nextEnd);
        currHeight = Math.max(currHeight, next.height || currHeight);
      }
    }
    flushSegment();
  }

  // Estimate normal vertical line step for paragraph spacing detection
  const steps: number[] = [];
  for (let i = 1; i < segments.length; i++) {
    const dy = segments[i - 1].y - segments[i].y;
    if (dy > 4 && dy < medianFont * 3.5) {
      steps.push(dy);
    }
  }
  const medianLineStep = computeMedian(steps, medianFont * 1.25);

  const leftBodyCount = segments.filter((s) => s.column === 'left' && s.text.length >= 6).length;
  const rightBodyCount = segments.filter((s) => s.column === 'right' && s.text.length >= 6).length;
  const spanningBodyCount = segments.filter(
    (s) => s.column === 'spanning' && s.fontSize < medianFont * 1.18 && s.text.length >= 25
  ).length;

  const isTwoColumn =
    leftBodyCount >= 4 &&
    rightBodyCount >= 4 &&
    spanningBodyCount < (leftBodyCount + rightBodyCount) * 0.45;

  if (!isTwoColumn) {
    return {
      text: normalizeExtractedPdfText(joinColumnLines(segments, medianLineStep)),
      isTwoColumn: false,
    };
  }

  // Emit alternating spanning blocks and (left-column -> right-column) vertical bands top-to-bottom
  const ordered = [...segments].sort((a, b) => b.y - a.y || a.xStart - b.xStart);
  const blocks: string[] = [];
  let bandLeft: MergedLineSegment[] = [];
  let bandRight: MergedLineSegment[] = [];

  const flushBand = () => {
    if (bandLeft.length > 0) {
      blocks.push(joinColumnLines(bandLeft, medianLineStep));
      bandLeft = [];
    }
    if (bandRight.length > 0) {
      blocks.push(joinColumnLines(bandRight, medianLineStep));
      bandRight = [];
    }
  };

  for (const seg of ordered) {
    if (seg.column === 'spanning') {
      flushBand();
      blocks.push(seg.text);
    } else if (seg.column === 'left') {
      bandLeft.push(seg);
    } else {
      bandRight.push(seg);
    }
  }
  flushBand();

  return {
    text: normalizeExtractedPdfText(blocks.filter(Boolean).join('\n\n')),
    isTwoColumn: true,
  };
}

/**
 * Groups page texts into bounded multi-page batches for sequential/paired LLM formula reconstruction
 * so long two-column journal PDFs never truncate past single-output token limits.
 */
export function groupPagesIntoBatches(
  pages: Array<{ pageNumber: number; text: string }>,
  maxCharsPerBatch: number = 12_000,
  maxBatches: number = 6
): Array<{ pageStart: number; pageEnd: number; text: string }> {
  const cleanPages = (pages || []).filter((p) => p && typeof p.text === 'string' && p.text.trim());
  if (cleanPages.length === 0) return [];

  const batches: Array<{ pageStart: number; pageEnd: number; text: string }> = [];
  let curStart = cleanPages[0].pageNumber;
  let curEnd = cleanPages[0].pageNumber;
  let curParts: string[] = [];
  let curLen = 0;

  for (const p of cleanPages) {
    const pText = p.text.trim();
    if (
      curParts.length > 0 &&
      curLen + pText.length + 2 > maxCharsPerBatch &&
      batches.length < maxBatches - 1
    ) {
      batches.push({
        pageStart: curStart,
        pageEnd: curEnd,
        text: curParts.join('\n\n'),
      });
      curStart = p.pageNumber;
      curParts = [pText];
      curLen = pText.length;
    } else {
      curParts.push(pText);
      curLen += pText.length + 2;
    }
    curEnd = p.pageNumber;
  }

  if (curParts.length > 0) {
    batches.push({
      pageStart: curStart,
      pageEnd: curEnd,
      text: curParts.join('\n\n'),
    });
  }

  return batches;
}

import type { PaperFigureItem } from '../types/physics.ts';
import { sanitizeInlineFigureImageUrl } from './urlSafety.ts';

const FIGURE_MARKER_REGEX =
  /\[\[FIGURE\|num=([^|\]]*)\|src=([^|\]]*)\|url=([^|\]]*)\|cap=([^\]]*)\]\]/g;

export function utf8ToBase64(input: string): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(input, 'utf8').toString('base64');
  }
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/**
 * Encodes an extracted figure reference as a single self-contained paragraph marker
 * safe against delimiter collisions with LaTeX or Markdown.
 */
export function encodeFigureMarker(fig: {
  figureNumber: string;
  sourceKind: 'ar5iv' | 'pdf_extracted';
  imageUrl: string;
  captionEn: string;
}): string {
  const num = encodeURIComponent(fig.figureNumber || '1');
  const src = fig.sourceKind === 'pdf_extracted' ? 'pdf_extracted' : 'ar5iv';
  const url = encodeURIComponent(fig.imageUrl || '');
  const cap = encodeURIComponent((fig.captionEn || '').slice(0, 600));
  return `[[FIGURE|num=${num}|src=${src}|url=${url}|cap=${cap}]]`;
}

/**
 * Extracts validated `PaperFigureItem[]` markers from a text block and replaces each
 * marker with a compact `[Figure N: ...]` prompt hint containing zero URL/base64 bloat.
 */
export function parseFigureMarkersFromText(text: string): {
  cleanedTextForPrompt: string;
  figures: PaperFigureItem[];
} {
  if (!text || typeof text !== 'string' || !text.includes('[[FIGURE|')) {
    return { cleanedTextForPrompt: text || '', figures: [] };
  }

  const figures: PaperFigureItem[] = [];
  let idx = 0;
  const cleanedTextForPrompt = text.replace(
    FIGURE_MARKER_REGEX,
    (_m, rawNum: string, rawSrc: string, rawUrl: string, rawCap: string) => {
      idx += 1;
      let figureNumber = String(idx);
      let imageUrl = '';
      let captionEn = '';
      try {
        figureNumber = decodeURIComponent(rawNum || '') || String(idx);
        imageUrl = decodeURIComponent(rawUrl || '');
        captionEn = decodeURIComponent(rawCap || '');
      } catch {
        return '';
      }
      const safeUrl = sanitizeInlineFigureImageUrl(imageUrl);
      if (!safeUrl) {
        return captionEn ? `[Figure ${figureNumber}: ${captionEn}]` : '';
      }
      const sourceKind: 'ar5iv' | 'pdf_extracted' =
        rawSrc === 'pdf_extracted' ? 'pdf_extracted' : 'ar5iv';
      figures.push({
        id: `fig-${figureNumber.replace(/[^a-zA-Z0-9._-]/g, '') || idx}-${idx}`,
        figureNumber,
        captionEn: captionEn || `Figure ${figureNumber}`,
        imageUrl: safeUrl,
        sourceKind,
      });
      return `[Figure ${figureNumber}: ${captionEn || `Figure ${figureNumber}`}]`;
    }
  );

  return {
    cleanedTextForPrompt: cleanedTextForPrompt.replace(/\n{3,}/g, '\n\n').trim(),
    figures,
  };
}

/**
 * Scans HTML with balanced tag depth so nested subfigure `<figure>` blocks
 * inside an outer `<figure>` are transformed as a single cohesive unit.
 */
export function replaceTopLevelFigures(
  html: string,
  renderFigure: (innerHtml: string, figSeq: number) => string
): string {
  const lower = html.toLowerCase();
  let cursor = 0;
  let seq = 0;
  const out: string[] = [];

  while (cursor < html.length) {
    const startIdx = lower.indexOf('<figure', cursor);
    if (startIdx === -1) {
      out.push(html.slice(cursor));
      break;
    }
    const nextChar = lower[startIdx + 7];
    if (nextChar && !/[\s>]/.test(nextChar)) {
      out.push(html.slice(cursor, startIdx + 7));
      cursor = startIdx + 7;
      continue;
    }
    out.push(html.slice(cursor, startIdx));

    let depth = 0;
    let scan = startIdx;
    let endIdx = -1;
    while (scan < html.length) {
      const nextOpen = lower.indexOf('<figure', scan);
      const nextClose = lower.indexOf('</figure>', scan);
      if (nextClose === -1) break;
      if (nextOpen !== -1 && nextOpen < nextClose) {
        const nc = lower[nextOpen + 7];
        if (!nc || /[\s>]/.test(nc)) {
          depth += 1;
        }
        scan = nextOpen + 7;
      } else {
        depth -= 1;
        scan = nextClose + 9;
        if (depth <= 0) {
          endIdx = scan;
          break;
        }
      }
    }

    if (endIdx === -1) {
      out.push(html.slice(startIdx));
      break;
    }

    seq += 1;
    out.push(renderFigure(html.slice(startIdx, endIdx), seq));
    cursor = endIdx;
  }

  return out.join('');
}

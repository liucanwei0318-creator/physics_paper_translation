import type { PaperFigureItem } from '../types/physics.ts';
import {
  sanitizeInlineFigureImageUrl,
  sanitizeSvgForDataUri,
  validateAllowedArxivAssetUrl,
} from './urlSafety.ts';

export interface ArxivRelatedPaper {
  arxivId: string;
  title: string;
  authors: string[];
  publishedDate: string;
  primaryCategory: string;
  abstractSummary: string;
  absUrl: string;
  pdfUrl: string;
}

/**
 * Extracts normalized bare arXiv identifier (e.g. "2405.12345" or "hep-th/0603001")
 * stripping version suffix vN and URL/prefix noise for reliable deduplication.
 */
export function normalizeArxivIdentifier(raw: string | undefined | null): string {
  if (!raw) return '';
  const match = raw.match(/(\d{4}\.\d{4,5}|[a-z-]+\/\d{7})(?:v\d+)?/i);
  return match ? match[1].toLowerCase() : '';
}

/**
 * Extracts a clean DOI identifier (e.g. "10.1002/cplx.20171" or "10.1103/PhysRevLett.104.170602")
 * from a user query, URL, or citation string.
 */
export function extractDoiFromQuery(raw: string | undefined | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const match = trimmed.match(/(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)/i);
  if (!match) return null;
  return match[1].replace(/[.,;)\]]+$/, '');
}

const PRESERVED_COMPOUND_PREFIXES = new Set([
  'non',
  'self',
  'quasi',
  'semi',
  'multi',
  'inter',
  'intra',
  'sub',
  'super',
  'anti',
  'co',
  're',
  'pre',
  'post',
  'over',
  'under',
  'one',
  'two',
  'three',
  'four',
  'five',
  'many',
  'few',
  'single',
  'double',
  'first',
  'second',
  'third',
  'high',
  'low',
  'long',
  'short',
  'time',
  'space',
  'free',
  'steady',
  'cross',
  'zero',
  'finite',
  'infinite',
  'well',
  'ill',
  'half',
  'full',
  'all',
]);

/**
 * Repairs legacy two-column PDF text extraction artifacts common in APS (PhysRevLett/PhysRevE)
 * and Wiley/Elsevier PostScript Type-1 fonts:
 * 1. Rejoins words split across lines with a hyphen (e.g. "intro-\nduced" -> "introduced") while
 *    preserving genuine hyphenated compounds (e.g. "non-\nequilibrium" -> "non-equilibrium").
 * 2. Restores APS MathPi/Symbol glyph substitutions:
 *    - "¼" used as "=" in equations (e.g. "f(x) ¼ −∇U" -> "f(x) = −∇U")
 *    - "þ" used as "+" in equations (e.g. "x þ y" -> "x + y")
 *    - "ð...Þ" used as "(...)" in equations/citations (e.g. "fðxÞ" -> "f(x)", "Eq. ð1Þ" -> "Eq. (1)")
 * 3. Expands Latin typographic ligatures (ﬁ, ﬂ, ﬀ, ﬃ, ﬄ).
 */
export function normalizeExtractedPdfText(raw: string): string {
  if (!raw || typeof raw !== 'string') return '';

  let text = raw
    .replace(/\uFB00/g, 'ff')
    .replace(/\uFB01/g, 'fi')
    .replace(/\uFB02/g, 'fl')
    .replace(/\uFB03/g, 'ffi')
    .replace(/\uFB04/g, 'ffl')
    .replace(/\u00AD/g, '');

  // Restore APS PostScript math parenthesis glyphs ð ... Þ -> ( ... )
  text = text.replace(/ð([^ðÞ\n]{1,80})Þ/g, '($1)');

  // Restore APS PostScript "=" encoded as "¼" in mathematical expressions
  text = text
    .replace(/(\S)\s+¼\s+(?!of\b|wave\b|plate\b)(\S)/gi, '$1 = $2')
    .replace(/([A-Za-z)\]}∇∂α-ωΑ-Ω])\s*¼\s*([−\-+A-Za-z0-9(\[{∇∂α-ωΑ-Ω\\])/g, '$1 = $2');

  // Restore APS PostScript "+" encoded as "þ" when surrounded by spaces or math tokens
  text = text.replace(/([A-Za-z0-9)\]}∇∂α-ωΑ-Ω'_*])\s+þ\s+([−\-+A-Za-z0-9(\[{∇∂α-ωΑ-Ω\\])/g, '$1 + $2');

  // Rejoin line-break hyphenated words (e.g., "intro-\nduced" -> "introduced", "non-\nequilibrium" -> "non-equilibrium")
  text = text.replace(/([A-Za-z]{2,})-\s*\n\s*([a-z]{2,})/g, (_match, left: string, right: string) => {
    if (PRESERVED_COMPOUND_PREFIXES.has(left.toLowerCase()) || /^[A-Z]/.test(left) && left.length <= 4) {
      return `${left}-${right}`;
    }
    return `${left}${right}`;
  });

  // Also rejoin inline column-wrap hyphenation when a common word stem is split with "- " mid-line
  text = text.replace(
    /\b(intro|poten|mea|stochas|fluctu|equi|general|thermo|tempera|partic|experi|differ|distri|approx|calcula|simula|observ|contrib|propor|veloci|positi|dimen|relat|configu|depend|magni|func|sec|equa)-\s+(duced|tial|tials|surement|surements|tic|ation|ations|librium|ized|dynamic|dynamics|ture|cles|mental|ential|bution|imately|tion|tions|lations|tional|ties|sional|uration|ent|tude)/gi,
    '$1$2'
  );

  return text;
}

/**
 * Parses arXiv Atom API XML response into structured paper records with
 * category, publication month, authors, abstract, abs URL, and PDF URL.
 */
export function parseArxivAtomXml(
  xml: string,
  options: { excludeArxivId?: string; limit?: number } = {}
): ArxivRelatedPaper[] {
  if (!xml || typeof xml !== 'string') return [];

  const excludeNorm = normalizeArxivIdentifier(options.excludeArxivId);
  const limit = options.limit ?? 6;
  const entries = xml.split('<entry>').slice(1);
  const results: ArxivRelatedPaper[] = [];

  for (const entry of entries) {
    const titleMatch = entry.match(/<title>([\s\S]*?)<\/title>/);
    const idMatch = entry.match(/<id>([\s\S]*?)<\/id>/);
    if (!titleMatch || !idMatch) continue;

    const rawIdUrl = idMatch[1].trim().replace('http://', 'https://');
    const idExtract = rawIdUrl.match(/abs\/(.+)$/i);
    const arxivId = idExtract ? idExtract[1].trim() : rawIdUrl;

    if (excludeNorm && normalizeArxivIdentifier(arxivId) === excludeNorm) {
      continue;
    }

    const cleanTitle = titleMatch[1].replace(/\s+/g, ' ').trim();
    const summaryMatch = entry.match(/<summary>([\s\S]*?)<\/summary>/);
    const cleanSummary = summaryMatch ? summaryMatch[1].replace(/\s+/g, ' ').trim() : '';

    const publishedMatch = entry.match(/<published>([\s\S]*?)<\/published>/);
    const publishedDate = publishedMatch ? publishedMatch[1].trim().slice(0, 7) : '';

    const primaryCatMatch =
      entry.match(/<arxiv:primary_category[^>]*term="([^"]+)"/i) ||
      entry.match(/<category[^>]*term="([^"]+)"/i);
    const primaryCategory = primaryCatMatch ? primaryCatMatch[1].trim() : 'physics';

    const authors = [...entry.matchAll(/<name>([\s\S]*?)<\/name>/g)]
      .map((m) => m[1].trim())
      .filter(Boolean);

    const absUrl = rawIdUrl.includes('/abs/')
      ? rawIdUrl
      : `https://arxiv.org/abs/${arxivId}`;
    const pdfUrl = absUrl.replace('/abs/', '/pdf/');

    results.push({
      arxivId,
      title: cleanTitle,
      authors,
      publishedDate,
      primaryCategory,
      abstractSummary: cleanSummary,
      absUrl,
      pdfUrl,
    });

    if (results.length >= limit) break;
  }

  return results;
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&nbsp;/g, ' ');
}

export interface ExtractedArxivHtmlMetadata {
  title: string;
  authors: string[];
  abstractText: string;
  publishedDate: string;
}

/**
 * Extracts paper title, authors, abstract, and publication date from ar5iv LaTeXML HTML
 * or arxiv.org/abs HTML pages as a reliable fallback when export.arxiv.org API is rate-limited.
 */
export function extractMetadataFromArxivHtml(html: string): ExtractedArxivHtmlMetadata {
  if (!html || typeof html !== 'string') {
    return { title: '', authors: [], abstractText: '', publishedDate: '' };
  }

  const getMetaContents = (name: string): string[] => {
    const regex = new RegExp(
      `<meta[^>]+(?:name|property)=["']${name}["'][^>]+content=["']([^"']+)["'][^>]*>|<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["']${name}["'][^>]*>`,
      'gi'
    );
    return [...html.matchAll(regex)]
      .map((m) => decodeHtmlEntities((m[1] || m[2] || '').trim()))
      .filter(Boolean);
  };

  const inlineMathToLatex = (fragment: string): string =>
    fragment.replace(
      /<math[^>]*alttext="([^"]+)"[^>]*>[\s\S]*?<\/math>/gi,
      (_m, alt: string) => {
        const decoded = decodeHtmlEntities(alt).trim();
        return decoded ? `$${decoded}$` : '';
      }
    );

  const stripTagsClean = (fragment: string): string =>
    decodeHtmlEntities(
      inlineMathToLatex(fragment)
        .replace(/<(?:sup|span)[^>]*class="[^"]*ltx_(?:note|role_footnote|tag)[^"]*"[^>]*>[\s\S]*?<\/(?:sup|span)>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
    )
      .replace(/\s+/g, ' ')
      .trim();

  // 1. Title
  let title = getMetaContents('citation_title')[0] || '';
  if (!title) {
    const h1Match =
      html.match(/<h1[^>]*class="[^"]*ltx_title_document[^"]*"[^>]*>([\s\S]*?)<\/h1>/i) ||
      html.match(/<h1[^>]*class="[^"]*title[^"]*"[^>]*>([\s\S]*?)<\/h1>/i);
    if (h1Match) {
      title = stripTagsClean(h1Match[1]).replace(/^Title:\s*/i, '').trim();
    }
  }
  if (!title) {
    const docTitleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (docTitleMatch) {
      const rawDocTitle = stripTagsClean(docTitleMatch[1])
        .replace(/^\[[^\]]+\]\s*/, '')
        .replace(/\s*\|\s*ar5iv.*$/i, '')
        .trim();
      if (rawDocTitle && !/^ar5iv/i.test(rawDocTitle)) {
        title = rawDocTitle;
      }
    }
  }

  // 2. Authors
  let authors = getMetaContents('citation_author').map((a) =>
    // Normalize "Last, First" from arxiv citation_author meta into "First Last"
    a.includes(',')
      ? a
          .split(',')
          .map((s) => s.trim())
          .reverse()
          .filter(Boolean)
          .join(' ')
      : a
  );
  if (authors.length === 0) {
    const personMatches = [
      ...html.matchAll(/<span[^>]*class="[^"]*ltx_personname[^"]*"[^>]*>([\s\S]*?)<\/span>/gi),
    ];
    for (const pm of personMatches) {
      const cleanedPerson = stripTagsClean(
        pm[1].replace(/<br\s*\/?>[\s\S]*$/i, ' ')
      )
        .replace(/\b[\w.+-]+@[\w.-]+\.\w+\b/g, '')
        .replace(/\s+and\s+/gi, ', ');
      for (const part of cleanedPerson.split(/,|;/)) {
        const trimmed = part.replace(/[0-9*†‡§¶]+$/g, '').trim();
        if (trimmed.length >= 2 && trimmed.length <= 80 && !/university|institute|department|laboratory|google|research/i.test(trimmed)) {
          authors.push(trimmed);
        }
      }
    }
  }
  authors = Array.from(new Set(authors));

  // 3. Abstract
  let abstractText = getMetaContents('citation_abstract')[0] || '';
  if (!abstractText) {
    const absBlockMatch =
      html.match(/<div[^>]*class="[^"]*ltx_abstract[^"]*"[^>]*>([\s\S]*?)<\/div>/i) ||
      html.match(/<blockquote[^>]*class="[^"]*abstract[^"]*"[^>]*>([\s\S]*?)<\/blockquote>/i);
    if (absBlockMatch) {
      abstractText = stripTagsClean(
        absBlockMatch[1].replace(/<h6[^>]*>[\s\S]*?<\/h6>/gi, ' ')
      )
        .replace(/^Abstract[:.\s]*/i, '')
        .trim();
    }
  }

  // 4. Published Date
  const rawDate =
    getMetaContents('citation_date')[0] ||
    getMetaContents('citation_online_date')[0] ||
    '';
  const yearMonthMatch = rawDate.match(/(\d{4})(?:[/-](\d{2}))?/);
  const publishedDate = yearMonthMatch
    ? yearMonthMatch[2]
      ? `${yearMonthMatch[1]}-${yearMonthMatch[2]}`
      : yearMonthMatch[1]
    : '';

  return {
    title,
    authors,
    abstractText,
    publishedDate,
  };
}

const FIGURE_MARKER_REGEX =
  /\[\[FIGURE\|num=([^|\]]*)\|src=([^|\]]*)\|url=([^|\]]*)\|cap=([^\]]*)\]\]/g;

function utf8ToBase64(input: string): string {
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

function replaceTopLevelFigures(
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

/**
 * Extracts structured academic text from ar5iv HTML while:
 * 1. Converting <table class="ltx_equation / ltx_eqn_table"> into standalone $$...$$ display math blocks
 * 2. Converting <figure> blocks (<img> or inline <svg>) into safe [[FIGURE|...]] paragraph markers
 * 3. Converting inline <math alttext="..."> into $...$ inline math
 * 4. Preserving section headings (h2/h3.ltx_title) with explicit "## " Markdown markers (excluding h1 document title)
 * 5. Stripping bibliography, acknowledgments, and duplicate abstract blocks
 */
export function extractStructuredTextFromAr5ivHtml(
  html: string,
  fallbackAbstract: string = '',
  ar5ivBaseUrl: string = 'https://ar5iv.labs.arxiv.org/'
): string {
  if (!html || typeof html !== 'string') return '';

  // 1. Remove non-body noise, document h1 title, bibliography, and acknowledgments sections
  let cleaned = html
    .replace(/<(?:script|style|nav|header|footer)[^>]*>[\s\S]*?<\/(?:script|style|nav|header|footer)>/gi, ' ')
    .replace(/<h1[^>]*class="[^"]*ltx_title_document[^"]*"[^>]*>[\s\S]*?<\/h1>/gi, ' ')
    .replace(/<div[^>]*class="[^"]*ltx_authors[^"]*"[^>]*>[\s\S]*?<\/div>/gi, ' ')
    .replace(/<section[^>]*class="[^"]*ltx_(?:bibliography|acknowledgements?)[^"]*"[^>]*>[\s\S]*?<\/section>/gi, ' ')
    .replace(/<div[^>]*class="[^"]*ltx_(?:bibliography|acknowledgement|dates)[^"]*"[^>]*>[\s\S]*?<\/div>/gi, ' ');

  const convertInlineMath = (frag: string): string =>
    frag.replace(/<math[^>]*alttext="([^"]+)"[^>]*>[\s\S]*?<\/math>/gi, (_m, alt: string) => {
      const decoded = decodeHtmlEntities(alt).trim();
      return decoded ? ` $${decoded}$ ` : ' ';
    });

  // 2. Capture top-level <figure> blocks (up to 16 per paper) before stripping HTML tags
  let extractedFiguresCount = 0;
  cleaned = replaceTopLevelFigures(cleaned, (figHtml, seq) => {
    if (extractedFiguresCount >= 16) return ' ';

    const captionMatches = [...figHtml.matchAll(/<figcaption[^>]*>([\s\S]*?)<\/figcaption>/gi)];
    const rawCaptionHtml = captionMatches.map((m) => m[1]).join(' ');
    const captionText = decodeHtmlEntities(
      convertInlineMath(rawCaptionHtml).replace(/<[^>]+>/g, ' ')
    )
      .replace(/\s+/g, ' ')
      .trim();

    const figNumMatch = captionText.match(/(?:Figure|Fig\.?)\s*([0-9]+(?:\.[0-9]+)?[A-Za-z]?)/i);
    const baseNum = figNumMatch ? figNumMatch[1] : String(seq);

    const imgMatches = [...figHtml.matchAll(/<img\b([^>]*)>/gi)];
    const markers: string[] = [];

    for (let i = 0; i < imgMatches.length && markers.length < 4; i++) {
      const attrs = imgMatches[i][1] || '';
      const classMatch = attrs.match(/\bclass\s*=\s*["']([^"']*)["']/i);
      if (classMatch && /ltx_Math|ltx_icon/i.test(classMatch[1])) continue;

      const srcMatch = attrs.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
      if (!srcMatch) continue;
      const rawSrc = decodeHtmlEntities(srcMatch[1]).trim();
      if (!rawSrc) continue;

      let resolvedProxyUrl: string | null = null;
      if (/^data:image\//i.test(rawSrc)) {
        resolvedProxyUrl = sanitizeInlineFigureImageUrl(rawSrc);
      } else {
        try {
          const abs = new URL(rawSrc, ar5ivBaseUrl).toString();
          const valid = validateAllowedArxivAssetUrl(abs);
          if (valid) {
            resolvedProxyUrl = `/api/arxiv-asset?url=${encodeURIComponent(valid)}`;
          }
        } catch {
          resolvedProxyUrl = null;
        }
      }
      if (!resolvedProxyUrl) continue;

      const subLabel =
        imgMatches.length > 1 ? `${baseNum}${String.fromCharCode(97 + markers.length)}` : baseNum;
      markers.push(
        encodeFigureMarker({
          figureNumber: subLabel,
          sourceKind: 'ar5iv',
          imageUrl: resolvedProxyUrl,
          captionEn: captionText || `Figure ${subLabel}`,
        })
      );
    }

    if (markers.length === 0) {
      const svgMatch = figHtml.match(/<svg\b[\s\S]*?<\/svg>/i);
      if (svgMatch) {
        const cleanSvg = sanitizeSvgForDataUri(svgMatch[0]);
        if (cleanSvg) {
          const dataUri = `data:image/svg+xml;base64,${utf8ToBase64(cleanSvg)}`;
          if (sanitizeInlineFigureImageUrl(dataUri)) {
            markers.push(
              encodeFigureMarker({
                figureNumber: baseNum,
                sourceKind: 'ar5iv',
                imageUrl: dataUri,
                captionEn: captionText || `Figure ${baseNum}`,
              })
            );
          }
        }
      }
    }

    if (markers.length === 0) return ' ';
    extractedFiguresCount += 1;
    return markers.map((mk) => `<p class="ltx_p">\n\n${mk}\n\n</p>`).join('\n');
  });

  // 3. Convert display equation tables (<table class="ltx_equation..."> or <table class="ltx_eqn_table...">)
  // into <p class="ltx_p">$$ ... $$</p> so they are captured in document order as display equations
  cleaned = cleaned.replace(
    /<table[^>]*class="[^"]*ltx_eq(?:uation|n)[^"]*"[^>]*>([\s\S]*?)<\/table>/gi,
    (_tableMatch, tableInner: string) => {
      const mathAlts = [...tableInner.matchAll(/<math[^>]*alttext="([^"]+)"[^>]*>[\s\S]*?<\/math>/gi)]
        .map((m) => decodeHtmlEntities(m[1]).trim())
        .filter(Boolean);
      if (mathAlts.length === 0) return ' ';
      const combinedLatex = mathAlts
        .join(' ')
        .replace(/^\\\[|\\\]$/g, '')
        .replace(/^\$\$|\$\$$/g, '')
        .trim();
      return `<p class="ltx_p">\n\n$$${combinedLatex}$$\n\n</p>`;
    }
  );

  // 4. Convert remaining inline <math alttext="..."> into $...$
  cleaned = convertInlineMath(cleaned);

  // 5. Extract headings (h2/h3/h4/h6 with ltx_title) and paragraphs (p with ltx_p / ltx_para) in document order
  const blockMatches = [
    ...cleaned.matchAll(
      /<(h[1-6]|p)[^>]*class="[^"]*ltx_(?:title|para|p)\b[^"]*"[^>]*>([\s\S]*?)<\/\1>/gi
    ),
  ];

  const blocks: string[] = [];
  const normAbstractPrefix = fallbackAbstract
    .replace(/[^a-zA-Z0-9]/g, '')
    .toLowerCase()
    .slice(0, 80);

  let skipCurrentSection = false;

  for (const match of blockMatches.slice(0, 560)) {
    const tag = match[1].toLowerCase();
    const rawInner = decodeHtmlEntities(
      match[2]
        .replace(/<span[^>]*class="[^"]*ltx_tag_section[^"]*"[^>]*>([\s\S]*?)<\/span>/gi, '$1 ')
        .replace(/<[^>]+>/g, ' ')
    )
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    if (!rawInner) continue;

    if (tag.startsWith('h')) {
      if (/^(?:abstract|摘要)$/i.test(rawInner)) {
        continue;
      }
      if (/^(?:acknowledg(?:e)?ments?|references|bibliography|funding)\b/i.test(rawInner)) {
        skipCurrentSection = true;
        continue;
      }
      skipCurrentSection = false;
      blocks.push(`## ${rawInner}`);
      continue;
    }

    if (skipCurrentSection) continue;

    // Skip duplicate abstract paragraph if fallbackAbstract will already be prepended
    if (normAbstractPrefix.length >= 30 && blocks.length <= 2) {
      const normBlock = rawInner
        .replace(/^abstract[:.\s]*/i, '')
        .replace(/[^a-zA-Z0-9]/g, '')
        .toLowerCase();
      if (normBlock.startsWith(normAbstractPrefix.slice(0, 45))) {
        continue;
      }
    }

    if (rawInner.length > 8 || rawInner.includes('$$') || rawInner.includes('[[FIGURE|')) {
      blocks.push(rawInner);
    }
  }

  return blocks.join('\n\n').trim();
}


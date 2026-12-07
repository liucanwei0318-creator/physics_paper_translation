import {
  matchTextbookCatalog,
  parseCustomTocLines,
  type TextbookCatalogChapter,
} from '../src/utils/scopeParser.ts';
import {
  extractMetadataFromArxivHtml,
  extractStructuredTextFromAr5ivHtml,
  extractDoiFromQuery,
  normalizeArxivIdentifier,
  type ArxivRelatedPaper,
} from '../src/utils/arxivParser.ts';
import { cleanAndParseJson } from '../src/utils/geminiDiagnostics.ts';
import {
  sanitizeExternalUrl,
  validateStrictArxivId,
  validateOpenLibraryEditionKey,
  validateOpenLibraryPath,
} from '../src/utils/urlSafety.ts';
import { ACADEMIC_USER_AGENT, generateWithCascadeDetailed } from './geminiClient.ts';
import { buildBookTocPrompt } from './prompts.ts';

export interface GroundingSource {
  title: string;
  uri: string;
  sourceType: 'arXiv' | 'CrossRef' | 'OpenLibrary' | 'OpenAlex' | 'GoogleSearch';
  snippet?: string;
}

/**
 * Queries the official arXiv API for theoretical physics papers or authors/topics.
 */
export async function searchArxivApi(
  query: string,
  maxResults: number = 5
): Promise<GroundingSource[]> {
  try {
    const cleanArxivIdMatch = query.match(
      /(?:arxiv:)?(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+\/\d{7}(?:v\d+)?)/i
    );
    const trimmedQuery = query.trim();
    const searchExpr =
      !cleanArxivIdMatch && /\s/.test(trimmedQuery) && !/^(?:ti|au|abs|all|doi):/i.test(trimmedQuery)
        ? `all:"${trimmedQuery.replace(/"/g, '')}"`
        : trimmedQuery.startsWith('doi:') || trimmedQuery.startsWith('ti:') || trimmedQuery.startsWith('all:')
        ? trimmedQuery
        : `all:${trimmedQuery}`;
    const url = cleanArxivIdMatch
      ? `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(cleanArxivIdMatch[1])}`
      : `https://export.arxiv.org/api/query?search_query=${encodeURIComponent(searchExpr)}&start=0&max_results=${maxResults}`;

    const resp = await fetch(url, {
      headers: { 'User-Agent': ACADEMIC_USER_AGENT },
      signal: AbortSignal.timeout(9000),
    });
    if (!resp.ok) return [];
    const xml = await resp.text();

    const entries = xml.split('<entry>').slice(1);
    const results: GroundingSource[] = [];

    for (const entry of entries) {
      const titleMatch = entry.match(/<title>([\s\S]*?)<\/title>/);
      const idMatch = entry.match(/<id>([\s\S]*?)<\/id>/);
      const summaryMatch = entry.match(/<summary>([\s\S]*?)<\/summary>/);
      const publishedMatch = entry.match(/<published>([\s\S]*?)<\/published>/);
      const authorMatches = [...entry.matchAll(/<name>([\s\S]*?)<\/name>/g)].map((m) => m[1].trim());

      if (titleMatch && idMatch) {
        const cleanTitle = titleMatch[1].replace(/\s+/g, ' ').trim();
        const cleanUri = idMatch[1].trim().replace('http://', 'https://');
        const cleanSummary = summaryMatch ? summaryMatch[1].replace(/\s+/g, ' ').trim() : '';
        const pubYear = publishedMatch ? publishedMatch[1].trim().slice(0, 4) : '';
        const authorSuffix = authorMatches.length ? ` — ${authorMatches.slice(0, 4).join(', ')}` : '';
        const yearSuffix = /^\d{4}$/.test(pubYear) ? ` (${pubYear})` : '';
        results.push({
          title: `${cleanTitle}${authorSuffix}${yearSuffix}`,
          uri: cleanUri,
          sourceType: 'arXiv',
          snippet: cleanSummary,
        });
      }
    }
    return results;
  } catch {
    return [];
  }
}

interface OpenAlexWorkRecord {
  id?: string;
  doi?: string;
  title?: string;
  display_name?: string;
  publication_year?: number;
  publication_date?: string;
  ids?: {
    doi?: string;
    arxiv?: string;
  };
  primary_location?: {
    source?: {
      display_name?: string;
    };
  };
  authorships?: Array<{
    author?: {
      display_name?: string;
    };
  }>;
  abstract_inverted_index?: Record<string, number[]>;
}

export function reconstructOpenAlexAbstract(inverted?: Record<string, number[]>): string {
  if (!inverted || typeof inverted !== 'object') return '';
  const wordsByPos: string[] = [];
  for (const [word, positions] of Object.entries(inverted)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (typeof pos === 'number' && pos >= 0 && pos < 2500) {
        wordsByPos[pos] = word;
      }
    }
  }
  return wordsByPos.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

export async function resolveOpenAlexExactWork(params: {
  doi?: string;
  arxivId?: string;
}): Promise<{
  status: 'matched' | 'not_found' | 'error';
  source?: GroundingSource;
  title?: string;
  authors?: string[];
  abstractText?: string;
  year?: number;
  arxivId?: string;
}> {
  const lookupUrl = params.doi
    ? `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(params.doi)}`
    : params.arxivId
    ? `https://api.openalex.org/works/https://arxiv.org/abs/${encodeURIComponent(
        params.arxivId.replace(/v\d+$/i, '')
      )}`
    : '';
  if (!lookupUrl) return { status: 'error' };

  try {
    const resp = await fetch(lookupUrl, {
      headers: { 'User-Agent': ACADEMIC_USER_AGENT },
      signal: AbortSignal.timeout(7000),
    });
    if (resp.status === 404) {
      return { status: 'not_found' };
    }
    if (!resp.ok) {
      return { status: 'error' };
    }
    const work = (await resp.json()) as OpenAlexWorkRecord;
    const rawTitle = (work.title || work.display_name || '').trim();
    if (!rawTitle) return { status: 'not_found' };

    const returnedDoi = extractDoiFromQuery(work.doi || work.ids?.doi || '');
    if (params.doi && returnedDoi && returnedDoi.toLowerCase() !== params.doi.toLowerCase()) {
      return { status: 'not_found' };
    }

    const authors = (work.authorships || [])
      .map((a) => (a.author?.display_name || '').trim())
      .filter(Boolean);
    const year = work.publication_year;
    const journal = work.primary_location?.source?.display_name || '';
    const resolvedArxiv = normalizeArxivIdentifier(work.ids?.arxiv);
    const abstractText = reconstructOpenAlexAbstract(work.abstract_inverted_index);
    const uri = returnedDoi
      ? `https://doi.org/${returnedDoi}`
      : resolvedArxiv
      ? `https://arxiv.org/abs/${resolvedArxiv}`
      : sanitizeExternalUrl(work.id || '') || '';

    const snippetParts = [
      returnedDoi ? `DOI: ${returnedDoi}` : '',
      resolvedArxiv ? `arXiv: ${resolvedArxiv}` : '',
      journal ? `Journal: ${journal}` : '',
      abstractText ? abstractText.slice(0, 260) : '',
    ].filter(Boolean);

    return {
      status: 'matched',
      title: rawTitle,
      authors,
      abstractText,
      year,
      arxivId: resolvedArxiv || undefined,
      source: {
        title: `${rawTitle}${authors.length ? ` — ${authors.slice(0, 4).join(', ')}` : ''}${
          year ? ` (${year})` : ''
        }`,
        uri,
        sourceType: 'OpenAlex',
        snippet: snippetParts.join(' | '),
      },
    };
  } catch {
    return { status: 'error' };
  }
}

export async function searchOpenAlexArxivPapers(
  query: string,
  options: { excludeArxivId?: string; limit?: number } = {}
): Promise<ArxivRelatedPaper[]> {
  try {
    const excludeNorm = normalizeArxivIdentifier(options.excludeArxivId);
    const limit = options.limit ?? 6;
    const url = `https://api.openalex.org/works?search=${encodeURIComponent(
      query
    )}&filter=locations.source.id:https://openalex.org/S4306400194&per_page=${Math.min(
      12,
      limit + 4
    )}`;
    const resp = await fetch(url, {
      headers: { 'User-Agent': ACADEMIC_USER_AGENT },
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) return [];
    const data = (await resp.json()) as { results?: OpenAlexWorkRecord[] };
    const papers: ArxivRelatedPaper[] = [];

    for (const w of data.results || []) {
      const arxivId = normalizeArxivIdentifier(w.ids?.arxiv || '');
      if (!arxivId) continue;
      if (excludeNorm && arxivId === excludeNorm) continue;
      const title = (w.title || w.display_name || '').trim();
      if (!title) continue;
      const authors = (w.authorships || [])
        .map((a) => (a.author?.display_name || '').trim())
        .filter(Boolean);
      const pubDate =
        (w.publication_date || '').slice(0, 7) ||
        (w.publication_year ? String(w.publication_year) : '');
      const abstractSummary = reconstructOpenAlexAbstract(w.abstract_inverted_index);

      papers.push({
        arxivId,
        title,
        authors,
        publishedDate: pubDate,
        primaryCategory: 'arXiv',
        abstractSummary,
        absUrl: `https://arxiv.org/abs/${arxivId}`,
        pdfUrl: `https://arxiv.org/pdf/${arxivId}`,
      });
      if (papers.length >= limit) break;
    }
    return papers;
  } catch {
    return [];
  }
}

/**
 * Attempts to fetch the full HTML/text of an arXiv paper via ar5iv / arxiv HTML endpoints.
 */
export async function fetchArxivFullTextById(arxivId: string): Promise<{
  title: string;
  authors: string;
  abstractText: string;
  fullTextSections: string;
  uri: string;
  sources: GroundingSource[];
  extractionWarning?: string;
} | null> {
  const strictInputId = validateStrictArxivId(arxivId);
  const querySeed = strictInputId || arxivId.trim();

  const metaSources = await searchArxivApi(querySeed, 1);
  let title = '';
  let authors = '';
  let abstractText = '';
  let publishedYear = '';
  let uri = strictInputId ? `https://arxiv.org/abs/${strictInputId}` : '';

  if (metaSources.length > 0) {
    const top = metaSources[0];
    const yearMatch = top.title.match(/\((\d{4})\)$/);
    if (yearMatch) publishedYear = yearMatch[1];
    const withoutYear = top.title.replace(/\s*\(\d{4}\)$/, '');
    const dashIdx = withoutYear.lastIndexOf(' — ');
    if (dashIdx > 0) {
      title = withoutYear.slice(0, dashIdx).trim();
      authors = withoutYear.slice(dashIdx + 3).trim();
    } else {
      const parenIdx = withoutYear.lastIndexOf(' (');
      title = parenIdx > 0 ? withoutYear.slice(0, parenIdx).trim() : withoutYear.trim();
      authors = parenIdx > 0 ? withoutYear.slice(parenIdx + 2, -1).trim() : '';
    }
    abstractText = top.snippet || '';
    uri = sanitizeExternalUrl(top.uri) || uri;
  }

  const verifiedArxivId = strictInputId || validateStrictArxivId(uri);
  if (!uri && verifiedArxivId) {
    uri = `https://arxiv.org/abs/${verifiedArxivId}`;
  }

  let extractedBody = '';
  let extractionWarning = '';
  if (verifiedArxivId) {
    try {
      const ar5ivUrl = `https://ar5iv.labs.arxiv.org/html/${verifiedArxivId}`;
      const htmlResp = await fetch(ar5ivUrl, {
        headers: { 'User-Agent': ACADEMIC_USER_AGENT },
        signal: AbortSignal.timeout(12000),
      });
      if (htmlResp.ok) {
        const html = await htmlResp.text();
        const htmlMeta = extractMetadataFromArxivHtml(html);
        if (!title && htmlMeta.title) title = htmlMeta.title;
        if (!authors && htmlMeta.authors.length > 0) authors = htmlMeta.authors.join(', ');
        if (!abstractText && htmlMeta.abstractText) abstractText = htmlMeta.abstractText;
        if (!publishedYear && htmlMeta.publishedDate) {
          publishedYear = htmlMeta.publishedDate.slice(0, 4);
        }
        extractedBody = extractStructuredTextFromAr5ivHtml(
          html,
          abstractText,
          `https://ar5iv.labs.arxiv.org/html/${verifiedArxivId}/`
        );
      }
    } catch {
      // ar5iv unreachable or timed out
    }

    if (!title || !authors || !abstractText) {
      try {
        const absResp = await fetch(`https://arxiv.org/abs/${verifiedArxivId}`, {
          headers: { 'User-Agent': ACADEMIC_USER_AGENT },
          signal: AbortSignal.timeout(8000),
        });
        if (absResp.ok) {
          const absHtml = await absResp.text();
          const absMeta = extractMetadataFromArxivHtml(absHtml);
          if (!title && absMeta.title) title = absMeta.title;
          if (!authors && absMeta.authors.length > 0) authors = absMeta.authors.join(', ');
          if (!abstractText && absMeta.abstractText) abstractText = absMeta.abstractText;
          if (!publishedYear && absMeta.publishedDate) {
            publishedYear = absMeta.publishedDate.slice(0, 4);
          }
        }
      } catch {
        // Ignore arxiv.org/abs timeout
      }
    }

    if (!title || !authors) {
      const oaRes = await resolveOpenAlexExactWork({ arxivId: verifiedArxivId });
      if (oaRes.status === 'matched') {
        if (!title && oaRes.title) title = oaRes.title;
        if (!authors && oaRes.authors && oaRes.authors.length > 0) {
          authors = oaRes.authors.join(', ');
        }
        if (!abstractText && oaRes.abstractText) abstractText = oaRes.abstractText;
        if (!publishedYear && oaRes.year) publishedYear = String(oaRes.year);
      }
    }
  }

  if (!extractedBody && abstractText) {
    const aiRes = await generateWithCascadeDetailed(
      `Retrieve and reconstruct the key sections, mathematical equations (in standard LaTeX), definitions, and core derivations of the theoretical physics paper "${title || verifiedArxivId || querySeed}" (${uri}). Abstract context: ${abstractText}. Output the detailed English academic text with original section headings and LaTeX equations.`
    );
    if (aiRes.text && aiRes.text.length > 100) {
      extractedBody = aiRes.text;
    } else {
      extractionWarning = `ar5iv 全文页面暂未成功提取，且 Gemini 补全失败（${aiRes.meta.reason || '服务不可用'}），当前仅导入了官方摘要。建议直接上传该论文 PDF 或重试拉取。`;
    }
  }

  if (!title && !abstractText && !extractedBody) {
    return null;
  }

  if (metaSources.length === 0 && (title || verifiedArxivId)) {
    metaSources.push({
      title: `${title || `arXiv:${verifiedArxivId}`}${authors ? ` — ${authors}` : ''}${
        publishedYear ? ` (${publishedYear})` : ''
      }`,
      uri: uri || `https://arxiv.org/abs/${verifiedArxivId}`,
      sourceType: 'arXiv',
      snippet: abstractText,
    });
  }

  const fullTextSections = extractedBody
    ? abstractText
      ? `Abstract\n${abstractText}\n\n${extractedBody}`
      : extractedBody
    : `1. Abstract and Core Formulation\n${abstractText}`;

  return {
    title: title || (verifiedArxivId ? `arXiv:${verifiedArxivId}` : querySeed),
    authors: authors || 'Unknown Authors',
    abstractText,
    fullTextSections,
    uri,
    sources: metaSources,
    extractionWarning: extractionWarning || undefined,
  };
}

interface CrossRefItemPayload {
  title?: string[];
  DOI?: string;
  publisher?: string;
  'container-title'?: string[];
  author?: Array<{ given?: string; family?: string }>;
  issued?: { 'date-parts'?: number[][] };
}

function formatCrossRefItem(it: CrossRefItemPayload): GroundingSource | null {
  if (!it.title || it.title.length === 0 || !it.DOI) return null;
  const cleanTitle = String(it.title[0])
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleanTitle) return null;
  const authors = (it.author || [])
    .slice(0, 4)
    .map((a) => `${a.given || ''} ${a.family || ''}`.trim())
    .filter(Boolean)
    .join(', ');
  const year = it.issued?.['date-parts']?.[0]?.[0] || '';
  const journal = it['container-title']?.[0] || '';
  return {
    title: `${cleanTitle}${authors ? ` — ${authors}` : ''}${year ? ` (${year})` : ''}`,
    uri: `https://doi.org/${it.DOI}`,
    sourceType: 'CrossRef' as const,
    snippet: [
      `DOI: ${it.DOI}`,
      journal ? `Journal: ${journal}` : '',
      it.publisher ? `Publisher: ${it.publisher}` : '',
    ]
      .filter(Boolean)
      .join(' | '),
  };
}

/**
 * Deterministically resolves an explicit DOI against CrossRef, OpenAlex, and arXiv.
 */
export async function resolveExactDoiDeterministically(doi: string): Promise<{
  status: 'matched' | 'not_found' | 'error';
  sources: GroundingSource[];
}> {
  const normalizedTarget = doi.trim().toLowerCase();

  const crossRefPromise = (async (): Promise<{
    status: 'matched' | 'not_found' | 'error';
    source?: GroundingSource;
  }> => {
    try {
      const exactUrl = `https://api.crossref.org/works/${encodeURIComponent(doi)}`;
      const exactResp = await fetch(exactUrl, {
        headers: { 'User-Agent': ACADEMIC_USER_AGENT },
        signal: AbortSignal.timeout(8000),
      });
      if (exactResp.status === 404) {
        return { status: 'not_found' };
      }
      if (!exactResp.ok) {
        return { status: 'error' };
      }
      const exactData = (await exactResp.json()) as { message?: CrossRefItemPayload };
      if (
        exactData.message &&
        exactData.message.DOI &&
        exactData.message.DOI.trim().toLowerCase() === normalizedTarget
      ) {
        const formatted = formatCrossRefItem(exactData.message);
        if (formatted) {
          return { status: 'matched', source: formatted };
        }
      }
      return { status: 'not_found' };
    } catch {
      return { status: 'error' };
    }
  })();

  const [crossRefRes, openAlexRes, arxivSources] = await Promise.all([
    crossRefPromise,
    resolveOpenAlexExactWork({ doi }),
    searchArxivApi(`doi:"${doi}"`, 2),
  ]);

  const sources: GroundingSource[] = [];
  if (crossRefRes.status === 'matched' && crossRefRes.source) {
    sources.push(crossRefRes.source);
  }
  if (openAlexRes.status === 'matched' && openAlexRes.source) {
    if (
      sources.length === 0 ||
      (openAlexRes.arxivId && !sources.some((s) => s.snippet?.includes(openAlexRes.arxivId!)))
    ) {
      sources.push(openAlexRes.source);
    }
  }
  for (const arx of arxivSources) {
    if (!sources.some((s) => s.uri.toLowerCase() === arx.uri.toLowerCase())) {
      sources.push(arx);
    }
  }

  if (sources.length > 0) {
    return { status: 'matched', sources };
  }
  if (crossRefRes.status === 'not_found' || openAlexRes.status === 'not_found') {
    return { status: 'not_found', sources: [] };
  }
  return { status: 'error', sources: [] };
}

export async function searchCrossRefApi(
  query: string,
  rows: number = 4
): Promise<GroundingSource[]> {
  const exactDoi = extractDoiFromQuery(query);
  const queryWithoutDoi = exactDoi
    ? query
        .replace(/https?:\/\/(?:dx\.)?doi\.org\//gi, '')
        .replace(/doi:\s*/gi, '')
        .replace(exactDoi, '')
        .trim()
    : query.trim();

  if (exactDoi) {
    const exactResolved = await resolveExactDoiDeterministically(exactDoi);
    if (queryWithoutDoi.length < 20 || exactResolved.sources.length >= rows) {
      return exactResolved.sources.slice(0, rows);
    }
    const results = [...exactResolved.sources];
    try {
      const url = `https://api.crossref.org/works?query=${encodeURIComponent(query)}&rows=${rows}`;
      const resp = await fetch(url, {
        headers: { 'User-Agent': ACADEMIC_USER_AGENT },
        signal: AbortSignal.timeout(7000),
      });
      if (!resp.ok) return results;
      const data = (await resp.json()) as { message?: { items?: CrossRefItemPayload[] } };
      const existingUris = new Set(results.map((r) => r.uri.toLowerCase()));
      for (const it of data.message?.items || []) {
        const formatted = formatCrossRefItem(it);
        if (formatted && !existingUris.has(formatted.uri.toLowerCase())) {
          results.push(formatted);
          existingUris.add(formatted.uri.toLowerCase());
        }
        if (results.length >= rows) break;
      }
    } catch {
      // Return exact matches
    }
    return results;
  }

  const results: GroundingSource[] = [];
  try {
    const url = `https://api.crossref.org/works?query=${encodeURIComponent(query)}&rows=${rows}`;
    const resp = await fetch(url, {
      headers: { 'User-Agent': ACADEMIC_USER_AGENT },
      signal: AbortSignal.timeout(7000),
    });
    if (!resp.ok) return results;
    const data = (await resp.json()) as { message?: { items?: CrossRefItemPayload[] } };

    const existingUris = new Set<string>();
    for (const it of data.message?.items || []) {
      const formatted = formatCrossRefItem(it);
      if (formatted && !existingUris.has(formatted.uri.toLowerCase())) {
        results.push(formatted);
        existingUris.add(formatted.uri.toLowerCase());
      }
      if (results.length >= rows) break;
    }
    return results;
  } catch {
    return results;
  }
}

export async function searchOpenLibraryWithToc(
  query: string,
  limit: number = 3
): Promise<{ sources: GroundingSource[]; tocTitles: string[] }> {
  try {
    const url = `https://openlibrary.org/search.json?q=${encodeURIComponent(query)}&limit=${limit}`;
    const resp = await fetch(url, { signal: AbortSignal.timeout(7000) });
    if (!resp.ok) return { sources: [], tocTitles: [] };
    const data = (await resp.json()) as {
      docs?: Array<{
        title?: string;
        author_name?: string[];
        first_publish_year?: number;
        key?: string;
        edition_key?: string[];
        subject?: string[];
      }>;
    };
    const docs = data.docs || [];
    const sources: GroundingSource[] = docs
      .map((d) => {
        const safePath = validateOpenLibraryPath(d.key);
        if (!d.title || !safePath) return null;
        return {
          title: `${d.title}${d.author_name ? ` — ${d.author_name.slice(0, 2).join(', ')}` : ''}${
            d.first_publish_year ? ` (${d.first_publish_year})` : ''
          }`,
          uri: `https://openlibrary.org${safePath}`,
          sourceType: 'OpenLibrary' as const,
          snippet: d.subject ? `Subjects: ${d.subject.slice(0, 5).join(', ')}` : 'OpenLibrary Catalog Record',
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    const tocTitles: string[] = [];
    const safeEditionKey = validateOpenLibraryEditionKey(docs[0]?.edition_key?.[0]);
    if (safeEditionKey) {
      try {
        const edResp = await fetch(
          `https://openlibrary.org/api/books?bibkeys=OLID:${encodeURIComponent(safeEditionKey)}&format=json&jscmd=data`,
          { signal: AbortSignal.timeout(5000) }
        );
        if (edResp.ok) {
          const edData = (await edResp.json()) as Record<
            string,
            { table_of_contents?: Array<{ title?: string }> }
          >;
          const toc = edData[`OLID:${safeEditionKey}`]?.table_of_contents || [];
          for (const item of toc) {
            if (item.title && item.title.trim().length > 2) {
              tocTitles.push(item.title.trim());
            }
          }
        }
      } catch {
        // Ignore edition TOC fetch failure
      }
    }

    return { sources, tocTitles };
  } catch {
    return { sources: [], tocTitles: [] };
  }
}

export async function scrapeWebBookTocContext(
  title: string,
  authors: string = ''
): Promise<{
  snippets: string[];
  extractedTocLines: string[];
}> {
  const snippets: string[] = [];
  const extractedTocLines: string[] = [];
  const q = `${title} ${authors}`.trim();

  try {
    const ddgUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(`${q} 目录 Chapters Table of Contents`)}`;
    const resp = await fetch(ddgUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; PhysicaAnnotate/1.0)' },
      signal: AbortSignal.timeout(6000),
    });
    if (resp.ok) {
      const html = await resp.text();
      const snippetMatches = [
        ...html.matchAll(/<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/gi),
      ];
      for (const m of snippetMatches.slice(0, 6)) {
        const clean = m[1]
          .replace(/<[^>]+>/g, ' ')
          .replace(/&quot;/g, '"')
          .replace(/&amp;/g, '&')
          .replace(/\s+/g, ' ')
          .trim();
        if (clean.length > 15) {
          snippets.push(clean);
          const chMatches = [
            ...clean.matchAll(/(?:第\s*[一二三四五六七八九十\d]+\s*章|Chapter\s+\d+)[^；;。，,\n]{2,35}/gi),
          ];
          for (const cm of chMatches) {
            extractedTocLines.push(cm[0].trim());
          }
        }
      }
    }
  } catch {
    // Ignore DuckDuckGo timeout
  }

  try {
    const wikiUrls = [
      `https://zh.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&utf8=&format=json`,
      `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&utf8=&format=json`,
    ];
    const wikiResps = await Promise.allSettled(
      wikiUrls.map((u) => fetch(u, { signal: AbortSignal.timeout(5000) }))
    );
    for (const r of wikiResps) {
      if (r.status === 'fulfilled' && r.value.ok) {
        const data = (await r.value.json()) as {
          query?: { search?: Array<{ title?: string; snippet?: string }> };
        };
        for (const item of (data.query?.search || []).slice(0, 2)) {
          if (item.snippet) {
            const clean = item.snippet.replace(/<[^>]+>/g, '').trim();
            snippets.push(`[Wikipedia: ${item.title}] ${clean}`);
          }
        }
      }
    }
  } catch {
    // Ignore Wikipedia timeout
  }

  return {
    snippets,
    extractedTocLines: Array.from(new Set(extractedTocLines)),
  };
}

export async function retrieveRealBookChapters(params: {
  title: string;
  authors?: string;
  editionOrYear?: string;
  openLibTocTitles?: string[];
  customTocText?: string;
}): Promise<{
  canonicalTitle: string;
  chapters: TextbookCatalogChapter[];
  domain?: string;
  authors?: string;
  editionOrYear?: string;
  resolvedAuthors?: string;
  resolvedEdition?: string;
  tocSource: 'custom_toc' | 'builtin_catalog' | 'web_gemini_toc' | 'openlibrary_toc' | 'none';
  tocSourceLabel: string;
}> {
  const {
    title,
    authors = '',
    editionOrYear = '',
    openLibTocTitles = [],
    customTocText = '',
  } = params;

  if (customTocText.trim()) {
    return {
      canonicalTitle: title,
      chapters: parseCustomTocLines(customTocText),
      authors: authors || undefined,
      editionOrYear: editionOrYear || undefined,
      tocSource: 'custom_toc',
      tocSourceLabel: '用户自定义/粘贴章节目录',
    };
  }

  const catalogMatch = matchTextbookCatalog(title, authors);
  if (catalogMatch) {
    return {
      canonicalTitle: catalogMatch.canonicalTitle,
      chapters: catalogMatch.chapters,
      domain: catalogMatch.domain,
      authors: catalogMatch.canonicalAuthors,
      editionOrYear: catalogMatch.defaultEdition,
      resolvedAuthors: catalogMatch.canonicalAuthors,
      resolvedEdition: catalogMatch.defaultEdition,
      tocSource: 'builtin_catalog',
      tocSourceLabel: `已匹配《${catalogMatch.canonicalTitle}》标准完整章节目录（共 ${catalogMatch.chapters.length} 章）`,
    };
  }

  const webContext = await scrapeWebBookTocContext(title, authors);
  const combinedTocHints = [...openLibTocTitles, ...webContext.extractedTocLines];

  const prompt = buildBookTocPrompt({
    title,
    authors,
    editionOrYear,
    combinedTocHints,
    webSnippets: webContext.snippets,
  });

  const aiRes = await generateWithCascadeDetailed(prompt, { jsonMode: true });
  if (aiRes.text) {
    const jsonResult = cleanAndParseJson<{
      domain?: unknown;
      authors?: unknown;
      editionOrYear?: unknown;
      chapters?: Array<Record<string, unknown>>;
    }>(aiRes.text);
    const chaptersList = jsonResult.ok ? jsonResult.data.chapters : undefined;
    if (jsonResult.ok && Array.isArray(chaptersList) && chaptersList.length > 0) {
      const parsed = jsonResult.data;
      const chapters: TextbookCatalogChapter[] = chaptersList.map(
        (c: Record<string, unknown>, idx: number) => {
          const num = typeof c.chapterNumber === 'number' ? c.chapterNumber : idx + 1;
          const tZh = String(c.titleZh || `第 ${num} 章`);
          const tEn = String(c.titleEn || tZh);
          const concepts = Array.isArray(c.coreConcepts) ? c.coreConcepts.map(String) : [tZh];
          const tools = Array.isArray(c.mathTools) ? c.mathTools.map(String) : [];
          const formulas = Array.isArray(c.keyFormulasLatex)
            ? c.keyFormulasLatex.map(String)
            : [];
          return {
            chapterNumber: num,
            titleZh: tZh,
            titleEn: tEn,
            coreConcepts: concepts,
            mathTools: tools,
            keyFormulasLatex: formulas,
            keywords: [tZh.toLowerCase(), tEn.toLowerCase(), ...concepts.map((s) => s.toLowerCase())],
          };
        }
      );
      const resolvedAuthors = typeof parsed.authors === 'string' ? parsed.authors : undefined;
      const resolvedEdition =
        typeof parsed.editionOrYear === 'string' ? parsed.editionOrYear : undefined;
      return {
        canonicalTitle: title,
        chapters,
        domain: typeof parsed.domain === 'string' ? parsed.domain : undefined,
        authors: resolvedAuthors || authors || undefined,
        editionOrYear: resolvedEdition || editionOrYear || undefined,
        resolvedAuthors,
        resolvedEdition,
        tocSource: 'web_gemini_toc',
        tocSourceLabel: `已通过互联网与学术文献库提取《${title}》真实目录（共 ${chapters.length} 章）`,
      };
    }
  }

  if (combinedTocHints.length >= 2) {
    const parsedFromWeb = parseCustomTocLines(combinedTocHints.join('\n'));
    return {
      canonicalTitle: title,
      chapters: parsedFromWeb,
      authors: authors || undefined,
      editionOrYear: editionOrYear || undefined,
      tocSource: 'openlibrary_toc',
      tocSourceLabel: `已从 OpenLibrary / 网页检索提取《${title}》章节目录（共 ${parsedFromWeb.length} 章）`,
    };
  }

  return {
    canonicalTitle: title,
    chapters: [],
    authors: authors || undefined,
    editionOrYear: editionOrYear || undefined,
    tocSource: 'none',
    tocSourceLabel: '未在公开目录库检索到现成章节列表，您可以直接按范围录入或点击「手动粘贴/编辑本书目录」补充章节标题',
  };
}

import type {
  ChapterScopeItem,
  EpistemicStatus,
  KnowledgeLevel,
  KnowledgeNode,
  ReadingMaterial,
} from '../types/physics.ts';

import {
  PHYSICS_TEXTBOOK_CATALOG,
  type TextbookCatalogChapter,
  type TextbookCatalogEntry,
} from '../data/textbookCatalog.ts';

export { PHYSICS_TEXTBOOK_CATALOG, type TextbookCatalogChapter, type TextbookCatalogEntry };


const CHINESE_NUMERAL_MAP: Record<string, number> = {
  零: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
  十一: 11,
  十二: 12,
  十三: 13,
  十四: 14,
  十五: 15,
  十六: 16,
  十七: 17,
  十八: 18,
  十九: 19,
  二十: 20,
  二十一: 21,
  二十二: 22,
  二十三: 23,
  二十四: 24,
  二十五: 25,
};

/**
 * Replaces Chinese numerals inside chapter/part expressions (e.g. "第一至七章", "前四章", "第三章")
 * with Arabic numerals so regex parsing is uniform and rock-solid.
 */
export function normalizeChineseNumerals(input: string): string {
  let result = input;
  const sortedKeys = Object.keys(CHINESE_NUMERAL_MAP).sort((a, b) => b.length - a.length);
  for (const key of sortedKeys) {
    const val = CHINESE_NUMERAL_MAP[key];
    result = result.replace(
      new RegExp(`(第|前|头|后|至|到|~|-|–|—|、|,|\\s)${key}(?=\\s*(?:章|节|部分|篇|卷|至|到|~|-|–|—|、|,|$))`, 'g'),
      `$1${val}`
    );
  }
  return result;
}

export interface ParsedScopeResult {
  masteredChapters: Set<number>;
  partialChapters: Set<number>;
  excludedChapters: Set<number>;
  hasExplicitChapterNumbers: boolean;
  isFullBook: boolean;
  partMatched: string[];
  topicKeywordsIncluded: string[];
  topicKeywordsExcluded: string[];
  humanSummary: string;
}

/**
 * Parses a natural-language learning scope string (e.g., "第1-7章，第9章；第6章不太熟，跳过第3章" or "前五章" or "Part I")
 * into exact chapter sets and topic keywords.
 */
export function parseReadScopeExpression(
  readScope: string,
  totalChapters?: number,
  selfReportedMastered: string = '',
  selfReportedUnfamiliar: string = ''
): ParsedScopeResult {
  const normalized = normalizeChineseNumerals(readScope);
  const masteredChapters = new Set<number>();
  const partialChapters = new Set<number>();
  const excludedChapters = new Set<number>();
  const partMatched: string[] = [];

  // Infer effective max chapter bound if totalChapters is not yet known
  const mentionedDigits = [...normalized.matchAll(/\d+/g)]
    .map((m) => parseInt(m[0], 10))
    .filter((n) => n >= 1 && n <= 60);
  const maxBound = totalChapters ?? (mentionedDigits.length > 0 ? Math.max(...mentionedDigits) : 20);

  // Split into clauses so positive read ranges, exclusion clauses, and partial/skimmed clauses are evaluated independently
  const clauses = normalized
    .split(
      /[；;。\n]+|[，,]\s*(?=(?:第|ch|前|头|后|但|不过|除|跳过|不含|未读|未看|未学|没读|没看|没学|略过|其中|全|上|下|part|skip|except))/i
    )
    .map((c) => c.trim())
    .filter(Boolean);

  let isFullBook = false;

  const extractNumbersAndRanges = (text: string): number[] => {
    const nums: number[] = [];

    // 1. Prefix "前 N 章" / "头 N 章" / "first N chapters" / "up to ch N" / "第 N 章以前"
    const prefixMatches = [
      ...text.matchAll(/(?:前|头|first\s+|up\s+to\s+(?:ch(?:apter)?\.?\s*)?)(\d+)\s*(?:章|节|chapters?)?/gi),
      ...text.matchAll(/第?\s*(\d+)\s*章\s*(?:以前|之前|及以前)/gi),
    ];
    for (const m of prefixMatches) {
      const end = Math.min(parseInt(m[1], 10), maxBound);
      for (let i = 1; i <= end; i++) nums.push(i);
    }

    // 2. Suffix "第 N 章以后" / "第 N 章及以后" / "后 N 章"
    const afterMatches = [...text.matchAll(/第?\s*(\d+)\s*章\s*(?:以后|之后|及以后|往后)/gi)];
    for (const m of afterMatches) {
      const start = Math.max(1, parseInt(m[1], 10));
      for (let i = start; i <= maxBound; i++) nums.push(i);
    }
    const lastNMatches = [...text.matchAll(/后\s*(\d+)\s*章/gi)];
    for (const m of lastNMatches) {
      const count = parseInt(m[1], 10);
      for (let i = Math.max(1, maxBound - count + 1); i <= maxBound; i++) nums.push(i);
    }

    // 3. Explicit ranges: "1-7", "1~7", "1至7", "1到7", "第1章至第7章", "Ch. 1 - 7", "Chapters 1 through 7"
    const rangeMatches = [
      ...text.matchAll(
        /(?:第|ch(?:apters?|ap)?\.?\s*)?(\d+)\s*(?:章|节)?\s*(?:-|–|—|~|～|至|到|through|to)\s*(?:第|ch(?:apters?|ap)?\.?\s*)?(\d+)\s*(?:章|节)?/gi
      ),
    ];
    for (const m of rangeMatches) {
      const a = parseInt(m[1], 10);
      const b = parseInt(m[2], 10);
      const start = Math.max(1, Math.min(a, b));
      const end = Math.min(maxBound, Math.max(a, b));
      for (let i = start; i <= end; i++) nums.push(i);
    }

    // 4. Enumerated lists or single chapters: e.g. "第1、3、5章", "Ch 1, 2, 4", "第9章"
    const listBlocks = [
      ...text.matchAll(
        /(?:第|ch(?:apters?|ap)?\.?\s*)(\d+(?:\s*(?:、|,|，|和|与|及|and|&)\s*(?:第|ch(?:apters?|ap)?\.?\s*)?\d+)*)\s*(?:章|节)?/gi
      ),
      ...text.matchAll(
        /(\d+(?:\s*(?:、|,|，|和|与|及|and|&)\s*\d+)+)\s*(?:章|节)/gi
      ),
      ...text.matchAll(/(\d+)\s*(?:章|节)/gi),
    ];
    for (const m of listBlocks) {
      const digits = m[1].match(/\d+/g) || [];
      for (const d of digits) {
        const n = parseInt(d, 10);
        if (n >= 1 && n <= maxBound) nums.push(n);
      }
    }

    return Array.from(new Set(nums));
  };

  for (const clause of clauses) {
    const isExclusionClause = /(?:除了?|跳过|不含|未读|未看|未学|没读|没看|没学|略过|除外|except|skip|without|excluding|unread)/i.test(
      clause
    );
    const isPartialClause = /(?:粗读|略读|大致|半熟|不太熟|看了一半|部分|接触过|不扎实|不够熟|模糊|skimmed|partially|briefly)/i.test(
      clause
    );

    if (/(?:全书|全部章节|整本书|整部|通读|all\s+chapters|entire\s+book|whole\s+book)/i.test(clause) && !isExclusionClause) {
      isFullBook = true;
      for (let i = 1; i <= maxBound; i++) masteredChapters.add(i);
    }

    if (/(?:上半册|前半部分|前半本|第一部分|part\s*1\b|part\s*i\b)/i.test(clause)) {
      partMatched.push('Part I');
      const half = maxBound >= 18 ? 7 : Math.ceil(maxBound / 2);
      for (let i = 1; i <= half; i++) {
        if (isExclusionClause) excludedChapters.add(i);
        else if (isPartialClause) partialChapters.add(i);
        else masteredChapters.add(i);
      }
    }
    if (/(?:第二部分|中篇|part\s*2\b|part\s*ii\b)/i.test(clause)) {
      partMatched.push('Part II');
      const start = maxBound >= 18 ? 8 : Math.floor(maxBound / 3) + 1;
      const end = maxBound >= 18 ? 14 : Math.floor((maxBound * 2) / 3);
      for (let i = start; i <= end; i++) {
        if (isExclusionClause) excludedChapters.add(i);
        else if (isPartialClause) partialChapters.add(i);
        else masteredChapters.add(i);
      }
    }
    if (/(?:下半册|后半部分|后半本|第三部分|part\s*3\b|part\s*iii\b)/i.test(clause)) {
      partMatched.push('Part III');
      const start = maxBound >= 18 ? 15 : Math.ceil(maxBound / 2) + 1;
      for (let i = start; i <= maxBound; i++) {
        if (isExclusionClause) excludedChapters.add(i);
        else if (isPartialClause) partialChapters.add(i);
        else masteredChapters.add(i);
      }
    }

    const nums = extractNumbersAndRanges(clause);
    for (const n of nums) {
      if (isExclusionClause) {
        excludedChapters.add(n);
        masteredChapters.delete(n);
        partialChapters.delete(n);
      } else if (isPartialClause) {
        partialChapters.add(n);
        masteredChapters.delete(n);
      } else {
        masteredChapters.add(n);
      }
    }
  }

  if (selfReportedUnfamiliar.trim()) {
    const unfamNorm = normalizeChineseNumerals(selfReportedUnfamiliar);
    const unfamNums = extractNumbersAndRanges(unfamNorm);
    for (const n of unfamNums) {
      excludedChapters.add(n);
      masteredChapters.delete(n);
    }
  }

  const splitTopics = (raw: string): string[] =>
    raw
      .replace(/第?\s*\d+(?:\s*[-~至到]\s*\d+)?\s*[章节]/g, ' ')
      .replace(/[()（）【】\[\]]/g, ' ')
      .split(/[，,、；;。\n]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2 && !/^(?:以及|还有|包括|主要是|已读|阅读了|学习了|掌握了|前\d+章)$/.test(s));

  const topicKeywordsIncluded = Array.from(
    new Set([...splitTopics(readScope), ...splitTopics(selfReportedMastered)])
  );
  const topicKeywordsExcluded = Array.from(new Set(splitTopics(selfReportedUnfamiliar)));

  const hasExplicitChapterNumbers =
    masteredChapters.size > 0 || partialChapters.size > 0 || isFullBook;

  const formatChapterList = (set: Set<number>): string => {
    const arr = Array.from(set).sort((a, b) => a - b);
    if (arr.length === 0) return '无';
    const ranges: string[] = [];
    let start = arr[0];
    let prev = arr[0];
    for (let i = 1; i <= arr.length; i++) {
      if (i < arr.length && arr[i] === prev + 1) {
        prev = arr[i];
      } else {
        ranges.push(start === prev ? `第 ${start} 章` : `第 ${start}–${prev} 章`);
        if (i < arr.length) {
          start = arr[i];
          prev = arr[i];
        }
      }
    }
    return ranges.join('、');
  };

  let unreadSummaryPart = '';
  if (totalChapters !== undefined) {
    const unreadSet = new Set<number>();
    for (let i = 1; i <= totalChapters; i++) {
      if (!masteredChapters.has(i) && !partialChapters.has(i)) {
        unreadSet.add(i);
      }
    }
    unreadSummaryPart = `；未读/跳过章节 (K3) ${formatChapterList(unreadSet)}`;
  } else if (excludedChapters.size > 0) {
    unreadSummaryPart = `；明确跳过/未读 (K3) ${formatChapterList(excludedChapters)} 及其他未涉足章节`;
  } else {
    unreadSummaryPart = '；其余未涉足章节自动归入 K3 陌生知识';
  }

  const humanSummary = hasExplicitChapterNumbers
    ? `已精准解析章节范围：已掌握 (K1) ${formatChapterList(masteredChapters)}${
        partialChapters.size > 0 ? `；接触过/半熟 (K2) ${formatChapterList(partialChapters)}` : ''
      }${unreadSummaryPart}`
    : `已按主题关键词解析范围：已学主题（${topicKeywordsIncluded.join('、') || readScope}）${
        topicKeywordsExcluded.length > 0 ? `；明确未学（${topicKeywordsExcluded.join('、')}）` : ''
      }`;

  return {
    masteredChapters,
    partialChapters,
    excludedChapters,
    hasExplicitChapterNumbers,
    isFullBook,
    partMatched,
    topicKeywordsIncluded,
    topicKeywordsExcluded,
    humanSummary,
  };
}

/**
 * Matches a book title/author against our authentic Physics Textbook Catalog.
 */
export function matchTextbookCatalog(title: string, authors: string = ''): TextbookCatalogEntry | null {
  const combined = `${title} ${authors}`.trim();
  if (!combined) return null;
  for (const entry of PHYSICS_TEXTBOOK_CATALOG) {
    if (entry.matchPatterns.some((re) => re.test(combined))) {
      return entry;
    }
  }
  return null;
}

/**
 * Parses user-pasted or web-scraped Table of Contents lines (one chapter per line)
 * into structured TextbookCatalogChapter items.
 */
export function parseCustomTocLines(rawTocText: string): TextbookCatalogChapter[] {
  const lines = rawTocText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 2);

  const chapters: TextbookCatalogChapter[] = [];
  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const normalized = normalizeChineseNumerals(rawLine);
    const numMatch = normalized.match(/^(?:第\s*)?(\d+)\s*(?:章|节|\.|、|:|：|-|\s)\s*(.+)$/i);
    const chapNum = numMatch ? parseInt(numMatch[1], 10) : i + 1;
    const cleanTitle = numMatch ? numMatch[2].trim() : rawLine;

    // Split optional concepts separated by — or | or （...）
    const parts = cleanTitle.split(/\s*(?:—|--|\||｜|：|:)\s*/);
    const mainTitle = parts[0] || cleanTitle;
    const extraConcepts = parts.slice(1).flatMap((p) => p.split(/[，,、；;]/).map((s) => s.trim()).filter(Boolean));

    chapters.push({
      chapterNumber: chapNum,
      titleZh: mainTitle,
      titleEn: `Chapter ${chapNum}: ${mainTitle}`,
      coreConcepts: extraConcepts.length > 0 ? extraConcepts : [mainTitle],
      mathTools: [`第 ${chapNum} 章核心理论与数学推导方法`],
      keyFormulasLatex: [],
      keywords: [mainTitle.toLowerCase(), ...extraConcepts.map((c) => c.toLowerCase())],
    });
  }
  return chapters;
}

export interface DeterministicMaterialAnalysis {
  domain: string;
  authors: string;
  editionOrYear: string;
  parsedScopeSummary: string;
  chapterBreakdown: ChapterScopeItem[];
  explicitMastered: string[];
  inferredMastered: string[];
  unlearnedOrSkipped: string[];
  mathTools: string[];
  keyTheoremsAndFormulas: string[];
  depthRating: string;
  supportedPhysicsProblems: string[];
  extractedNodes: Array<{
    conceptNameZh: string;
    conceptNameEn: string;
    level: KnowledgeLevel;
    epistemicStatus: EpistemicStatus;
    rationale: string;
    formulaLatex?: string;
  }>;
}

/**
 * Maps an authentic array of book chapters (from the catalog, from Gemini/web TOC retrieval, or from user paste)
 * against the user's `readScope`, `selfReportedMastered`, and `selfReportedUnfamiliar`.
 * If no book TOC is available yet, it NEVER invents fake chapters — it only parses what the user explicitly wrote!
 */
export function analyzeMaterialScopeDeterministically(params: {
  title: string;
  authors?: string;
  editionOrYear?: string;
  readScope: string;
  selfReportedMastered?: string;
  selfReportedUnfamiliar?: string;
  externalChapters?: TextbookCatalogChapter[];
  customTocText?: string;
}): DeterministicMaterialAnalysis {
  const {
    title,
    authors = '',
    editionOrYear = '',
    readScope,
    selfReportedMastered = '',
    selfReportedUnfamiliar = '',
    externalChapters = [],
    customTocText = '',
  } = params;

  const matchedBook = matchTextbookCatalog(title, authors);
  const customParsedChapters = customTocText.trim()
    ? parseCustomTocLines(customTocText)
    : [];

  // Priority: 1. User-pasted custom TOC -> 2. AI/Web retrieved real chapters -> 3. Built-in 30+ textbook catalog -> 4. Empty (no fake chapters!)
  const realChapters: TextbookCatalogChapter[] =
    customParsedChapters.length > 0
      ? customParsedChapters
      : externalChapters.length > 0
      ? externalChapters
      : matchedBook
      ? matchedBook.chapters
      : [];

  const totalChaptersCount =
    realChapters.length > 0
      ? Math.max(...realChapters.map((c) => c.chapterNumber))
      : undefined;

  const parsedScope = parseReadScopeExpression(
    readScope,
    totalChaptersCount,
    selfReportedMastered,
    selfReportedUnfamiliar
  );

  const chapterBreakdown: ChapterScopeItem[] = realChapters.map((chItem) => {
    let status: ChapterScopeItem['status'] = 'unread_k3';
    let statusReason = '';

    const chSearchableText = [
      chItem.titleZh,
      chItem.titleEn,
      ...chItem.coreConcepts,
      ...(chItem.keywords || []),
    ]
      .join(' ')
      .toLowerCase();

    const matchedExcludedKeyword = parsedScope.topicKeywordsExcluded.find((kw) =>
      chSearchableText.includes(kw.toLowerCase())
    );
    const matchedIncludedKeyword = parsedScope.topicKeywordsIncluded.find((kw) =>
      chSearchableText.includes(kw.toLowerCase())
    );

    if (parsedScope.excludedChapters.has(chItem.chapterNumber) || matchedExcludedKeyword) {
      status = 'unread_k3';
      statusReason = matchedExcludedKeyword
        ? `您明确指出未学或生疏「${matchedExcludedKeyword}」，本章归入 K3 陌生知识`
        : `您在阅读范围中明确排除了第 ${chItem.chapterNumber} 章，归入 K3 陌生知识`;
    } else if (parsedScope.partialChapters.has(chItem.chapterNumber)) {
      status = 'partial_k2';
      statusReason = `第 ${chItem.chapterNumber} 章位于您的半熟/略读范围内，归入 K2 相关知识`;
    } else if (parsedScope.masteredChapters.has(chItem.chapterNumber)) {
      status = 'mastered_k1';
      statusReason = `第 ${chItem.chapterNumber} 章位于您明确录入的阅读范围（${readScope}）内，归入 K1 已学习基础`;
    } else if (!parsedScope.hasExplicitChapterNumbers && matchedIncludedKeyword) {
      status = 'mastered_k1';
      statusReason = `本章匹配您录入的已学主题「${matchedIncludedKeyword}」，归入 K1 已学习知识`;
    } else {
      status = 'unread_k3';
      statusReason = `第 ${chItem.chapterNumber} 章超出您录入的阅读范围（${readScope}），严禁凭书名默认已掌握，归入 K3 未知知识`;
    }

    return {
      chapterNumber: chItem.chapterNumber,
      chapterTitleZh: chItem.titleZh,
      chapterTitleEn: chItem.titleEn,
      status,
      statusReason,
      coreConcepts: chItem.coreConcepts,
      keyFormulasLatex: chItem.keyFormulasLatex || [],
      mathTools: chItem.mathTools || [],
    };
  });

  const masteredChs = chapterBreakdown.filter((c) => c.status === 'mastered_k1');
  const partialChs = chapterBreakdown.filter((c) => c.status === 'partial_k2');
  const unreadChs = chapterBreakdown.filter((c) => c.status === 'unread_k3');

  const userExplicitItems = selfReportedMastered
    .split(/[，,；;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const userUnfamiliarItems = selfReportedUnfamiliar
    .split(/[，,；;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const explicitMastered: string[] = [
    ...userExplicitItems.map((item) => `【用户明确声明已掌握】${item}`),
    ...masteredChs.flatMap((chItem) =>
      chItem.coreConcepts
        .slice(0, 2)
        .map((c) => `第 ${chItem.chapterNumber} 章（${chItem.chapterTitleZh}）：${c}`)
    ),
  ];
  if (explicitMastered.length === 0) {
    explicitMastered.push(`《${title}》阅读范围（${readScope}）内的核心理论与推导`);
  }

  const inferredMastered: string[] = [
    ...partialChs.map(
      (chItem) =>
        `第 ${chItem.chapterNumber} 章（${chItem.chapterTitleZh}）：${chItem.coreConcepts.join('、')}（略读/部分接触）`
    ),
    ...masteredChs
      .filter((chItem) => chItem.coreConcepts.length > 2)
      .map(
        (chItem) =>
          `第 ${chItem.chapterNumber} 章高阶应用：${chItem.coreConcepts.slice(2).join('、')}`
      ),
  ];
  if (inferredMastered.length === 0) {
    inferredMastered.push(
      `《${title}》已读范围（${readScope}）在特殊边界条件与复杂极限下的综合推导应用`
    );
  }

  const unlearnedOrSkipped: string[] = [
    ...userUnfamiliarItems.map((item) => `【用户明确声明未学/生疏】${item}`),
    ...unreadChs.map(
      (chItem) =>
        `未读第 ${chItem.chapterNumber} 章《${chItem.chapterTitleZh}》：${chItem.coreConcepts
          .slice(0, 2)
          .join('、')}`
    ),
  ];
  if (unlearnedOrSkipped.length === 0) {
    unlearnedOrSkipped.push(
      `《${title}》中超出您的实际阅读范围（${readScope}）的所有未读章节与高阶延伸内容`
    );
  }

  const mathTools = Array.from(
    new Set(
      (masteredChs.length > 0 ? [...masteredChs, ...partialChs] : chapterBreakdown.slice(0, 4)).flatMap(
        (c) => c.mathTools
      )
    )
  );
  if (mathTools.length === 0) {
    mathTools.push(`与《${title}》（${readScope}）配套的数学推导工具`);
  }

  const keyTheoremsAndFormulas = Array.from(
    new Set(
      (masteredChs.length > 0 ? masteredChs : chapterBreakdown.slice(0, 3)).flatMap((c) =>
        c.keyFormulasLatex.map((f) => `$${f}$`)
      )
    )
  ).slice(0, 5);

  const extractedNodes: DeterministicMaterialAnalysis['extractedNodes'] = [];

  for (const item of userExplicitItems) {
    extractedNodes.push({
      conceptNameZh: item,
      conceptNameEn: item,
      level: 'K1',
      epistemicStatus: '已学习知识',
      rationale: `您在录入《${title}》（${readScope}）时明确声明已掌握「${item}」，归为 K1 基础知识，翻译时免除冗余解释。`,
    });
  }

  for (const chItem of masteredChs) {
    extractedNodes.push({
      conceptNameZh: `《${title}》第 ${chItem.chapterNumber} 章：${chItem.chapterTitleZh}`,
      conceptNameEn: `Ch.${chItem.chapterNumber}: ${chItem.chapterTitleEn}`,
      level: 'K1',
      epistemicStatus: '已学习知识',
      rationale: `位于您已阅读的《${title}》第 ${chItem.chapterNumber} 章（阅读范围：${readScope}），核心内容包括：${chItem.coreConcepts.join('、')}。`,
      formulaLatex: chItem.keyFormulasLatex[0],
    });
  }

  for (const chItem of partialChs) {
    extractedNodes.push({
      conceptNameZh: `《${title}》第 ${chItem.chapterNumber} 章：${chItem.chapterTitleZh}`,
      conceptNameEn: `Ch.${chItem.chapterNumber}: ${chItem.chapterTitleEn}`,
      level: 'K2',
      epistemicStatus: '推测掌握知识',
      rationale: `第 ${chItem.chapterNumber} 章处于半熟/接触过状态（${chItem.coreConcepts.join('、')}），仅在论文出现复杂变形或特殊条件时提供批注。`,
      formulaLatex: chItem.keyFormulasLatex[0],
    });
  }

  for (const item of userUnfamiliarItems) {
    extractedNodes.push({
      conceptNameZh: item,
      conceptNameEn: item,
      level: 'K3',
      epistemicStatus: '未知知识',
      rationale: `您在录入《${title}》时明确指出未掌握或生疏「${item}」，归为 K3 陌生知识，论文中出现时必须提供深入批注。`,
    });
  }

  for (const chItem of unreadChs.slice(0, 10)) {
    extractedNodes.push({
      conceptNameZh: `未读第 ${chItem.chapterNumber} 章：${chItem.chapterTitleZh}`,
      conceptNameEn: `Unread Ch.${chItem.chapterNumber}: ${chItem.chapterTitleEn}`,
      level: 'K3',
      epistemicStatus: '未知知识',
      rationale: `《${title}》第 ${chItem.chapterNumber} 章超出您的实际阅读范围（${readScope}）。严禁仅凭书名默认已掌握，涉及「${chItem.coreConcepts.join('、')}」时必须补充前置与数学推导。`,
      formulaLatex: chItem.keyFormulasLatex[0],
    });
  }

  // If no chapter breakdown was available (unlisted book & no TOC fetched yet), still generate nodes for the user's parsed chapter numbers/topics!
  if (chapterBreakdown.length === 0 && extractedNodes.length === 0) {
    extractedNodes.push({
      conceptNameZh: `《${title}》已读范围（${readScope}）`,
      conceptNameEn: `${title} (${readScope})`,
      level: 'K1',
      epistemicStatus: '已学习知识',
      rationale: `根据您录入的《${title}》阅读范围「${readScope}」识别为已学习内容。`,
    });
    extractedNodes.push({
      conceptNameZh: `《${title}》超出「${readScope}」的未读章节`,
      conceptNameEn: `${title} (Unread Chapters beyond ${readScope})`,
      level: 'K3',
      epistemicStatus: '未知知识',
      rationale: `遵循“读过一本书不代表掌握全书”原则，超出「${readScope}」的未读章节一律归为 K3 陌生知识。`,
    });
  }

  const depthRating =
    chapterBreakdown.length > 0
      ? `本书共 ${chapterBreakdown.length} 章：已读掌握 ${masteredChs.length} 章 (K1)${
          partialChs.length > 0 ? `、半熟接触 ${partialChs.length} 章 (K2)` : ''
        }、未读章节 ${unreadChs.length} 章 (K3 未知知识)`
      : `实际阅读范围：${readScope}（${parsedScope.humanSummary}）`;

  const supportedPhysicsProblems =
    masteredChs.length > 0
      ? masteredChs
          .slice(0, 4)
          .map(
            (chItem) =>
              `支持理解基于第 ${chItem.chapterNumber} 章（${chItem.chapterTitleZh}）的理论推导与公式演算`
          )
      : [`支持理解《${title}》(${readScope}) 范围内的理论物理问题`];

  return {
    domain: matchedBook ? matchedBook.domain : '理论物理',
    authors: authors.trim() || (matchedBook ? matchedBook.canonicalAuthors : '学术作者'),
    editionOrYear: editionOrYear.trim() || (matchedBook ? matchedBook.defaultEdition : '标准版本'),
    parsedScopeSummary: parsedScope.humanSummary,
    chapterBreakdown,
    explicitMastered,
    inferredMastered,
    unlearnedOrSkipped,
    mathTools,
    keyTheoremsAndFormulas,
    depthRating,
    supportedPhysicsProblems,
    extractedNodes,
  };
}

/**
 * Recomputes a ReadingMaterial and its KnowledgeNodes when the user interactively clicks
 * a chapter in the UI to toggle its status between `mastered_k1`, `partial_k2`, and `unread_k3`.
 */
export function rebuildMaterialFromChapterBreakdown(
  material: ReadingMaterial,
  updatedBreakdown: ChapterScopeItem[]
): {
  updatedMaterial: ReadingMaterial;
  rebuiltNodesForMaterial: KnowledgeNode[];
} {
  const masteredChs = updatedBreakdown.filter((c) => c.status === 'mastered_k1');
  const partialChs = updatedBreakdown.filter((c) => c.status === 'partial_k2');
  const unreadChs = updatedBreakdown.filter((c) => c.status === 'unread_k3');

  const explicitMastered = masteredChs.flatMap((chItem) =>
    chItem.coreConcepts
      .slice(0, 2)
      .map((c) => `第 ${chItem.chapterNumber} 章（${chItem.chapterTitleZh}）：${c}`)
  );
  const inferredMastered = [
    ...partialChs.map(
      (chItem) =>
        `第 ${chItem.chapterNumber} 章（${chItem.chapterTitleZh}）：${chItem.coreConcepts.join('、')}`
    ),
    ...masteredChs
      .filter((chItem) => chItem.coreConcepts.length > 2)
      .map(
        (chItem) =>
          `第 ${chItem.chapterNumber} 章高阶应用：${chItem.coreConcepts.slice(2).join('、')}`
      ),
  ];
  const unlearnedOrSkipped = unreadChs.map(
    (chItem) =>
      `未读第 ${chItem.chapterNumber} 章《${chItem.chapterTitleZh}》：${chItem.coreConcepts
        .slice(0, 2)
        .join('、')}`
  );

  const parsedScopeSummary = `本书共 ${updatedBreakdown.length} 章：已读掌握 (K1) 第 ${
    masteredChs.map((c) => c.chapterNumber).join('、') || '无'
  } 章；接触过 (K2) 第 ${
    partialChs.map((c) => c.chapterNumber).join('、') || '无'
  } 章；未读/跳过 (K3) 第 ${unreadChs.map((c) => c.chapterNumber).join('、') || '无'} 章`;

  const updatedMaterial: ReadingMaterial = {
    ...material,
    chapterBreakdown: updatedBreakdown,
    parsedScopeSummary,
    explicitMastered: explicitMastered.length > 0 ? explicitMastered : material.explicitMastered,
    inferredMastered,
    unlearnedOrSkipped,
    depthRating: `本书共 ${updatedBreakdown.length} 章：已读掌握 ${masteredChs.length} 章 (K1)、接触过 ${partialChs.length} 章 (K2)、未读 ${unreadChs.length} 章 (K3)`,
  };

  const rebuiltNodesForMaterial: KnowledgeNode[] = [
    ...masteredChs.map((chItem) => ({
      id: `kn-${material.id}-ch-${chItem.chapterNumber}`,
      conceptNameZh: `《${material.title}》第 ${chItem.chapterNumber} 章：${chItem.chapterTitleZh}`,
      conceptNameEn: `Ch.${chItem.chapterNumber}: ${chItem.chapterTitleEn}`,
      level: 'K1' as KnowledgeLevel,
      epistemicStatus: '已学习知识' as EpistemicStatus,
      domain: material.domain,
      sourceMaterialIds: [material.id],
      rationale: `《${material.title}》第 ${chItem.chapterNumber} 章已确认为「已读掌握 (K1)」，翻译时免除冗余批注。`,
      formulaLatex: chItem.keyFormulasLatex[0],
    })),
    ...partialChs.map((chItem) => ({
      id: `kn-${material.id}-ch-${chItem.chapterNumber}`,
      conceptNameZh: `《${material.title}》第 ${chItem.chapterNumber} 章：${chItem.chapterTitleZh}`,
      conceptNameEn: `Ch.${chItem.chapterNumber}: ${chItem.chapterTitleEn}`,
      level: 'K2' as KnowledgeLevel,
      epistemicStatus: '推测掌握知识' as EpistemicStatus,
      domain: material.domain,
      sourceMaterialIds: [material.id],
      rationale: `《${material.title}》第 ${chItem.chapterNumber} 章设定为「接触过/半熟 (K2)」，仅在复杂变形或理解障碍时点拨。`,
      formulaLatex: chItem.keyFormulasLatex[0],
    })),
    ...unreadChs.map((chItem) => ({
      id: `kn-${material.id}-ch-${chItem.chapterNumber}`,
      conceptNameZh: `未读第 ${chItem.chapterNumber} 章：${chItem.chapterTitleZh}`,
      conceptNameEn: `Unread Ch.${chItem.chapterNumber}: ${chItem.chapterTitleEn}`,
      level: 'K3' as KnowledgeLevel,
      epistemicStatus: '未知知识' as EpistemicStatus,
      domain: material.domain,
      sourceMaterialIds: [material.id],
      rationale: `《${material.title}》第 ${chItem.chapterNumber} 章处于未读范围，涉及「${chItem.coreConcepts.join('、')}」时必须提供深度批注。`,
      formulaLatex: chItem.keyFormulasLatex[0],
    })),
  ];

  return { updatedMaterial, rebuiltNodesForMaterial };
}

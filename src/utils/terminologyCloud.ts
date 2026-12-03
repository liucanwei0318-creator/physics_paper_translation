import type {
  KnowledgeLevel,
  KnowledgeNode,
  TerminologyEntry,
  TranslatedPaperDocument,
} from '../types/physics.ts';

export interface TerminologyCloudItem {
  id: string;
  termZh: string;
  termEn: string;
  frequency: number;
  weightScore: number;
  fontSizePx: number;
  fontWeight: 500 | 600 | 700;
  knowledgeLevel: KnowledgeLevel;
  category: string;
  firstAppearanceSection: string;
  definitionSummary: string;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function singularizeEnglishWord(word: string): string {
  if (word.length <= 3) return word;
  // Preserve words naturally ending in -ics, -sis, -ss, -us (e.g. physics, dynamics, basis,ads, torus, mass)
  if (/(?:ics|sis|ss|us|is|os)$/.test(word)) return word;
  if (/ies$/.test(word) && word.length > 4) {
    return `${word.slice(0, -3)}y`;
  }
  if (/(?:ches|shes|xes|zes)$/.test(word)) {
    return word.slice(0, -2);
  }
  if (/s$/.test(word)) {
    return word.slice(0, -1);
  }
  return word;
}

/**
 * Produces normalized Chinese and English canonical keys so variations such as
 * "Minimal Surface" vs "Minimal Surfaces" or "Conformal Field Theory (CFT)" vs "Conformal Field Theory"
 * or identical Chinese terms ("共形场论", "全息对偶") merge cleanly without duplication.
 */
export function canonicalizePhysicsTermKeys(
  termZh: string | undefined,
  termEn: string | undefined
): { zhKey: string; enKey: string } {
  const zhKey = (termZh || '')
    .replace(/（[^）]*）|\([^)]*\)/g, '')
    .replace(/[\s\-_·•,，.。/]+/g, '')
    .toLowerCase()
    .trim();

  const enClean = (termEn || '')
    .toLowerCase()
    .replace(/\([^)]*\)|（[^）]*）/g, ' ')
    .replace(/[-_/]+/g, ' ')
    .replace(/[^a-z0-9\s+]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const enKey = enClean
    ? enClean
        .split(' ')
        .filter((w) => w !== 'the' && w !== 'a' && w !== 'an')
        .map(singularizeEnglishWord)
        .join(' ')
    : '';

  return { zhKey, enKey };
}

const LEVEL_RANK: Record<KnowledgeLevel, number> = {
  K4: 4,
  K3: 3,
  K2: 2,
  K1: 1,
};

/**
 * Deduplicates terminology table entries across chunks when either canonical Chinese term
 * or canonical singularized English term matches, filtering out administrative noise.
 */
export function deduplicateTerminologyEntries(
  entries: TerminologyEntry[]
): TerminologyEntry[] {
  if (!Array.isArray(entries) || entries.length === 0) return [];
  const deduped: TerminologyEntry[] = [];
  const zhIndexMap = new Map<string, number>();
  const enIndexMap = new Map<string, number>();

  for (const raw of entries) {
    if (!raw || typeof raw !== 'object') continue;
    if (
      isNonPhysicsAdministrativeTerm(
        raw.termZh,
        raw.termEn,
        raw.category,
        raw.definitionSummary
      )
    ) {
      continue;
    }
    const { zhKey, enKey } = canonicalizePhysicsTermKeys(raw.termZh, raw.termEn);
    if (!zhKey && !enKey) continue;

    const existingIdx =
      (zhKey.length >= 2 ? zhIndexMap.get(zhKey) : undefined) ??
      (enKey.length >= 3 ? enIndexMap.get(enKey) : undefined);

    if (existingIdx !== undefined) {
      const prev = deduped[existingIdx];
      const nextLevel =
        (LEVEL_RANK[raw.knowledgeLevel] || 0) > (LEVEL_RANK[prev.knowledgeLevel] || 0)
          ? raw.knowledgeLevel
          : prev.knowledgeLevel;
      const richerDef =
        (raw.definitionSummary || '').length > (prev.definitionSummary || '').length
          ? raw.definitionSummary
          : prev.definitionSummary;
      const cleanerEn =
        prev.termEn && !/\(/.test(prev.termEn)
          ? prev.termEn
          : raw.termEn || prev.termEn;
      deduped[existingIdx] = {
        ...prev,
        termZh: prev.termZh || raw.termZh,
        termEn: cleanerEn,
        knowledgeLevel: nextLevel,
        definitionSummary: richerDef,
      };
      if (zhKey.length >= 2) zhIndexMap.set(zhKey, existingIdx);
      if (enKey.length >= 3) enIndexMap.set(enKey, existingIdx);
    } else {
      const idx = deduped.length;
      deduped.push({
        ...raw,
        termZh: (raw.termZh || '').trim(),
        termEn: (raw.termEn || '').trim(),
      });
      if (zhKey.length >= 2) zhIndexMap.set(zhKey, idx);
      if (enKey.length >= 3) enIndexMap.set(enKey, idx);
    }
  }

  return deduped;
}

/**
 * Deterministically identifies non-physics administrative, funding, grant, or acknowledgment
 * entities (e.g. DFG, NSF, ERC, Excellence Cluster, 德国研究联合会, 科研组织) so they never pollute
 * the physics terminology table or word cloud.
 */
export function isNonPhysicsAdministrativeTerm(
  termZh: string,
  termEn: string,
  category: string = '',
  definitionSummary: string = ''
): boolean {
  const zh = (termZh || '').trim();
  const en = (termEn || '').trim();
  const cat = (category || '').trim();
  const def = (definitionSummary || '').trim();

  if (!zh && !en) return true;

  const combined = `${zh} ${en} ${cat}`.toLowerCase();

  // Administrative / funding / organization keywords in Chinese
  if (
    /研究联合会|基金会|卓越集群|科研组织|资助机构|资助项目|项目编号|科学基金|国家自然科学|教育部|研究院|大学|研究所|致谢|感谢|奖学金|合作组织/.test(
      `${zh} ${cat} ${def}`
    )
  ) {
    return true;
  }

  // Administrative / funding / organization keywords in English
  if (
    /\b(?:dfg|deutsche forschungsgemeinschaft|excellence cluster|cluster of excellence|origins|nsf|national science foundation|erc|european research council|doe|department of energy|cern grant|grant|funding|acknowledg(?:e)?ments?|research organization|research council|foundation|ministry|university|institute of technology|fellowship|contract no)\b/i.test(
      combined
    )
  ) {
    return true;
  }

  return false;
}

/**
 * Counts how many times a bilingual physics term appears across the full translated paper
 * (abstract, section titles, translated prose, original excerpts, and annotations).
 */
export function countTermOccurrencesInPaper(
  doc: TranslatedPaperDocument,
  termZh: string,
  termEn: string
): number {
  const zhCorpusParts: string[] = [doc.titleZh || '', doc.abstractZh || ''];
  const enCorpusParts: string[] = [doc.titleEn || ''];

  for (const sec of doc.sections || []) {
    zhCorpusParts.push(sec.titleZh || '');
    enCorpusParts.push(sec.titleEn || '');
    for (const para of sec.paragraphs || []) {
      zhCorpusParts.push(para.translatedZhText || '');
      enCorpusParts.push(para.originalEnExcerpt || '');
      for (const eq of para.equations || []) {
        enCorpusParts.push(eq.latex || '');
      }
      for (const ann of para.annotations || []) {
        zhCorpusParts.push(
          ann.targetConceptZh || '',
          ann.whatItIs || '',
          ann.whyHereAndRole || '',
          ann.mathOrPhysicalMechanism || '',
          ann.impactOnSubsequentArgs || ''
        );
        enCorpusParts.push(ann.targetConceptEn || '');
      }
    }
  }

  const zhCorpus = zhCorpusParts.join('\n');
  const enCorpus = enCorpusParts.join('\n');

  let count = 0;
  const trimmedZh = termZh.trim();
  if (trimmedZh.length >= 2) {
    const zhMatches = zhCorpus.match(new RegExp(escapeRegExp(trimmedZh), 'g'));
    if (zhMatches) count += zhMatches.length;
  }

  const trimmedEn = termEn.trim();
  if (trimmedEn.length >= 2) {
    const enMatches = enCorpus.match(
      new RegExp(`\\b${escapeRegExp(trimmedEn)}\\b`, 'gi')
    );
    if (enMatches) count += enMatches.length;
  }

  return Math.max(1, count);
}

/**
 * Builds deterministic, weighted word cloud items from the paper's terminology table,
 * annotation target concepts, and matching knowledge nodes.
 */
export function buildTerminologyCloudItems(
  doc: TranslatedPaperDocument,
  knowledgeNodes: KnowledgeNode[] = []
): TerminologyCloudItem[] {
  const nodeLevelByKey = new Map<string, KnowledgeLevel>();
  for (const node of knowledgeNodes) {
    nodeLevelByKey.set(node.conceptNameZh.trim(), node.level);
    if (node.conceptNameEn) {
      nodeLevelByKey.set(node.conceptNameEn.trim().toLowerCase(), node.level);
    }
  }

  const resolveLevel = (
    termZh: string,
    termEn: string,
    fallback: KnowledgeLevel
  ): KnowledgeLevel => {
    return (
      nodeLevelByKey.get(termZh.trim()) ||
      nodeLevelByKey.get(termEn.trim().toLowerCase()) ||
      fallback
    );
  };

  const candidatesList: Array<{
    key: string;
    termZh: string;
    termEn: string;
    knowledgeLevel: KnowledgeLevel;
    category: string;
    firstAppearanceSection: string;
    definitionSummary: string;
    annotationBoost: number;
  }> = [];
  const zhToCandidateIdx = new Map<string, number>();
  const enToCandidateIdx = new Map<string, number>();

  const upsertCandidate = (candidate: {
    termZh: string;
    termEn: string;
    knowledgeLevel: KnowledgeLevel;
    category: string;
    firstAppearanceSection: string;
    definitionSummary: string;
    annotationBoost: number;
  }) => {
    const { zhKey, enKey } = canonicalizePhysicsTermKeys(
      candidate.termZh,
      candidate.termEn
    );
    const primaryKey = enKey || zhKey;
    if (!primaryKey) return;

    const existingIdx =
      (zhKey.length >= 2 ? zhToCandidateIdx.get(zhKey) : undefined) ??
      (enKey.length >= 3 ? enToCandidateIdx.get(enKey) : undefined);

    if (existingIdx !== undefined) {
      const existing = candidatesList[existingIdx];
      existing.annotationBoost += candidate.annotationBoost;
      if (
        (LEVEL_RANK[candidate.knowledgeLevel] || 0) >
        (LEVEL_RANK[existing.knowledgeLevel] || 0)
      ) {
        existing.knowledgeLevel = candidate.knowledgeLevel;
      }
      if (!existing.definitionSummary && candidate.definitionSummary) {
        existing.definitionSummary = candidate.definitionSummary;
      }
      if (!existing.termEn && candidate.termEn) {
        existing.termEn = candidate.termEn;
      }
      if (zhKey.length >= 2) zhToCandidateIdx.set(zhKey, existingIdx);
      if (enKey.length >= 3) enToCandidateIdx.set(enKey, existingIdx);
    } else {
      const idx = candidatesList.length;
      candidatesList.push({
        key: primaryKey,
        ...candidate,
      });
      if (zhKey.length >= 2) zhToCandidateIdx.set(zhKey, idx);
      if (enKey.length >= 3) enToCandidateIdx.set(enKey, idx);
    }
  };

  for (const term of deduplicateTerminologyEntries(doc.terminologyTable || [])) {
    upsertCandidate({
      termZh: term.termZh.trim(),
      termEn: term.termEn.trim(),
      knowledgeLevel: resolveLevel(term.termZh, term.termEn, term.knowledgeLevel),
      category: term.category || '核心术语',
      firstAppearanceSection: term.firstAppearanceSection || '§1',
      definitionSummary: term.definitionSummary || '',
      annotationBoost: 0,
    });
  }

  // Enrich with annotation concepts so even sparse terminology tables yield a rich cloud
  for (const sec of doc.sections || []) {
    for (const para of sec.paragraphs || []) {
      for (const ann of para.annotations || []) {
        if (
          isNonPhysicsAdministrativeTerm(
            ann.targetConceptZh,
            ann.targetConceptEn,
            ann.type,
            ann.whatItIs
          )
        ) {
          continue;
        }
        upsertCandidate({
          termZh: ann.targetConceptZh.trim(),
          termEn: ann.targetConceptEn.trim(),
          knowledgeLevel: resolveLevel(
            ann.targetConceptZh,
            ann.targetConceptEn,
            ann.knowledgeLevelTag
          ),
          category: ann.type || '精准批注概念',
          firstAppearanceSection: `§${sec.sectionNumber}.${para.paragraphIndex}`,
          definitionSummary: ann.whatItIs || '',
          annotationBoost: 2,
        });
      }
    }
  }

  const scored = candidatesList.map(({ key, ...item }) => {
    const frequency = countTermOccurrencesInPaper(doc, item.termZh, item.termEn);
    const levelBonus =
      item.knowledgeLevel === 'K4' ? 3 : item.knowledgeLevel === 'K3' ? 2 : 0;
    const weightScore = frequency + item.annotationBoost + levelBonus;

    return {
      id: `cloud-${key.replace(/[^a-z0-9\u4e00-\u9fa5]+/gi, '-')}`,
      ...item,
      frequency,
      weightScore,
    };
  });

  if (scored.length === 0) return [];

  const minScore = Math.min(...scored.map((s) => s.weightScore));
  const maxScore = Math.max(...scored.map((s) => s.weightScore));
  const span = Math.max(1, maxScore - minScore);

  const normalized: TerminologyCloudItem[] = scored
    .sort((a, b) => b.weightScore - a.weightScore || b.frequency - a.frequency)
    .slice(0, 28)
    .map((item) => {
      const ratio = maxScore === minScore ? 0.5 : (item.weightScore - minScore) / span;
      const fontSizePx = Math.round(13 + ratio * 13); // 13px to 26px
      const fontWeight: 500 | 600 | 700 =
        ratio >= 0.65 ? 700 : ratio >= 0.3 ? 600 : 500;

      return {
        id: item.id,
        termZh: item.termZh,
        termEn: item.termEn,
        frequency: item.frequency,
        weightScore: item.weightScore,
        fontSizePx,
        fontWeight,
        knowledgeLevel: item.knowledgeLevel,
        category: item.category,
        firstAppearanceSection: item.firstAppearanceSection,
        definitionSummary: item.definitionSummary,
      };
    });

  // Deterministic center-out interleaving so high-frequency terms sit near the visual center
  // rather than all stacking at the top-left corner.
  const arranged: TerminologyCloudItem[] = [];
  normalized.forEach((item, index) => {
    if (index % 2 === 0) {
      arranged.push(item);
    } else {
      arranged.unshift(item);
    }
  });

  return arranged;
}

export function filterTerminologyCloudItems(
  items: TerminologyCloudItem[],
  levelFilter: 'ALL' | KnowledgeLevel
): TerminologyCloudItem[] {
  if (levelFilter === 'ALL') return items;
  return items.filter((item) => item.knowledgeLevel === levelFilter);
}

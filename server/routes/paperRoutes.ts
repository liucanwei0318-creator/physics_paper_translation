import express from 'express';
import { extractImages, extractText, extractTextItems, inspectPages } from 'unpdf';
import {
  extractDoiFromQuery,
  normalizeExtractedPdfText,
  encodeFigureMarker,
} from '../../src/utils/arxivParser.ts';
import {
  reconstructPageTextFromItems,
  groupPagesIntoBatches,
} from '../../src/utils/pdfColumnLayout.ts';
import { extractStreamingChinesePreview } from '../../src/utils/streamingJsonPreview.ts';
import {
  getAnnotationDetailProfile,
  normalizeAnnotationDetailLevel,
} from '../../src/utils/annotationSettings.ts';
import {
  cleanAndParseJson,
  buildDegradedMeta,
} from '../../src/utils/geminiDiagnostics.ts';
import {
  splitPaperIntoSectionChunks,
  buildFallbackSectionFromChunk,
  normalizeTranslatedSection,
  prepareChunkParagraphsWithoutRawFigureUrls,
  attachFiguresToTranslatedSection,
} from '../../src/utils/paperChunker.ts';
import { isNonPhysicsAdministrativeTerm } from '../../src/utils/terminologyCloud.ts';
import {
  validateAllowedArxivAssetUrl,
  validateStrictArxivId,
} from '../../src/utils/urlSafety.ts';
import type {
  GenerationMeta,
  PaperFigureItem,
  PaperSectionChunk,
  SelectableGeminiModel,
  TranslatedSection,
  TerminologyEntry,
} from '../../src/types/physics.ts';
import {
  ACADEMIC_USER_AGENT,
  generateStreamWithCascadeDetailed,
  generateWithCascadeDetailed,
  type CascadeGenerationResult,
} from '../geminiClient.ts';
import {
  type GroundingSource,
  searchArxivApi,
  searchCrossRefApi,
  fetchArxivFullTextById,
} from '../academicApis.ts';
import {
  buildPreAnalysisPrompt,
  buildFullTranslationPrompt,
  buildChunkTranslationPrompt,
  buildPdfReconstructionPrompt,
  buildPdfBatchContinuationPrompt,
} from '../prompts.ts';

function isGenericPlaceholderTitle(title?: string): boolean {
  const clean = (title || '').trim();
  if (!clean) return true;
  return /^(?:theoretical physics (?:paper|manuscript)|untitled(?: paper| manuscript)?|manuscript|paper)$/i.test(
    clean
  );
}

interface PreparedChunkTranslation {
  chunk: PaperSectionChunk;
  prompt: string;
  sanitizedChunkText: string;
  figuresByParaIndex: Map<number, PaperFigureItem[]>;
}

function prepareChunkTranslationWork(rawBody: unknown):
  | { ok: true; value: PreparedChunkTranslation }
  | { ok: false; status: number; error: string } {
  const body = (rawBody || {}) as {
    chunk?: PaperSectionChunk;
    titleEn?: string;
    titleZh?: string;
    authors?: string;
    materials?: Array<{
      title: string;
      readScope: string;
      parsedScopeSummary?: string;
      explicitMastered: string[];
      unlearnedOrSkipped: string[];
    }>;
    knowledgeNodes?: Array<{
      conceptNameZh: string;
      conceptNameEn: string;
      level: string;
    }>;
    annotationDetailLevel?: number;
    includeAbstract?: boolean;
  };

  const { chunk, titleEn = '', titleZh, authors, materials, knowledgeNodes, annotationDetailLevel, includeAbstract } =
    body;

  if (!chunk || !chunk.rawChunkText || !chunk.rawChunkText.trim()) {
    return { ok: false, status: 400, error: '缺少待翻译的论文章节切片文本。' };
  }

  const detailLevel = normalizeAnnotationDetailLevel(annotationDetailLevel);
  const k1Summary = (knowledgeNodes || [])
    .filter((n) => n.level === 'K1')
    .map((n) => `${n.conceptNameZh} (${n.conceptNameEn})`)
    .join('；');
  const k2Summary = (knowledgeNodes || [])
    .filter((n) => n.level === 'K2')
    .map((n) => `${n.conceptNameZh} (${n.conceptNameEn})`)
    .join('；');
  const k3k4Summary = (knowledgeNodes || [])
    .filter((n) => n.level === 'K3' || n.level === 'K4')
    .map((n) => `${n.conceptNameZh} (${n.conceptNameEn})`)
    .join('；');
  const materialsContext = (materials || [])
    .map((m) => `《${m.title}》(录入范围: ${m.readScope}; ${m.parsedScopeSummary || ''})`)
    .join('；');

  const preparedFigs = prepareChunkParagraphsWithoutRawFigureUrls(chunk.rawChunkText);

  const prompt = buildChunkTranslationPrompt({
    chunk,
    titleEn,
    titleZh,
    authors,
    materialsContext,
    k1Summary,
    k2Summary,
    k3k4Summary,
    detailLevel,
    includeAbstract,
    hasFigures: preparedFigs.allFigures.length > 0,
    sourceParagraphCount: preparedFigs.sourceParagraphCount,
    numberedSourceText: preparedFigs.numberedSourceText,
  });

  return {
    ok: true,
    value: {
      chunk,
      prompt,
      sanitizedChunkText: preparedFigs.sanitizedText,
      figuresByParaIndex: preparedFigs.figuresByParaIndex,
    },
  };
}

function finalizeChunkTranslationOutcome(
  prepared: PreparedChunkTranslation,
  aiRes: CascadeGenerationResult
) {
  const { chunk, sanitizedChunkText, figuresByParaIndex } = prepared;
  let effectiveMeta = aiRes.meta;

  if (aiRes.text) {
    const parsedRes = cleanAndParseJson<{
      titleZh?: string;
      translatedAbstractZh?: string;
      figureCaptionsZh?: Record<string, string>;
      section?: TranslatedSection;
      terminologyItems?: TerminologyEntry[];
    }>(aiRes.text);

    if (
      parsedRes.ok &&
      parsedRes.data.section &&
      Array.isArray(parsedRes.data.section.paragraphs) &&
      parsedRes.data.section.paragraphs.length > 0
    ) {
      let sec = normalizeTranslatedSection(parsedRes.data.section, chunk.chunkIndex);
      sec = attachFiguresToTranslatedSection(
        sec,
        figuresByParaIndex,
        parsedRes.data.figureCaptionsZh
      );

      const sourceDisplayEqs = [...sanitizedChunkText.matchAll(/\$\$([\s\S]+?)\$\$/g)]
        .map((m) => m[1].trim())
        .filter(Boolean);
      const existingEqLatexSet = new Set(
        sec.paragraphs.flatMap((p) => (p.equations || []).map((e) => e.latex.replace(/\s+/g, '')))
      );
      if (sourceDisplayEqs.length > 0 && sec.paragraphs.length > 0) {
        const missingEqs = sourceDisplayEqs.filter(
          (eq) => !existingEqLatexSet.has(eq.replace(/\s+/g, ''))
        );
        if (missingEqs.length > 0) {
          const targetPara = sec.paragraphs[0];
          const baseEqs = Array.isArray(targetPara.equations) ? [...targetPara.equations] : [];
          missingEqs.forEach((latex, idx) => {
            baseEqs.push({
              number: `${chunk.sectionNumber || chunk.chunkIndex + 1}.${baseEqs.length + idx + 1}`,
              latex,
            });
          });
          targetPara.equations = baseEqs;
        }
      }

      const cleanTerms = Array.isArray(parsedRes.data.terminologyItems)
        ? parsedRes.data.terminologyItems.filter(
            (t) =>
              !isNonPhysicsAdministrativeTerm(
                t.termZh,
                t.termEn,
                t.category,
                t.definitionSummary
              )
          )
        : [];

      return {
        chunkIndex: chunk.chunkIndex,
        sectionNumber: sec.sectionNumber || chunk.sectionNumber,
        sectionTitleEn: sec.titleEn || chunk.sectionTitleEn,
        status: 'completed' as const,
        titleZh: parsedRes.data.titleZh,
        translatedAbstractZh: parsedRes.data.translatedAbstractZh,
        section: {
          ...sec,
          chunkIndex: chunk.chunkIndex,
          generationMeta: effectiveMeta,
        },
        terminologyItems: cleanTerms,
        generationMeta: effectiveMeta,
      };
    }

    effectiveMeta = buildDegradedMeta(
      'PARSE_ERROR',
      parsedRes.ok ? '模型返回的章节段落数组为空' : parsedRes.error,
      true
    );
  }

  const fallbackSection = buildFallbackSectionFromChunk(
    chunk,
    effectiveMeta.reason,
    effectiveMeta
  );

  return {
    chunkIndex: chunk.chunkIndex,
    sectionNumber: chunk.sectionNumber,
    sectionTitleEn: chunk.sectionTitleEn,
    status: 'degraded' as const,
    section: fallbackSection,
    terminologyItems: [],
    generationMeta: effectiveMeta,
    errorMessage: effectiveMeta.reason,
  };
}

export function registerPaperRoutes(app: express.Express): void {
  // 1. SSRF-Safe Upstream Image Proxy for ar5iv / arxiv.org paper figures
  app.get('/api/arxiv-asset', async (req, res) => {
    try {
      const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
      let currentUrl = validateAllowedArxivAssetUrl(rawUrl);
      if (!currentUrl) {
        res.status(400).json({ error: '仅允许代理官方 arXiv / ar5iv 安全 HTTPS 图片资源。' });
        return;
      }

      let upstreamResp: globalThis.Response | null = null;
      for (let hops = 0; hops <= 2; hops++) {
        upstreamResp = await fetch(currentUrl, {
          headers: {
            'User-Agent': ACADEMIC_USER_AGENT,
            Accept: 'image/*,*/*;q=0.8',
          },
          redirect: 'manual',
          signal: AbortSignal.timeout(12_000),
        });
        if (upstreamResp.status >= 300 && upstreamResp.status < 400) {
          const location = upstreamResp.headers.get('location');
          if (!location) break;
          let resolvedNext = '';
          try {
            resolvedNext = new URL(location, currentUrl).toString();
          } catch {
            resolvedNext = '';
          }
          const validatedNext = validateAllowedArxivAssetUrl(resolvedNext);
          if (!validatedNext) {
            res.status(403).json({ error: '上游重定向至非受信域名，已拦截。' });
            return;
          }
          currentUrl = validatedNext;
          continue;
        }
        break;
      }

      if (!upstreamResp || !upstreamResp.ok) {
        res.status(404).json({ error: '未能加载原论文插图资源。' });
        return;
      }

      const contentType = (upstreamResp.headers.get('content-type') || '').toLowerCase();
      if (!contentType.startsWith('image/')) {
        res.status(415).json({ error: '目标资源不是有效图片类型。' });
        return;
      }

      const arrayBuf = await upstreamResp.arrayBuffer();
      if (arrayBuf.byteLength > 10 * 1024 * 1024) {
        res.status(413).json({ error: '单张论文插图超出 10 MB 安全限制。' });
        return;
      }

      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
      res.send(Buffer.from(arrayBuf));
    } catch {
      res.status(502).json({ error: '代理拉取 ar5iv 论文插图超时或失败。' });
    }
  });
  // 2. Fetch Full arXiv Paper (Metadata + ar5iv HTML / LaTeX Sections) - supports both POST and GET
  const handleFetchArxivRequest = async (req: express.Request, res: express.Response) => {
    try {
      const bodyObj = (req.body || {}) as { arxivInput?: string; id?: string; query?: string };
      const queryObj = (req.query || {}) as { arxivInput?: string; id?: string; query?: string };
      const arxivInput =
        bodyObj.arxivInput ||
        bodyObj.id ||
        bodyObj.query ||
        queryObj.arxivInput ||
        queryObj.id ||
        queryObj.query ||
        '';
      if (!arxivInput || !String(arxivInput).trim()) {
        res.status(400).json({ error: '请输入有效的 arXiv 编号（如 hep-th/0603001 或 2301.00001）或英文论文标题。' });
        return;
      }

      const paperData = await fetchArxivFullTextById(String(arxivInput).trim());
      if (!paperData) {
        res.status(404).json({
          error: `未在 arXiv 官方库中找到「${arxivInput}」，请检查编号格式或直接粘贴英文论文正文。`,
        });
        return;
      }

      res.json(paperData);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'arXiv 论文拉取失败';
      res.status(500).json({ error: msg });
    }
  };
  app.post('/api/fetch-arxiv', handleFetchArxivRequest);
  app.get('/api/fetch-arxiv', handleFetchArxivRequest);

  // 5. Paper Pre-Analysis & Translation Endpoint (Stages 2 & 3)
  app.post('/api/process-custom-paper', async (req, res) => {
    try {
      const {
        mode,
        titleEn,
        authors,
        arxivIdOrDoi,
        rawEnglishText,
        materials,
        knowledgeNodes,
        annotationDetailLevel,
      } = req.body as {
        mode: 'pre_analyze' | 'translate_full';
        titleEn?: string;
        authors?: string;
        arxivIdOrDoi?: string;
        rawEnglishText: string;
        materials?: Array<{
          title: string;
          readScope: string;
          parsedScopeSummary?: string;
          explicitMastered: string[];
          unlearnedOrSkipped: string[];
        }>;
        knowledgeNodes: Array<{
          conceptNameZh: string;
          conceptNameEn: string;
          level: string;
          epistemicStatus: string;
          rationale?: string;
        }>;
        annotationDetailLevel?: number;
      };

      const detailLevel = normalizeAnnotationDetailLevel(annotationDetailLevel);
      const detailProfile = getAnnotationDetailProfile(detailLevel);

      if (!rawEnglishText || !rawEnglishText.trim()) {
        res.status(400).json({ error: '请提供待分析或翻译的英文理论物理论文内容。' });
        return;
      }

      const trimmedTitle = (titleEn || '').trim();
      const trimmedId = (arxivIdOrDoi || '').trim();
      const textHead = rawEnglishText.slice(0, 1500);
      const extractedDoi = extractDoiFromQuery(textHead);
      const arxivInTextMatch = textHead.match(
        /arXiv:\s*(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+\/\d{7}(?:v\d+)?)/i
      );
      const extractedArxiv = arxivInTextMatch ? validateStrictArxivId(arxivInTextMatch[1]) : null;

      let groundingSources: GroundingSource[] = [];
      let arxivSources: GroundingSource[] = [];

      const searchSeed =
        trimmedId ||
        (!isGenericPlaceholderTitle(trimmedTitle) ? trimmedTitle : '') ||
        extractedDoi ||
        extractedArxiv ||
        '';

      if (searchSeed) {
        const [arx, cr] = await Promise.all([
          searchArxivApi(searchSeed, 3),
          searchCrossRefApi(searchSeed, 2),
        ]);
        arxivSources = arx;
        groundingSources = [...arx, ...cr];
      }

      const k1Summary = (knowledgeNodes || [])
        .filter((n) => n.level === 'K1')
        .map((n) => `${n.conceptNameZh} (${n.conceptNameEn})`)
        .join('；');
      const k2Summary = (knowledgeNodes || [])
        .filter((n) => n.level === 'K2')
        .map((n) => `${n.conceptNameZh} (${n.conceptNameEn})`)
        .join('；');
      const k3k4Summary = (knowledgeNodes || [])
        .filter((n) => n.level === 'K3' || n.level === 'K4')
        .map((n) => `${n.conceptNameZh} (${n.conceptNameEn})`)
        .join('；');
      const materialsContext = (materials || [])
        .map(
          (m) =>
            `《${m.title}》(录入范围: ${m.readScope}; ${m.parsedScopeSummary || ''}; 已掌握: ${m.explicitMastered.slice(0, 4).join(',')}; 未读缺口: ${m.unlearnedOrSkipped.slice(0, 4).join(',')})`
        )
        .join('；');

      let effectiveMeta: GenerationMeta = buildDegradedMeta(
        'UNKNOWN_ERROR',
        '尚未调用 Gemini 生成',
        true
      );

      const resolvedDisplayTitleEn =
        !isGenericPlaceholderTitle(trimmedTitle)
          ? trimmedTitle
          : '未指定标题的理论物理英文片段';

      if (mode === 'pre_analyze') {
        const prompt = buildPreAnalysisPrompt({
          materialsContext,
          k1Summary,
          k2Summary,
          k3k4Summary,
          detailLevel,
          titleEn: !isGenericPlaceholderTitle(trimmedTitle) ? trimmedTitle : undefined,
          authors,
          arxivIdOrDoi: trimmedId || undefined,
          rawEnglishText,
        });

        const aiRes = await generateWithCascadeDetailed(prompt, { jsonMode: true });
        effectiveMeta = aiRes.meta;

        if (aiRes.text) {
          const parsedRes = cleanAndParseJson<{
            titleZh?: string;
            authors?: string;
            researchDirection?: string;
            overallDifficulty?: string;
            coreInnovationSummary?: string;
            mathPrerequisitesRequired?: unknown[];
            sectionGaps?: unknown[];
          }>(aiRes.text);
          if (parsedRes.ok) {
            const parsed = parsedRes.data;
            res.json({
              preAnalysis: {
                paperId: `paper-${Date.now()}`,
                titleEn: resolvedDisplayTitleEn,
                titleZh: parsed.titleZh || '理论物理论文预分析报告',
                authors: parsed.authors || authors || 'Original Authors',
                arxivIdOrDoi: trimmedId || (arxivSources[0]?.uri ?? '未提供文献标识'),
                researchDirection: parsed.researchDirection || '理论物理',
                overallDifficulty: parsed.overallDifficulty || '研究生高阶水平',
                coreInnovationSummary: parsed.coreInnovationSummary || '',
                mathPrerequisitesRequired: Array.isArray(parsed.mathPrerequisitesRequired)
                  ? parsed.mathPrerequisitesRequired
                  : [],
                sectionGaps: Array.isArray(parsed.sectionGaps) ? parsed.sectionGaps : [],
                confirmedByUser: false,
                groundingSources,
                generationMeta: effectiveMeta,
              },
            });
            return;
          }
          effectiveMeta = buildDegradedMeta('PARSE_ERROR', parsedRes.error, true);
        }
      } else {
        const prompt = buildFullTranslationPrompt({
          materialsContext,
          k1Summary,
          k2Summary,
          k3k4Summary,
          detailLevel,
          titleEn: resolvedDisplayTitleEn,
          authors,
          arxivIdOrDoi: trimmedId || undefined,
          rawEnglishText,
        });

        const aiRes = await generateWithCascadeDetailed(prompt, { jsonMode: true, timeoutMs: 60000 });
        effectiveMeta = aiRes.meta;
        if (aiRes.text) {
          const parsedRes = cleanAndParseJson<{
            titleZh?: string;
            authors?: string;
            institutionOrJournal?: string;
            abstractZh?: string;
            sections?: TranslatedSection[];
            terminologyTable?: TerminologyEntry[];
            citations?: unknown[];
          }>(aiRes.text);
          if (parsedRes.ok) {
            const parsed = parsedRes.data;
            res.json({
              translatedDoc: {
                paperId: `doc-${Date.now()}`,
                titleZh: parsed.titleZh || '理论物理论文中文深度批注文稿',
                titleEn: resolvedDisplayTitleEn,
                authors: parsed.authors || authors || 'Paper Authors',
                institutionOrJournal: parsed.institutionOrJournal || '理论物理学术论文 / arXiv',
                arxivIdOrDoi: trimmedId || '未提供文献标识',
                abstractZh: parsed.abstractZh || '',
                sections: Array.isArray(parsed.sections) ? parsed.sections : [],
                terminologyTable: Array.isArray(parsed.terminologyTable)
                  ? parsed.terminologyTable
                  : [],
                citations: Array.isArray(parsed.citations) ? parsed.citations : [],
                groundingSources,
                generationMeta: effectiveMeta,
              },
            });
            return;
          }
          effectiveMeta = buildDegradedMeta('PARSE_ERROR', parsedRes.error, true);
        }
      }

      const detectedChunks = splitPaperIntoSectionChunks(rawEnglishText, {
        fallbackTitleEn: !isGenericPlaceholderTitle(trimmedTitle)
          ? trimmedTitle
          : 'Main Theoretical Formulation',
      });

      if (mode === 'pre_analyze') {
        res.json({
          preAnalysis: {
            paperId: `paper-${Date.now()}`,
            titleEn: resolvedDisplayTitleEn,
            titleZh: `${resolvedDisplayTitleEn}（本地章节结构预分析）`,
            authors: authors || 'Original Authors',
            arxivIdOrDoi: trimmedId || '未提供文献标识',
            researchDirection: '理论物理（待 Gemini 实时细化）',
            overallDifficulty: '已按本地结构切分，待实时模型评估',
            coreInnovationSummary: `已自动识别出待译论文的 ${detectedChunks.length} 个章节切片。由于实时 Gemini 分析暂未就绪（${effectiveMeta.reason}），以下先列出从您原文提取的真实章节结构，您可直接点击重试获取完整语义缺口诊断，或确认后进入分节翻译。`,
            mathPrerequisitesRequired: [
              `已掌握 K1 基础（免批注）：${k1Summary || '已读章节内的基础工具'}`,
              `重点关注 K3/K4 缺口：${k3k4Summary || '超出已读章节范围的新推导与假设'}`,
            ],
            sectionGaps: detectedChunks.map((chunk) => ({
              sectionNumber: chunk.sectionNumber ? `第 ${chunk.sectionNumber} 节` : `第 ${chunk.chunkIndex + 1} 节`,
              sectionTitleEn: chunk.sectionTitleEn,
              sectionTitleZh: chunk.sectionTitleEn,
              difficulty: '高难核心' as const,
              k1ConceptsToSkip: k1Summary ? k1Summary.split('；').slice(0, 3) : ['已掌握基础'],
              k2ConceptsConditional: k2Summary ? k2Summary.split('；').slice(0, 2) : [],
              k3UnknownGaps: k3k4Summary
                ? k3k4Summary.split('；').slice(0, 3)
                : ['本节待实时翻译时对照 K3/K4 展开'],
              k4PaperSpecificInnovations: ['保留原文公式与核心论证结构'],
              plannedAnnotationCount: Math.max(
                1,
                Math.round(chunk.paragraphCount * detailProfile.annotationCountMultiplier)
              ),
              gapAnalysisSummary: `本地识别切片（约 ${chunk.charCount} 字符，${chunk.paragraphCount} 段），已按 Lv.${detailLevel} ${detailProfile.shortLabel} 策略排队。`,
            })),
            confirmedByUser: false,
            groundingSources,
            generationMeta: effectiveMeta,
          },
        });
      } else {
        const degradedSections = detectedChunks.map((chunk) =>
          buildFallbackSectionFromChunk(chunk, effectiveMeta.reason, effectiveMeta)
        );
        res.json({
          translatedDoc: {
            paperId: `doc-${Date.now()}`,
            titleZh: `${resolvedDisplayTitleEn}（降级原文保留视图）`,
            titleEn: resolvedDisplayTitleEn,
            authors: authors || 'Original Authors',
            institutionOrJournal: '理论物理学术文稿',
            arxivIdOrDoi: trimmedId || '未提供文献标识',
            abstractZh: `实时 Gemini 翻译未能完成（原因：${effectiveMeta.reason}）。系统已完整保留您导入的 ${detectedChunks.length} 个章节原文及行间公式，绝不使用无关范文替代；请点击上方或各章节「重试」按钮恢复实时中文深度批注。`,
            sections: degradedSections,
            terminologyTable: [],
            citations: groundingSources.map((s, i) => ({
              citeKey: `[${i + 1}]`,
              authorsAndYear: s.sourceType,
              title: s.title,
              doiOrArxiv: s.uri,
              status: '已核验' as const,
              verificationNote: s.snippet || '通过互联网学术数据库实时检索核验',
              url: s.uri,
            })),
            groundingSources,
            generationMeta: effectiveMeta,
            chunkStatusSummary: {
              totalChunks: detectedChunks.length,
              geminiChunks: 0,
              degradedChunks: detectedChunks.length,
              failedChunks: 0,
            },
          },
        });
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : '处理论文失败';
      res.status(500).json({ error: msg });
    }
  });

  // 5.5 Section-by-Section Chunked Paper Translation Endpoint (Standard + SSE Streaming)
  app.post('/api/translate-chunk', async (req, res) => {
    try {
      const prepared = prepareChunkTranslationWork(req.body);
      if (!prepared.ok) {
        res.status(prepared.status).json({ error: prepared.error });
        return;
      }

      const aiRes = await generateWithCascadeDetailed(prepared.value.prompt, {
        jsonMode: true,
        timeoutMs: 55_000,
      });
      res.json(finalizeChunkTranslationOutcome(prepared.value, aiRes));
    } catch (error) {
      const msg = error instanceof Error ? error.message : '单节论文翻译失败';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/translate-chunk-stream', async (req, res) => {
    const prepared = prepareChunkTranslationWork(req.body);
    if (!prepared.ok) {
      res.status(prepared.status).json({ error: prepared.error });
      return;
    }

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const writeSse = (event: string, payload: unknown) => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    const abortController = new AbortController();
    let clientClosed = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        clientClosed = true;
        abortController.abort();
      }
    });

    writeSse('status', {
      chunkIndex: prepared.value.chunk.chunkIndex,
      sectionNumber: prepared.value.chunk.sectionNumber,
      sectionTitleEn: prepared.value.chunk.sectionTitleEn,
      phase: 'connecting',
    });

    let lastEmitAt = 0;
    let activeModel: SelectableGeminiModel | undefined;

    try {
      const aiRes = await generateStreamWithCascadeDetailed(prepared.value.prompt, {
        jsonMode: true,
        timeoutMs: 55_000,
        signal: abortController.signal,
        onDelta: (_delta, accumulatedText, modelUsed) => {
          if (clientClosed) return;
          activeModel = modelUsed;
          const now = Date.now();
          if (now - lastEmitAt < 65) return;
          lastEmitAt = now;

          const preview = extractStreamingChinesePreview(accumulatedText);
          writeSse('delta', {
            chunkIndex: prepared.value.chunk.chunkIndex,
            modelUsed,
            charsReceived: accumulatedText.length,
            headingZh: preview.headingZh,
            previewZh: preview.previewZh,
            paragraphCount: preview.paragraphCount,
          });
        },
      });

      if (clientClosed) return;
      const finalOutcome = finalizeChunkTranslationOutcome(prepared.value, aiRes);
      if (activeModel && aiRes.text) {
        const finalPreview = extractStreamingChinesePreview(aiRes.text);
        if (finalPreview.previewZh) {
          writeSse('delta', {
            chunkIndex: prepared.value.chunk.chunkIndex,
            modelUsed: activeModel,
            charsReceived: aiRes.text.length,
            headingZh: finalPreview.headingZh,
            previewZh: finalPreview.previewZh,
            paragraphCount: finalPreview.paragraphCount,
          });
        }
      }
      writeSse('result', finalOutcome);
      res.end();
    } catch (error) {
      if (!clientClosed) {
        const msg = error instanceof Error ? error.message : '流式翻译执行失败';
        const failMeta = buildDegradedMeta('NETWORK_ERROR', msg, true);
        writeSse('result', {
          chunkIndex: prepared.value.chunk.chunkIndex,
          sectionNumber: prepared.value.chunk.sectionNumber,
          sectionTitleEn: prepared.value.chunk.sectionTitleEn,
          status: 'degraded',
          section: buildFallbackSectionFromChunk(prepared.value.chunk, msg, failMeta),
          terminologyItems: [],
          generationMeta: failMeta,
          errorMessage: msg,
        });
        res.end();
      }
    }
  });

  // 7. Parse Uploaded PDF Paper File (Coordinate Two-Column Sorter, Image Extraction & Multi-Batch Reconstruction)
  app.post('/api/parse-pdf', async (req, res) => {
    try {
      const { fileName, pdfBase64 } = req.body as {
        fileName?: string;
        pdfBase64?: string;
      };
      if (typeof pdfBase64 !== 'string' || !pdfBase64.trim()) {
        res.status(400).json({ error: '未收到有效的 PDF 文件内容。' });
        return;
      }

      const cleanBase64 = pdfBase64.replace(/^data:application\/pdf;base64,/, '').trim();
      const buffer = Buffer.from(cleanBase64, 'base64');
      const MAX_PDF_BYTES = 25 * 1024 * 1024;
      if (buffer.length === 0 || buffer.length > MAX_PDF_BYTES) {
        res.status(413).json({ error: 'PDF 文件大小无效或超出 25 MB 限制。' });
        return;
      }
      const headerProbe = buffer.subarray(0, Math.min(buffer.length, 1024)).toString('latin1');
      if (!headerProbe.includes('%PDF-')) {
        res.status(400).json({ error: '上传文件缺少标准 PDF 文件头（%PDF-），请确认选择的是有效 PDF 论文。' });
        return;
      }

      let rawExtractedText = '';
      let pageCount = 1;
      let isTwoColumnDetected = false;
      let isScannedPdf = false;
      const structuredPages: Array<{ pageNumber: number; text: string }> = [];
      const figureMarkersByPage = new Map<number, string[]>();

      try {
        const itemsRes = await extractTextItems(new Uint8Array(buffer));
        pageCount = Math.max(1, itemsRes.totalPages || itemsRes.items.length || 1);
        for (let pIdx = 0; pIdx < itemsRes.items.length; pIdx++) {
          const layout = reconstructPageTextFromItems(itemsRes.items[pIdx] || []);
          if (layout.isTwoColumn) isTwoColumnDetected = true;
          structuredPages.push({
            pageNumber: pIdx + 1,
            text: layout.text,
          });
        }
        rawExtractedText = structuredPages
          .map((p) => p.text)
          .filter(Boolean)
          .join('\n\n')
          .trim();
      } catch {
        // Fallback to flat text extraction if coordinate items fail
      }

      if (!rawExtractedText) {
        try {
          const pdfData = await extractText(new Uint8Array(buffer), { mergePages: false });
          const pagesArr = Array.isArray(pdfData.text) ? pdfData.text : [String(pdfData.text || '')];
          pageCount = pdfData.totalPages || pagesArr.length || 1;
          pagesArr.forEach((pText, idx) => {
            const norm = normalizeExtractedPdfText(pText || '');
            structuredPages.push({ pageNumber: idx + 1, text: norm });
          });
          rawExtractedText = structuredPages
            .map((p) => p.text)
            .filter(Boolean)
            .join('\n\n')
            .trim();
        } catch {
          const rawLatin = buffer.toString('latin1');
          const textChunks = [...rawLatin.matchAll(/\(([^()]{3,200})\)/g)]
            .map((m) => m[1].replace(/\\[nrt]/g, ' ').trim())
            .filter((s) => /[A-Za-z]{3,}/.test(s));
          rawExtractedText = normalizeExtractedPdfText(textChunks.join(' '));
          if (rawExtractedText) {
            structuredPages.push({ pageNumber: 1, text: rawExtractedText });
          }
        }
      }

      // Inspect scanned vs born-digital & extract embedded physical figures (PNG, <= 12 figs, <= 3.5 MB total)
      try {
        const inspected = await inspectPages(new Uint8Array(buffer));
        const totalCharsVisible = inspected.pages.reduce((s, p) => s + (p.textLength || 0), 0);
        const totalImagesVisible = inspected.pages.reduce((s, p) => s + (p.imageCount || 0), 0);
        isScannedPdf =
          inspected.totalPages > 0 &&
          totalCharsVisible / inspected.totalPages < 80 &&
          totalImagesVisible > 0;

        let extractedImgCount = 0;
        let extractedBase64Bytes = 0;
        const maxScanPages = Math.min(pageCount, 24);

        for (let pageNum = 1; pageNum <= maxScanPages; pageNum++) {
          if (extractedImgCount >= 12 || extractedBase64Bytes >= 3_500_000) break;
          const pageMeta = inspected.pages[pageNum - 1];
          if (!pageMeta || pageMeta.imageCount === 0) continue;

          const imgs = await extractImages(new Uint8Array(buffer), pageNum, { format: 'png' });
          const pageText =
            structuredPages.find((p) => p.pageNumber === pageNum)?.text || '';
          const captionMatches = [
            ...pageText.matchAll(/(?:Figure|Fig\.?)\s*([0-9]+(?:\.[0-9]+)?[A-Za-z]?)[:.\s]+([^\n]{8,240})/gi),
          ];

          let pageFigCursor = 0;
          for (const img of imgs) {
            if (extractedImgCount >= 12 || extractedBase64Bytes >= 3_500_000) break;
            if (img.width < 120 || img.height < 90) continue;
            if (img.data.byteLength < 1200 || img.data.byteLength > 450_000) continue;

            const b64 = Buffer.from(img.data).toString('base64');
            if (extractedBase64Bytes + b64.length > 3_500_000) break;

            const capInfo = captionMatches[pageFigCursor];
            pageFigCursor += 1;
            extractedImgCount += 1;
            extractedBase64Bytes += b64.length;

            const figNumber = capInfo ? capInfo[1] : `${pageNum}.${extractedImgCount}`;
            const capText = capInfo
              ? `Figure ${figNumber}: ${capInfo[2].trim()}`
              : `PDF Figure (Page ${pageNum})`;
            const marker = encodeFigureMarker({
              figureNumber: figNumber,
              sourceKind: 'pdf_extracted',
              imageUrl: `data:image/png;base64,${b64}`,
              captionEn: capText,
            });
            const existing = figureMarkersByPage.get(pageNum) || [];
            existing.push(marker);
            figureMarkersByPage.set(pageNum, existing);
          }
        }
      } catch {
        // Non-fatal: continue with text extraction even if image inspection is unsupported for a PDF
      }

      const safeFileName = (typeof fileName === 'string' ? fileName : 'Theoretical Physics Manuscript')
        .replace(/[\u0000-\u001F\u007F]/g, '')
        .slice(0, 200);
      const cleanFileNameTitle = safeFileName
        .replace(/\.pdf$/i, '')
        .replace(/[_-]+/g, ' ')
        .trim();

      const arxivMatch =
        rawExtractedText.slice(0, 1500).match(/arXiv:\s*(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+\/\d{7}(?:v\d+)?)/i) ||
        cleanFileNameTitle.match(/^(\d{4}\.\d{4,5}(?:v\d+)?)$/);
      const doiFromPdf = extractDoiFromQuery(rawExtractedText.slice(0, 2500));

      let titleEn = cleanFileNameTitle;
      let authors = '';
      let arxivIdOrDoi = arxivMatch ? `arXiv:${arxivMatch[1]}` : doiFromPdf ? `DOI:${doiFromPdf}` : '';
      let enrichedText = rawExtractedText;
      let extractionMethod = isTwoColumnDetected ? 'unpdf_column_sorted' : 'unpdf_direct';

      if (arxivMatch) {
        const arxivData = await fetchArxivFullTextById(arxivMatch[1]);
        if (arxivData) {
          titleEn = arxivData.title || titleEn;
          authors = arxivData.authors || authors;
          arxivIdOrDoi = arxivData.uri || arxivIdOrDoi;
          if (arxivData.fullTextSections && arxivData.fullTextSections.length > rawExtractedText.length * 0.5) {
            enrichedText = arxivData.fullTextSections;
            extractionMethod = 'unpdf_plus_ar5iv_latex';
          }
        }
      }

      let pdfWarning: string | undefined;
      let lastAiMeta: GenerationMeta | undefined;

      // Run multi-batch Gemini LaTeX reconstruction when full ar5iv source wasn't already loaded
      if (extractionMethod !== 'unpdf_plus_ar5iv_latex') {
        const pageBatches =
          structuredPages.length > 0
            ? groupPagesIntoBatches(structuredPages, 12_000, 6)
            : [{ pageStart: 1, pageEnd: pageCount, text: rawExtractedText }];

        const firstBatchText = pageBatches[0]?.text || rawExtractedText;
        const firstAiRes = await generateWithCascadeDetailed(
          buildPdfReconstructionPrompt(firstBatchText, pageCount),
          {
            jsonMode: true,
            pdfBase64:
              (isScannedPdf || rawExtractedText.length < 250) && buffer.length <= 15 * 1024 * 1024
                ? cleanBase64
                : undefined,
            timeoutMs: 65_000,
          }
        );
        lastAiMeta = firstAiRes.meta;

        const batchOutputs: string[] = [];
        if (firstAiRes.text) {
          const parsedRes = cleanAndParseJson<{
            titleEn?: string;
            authors?: string;
            arxivIdOrDoi?: string;
            reconstructedTextWithLatex?: string;
          }>(firstAiRes.text);
          if (parsedRes.ok) {
            const parsed = parsedRes.data;
            if (parsed.titleEn) titleEn = parsed.titleEn;
            if (parsed.authors) authors = parsed.authors;
            if (parsed.arxivIdOrDoi) arxivIdOrDoi = parsed.arxivIdOrDoi;
            if (
              parsed.reconstructedTextWithLatex &&
              parsed.reconstructedTextWithLatex.length > 80
            ) {
              const firstBatchFigs = collectMarkersForPageRange(
                figureMarkersByPage,
                pageBatches[0]?.pageStart ?? 1,
                pageBatches[0]?.pageEnd ?? pageCount
              );
              batchOutputs.push(
                [parsed.reconstructedTextWithLatex.trim(), ...firstBatchFigs].filter(Boolean).join('\n\n')
              );
            }
          }
        }

        // Process remaining batches in pairs of 2 so long multi-column PDFs do not truncate
        if (batchOutputs.length > 0 && pageBatches.length > 1) {
          const remainingBatches = pageBatches.slice(1);
          for (let b = 0; b < remainingBatches.length; b += 2) {
            const pair = remainingBatches.slice(b, b + 2);
            const pairResults = await Promise.all(
              pair.map(async (batch, offset) => {
                const batchIdx = b + offset + 2;
                const contRes = await generateWithCascadeDetailed(
                  buildPdfBatchContinuationPrompt(
                    batch.text,
                    batchIdx,
                    pageBatches.length,
                    batch.pageStart,
                    batch.pageEnd
                  ),
                  { jsonMode: true, timeoutMs: 55_000 }
                );
                const batchFigs = collectMarkersForPageRange(
                  figureMarkersByPage,
                  batch.pageStart,
                  batch.pageEnd
                );
                if (contRes.text) {
                  const parsedCont = cleanAndParseJson<{ reconstructedTextWithLatex?: string }>(
                    contRes.text
                  );
                  if (
                    parsedCont.ok &&
                    parsedCont.data.reconstructedTextWithLatex &&
                    parsedCont.data.reconstructedTextWithLatex.length > 40
                  ) {
                    return [parsedCont.data.reconstructedTextWithLatex.trim(), ...batchFigs]
                      .filter(Boolean)
                      .join('\n\n');
                  }
                }
                return [batch.text, ...batchFigs].filter(Boolean).join('\n\n');
              })
            );
            batchOutputs.push(...pairResults);
          }
        }

        if (batchOutputs.length > 0) {
          const joinedBatches = batchOutputs.join('\n\n').trim();
          if (rawExtractedText.length < 3500 || joinedBatches.length >= rawExtractedText.length * 0.55) {
            enrichedText = joinedBatches;
            extractionMethod =
              pageBatches.length > 1 ? 'gemini_multibatch_reconstructed' : 'gemini_latex_reconstructed';
          }
        } else if (rawExtractedText.length >= 20) {
          const allPdfFigs = collectMarkersForPageRange(figureMarkersByPage, 1, pageCount);
          if (allPdfFigs.length > 0) {
            enrichedText = [
              structuredPages
                .map((p) => {
                  const pFigs = figureMarkersByPage.get(p.pageNumber) || [];
                  return [p.text, ...pFigs].filter(Boolean).join('\n\n');
                })
                .filter(Boolean)
                .join('\n\n'),
            ].join('\n\n');
          }
          pdfWarning = `已完成本地${
            isTwoColumnDetected ? '双栏坐标重排' : ''
          } PDF 文本提取（${rawExtractedText.length} 字符），但 Gemini 公式还原增强失败（${
            firstAiRes.meta.reason || '服务不可用'
          }）。`;
        }
      }

      if (rawExtractedText && titleEn === cleanFileNameTitle) {
        const firstLines = rawExtractedText
          .split(/\n+/)
          .map((l) => l.trim())
          .filter((l) => l.length > 5 && !/^arXiv:/i.test(l) && !/^\d+$/.test(l));
        if (firstLines[0] && firstLines[0].length < 180) {
          titleEn = firstLines[0];
        }
        if (!authors && firstLines[1] && firstLines[1].length < 140 && !/abstract/i.test(firstLines[1])) {
          authors = firstLines[1];
        }
      }

      if (!enrichedText || enrichedText.trim().length < 20) {
        res.status(422).json({
          error: `无法从 PDF「${fileName || '未知文件'}」中提取有效文本（扫描版或加密 PDF 需依赖 Gemini 识别，当前失败原因：${
            lastAiMeta?.reason || '未能识别文本'
          }）。请重试或直接粘贴论文原文。`,
          generationMeta: lastAiMeta,
        });
        return;
      }

      res.json({
        titleEn,
        authors,
        arxivIdOrDoi,
        pageCount,
        isTwoColumn: isTwoColumnDetected,
        isScannedPdf,
        extractedFiguresCount: [...figureMarkersByPage.values()].reduce((s, a) => s + a.length, 0),
        extractedText: enrichedText,
        extractionMethod,
        extractionWarning: pdfWarning,
        generationMeta: lastAiMeta,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : '解析 PDF 论文失败';
      res.status(500).json({ error: msg });
    }
  });
}

function collectMarkersForPageRange(
  markersByPage: Map<number, string[]>,
  pageStart: number,
  pageEnd: number
): string[] {
  const out: string[] = [];
  for (let p = pageStart; p <= pageEnd; p++) {
    const list = markersByPage.get(p);
    if (list && list.length > 0) {
      out.push(...list);
    }
  }
  return out;
}

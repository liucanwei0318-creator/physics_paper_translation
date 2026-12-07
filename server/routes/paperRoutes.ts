import express from 'express';
import { extractDoiFromQuery } from '../../src/utils/arxivParser.ts';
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
} from '../../src/utils/paperChunker.ts';
import {
  validateAllowedArxivAssetUrl,
  validateStrictArxivId,
} from '../../src/utils/urlSafety.ts';
import type {
  GenerationMeta,
  TranslatedSection,
  TerminologyEntry,
} from '../../src/types/physics.ts';
import {
  ACADEMIC_USER_AGENT,
  generateWithCascadeDetailed,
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
} from '../prompts.ts';

function isGenericPlaceholderTitle(title?: string): boolean {
  const clean = (title || '').trim();
  if (!clean) return true;
  return /^(?:theoretical physics (?:paper|manuscript)|untitled(?: paper| manuscript)?|manuscript|paper)$/i.test(
    clean
  );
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
}

import express from 'express';
import { extractText } from 'unpdf';
import {
  extractDoiFromQuery,
  normalizeExtractedPdfText,
} from '../../src/utils/arxivParser.ts';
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
} from '../../src/utils/paperChunker.ts';
import { isNonPhysicsAdministrativeTerm } from '../../src/utils/terminologyCloud.ts';
import { validateStrictArxivId } from '../../src/utils/urlSafety.ts';
import type {
  GenerationMeta,
  PaperSectionChunk,
  TranslatedSection,
  TerminologyEntry,
} from '../../src/types/physics.ts';
import { generateWithCascadeDetailed } from '../geminiClient.ts';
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
} from '../prompts.ts';

function isGenericPlaceholderTitle(title?: string): boolean {
  const clean = (title || '').trim();
  if (!clean) return true;
  return /^(?:theoretical physics (?:paper|manuscript)|untitled(?: paper| manuscript)?|manuscript|paper)$/i.test(
    clean
  );
}

export function registerPaperRoutes(app: express.Express): void {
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

  // 5.5 Section-by-Section Chunked Paper Translation Endpoint
  app.post('/api/translate-chunk', async (req, res) => {
    try {
      const {
        chunk,
        titleEn,
        titleZh,
        authors,
        materials,
        knowledgeNodes,
        annotationDetailLevel,
        includeAbstract,
      } = req.body as {
        chunk: PaperSectionChunk;
        titleEn: string;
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

      if (!chunk || !chunk.rawChunkText || !chunk.rawChunkText.trim()) {
        res.status(400).json({ error: '缺少待翻译的论文章节切片文本。' });
        return;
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

      const sourceParagraphs = chunk.rawChunkText
        .split(/\n\s*\n/)
        .map((p) => p.trim())
        .filter(Boolean);
      const numberedSourceText = sourceParagraphs
        .map((p, idx) => `[Paragraph ${idx + 1}]\n${p}`)
        .join('\n\n');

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
        sourceParagraphCount: sourceParagraphs.length,
        numberedSourceText,
      });

      const aiRes = await generateWithCascadeDetailed(prompt, { jsonMode: true, timeoutMs: 55000 });
      let effectiveMeta = aiRes.meta;

      if (aiRes.text) {
        const parsedRes = cleanAndParseJson<{
          titleZh?: string;
          translatedAbstractZh?: string;
          section?: TranslatedSection;
          terminologyItems?: TerminologyEntry[];
        }>(aiRes.text);

        if (
          parsedRes.ok &&
          parsedRes.data.section &&
          Array.isArray(parsedRes.data.section.paragraphs) &&
          parsedRes.data.section.paragraphs.length > 0
        ) {
          const sec = normalizeTranslatedSection(parsedRes.data.section, chunk.chunkIndex);
          const sourceDisplayEqs = [...chunk.rawChunkText.matchAll(/\$\$([\s\S]+?)\$\$/g)]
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

          res.json({
            chunkIndex: chunk.chunkIndex,
            sectionNumber: sec.sectionNumber || chunk.sectionNumber,
            sectionTitleEn: sec.titleEn || chunk.sectionTitleEn,
            status: 'completed',
            titleZh: parsedRes.data.titleZh,
            translatedAbstractZh: parsedRes.data.translatedAbstractZh,
            section: {
              ...sec,
              chunkIndex: chunk.chunkIndex,
              generationMeta: effectiveMeta,
            },
            terminologyItems: cleanTerms,
            generationMeta: effectiveMeta,
          });
          return;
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

      res.json({
        chunkIndex: chunk.chunkIndex,
        sectionNumber: chunk.sectionNumber,
        sectionTitleEn: chunk.sectionTitleEn,
        status: 'degraded',
        section: fallbackSection,
        terminologyItems: [],
        generationMeta: effectiveMeta,
        errorMessage: effectiveMeta.reason,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : '单节论文翻译失败';
      res.status(500).json({ error: msg });
    }
  });

  // 7. Parse Uploaded PDF Paper File (Stage 2 PDF Import)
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
      const uint8Array = new Uint8Array(buffer);

      let rawExtractedText = '';
      let pageCount = 1;

      try {
        const pdfData = await extractText(uint8Array, { mergePages: true });
        rawExtractedText = normalizeExtractedPdfText((pdfData.text || '').trim());
        pageCount = pdfData.totalPages || 1;
      } catch {
        const rawLatin = buffer.toString('latin1');
        const textChunks = [...rawLatin.matchAll(/\(([^()]{3,200})\)/g)]
          .map((m) => m[1].replace(/\\[nrt]/g, ' ').trim())
          .filter((s) => /[A-Za-z]{3,}/.test(s));
        rawExtractedText = normalizeExtractedPdfText(textChunks.join(' '));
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
      let extractionMethod = 'unpdf_direct';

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

      const aiRes = await generateWithCascadeDetailed(
        buildPdfReconstructionPrompt(rawExtractedText, pageCount),
        {
          jsonMode: true,
          pdfBase64: rawExtractedText.length < 200 ? cleanBase64 : undefined,
        }
      );
      let pdfWarning: string | undefined;

      if (aiRes.text) {
        const parsedRes = cleanAndParseJson<{
          titleEn?: string;
          authors?: string;
          arxivIdOrDoi?: string;
          reconstructedTextWithLatex?: string;
        }>(aiRes.text);
        if (parsedRes.ok) {
          const parsed = parsedRes.data;
          if (parsed.titleEn) titleEn = parsed.titleEn;
          if (parsed.authors) authors = parsed.authors;
          if (parsed.arxivIdOrDoi) arxivIdOrDoi = parsed.arxivIdOrDoi;
          if (
            parsed.reconstructedTextWithLatex &&
            parsed.reconstructedTextWithLatex.length > 80 &&
            (rawExtractedText.length < 3500 ||
              parsed.reconstructedTextWithLatex.length >= rawExtractedText.length * 0.65)
          ) {
            enrichedText = parsed.reconstructedTextWithLatex;
            extractionMethod = 'gemini_latex_reconstructed';
          }
        }
      } else if (rawExtractedText.length >= 20) {
        pdfWarning = `已完成本地 PDF 文本提取（${rawExtractedText.length} 字符），但 Gemini 公式还原增强失败（${aiRes.meta.reason || '服务不可用'}）。`;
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
          error: `无法从 PDF「${fileName || '未知文件'}」中提取有效文本（扫描版或加密 PDF 需依赖 Gemini 识别，当前失败原因：${aiRes.meta.reason || '未能识别文本'}）。请重试或直接粘贴论文原文。`,
          generationMeta: aiRes.meta,
        });
        return;
      }

      res.json({
        titleEn,
        authors,
        arxivIdOrDoi,
        pageCount,
        extractedText: enrichedText,
        extractionMethod,
        extractionWarning: pdfWarning,
        generationMeta: aiRes.meta,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : '解析 PDF 论文失败';
      res.status(500).json({ error: msg });
    }
  });
}

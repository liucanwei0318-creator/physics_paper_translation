import express from 'express';
import { normalizeAnnotationDetailLevel } from '../../src/utils/annotationSettings.ts';
import {
  cleanAndParseJson,
  buildDegradedMeta,
} from '../../src/utils/geminiDiagnostics.ts';
import {
  attachFiguresToTranslatedSection,
  buildFallbackSectionFromChunk,
  normalizeTranslatedSection,
  prepareChunkParagraphsWithoutRawFigureUrls,
} from '../../src/utils/paperChunker.ts';
import { extractStreamingChinesePreview } from '../../src/utils/streamingJsonPreview.ts';
import { isNonPhysicsAdministrativeTerm } from '../../src/utils/terminologyCloud.ts';
import type {
  PaperFigureItem,
  PaperSectionChunk,
  SelectableGeminiModel,
  TerminologyEntry,
  TranslatedSection,
} from '../../src/types/physics.ts';
import {
  generateStreamWithCascadeDetailed,
  generateWithCascadeDetailed,
  type CascadeGenerationResult,
} from '../geminiClient.ts';
import { buildChunkTranslationPrompt } from '../prompts.ts';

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

  const {
    chunk,
    titleEn = '',
    titleZh,
    authors,
    materials,
    knowledgeNodes,
    annotationDetailLevel,
    includeAbstract,
  } = body;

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

/** Registers chunked section translation endpoints (standard JSON and live SSE stream). */
export function registerTranslationRoutes(app: express.Express): void {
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
}

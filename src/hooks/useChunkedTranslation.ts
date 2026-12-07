import { useState } from 'react';
import type React from 'react';
import type {
  ActiveWorkspaceTab,
  AnnotationDetailLevel,
  ArchivedPaperEntry,
  ChunkTranslationOutcome,
  InProgressTranslationSnapshot,
  KnowledgeNode,
  PaperPreAnalysis,
  PaperSectionChunk,
  ReadingMaterial,
  TranslatedPaperDocument,
  TranslationProgressState,
} from '../types/physics';
import { getAnnotationDetailProfile } from '../utils/annotationSettings';
import {
  buildFallbackSectionFromChunk,
  getRecommendedChunkBudget,
  mergeTranslatedSectionChunks,
  splitPaperIntoSectionChunks,
} from '../utils/paperChunker';
import { apiFetch, recordClientUsageFromMeta } from '../utils/quotaTracker';
import { consumeSseBuffer } from '../utils/streamingJsonPreview';
import { deduplicateTerminologyEntries } from '../utils/terminologyCloud';
import {
  computeDocumentSectionCounts,
  upsertArchivedPaper,
} from '../utils/workspacePersistence';

interface UseChunkedTranslationParams {
  materials: ReadingMaterial[];
  knowledgeNodes: KnowledgeNode[];
  paperTitleEn: string;
  paperAuthors: string;
  paperArxivId: string;
  paperRawText: string;
  currentPreAnalysis: PaperPreAnalysis | null;
  currentDocument: TranslatedPaperDocument | null;
  inProgressTranslation: InProgressTranslationSnapshot | null;
  annotationDetailLevel: AnnotationDetailLevel;
  setIsPreAnalysisConfirmed: React.Dispatch<React.SetStateAction<boolean>>;
  setCurrentPreAnalysis: React.Dispatch<React.SetStateAction<PaperPreAnalysis | null>>;
  setCurrentDocument: React.Dispatch<React.SetStateAction<TranslatedPaperDocument | null>>;
  setInProgressTranslation: React.Dispatch<
    React.SetStateAction<InProgressTranslationSnapshot | null>
  >;
  setSavedPapersArchive: React.Dispatch<React.SetStateAction<ArchivedPaperEntry[]>>;
  setActiveTab: React.Dispatch<React.SetStateAction<ActiveWorkspaceTab>>;
  showToast: (msg: string) => void;
}

interface StreamDeltaInfo {
  modelUsed?: string;
  charsReceived?: number;
  headingZh?: string;
  previewZh?: string;
}

async function requestChunkTranslationWithStream(
  payload: Record<string, unknown>,
  onDelta?: (info: StreamDeltaInfo) => void
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const bodyStr = JSON.stringify(payload);
  const startTime = Date.now();
  const resp = await apiFetch('/api/translate-chunk-stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: bodyStr,
  });

  const ct = (resp.headers.get('content-type') || '').toLowerCase();
  if (!resp.ok) {
    const errData = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: false, status: resp.status, data: errData };
  }

  if (!ct.includes('text/event-stream') || !resp.body) {
    const data = (await resp.json()) as Record<string, unknown>;
    return { ok: resp.ok, status: resp.status, data };
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let finalResult: Record<string, unknown> | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parsed = consumeSseBuffer(buffer);
    buffer = parsed.remaining;

    for (const evt of parsed.events) {
      if (evt.event === 'delta') {
        try {
          const deltaObj = JSON.parse(evt.data) as StreamDeltaInfo;
          onDelta?.(deltaObj);
        } catch {
          // Ignore malformed incremental frame
        }
      } else if (evt.event === 'result') {
        try {
          finalResult = JSON.parse(evt.data) as Record<string, unknown>;
        } catch {
          // Ignore malformed final frame
        }
      }
    }
  }

  if (buffer.trim()) {
    const tail = consumeSseBuffer(`${buffer}\n\n`);
    for (const evt of tail.events) {
      if (evt.event === 'result') {
        try {
          finalResult = JSON.parse(evt.data) as Record<string, unknown>;
        } catch {
          // Ignore malformed trailing frame
        }
      }
    }
  }

  if (!finalResult) {
    // Graceful fallback if SSE stream closed without a result event
    const fallbackResp = await apiFetch('/api/translate-chunk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: bodyStr,
    });
    const fallbackData = (await fallbackResp.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: fallbackResp.ok, status: fallbackResp.status, data: fallbackData };
  }

  const meta = finalResult.generationMeta as Parameters<typeof recordClientUsageFromMeta>[1];
  recordClientUsageFromMeta('/api/translate-chunk-stream', meta, bodyStr, Date.now() - startTime);
  return { ok: true, status: 200, data: finalResult };
}

export function useChunkedTranslation(params: UseChunkedTranslationParams) {
  const {
    materials,
    knowledgeNodes,
    paperTitleEn,
    paperAuthors,
    paperArxivId,
    paperRawText,
    currentPreAnalysis,
    currentDocument,
    inProgressTranslation,
    annotationDetailLevel,
    setIsPreAnalysisConfirmed,
    setCurrentPreAnalysis,
    setCurrentDocument,
    setInProgressTranslation,
    setSavedPapersArchive,
    setActiveTab,
    showToast,
  } = params;

  const [isTranslatingFull, setIsTranslatingFull] = useState<boolean>(false);
  const [translationProgress, setTranslationProgress] =
    useState<TranslationProgressState | null>(null);
  const [translationError, setTranslationError] = useState<string | null>(null);
  const [retryingChunkIndices, setRetryingChunkIndices] = useState<number[]>([]);

  const executeChunkedTranslation = async (resumeFromSnapshot: boolean = false) => {
    if (!currentPreAnalysis && !inProgressTranslation) return;
    setIsPreAnalysisConfirmed(true);
    setCurrentPreAnalysis((prev) => (prev ? { ...prev, confirmedByUser: true } : null));
    setTranslationError(null);

    const resolvedPaperId =
      (resumeFromSnapshot && inProgressTranslation?.paperId) ||
      currentPreAnalysis?.paperId ||
      currentDocument?.paperId ||
      `doc-${Date.now()}`;
    const resolvedTitleEn =
      (resumeFromSnapshot && inProgressTranslation?.titleEn) ||
      paperTitleEn.trim() ||
      currentPreAnalysis?.titleEn ||
      'Theoretical Physics Manuscript';
    const resolvedTitleZh =
      (resumeFromSnapshot && inProgressTranslation?.titleZh) ||
      currentPreAnalysis?.titleZh ||
      resolvedTitleEn;
    const resolvedAuthors =
      (resumeFromSnapshot && inProgressTranslation?.authors) ||
      paperAuthors.trim() ||
      currentPreAnalysis?.authors ||
      '';
    const resolvedArxivId =
      (resumeFromSnapshot && inProgressTranslation?.arxivIdOrDoi) ||
      paperArxivId.trim() ||
      currentPreAnalysis?.arxivIdOrDoi ||
      '';
    const sourceTextForChunking =
      paperRawText.trim() ||
      currentPreAnalysis?.coreInnovationSummary ||
      resolvedTitleEn;
    const rawTextHash = `${sourceTextForChunking.length}:${sourceTextForChunking.slice(0, 120)}`;

    const chunkBudget = getRecommendedChunkBudget(annotationDetailLevel);
    const chunks =
      resumeFromSnapshot &&
      inProgressTranslation &&
      inProgressTranslation.chunks.length > 0
        ? inProgressTranslation.chunks
        : splitPaperIntoSectionChunks(sourceTextForChunking, {
            maxChunkChars: chunkBudget.maxChunkChars,
            maxParagraphsPerChunk: chunkBudget.maxParagraphsPerChunk,
            fallbackTitleEn: resolvedTitleEn,
          });

    if (chunks.length === 0) {
      setTranslationError('未检测到可用于分节翻译的有效论文文本，请返回补充论文内容后重试。');
      return;
    }

    setIsTranslatingFull(true);
    const outcomes: ChunkTranslationOutcome[] =
      resumeFromSnapshot &&
      inProgressTranslation &&
      inProgressTranslation.outcomes.length === chunks.length
        ? inProgressTranslation.outcomes.map((o) => ({ ...o }))
        : chunks.map((chunk) => ({
            chunkIndex: chunk.chunkIndex,
            sectionNumber: chunk.sectionNumber,
            sectionTitleEn: chunk.sectionTitleEn,
            status: 'pending',
          }));

    const initialDoneCount = outcomes.filter(
      (o) => o.status === 'completed' || o.status === 'degraded' || o.status === 'failed'
    ).length;

    setTranslationProgress({
      currentChunk: initialDoneCount,
      totalChunks: chunks.length,
      currentSectionLabel:
        initialDoneCount < chunks.length
          ? `准备分节翻译：§${chunks[initialDoneCount].sectionNumber} ${chunks[initialDoneCount].sectionTitleEn}`
          : '全部章节处理完毕',
      chunks: [...outcomes],
    });

    try {
      for (let i = 0; i < chunks.length; i++) {
        if (
          resumeFromSnapshot &&
          (outcomes[i]?.status === 'completed' || outcomes[i]?.status === 'degraded') &&
          outcomes[i]?.section
        ) {
          continue;
        }

        const chunk = chunks[i];
        outcomes[i] = {
          ...outcomes[i],
          status: 'running',
        };
        const currentDoneBefore = outcomes.filter(
          (o) => o.status === 'completed' || o.status === 'degraded' || o.status === 'failed'
        ).length;
        setTranslationProgress({
          currentChunk: currentDoneBefore,
          totalChunks: chunks.length,
          currentSectionLabel: `§${chunk.sectionNumber} ${chunk.sectionTitleEn}`,
          chunks: [...outcomes],
        });

        try {
          const { ok, status, data } = await requestChunkTranslationWithStream(
            {
              titleEn: resolvedTitleEn,
              titleZh: resolvedTitleZh,
              authors: resolvedAuthors,
              arxivIdOrDoi: resolvedArxivId,
              chunk,
              materials,
              knowledgeNodes,
              annotationDetailLevel,
            },
            (deltaInfo) => {
              setTranslationProgress((prev) =>
                prev
                  ? {
                      ...prev,
                      streamingChunkIndex: i,
                      streamingModel: deltaInfo.modelUsed,
                      streamingCharsReceived: deltaInfo.charsReceived,
                      streamingHeadingZh: deltaInfo.headingZh,
                      streamingPreviewZh: deltaInfo.previewZh,
                    }
                  : prev
              );
            }
          );
          if (!ok) {
            const errMsg =
              (typeof data?.error === 'string' && data.error) ||
              `第 ${i + 1} 节翻译请求失败 (HTTP ${status})`;
            const failMeta = {
              degraded: true,
              sourceMode: 'deterministic_fallback' as const,
              errorCode: 'NETWORK_ERROR' as const,
              reason: errMsg,
              retryable: true,
            };
            outcomes[i] = {
              chunkIndex: chunk.chunkIndex,
              sectionNumber: chunk.sectionNumber,
              sectionTitleEn: chunk.sectionTitleEn,
              status: 'failed',
              section: buildFallbackSectionFromChunk(chunk, errMsg, failMeta),
              generationMeta: failMeta,
              errorMessage: errMsg,
            };
          } else {
            outcomes[i] = {
              chunkIndex: chunk.chunkIndex,
              sectionNumber:
                (typeof data.sectionNumber === 'string' && data.sectionNumber) || chunk.sectionNumber,
              sectionTitleEn:
                (typeof data.sectionTitleEn === 'string' && data.sectionTitleEn) ||
                chunk.sectionTitleEn,
              status: data.status === 'completed' ? 'completed' : 'degraded',
              titleZh: typeof data.titleZh === 'string' ? data.titleZh : undefined,
              translatedAbstractZh:
                typeof data.translatedAbstractZh === 'string'
                  ? data.translatedAbstractZh
                  : undefined,
              section: data.section as ChunkTranslationOutcome['section'],
              terminologyItems: Array.isArray(data.terminologyItems)
                ? (data.terminologyItems as ChunkTranslationOutcome['terminologyItems'])
                : [],
              generationMeta: data.generationMeta as ChunkTranslationOutcome['generationMeta'],
              errorMessage: typeof data.errorMessage === 'string' ? data.errorMessage : undefined,
            };
          }
        } catch (chunkErr) {
          const errMsg =
            chunkErr instanceof Error ? chunkErr.message : '单节翻译网络请求失败';
          const netMeta = {
            degraded: true,
            sourceMode: 'deterministic_fallback' as const,
            errorCode: 'NETWORK_ERROR' as const,
            reason: errMsg,
            retryable: true,
          };
          outcomes[i] = {
            chunkIndex: chunk.chunkIndex,
            sectionNumber: chunk.sectionNumber,
            sectionTitleEn: chunk.sectionTitleEn,
            status: 'failed',
            section: buildFallbackSectionFromChunk(chunk, errMsg, netMeta),
            generationMeta: netMeta,
            errorMessage: errMsg,
          };
        }

        const completedOutcomesSoFar = outcomes.filter((o) => Boolean(o.section));
        const doneCountNow = completedOutcomesSoFar.length;

        setTranslationProgress({
          currentChunk: doneCountNow,
          totalChunks: chunks.length,
          currentSectionLabel: `§${chunk.sectionNumber} ${chunk.sectionTitleEn}`,
          chunks: [...outcomes],
        });

        if (completedOutcomesSoFar.length > 0) {
          const partialDoc = mergeTranslatedSectionChunks({
            baseMeta: {
              paperId: resolvedPaperId,
              titleZh: resolvedTitleZh,
              titleEn: resolvedTitleEn,
              authors: resolvedAuthors,
              institutionOrJournal: 'arXiv / Peer-Reviewed Preprint',
              arxivIdOrDoi: resolvedArxivId,
              abstractZh:
                currentPreAnalysis?.coreInnovationSummary ||
                currentDocument?.abstractZh ||
                '',
              groundingSources:
                currentPreAnalysis?.groundingSources ||
                currentDocument?.groundingSources ||
                [],
            },
            chunkOutcomes: completedOutcomesSoFar,
          });

          setCurrentDocument(partialDoc);
          const snapshotNow: InProgressTranslationSnapshot = {
            paperId: resolvedPaperId,
            titleEn: resolvedTitleEn,
            titleZh: partialDoc.titleZh || resolvedTitleZh,
            authors: resolvedAuthors,
            arxivIdOrDoi: resolvedArxivId,
            rawTextHash,
            annotationDetailLevel,
            chunks,
            outcomes: [...outcomes],
            updatedAt: new Date().toISOString(),
          };
          setInProgressTranslation(snapshotNow);

          const partialCounts = computeDocumentSectionCounts(
            partialDoc,
            undefined,
            chunks.length
          );
          setSavedPapersArchive((prevArchive) =>
            upsertArchivedPaper(prevArchive, {
              paperId: resolvedPaperId,
              titleZh: partialDoc.titleZh || resolvedTitleZh,
              titleEn: resolvedTitleEn,
              authors: resolvedAuthors,
              arxivIdOrDoi: resolvedArxivId,
              savedAt: new Date().toISOString(),
              annotationDetailLevel,
              completedChunks: partialCounts.completedChunks,
              totalChunks: chunks.length,
              preAnalysis: currentPreAnalysis,
              document: partialDoc,
              paperRawText: sourceTextForChunking,
            })
          );
        }
      }

      const mergedDoc = mergeTranslatedSectionChunks({
        baseMeta: {
          paperId: resolvedPaperId,
          titleZh: resolvedTitleZh,
          titleEn: resolvedTitleEn,
          authors: resolvedAuthors,
          institutionOrJournal: 'arXiv / Peer-Reviewed Preprint',
          arxivIdOrDoi: resolvedArxivId,
          abstractZh:
            currentPreAnalysis?.coreInnovationSummary ||
            currentDocument?.abstractZh ||
            '',
          groundingSources:
            currentPreAnalysis?.groundingSources ||
            currentDocument?.groundingSources ||
            [],
        },
        chunkOutcomes: outcomes,
      });

      const activeProf = getAnnotationDetailProfile(annotationDetailLevel);
      const finalCounts = computeDocumentSectionCounts(mergedDoc, undefined, chunks.length);
      setCurrentDocument(mergedDoc);
      setInProgressTranslation(null);
      setSavedPapersArchive((prevArchive) =>
        upsertArchivedPaper(prevArchive, {
          paperId: resolvedPaperId,
          titleZh: mergedDoc.titleZh,
          titleEn: resolvedTitleEn,
          authors: resolvedAuthors,
          arxivIdOrDoi: resolvedArxivId,
          savedAt: new Date().toISOString(),
          annotationDetailLevel,
          completedChunks: finalCounts.completedChunks,
          totalChunks: finalCounts.totalChunks,
          preAnalysis: currentPreAnalysis,
          document: mergedDoc,
          paperRawText: sourceTextForChunking,
        })
      );
      setActiveTab('translation');

      if (mergedDoc.generationMeta?.degraded) {
        showToast(
          `▲ 已完成分节处理并归档至「历史论文库」，部分章节已降级保留原文（${mergedDoc.generationMeta.reason || 'Gemini 服务降级'}），可在文稿页逐节重试。`
        );
      } else {
        showToast(
          `预分析方案已确认！已按「Lv.${activeProf.level} ${activeProf.shortLabel}」完成全 ${chunks.length} 节纯中文深度翻译与批注，并自动归档至「历史论文库」。`
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : '全文分节深度翻译请求失败，请检查网络或论文内容后重试。';
      setTranslationError(msg);
      showToast(msg);
    } finally {
      setIsTranslatingFull(false);
    }
  };

  const handleConfirmAndTranslate = async () => {
    await executeChunkedTranslation(false);
  };

  const handleResumeIncompleteTranslation = async () => {
    await executeChunkedTranslation(true);
  };

  const handleRetryDegradedSections = async (chunkIndices?: number[]) => {
    if (!currentDocument) return;

    const targetIndices =
      chunkIndices && chunkIndices.length > 0
        ? Array.from(new Set(chunkIndices))
        : currentDocument.sections
            .map((sec, idx) => (sec.generationMeta?.degraded ? sec.chunkIndex ?? idx : -1))
            .filter((idx) => idx >= 0);

    if (targetIndices.length === 0) return;

    const sourceTextForChunking =
      paperRawText.trim() ||
      currentPreAnalysis?.coreInnovationSummary ||
      currentDocument.titleEn;
    const chunkBudget = getRecommendedChunkBudget(annotationDetailLevel);
    const derivedChunks = splitPaperIntoSectionChunks(sourceTextForChunking, {
      maxChunkChars: chunkBudget.maxChunkChars,
      maxParagraphsPerChunk: chunkBudget.maxParagraphsPerChunk,
      fallbackTitleEn: currentDocument.titleEn,
    });

    setRetryingChunkIndices(targetIndices);

    try {
      const updatedOutcomes: ChunkTranslationOutcome[] = currentDocument.sections.map(
        (sec, idx) => ({
          chunkIndex: sec.chunkIndex ?? idx,
          sectionNumber: sec.sectionNumber,
          sectionTitleEn: sec.titleEn,
          status: sec.generationMeta?.degraded ? 'degraded' : 'completed',
          section: sec,
          terminologyItems: [],
          generationMeta: sec.generationMeta,
        })
      );

      for (const targetIdx of targetIndices) {
        const existingIdx = updatedOutcomes.findIndex((o) => o.chunkIndex === targetIdx);
        const existingSection =
          existingIdx >= 0 ? updatedOutcomes[existingIdx].section : currentDocument.sections[targetIdx];

        const chunk: PaperSectionChunk = derivedChunks[targetIdx] || {
          chunkIndex: targetIdx,
          totalChunks: Math.max(currentDocument.sections.length, targetIdx + 1),
          sectionNumber: existingSection?.sectionNumber || String(targetIdx + 1),
          sectionTitleEn: existingSection?.titleEn || `Section ${targetIdx + 1}`,
          rawChunkText:
            existingSection?.paragraphs.map((p) => p.originalEnExcerpt).join('\n\n') ||
            currentDocument.abstractZh,
          paragraphCount: existingSection?.paragraphs.length || 1,
          charCount:
            existingSection?.paragraphs.map((p) => p.originalEnExcerpt).join('\n\n').length ||
            100,
        };

        try {
          const resp = await apiFetch('/api/translate-chunk', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              titleEn: currentDocument.titleEn,
              titleZh: currentDocument.titleZh,
              authors: currentDocument.authors,
              arxivIdOrDoi: currentDocument.arxivIdOrDoi,
              chunk,
              materials,
              knowledgeNodes,
              annotationDetailLevel,
            }),
          });
          const data = await resp.json();
          if (resp.ok && data.section && existingIdx >= 0) {
            updatedOutcomes[existingIdx] = {
              chunkIndex: chunk.chunkIndex,
              sectionNumber: data.sectionNumber || chunk.sectionNumber,
              sectionTitleEn: data.sectionTitleEn || chunk.sectionTitleEn,
              status: data.status === 'completed' ? 'completed' : 'degraded',
              titleZh: data.titleZh,
              translatedAbstractZh: data.translatedAbstractZh,
              section: data.section,
              terminologyItems: Array.isArray(data.terminologyItems)
                ? data.terminologyItems
                : [],
              generationMeta: data.generationMeta,
              errorMessage: data.errorMessage,
            };
          } else if (existingIdx >= 0) {
            const errMsg = data?.error || `重试第 ${targetIdx + 1} 节翻译失败`;
            const failMeta = {
              degraded: true,
              sourceMode: 'deterministic_fallback' as const,
              errorCode: 'NETWORK_ERROR' as const,
              reason: errMsg,
              retryable: true,
            };
            updatedOutcomes[existingIdx] = {
              ...updatedOutcomes[existingIdx],
              status: 'failed',
              section: buildFallbackSectionFromChunk(chunk, errMsg, failMeta),
              generationMeta: failMeta,
              errorMessage: errMsg,
            };
          }
        } catch (err) {
          if (existingIdx >= 0) {
            const errMsg = err instanceof Error ? err.message : '重试单节翻译网络异常';
            const netMeta = {
              degraded: true,
              sourceMode: 'deterministic_fallback' as const,
              errorCode: 'NETWORK_ERROR' as const,
              reason: errMsg,
              retryable: true,
            };
            updatedOutcomes[existingIdx] = {
              ...updatedOutcomes[existingIdx],
              status: 'failed',
              section: buildFallbackSectionFromChunk(chunk, errMsg, netMeta),
              generationMeta: netMeta,
              errorMessage: errMsg,
            };
          }
        }
      }

      const rebuiltDoc = mergeTranslatedSectionChunks({
        baseMeta: {
          paperId: currentDocument.paperId,
          titleZh: currentDocument.titleZh,
          titleEn: currentDocument.titleEn,
          authors: currentDocument.authors,
          institutionOrJournal: currentDocument.institutionOrJournal,
          arxivIdOrDoi: currentDocument.arxivIdOrDoi,
          abstractZh: currentDocument.abstractZh,
          groundingSources: currentDocument.groundingSources,
        },
        chunkOutcomes: updatedOutcomes,
      });

      const finalDoc: TranslatedPaperDocument = {
        ...rebuiltDoc,
        terminologyTable: deduplicateTerminologyEntries([
          ...currentDocument.terminologyTable,
          ...rebuiltDoc.terminologyTable,
        ]),
      };
      const retriedCounts = computeDocumentSectionCounts(finalDoc);
      setCurrentDocument(finalDoc);
      setSavedPapersArchive((prevArchive) =>
        upsertArchivedPaper(prevArchive, {
          paperId: finalDoc.paperId,
          titleZh: finalDoc.titleZh,
          titleEn: finalDoc.titleEn,
          authors: finalDoc.authors,
          arxivIdOrDoi: finalDoc.arxivIdOrDoi,
          savedAt: new Date().toISOString(),
          annotationDetailLevel,
          completedChunks: retriedCounts.completedChunks,
          totalChunks: retriedCounts.totalChunks,
          preAnalysis: currentPreAnalysis,
          document: finalDoc,
          paperRawText: sourceTextForChunking,
        })
      );

      if (finalDoc.generationMeta?.degraded) {
        showToast(
          `▲ 已完成重试，当前仍有 ${
            (finalDoc.chunkStatusSummary?.degradedChunks || 0) +
            (finalDoc.chunkStatusSummary?.failedChunks || 0)
          } 节处于降级状态。`
        );
      } else {
        showToast('● 已成功重试恢复全部降级章节的 Gemini 深度翻译与批注！');
      }
    } finally {
      setRetryingChunkIndices([]);
    }
  };

  return {
    isTranslatingFull,
    translationProgress,
    translationError,
    retryingChunkIndices,
    handleConfirmAndTranslate,
    handleResumeIncompleteTranslation,
    handleRetryDegradedSections,
  };
}

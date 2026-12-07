import express from 'express';
import { extractImages, extractText, extractTextItems, inspectPages } from 'unpdf';
import {
  encodeFigureMarker,
  extractDoiFromQuery,
  normalizeExtractedPdfText,
} from '../../src/utils/arxivParser.ts';
import {
  groupPagesIntoBatches,
  reconstructPageTextFromItems,
} from '../../src/utils/pdfColumnLayout.ts';
import { cleanAndParseJson } from '../../src/utils/geminiDiagnostics.ts';
import type { GenerationMeta } from '../../src/types/physics.ts';
import { generateWithCascadeDetailed } from '../geminiClient.ts';
import { fetchArxivFullTextById } from '../academicApis.ts';
import {
  buildPdfBatchContinuationPrompt,
  buildPdfReconstructionPrompt,
} from '../prompts.ts';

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

/** Registers PDF layout-aware text, figure, and multi-batch LaTeX reconstruction routes. */
export function registerPdfRoutes(app: express.Express): void {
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
        res.status(400).json({
          error: '上传文件缺少标准 PDF 文件头（%PDF-），请确认选择的是有效 PDF 论文。',
        });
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
          structuredPages.push({ pageNumber: pIdx + 1, text: layout.text });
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
          const pageText = structuredPages.find((p) => p.pageNumber === pageNum)?.text || '';
          const captionMatches = [
            ...pageText.matchAll(
              /(?:Figure|Fig\.?)\s*([0-9]+(?:\.[0-9]+)?[A-Za-z]?)[:.\s]+([^\n]{8,240})/gi
            ),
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
        // Non-fatal: continue with text extraction even if image inspection is unsupported
      }

      const safeFileName = (typeof fileName === 'string' ? fileName : 'Theoretical Physics Manuscript')
        .replace(/[\u0000-\u001F\u007F]/g, '')
        .slice(0, 200);
      const cleanFileNameTitle = safeFileName
        .replace(/\.pdf$/i, '')
        .replace(/[_-]+/g, ' ')
        .trim();

      const arxivMatch =
        rawExtractedText
          .slice(0, 1500)
          .match(/arXiv:\s*(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+\/\d{7}(?:v\d+)?)/i) ||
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
            if (parsed.reconstructedTextWithLatex && parsed.reconstructedTextWithLatex.length > 80) {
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
              pageBatches.length > 1
                ? 'gemini_multibatch_reconstructed'
                : 'gemini_latex_reconstructed';
          }
        } else if (rawExtractedText.length >= 20) {
          const allPdfFigs = collectMarkersForPageRange(figureMarkersByPage, 1, pageCount);
          if (allPdfFigs.length > 0) {
            enrichedText = structuredPages
              .map((p) => {
                const pFigs = figureMarkersByPage.get(p.pageNumber) || [];
                return [p.text, ...pFigs].filter(Boolean).join('\n\n');
              })
              .filter(Boolean)
              .join('\n\n');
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

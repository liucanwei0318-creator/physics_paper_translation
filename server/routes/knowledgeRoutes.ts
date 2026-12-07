import express from 'express';
import {
  analyzeMaterialScopeDeterministically,
  type TextbookCatalogChapter,
} from '../../src/utils/scopeParser.ts';
import { extractDoiFromQuery } from '../../src/utils/arxivParser.ts';
import {
  cleanAndParseJson,
  buildDegradedMeta,
  buildExternalApiMeta,
} from '../../src/utils/geminiDiagnostics.ts';
import { validateStrictArxivId } from '../../src/utils/urlSafety.ts';
import { generateWithCascadeDetailed } from '../geminiClient.ts';
import {
  type GroundingSource,
  searchArxivApi,
  resolveOpenAlexExactWork,
  resolveExactDoiDeterministically,
  searchCrossRefApi,
  searchOpenLibraryWithToc,
  retrieveRealBookChapters,
} from '../academicApis.ts';
import {
  buildDoiCommentaryPrompt,
  buildWebSearchSynthesisPrompt,
  buildKnowledgeReportPrompt,
} from '../prompts.ts';

export function registerKnowledgeRoutes(app: express.Express): void {
  // 1. Live Internet Retrieval & Academic Verification Endpoint (Grounded Deterministically)
  app.post('/api/web-search', async (req, res) => {
    try {
      const { query, searchMode } = req.body as {
        query?: string;
        searchMode?: 'textbook' | 'paper' | 'concept';
      };

      const trimmedQuery = (query || '').trim();
      if (!trimmedQuery) {
        res.status(400).json({ error: '请输入需要检索核验的教材名称、arXiv 编号、DOI 或理论物理概念。' });
        return;
      }

      const detectedDoi = extractDoiFromQuery(trimmedQuery);
      const strictArxivId = !detectedDoi ? validateStrictArxivId(trimmedQuery) : null;
      const looksLikeFakeDoiQuery =
        !detectedDoi &&
        (/\bdoi\b/i.test(trimmedQuery) || /^10\.\S+/i.test(trimmedQuery)) &&
        trimmedQuery.split(/\s+/).length <= 3;

      if (looksLikeFakeDoiQuery) {
        res.json({
          query: trimmedQuery,
          synthesis: `✕ **未识别为有效 DOI 格式或未找到对应文献记录**\n\n输入「${trimmedQuery}」不符合标准国际数字对象唯一标识符（DOI 规范格式如 \`10.1103/PhysRevLett.96.181602\`），且在 CrossRef 与 arXiv 数据库中无匹配条目。请核对编号拼写后重试。`,
          sources: [],
          generationMeta: buildExternalApiMeta('deterministic-doi-validator'),
        });
        return;
      }

      if (detectedDoi) {
        const doiResolution = await resolveExactDoiDeterministically(detectedDoi);
        if (doiResolution.status === 'not_found') {
          res.json({
            query: trimmedQuery,
            synthesis: `✕ **权威数据库核验未通过：DOI 不存在或尚未注册**\n\n经 [CrossRef](https://api.crossref.org/) 与 [OpenAlex](https://openalex.org/) 实时检索核验，未查找到与 DOI [${detectedDoi}](https://doi.org/${encodeURI(detectedDoi)}) 对应的学术文献记录（HTTP 404）。请检查 DOI 编号是否存在拼写误差。`,
            sources: [],
            generationMeta: buildExternalApiMeta('crossref-openalex-verified'),
          });
          return;
        }
        if (doiResolution.sources.length === 0) {
          const fallbackMeta = buildDegradedMeta(
            'NETWORK_ERROR',
            'CrossRef / OpenAlex 外部文献注册库连接超时，为杜绝文献张冠李戴，系统已拒绝由大模型凭记忆猜测 DOI 元数据。',
            true
          );
          res.json({
            query: trimmedQuery,
            synthesis: `▲ **外部文献注册库暂时连接超时**\n\n当前无法访问 CrossRef / OpenAlex 核验 DOI [${detectedDoi}](https://doi.org/${encodeURI(detectedDoi)})。为确保学术严肃性、杜绝模型幻觉，系统不会在未获数据库确认时编造文献标题或作者，请稍后点击重试。`,
            sources: [],
            generationMeta: fallbackMeta,
          });
          return;
        }

        const primarySource = doiResolution.sources[0];
        const verifiedHeaderLines = [
          `● **权威文献数据库实时核验通过（DOI 精确匹配）**`,
          `- **核验文献**：**${primarySource.title}**`,
          `- **权威链接**：[${detectedDoi}](https://doi.org/${encodeURI(detectedDoi)})${doiResolution.sources
            .filter((s) => s.uri.includes('arxiv.org/abs/'))
            .map((s) => ` · [arXiv 预印本](${s.uri})`)
            .join('')}`,
          primarySource.snippet ? `- **注册元数据**：${primarySource.snippet}` : '',
        ].filter(Boolean);

        const verifiedContext = doiResolution.sources
          .map((s, idx) => `${idx + 1}. ${s.title} [${s.sourceType}] (${s.snippet || s.uri})`)
          .join('\n');

        const aiRes = await generateWithCascadeDetailed(buildDoiCommentaryPrompt(verifiedContext));
        const synthesis = aiRes.text
          ? `${verifiedHeaderLines.join('\n')}\n\n${aiRes.text}`
          : verifiedHeaderLines.join('\n');

        res.json({
          query: trimmedQuery,
          synthesis,
          sources: doiResolution.sources,
          generationMeta: aiRes.text ? aiRes.meta : buildExternalApiMeta('crossref-openalex-verified'),
        });
        return;
      }

      if (strictArxivId && (searchMode === 'paper' || trimmedQuery.length <= strictArxivId.length + 12)) {
        const [arxivExact, openAlexArxiv] = await Promise.all([
          searchArxivApi(strictArxivId, 1),
          resolveOpenAlexExactWork({ arxivId: strictArxivId }),
        ]);
        const exactArxivSources: GroundingSource[] = [...arxivExact];
        if (openAlexArxiv.status === 'matched' && openAlexArxiv.source && exactArxivSources.length === 0) {
          exactArxivSources.push(openAlexArxiv.source);
        }

        if (exactArxivSources.length === 0 && openAlexArxiv.status === 'not_found') {
          res.json({
            query: trimmedQuery,
            synthesis: `✕ **arXiv 文献核验未通过**\n\n未在 [arXiv.org](https://arxiv.org/) 与 OpenAlex 数据库中查找到编号为 \`${strictArxivId}\` 的预印本文献，请核对编号是否正确。`,
            sources: [],
            generationMeta: buildExternalApiMeta('arxiv-openalex-verified'),
          });
          return;
        }
      }

      const isPaperQuery = searchMode === 'paper';
      const [arxivResults, crossrefResults, openLibData] = await Promise.all([
        searchArxivApi(trimmedQuery, 4),
        searchCrossRefApi(trimmedQuery, 4),
        isPaperQuery
          ? Promise.resolve({ sources: [] as GroundingSource[], tocTitles: [] as string[] })
          : searchOpenLibraryWithToc(trimmedQuery, 3),
      ]);

      const combinedSources: GroundingSource[] = [
        ...arxivResults,
        ...crossrefResults,
        ...openLibData.sources,
      ];

      if (isPaperQuery && combinedSources.length === 0) {
        res.json({
          query: trimmedQuery,
          synthesis: `未在 arXiv 与 CrossRef 实时数据库中检索到与「${trimmedQuery}」直接匹配的文献条目。为防止文献引用幻觉，系统未生成未经数据库核实的文献元数据；建议输入准确的 DOI（如 \`10.1103/...\`）、arXiv 编号或完整英文论文标题重试。`,
          sources: [],
          generationMeta: buildExternalApiMeta('arxiv-crossref-empty'),
        });
        return;
      }

      const sourcesContext = combinedSources
        .slice(0, 6)
        .map((s, idx) => `${idx + 1}. ${s.title} (${s.sourceType}: ${s.snippet || s.uri})`)
        .join('\n');

      const aiRes = await generateWithCascadeDetailed(
        buildWebSearchSynthesisPrompt({ trimmedQuery, searchMode, sourcesContext })
      );
      let aiSynthesis = aiRes.text;

      if (!aiSynthesis) {
        if (combinedSources.length > 0) {
          aiSynthesis =
            `已通过实时互联网学术数据库（arXiv、CrossRef、OpenLibrary）检索到与「${trimmedQuery}」匹配的 ${combinedSources.length} 条权威记录：\n` +
            combinedSources
              .slice(0, 5)
              .map((s, idx) => `${idx + 1}. **${s.title}** [${s.sourceType}] — [${s.uri}](${s.uri})`)
              .join('\n') +
            `\n\n（注：AI 导读合成暂不可用：${aiRes.meta.reason || '请求失败'}）`;
        } else {
          aiSynthesis = `已完成互联网数据库检索，但暂未命中「${trimmedQuery}」的独立记录，且 AI 综述合成失败（${aiRes.meta.reason || '请稍后重试'}）。`;
        }
      }

      res.json({
        query: trimmedQuery,
        synthesis: aiSynthesis,
        sources: combinedSources,
        generationMeta: aiRes.meta,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : '联网检索核验失败';
      res.status(500).json({ error: msg });
    }
  });

  // 2.5 Fetch Real Book Table of Contents on Demand for Stage 1 Preview
  app.post('/api/fetch-book-toc', async (req, res) => {
    try {
      const { title, authors, editionOrYear, customTocText } = req.body as {
        title?: string;
        authors?: string;
        editionOrYear?: string;
        customTocText?: string;
      };
      if (!title || !title.trim()) {
        res.status(400).json({ error: '请先输入书籍或论文名称。' });
        return;
      }

      const openLibData = await searchOpenLibraryWithToc(`${title} ${authors || ''}`.trim(), 2);
      const tocData = await retrieveRealBookChapters({
        title: title.trim(),
        authors: authors?.trim(),
        editionOrYear: editionOrYear?.trim(),
        openLibTocTitles: openLibData.tocTitles,
        customTocText,
      });

      res.json(tocData);
    } catch (error) {
      const msg = error instanceof Error ? error.message : '获取章节目录失败';
      res.status(500).json({ error: msg });
    }
  });

  // 3. Analyze Single Reading Material with Precise Chapter-Range & Topic Scope Recognition
  app.post('/api/analyze-material', async (req, res) => {
    try {
      const {
        title,
        authors,
        editionOrYear,
        readScope,
        selfReportedMastered,
        selfReportedUnfamiliar,
        customTocText,
        prefetchedChapters,
      } = req.body as {
        title: string;
        authors?: string;
        editionOrYear?: string;
        readScope: string;
        selfReportedMastered?: string;
        selfReportedUnfamiliar?: string;
        customTocText?: string;
        prefetchedChapters?: TextbookCatalogChapter[];
      };

      if (!title || !readScope) {
        res.status(400).json({ error: '请填写书籍/论文名称以及具体的阅读章节或范围。' });
        return;
      }

      const searchQ = `${title} ${authors || ''}`.trim();
      const [arxivSources, crossrefSources, openLibData] = await Promise.all([
        searchArxivApi(searchQ, 2),
        searchCrossRefApi(searchQ, 2),
        searchOpenLibraryWithToc(searchQ, 2),
      ]);
      const verifiedSources: GroundingSource[] = [
        ...crossrefSources,
        ...openLibData.sources,
        ...arxivSources,
      ];

      const tocInfo =
        Array.isArray(prefetchedChapters) && prefetchedChapters.length > 0
          ? {
              chapters: prefetchedChapters,
              domain: undefined,
              resolvedAuthors: undefined,
              resolvedEdition: undefined,
              tocSourceLabel: '已使用获取到的本书真实目录',
            }
          : await retrieveRealBookChapters({
              title: title.trim(),
              authors: authors?.trim(),
              editionOrYear: editionOrYear?.trim(),
              openLibTocTitles: openLibData.tocTitles,
              customTocText,
            });

      const detResult = analyzeMaterialScopeDeterministically({
        title: title.trim(),
        authors: authors?.trim() || tocInfo.resolvedAuthors,
        editionOrYear: editionOrYear?.trim() || tocInfo.resolvedEdition,
        readScope: readScope.trim(),
        selfReportedMastered: selfReportedMastered?.trim(),
        selfReportedUnfamiliar: selfReportedUnfamiliar?.trim(),
        externalChapters: tocInfo.chapters,
        customTocText,
      });

      res.json({
        ...detResult,
        domain: tocInfo.domain || detResult.domain,
        tocSourceLabel: tocInfo.tocSourceLabel,
        verifiedSources,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : '分析阅读材料失败';
      res.status(500).json({ error: msg });
    }
  });

  // 4. Synthesize Full《个人知识背景分析报告》from User's Materials & Nodes
  app.post('/api/generate-knowledge-report', async (req, res) => {
    try {
      const { materials: rawMaterials, knowledgeNodes: rawKnowledgeNodes } = (req.body || {}) as {
        materials?: Array<{
          title?: string;
          authors?: string;
          editionOrYear?: string;
          domain?: string;
          readScope?: string;
          parsedScopeSummary?: string;
          explicitMastered?: string[];
          inferredMastered?: string[];
          unlearnedOrSkipped?: string[];
          mathTools?: string[];
        }>;
        knowledgeNodes?: Array<{
          conceptNameZh?: string;
          conceptNameEn?: string;
          level?: string;
          epistemicStatus?: string;
          rationale?: string;
        }>;
      };

      const materials = Array.isArray(rawMaterials)
        ? rawMaterials.map((m) => ({
            title: String(m?.title || '未命名教材'),
            authors: String(m?.authors || ''),
            editionOrYear: String(m?.editionOrYear || ''),
            domain: String(m?.domain || '理论物理'),
            readScope: String(m?.readScope || '全部章节'),
            parsedScopeSummary: typeof m?.parsedScopeSummary === 'string' ? m.parsedScopeSummary : undefined,
            explicitMastered: Array.isArray(m?.explicitMastered) ? m.explicitMastered.map(String) : [],
            inferredMastered: Array.isArray(m?.inferredMastered) ? m.inferredMastered.map(String) : [],
            unlearnedOrSkipped: Array.isArray(m?.unlearnedOrSkipped) ? m.unlearnedOrSkipped.map(String) : [],
            mathTools: Array.isArray(m?.mathTools) ? m.mathTools.map(String) : [],
          }))
        : [];
      const knowledgeNodes = Array.isArray(rawKnowledgeNodes) ? rawKnowledgeNodes : [];

      if (materials.length === 0) {
        res.status(400).json({ error: '请先至少添加一部您阅读过的教材、专著或论文材料。' });
        return;
      }

      const aiRes = await generateWithCascadeDetailed(
        buildKnowledgeReportPrompt({ materials, knowledgeNodes }),
        { jsonMode: true }
      );
      let effectiveMeta = aiRes.meta;

      if (aiRes.text) {
        const jsonRes = cleanAndParseJson<{
          overallSummary?: string;
          strengths?: string[];
          criticalBoundaries?: string[];
          annotationPolicySummary?: {
            skipK1List?: string[];
            conditionalK2List?: string[];
            mandatoryK3K4Focus?: string[];
          };
        }>(aiRes.text);
        if (jsonRes.ok) {
          const parsed = jsonRes.data;
          res.json({
            report: {
              generatedAt: new Date().toISOString().slice(0, 10),
              overallSummary: parsed.overallSummary || '',
              strengths: Array.isArray(parsed.strengths) ? parsed.strengths : [],
              criticalBoundaries: Array.isArray(parsed.criticalBoundaries)
                ? parsed.criticalBoundaries
                : [],
              annotationPolicySummary: {
                skipK1List: parsed.annotationPolicySummary?.skipK1List || [],
                conditionalK2List: parsed.annotationPolicySummary?.conditionalK2List || [],
                mandatoryK3K4Focus: parsed.annotationPolicySummary?.mandatoryK3K4Focus || [],
              },
              epistemicBreakdown: {
                providedMaterialsCount: materials.length,
                explicitMasteredCount: knowledgeNodes.filter((n) => n?.epistemicStatus === '已学习知识').length,
                inferredCount: knowledgeNodes.filter((n) => n?.epistemicStatus === '推测掌握知识').length,
                unknownCount: knowledgeNodes.filter((n) => n?.epistemicStatus === '未知知识').length,
              },
              groundingSources: [],
              generationMeta: effectiveMeta,
            },
          });
          return;
        }
        effectiveMeta = buildDegradedMeta('PARSE_ERROR', jsonRes.error, true);
      }

      const matNames = materials
        .map((m) => `《${m.title}》（录入范围：${m.readScope}；${m.parsedScopeSummary || ''}）`)
        .join('；');
      const allExplicit = materials.flatMap((m) => m.explicitMastered);
      const allInferred = materials.flatMap((m) => m.inferredMastered);
      const allSkipped = materials.flatMap((m) =>
        m.unlearnedOrSkipped.slice(0, 5).map((u) => `《${m.title}》${u}`)
      );

      res.json({
        report: {
          generatedAt: new Date().toISOString().slice(0, 10),
          overallSummary: `基于您提交的 ${materials.length} 部学习材料（${matNames}），系统已完成章节级本地结构化知识背景建模。您在已读章节（${allExplicit.slice(0, 4).join('；')}）具备基础掌握（列为 K1）；对 ${allInferred.slice(0, 3).join('；')} 列为 K2；并将未读章节（${allSkipped.slice(0, 4).join('；')}）列为 K3 陌生知识缺口。`,
          strengths: allExplicit.slice(0, 6).map((e) => `已明确掌握：${e}（纳入 K1，后续论文翻译不再赘述）`),
          criticalBoundaries: materials.map(
            (m) =>
              `《${m.title}》实际阅读范围为「${m.readScope}」（${m.parsedScopeSummary || '已区分已读与未读章节'}），绝不可默认掌握其未读部分（${m.unlearnedOrSkipped.slice(0, 3).join('；') || '后续高阶章节'}）`
          ),
          annotationPolicySummary: {
            skipK1List: allExplicit.length > 0 ? allExplicit.slice(0, 8) : ['已明确掌握的基础定义与常规运算'],
            conditionalK2List: allInferred.length > 0 ? allInferred.slice(0, 6) : ['阅读范围内的高阶复杂变体推导'],
            mandatoryK3K4Focus:
              allSkipped.length > 0
                ? allSkipped.slice(0, 8)
                : ['超出已读章节范围的陌生理论、被作者省略的关键推导步骤及论文原创模型 (K3 & K4)'],
          },
          epistemicBreakdown: {
            providedMaterialsCount: materials.length,
            explicitMasteredCount: knowledgeNodes.filter((n) => n?.epistemicStatus === '已学习知识').length,
            inferredCount: knowledgeNodes.filter((n) => n?.epistemicStatus === '推测掌握知识').length,
            unknownCount: knowledgeNodes.filter((n) => n?.epistemicStatus === '未知知识').length,
          },
          groundingSources: [],
          generationMeta: effectiveMeta,
        },
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : '生成个人知识背景分析报告失败';
      res.status(500).json({ error: msg });
    }
  });
}

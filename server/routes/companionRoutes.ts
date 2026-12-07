import express from 'express';
import {
  parseArxivAtomXml,
  normalizeArxivIdentifier,
  type ArxivRelatedPaper,
} from '../../src/utils/arxivParser.ts';
import {
  buildDeterministicDerivationMindMap,
  normalizeDerivationMindMapTree,
} from '../../src/utils/derivationMindMap.ts';
import {
  getAnnotationDetailProfile,
  normalizeAnnotationDetailLevel,
} from '../../src/utils/annotationSettings.ts';
import {
  cleanAndParseJson,
  buildDegradedMeta,
  buildExternalApiMeta,
} from '../../src/utils/geminiDiagnostics.ts';
import type { GenerationMeta, TranslatedParagraph } from '../../src/types/physics.ts';
import { ACADEMIC_USER_AGENT, generateWithCascadeDetailed } from '../geminiClient.ts';
import {
  type GroundingSource,
  searchArxivApi,
  searchCrossRefApi,
  searchOpenAlexArxivPapers,
} from '../academicApis.ts';
import {
  buildDeepDivePrompt,
  buildPaperChatPrompts,
  buildTermGuidePrompt,
  buildDerivationMindMapPrompt,
} from '../prompts.ts';

export function registerCompanionRoutes(app: express.Express): void {
  // 6. Interactive Deep-Dive Equation / Concept Tutor Endpoint (Stage 5)
  app.post('/api/deep-dive-query', async (req, res) => {
    try {
      const {
        conceptZh,
        conceptEn,
        equationLatex,
        userQuestion,
        knowledgeNodes,
        annotationDetailLevel,
      } = req.body as {
        conceptZh: string;
        conceptEn: string;
        equationLatex?: string;
        userQuestion: string;
        knowledgeNodes?: Array<{ conceptNameZh: string; level: string }>;
        annotationDetailLevel?: number;
      };
      const detailLevel = normalizeAnnotationDetailLevel(annotationDetailLevel);
      const detailProfile = getAnnotationDetailProfile(detailLevel);

      if (!userQuestion || !userQuestion.trim()) {
        res.status(400).json({ error: '请输入您对该公式或物理机制的具体疑问。' });
        return;
      }

      const [arxivSources, crossrefSources] = await Promise.all([
        searchArxivApi(`${conceptEn} ${userQuestion}`.slice(0, 80), 2),
        searchCrossRefApi(`${conceptEn}`, 2),
      ]);
      const sources: GroundingSource[] = [...arxivSources, ...crossrefSources];

      const k1List = (knowledgeNodes || [])
        .filter((n) => n.level === 'K1')
        .map((n) => n.conceptNameZh)
        .join('、');

      const aiRes = await generateWithCascadeDetailed(
        buildDeepDivePrompt({
          conceptZh,
          conceptEn,
          equationLatex,
          userQuestion,
          k1List,
          detailLevel,
        })
      );
      if (aiRes.text) {
        res.json({
          answerMarkdown: aiRes.text,
          recommendedLevelChange: 'K3',
          obstacleDiagnosis: `已定位针对「${conceptZh}」的推导衔接障碍（当前批注详略度：Lv.${detailLevel} ${detailProfile.shortLabel}）。`,
          sources,
          generationMeta: aiRes.meta,
        });
        return;
      }

      res.json({
        answerMarkdown:
          `> **▲ 当前处于本地公式推导骨架模式**（原因：${aiRes.meta.reason || 'Gemini 响应失败'}）\n\n` +
          `1. **待诊断概念**：「${conceptZh}」— 您的问题：「${userQuestion}」\n` +
          (equationLatex
            ? `2. **关联目标公式**：\n$$${equationLatex}$$\n`
            : '2. **关联公式**：无独立公式，请点击重试由 Gemini 结合段落语境生成完整推导。\n'),
        recommendedLevelChange: 'K3',
        obstacleDiagnosis: `实时深度推导降级（${aiRes.meta.reason || '服务不可用'}）`,
        sources,
        generationMeta: aiRes.meta,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : '深度追问解答失败';
      res.status(500).json({ error: msg });
    }
  });

  // 8. Multi-Turn Context-Aware Gemini Paper Companion Chatbot
  app.post('/api/paper-chat', async (req, res) => {
    try {
      const {
        userMessage,
        chatHistory,
        activeLocation,
        documentContext,
        knowledgeNodes,
        materials,
        annotationDetailLevel,
      } = req.body as {
        userMessage: string;
        chatHistory?: Array<{ role: 'user' | 'assistant'; content: string; locationLabel?: string }>;
        activeLocation: {
          sectionNumber: string;
          sectionTitleZh: string;
          sectionTitleEn: string;
          paragraphId: string;
          paragraphIndex: number;
          statementType: string;
          translatedZhText: string;
          originalEnExcerpt: string;
          equations: Array<{ number: string; latex: string }>;
          focusedAnnotation?: {
            id: string;
            type: string;
            targetConceptZh: string;
            targetConceptEn: string;
            targetEquationOrClause: string;
            whatItIs: string;
            mathOrPhysicalMechanism: string;
          };
          selectedTextSnippet?: string;
        };
        documentContext: {
          titleZh: string;
          titleEn: string;
          authors: string;
          abstractZh: string;
          allSectionTitles: string[];
        };
        knowledgeNodes?: Array<{
          conceptNameZh: string;
          conceptNameEn: string;
          level: string;
          epistemicStatus: string;
        }>;
        materials?: Array<{
          title: string;
          readScope: string;
          parsedScopeSummary?: string;
        }>;
        annotationDetailLevel?: number;
      };
      const detailLevel = normalizeAnnotationDetailLevel(annotationDetailLevel);
      const detailProfile = getAnnotationDetailProfile(detailLevel);

      if (!userMessage || !userMessage.trim()) {
        res.status(400).json({ error: '请输入您想向 Gemini 导师询问的问题。' });
        return;
      }

      const loc = activeLocation || {
        sectionNumber: '1',
        sectionTitleZh: '正文首节',
        sectionTitleEn: 'Section 1',
        paragraphId: 'p-1-1',
        paragraphIndex: 1,
        statementType: '核心论述',
        translatedZhText: '',
        originalEnExcerpt: '',
        equations: [],
      };

      const eqSummary =
        loc.equations && loc.equations.length > 0
          ? loc.equations.map((e) => `公式 (${e.number}): $$${e.latex}$$`).join('\n')
          : '本段无独立编号行间公式';

      const recognizedLocationSummary = [
        `§${loc.sectionNumber}.${loc.paragraphIndex}《${loc.sectionTitleZh}》`,
        loc.equations && loc.equations.length > 0
          ? `公式 (${loc.equations.map((e) => e.number).join(', ')})`
          : null,
        loc.focusedAnnotation ? `批注【${loc.focusedAnnotation.type}｜${loc.focusedAnnotation.targetConceptZh}】` : null,
        loc.selectedTextSnippet ? `划选片段「${loc.selectedTextSnippet.slice(0, 28)}...」` : null,
      ]
        .filter(Boolean)
        .join(' · ');

      const k1Concepts = (knowledgeNodes || [])
        .filter((n) => n.level === 'K1')
        .map((n) => n.conceptNameZh)
        .slice(0, 12)
        .join('、');
      const k3k4Concepts = (knowledgeNodes || [])
        .filter((n) => n.level === 'K3' || n.level === 'K4')
        .map((n) => n.conceptNameZh)
        .slice(0, 12)
        .join('、');
      const readBooksSummary = (materials || [])
        .map((m) => `《${m.title}》（已读：${m.readScope}）`)
        .join('；');

      const recentHistoryLines = (chatHistory || [])
        .filter((turn) => turn && turn.content && turn.content.trim() && !turn.content.startsWith('您好！我是您的'))
        .slice(-8)
        .map((turn) => {
          const speaker = turn.role === 'user' ? '用户' : 'AI 助手';
          const locPrefix = turn.locationLabel ? `（${turn.locationLabel}）` : '';
          return `【${speaker}${locPrefix}】：${turn.content.trim()}`;
        });

      const historyBlock =
        recentHistoryLines.length > 0
          ? `【近期多轮对话上下文】：\n${recentHistoryLines.join('\n\n')}\n\n`
          : '';

      const { systemInstruction, combinedPrompt } = buildPaperChatPrompts({
        documentContext,
        loc,
        eqSummary,
        readBooksSummary,
        k1Concepts,
        k3k4Concepts,
        detailLevel,
        historyBlock,
        recognizedLocationSummary,
        userMessage,
      });

      const chatRes = await generateWithCascadeDetailed(combinedPrompt, {
        systemInstruction,
        timeoutMs: 45000,
      });

      const finalReplyMarkdown =
        chatRes.text ||
        `▲ **Gemini 伴读响应降级（${chatRes.meta.reason || '模型暂不可用'}）**\n\n` +
          `已锁定您的阅读位置锚点：**${recognizedLocationSummary}**（全局批注详略：Lv.${detailLevel} ${detailProfile.shortLabel}）。\n\n` +
          (loc.selectedTextSnippet
            ? `> 划选内容：「${loc.selectedTextSnippet}」\n\n`
            : '') +
          (loc.equations && loc.equations.length > 0
            ? `本段核心公式 **(${loc.equations[0].number})**：\n$$${loc.equations[0].latex}$$\n\n`
            : '') +
          `当前未能收到实时模型回复，未生成臆测性物理推导。请点击下方「重新向 Gemini 提问」按钮重试您的问题：「${userMessage.trim()}」。`;

      const targetConceptName = loc.selectedTextSnippet
        ? loc.selectedTextSnippet.slice(0, 22)
        : loc.focusedAnnotation?.targetConceptZh ||
          `${loc.sectionTitleZh} (§${loc.sectionNumber}.${loc.paragraphIndex}) 关键推导`;

      res.json({
        replyMarkdown: finalReplyMarkdown,
        recognizedLocationSummary,
        generationMeta: chatRes.meta,
        suggestedAnnotation: chatRes.meta.degraded
          ? undefined
          : {
              id: `ann-chat-${Date.now()}`,
              type: '数学推导',
              targetConceptZh: targetConceptName,
              targetConceptEn: loc.sectionTitleEn || 'Contextual Derivation Inquiry',
              targetEquationOrClause:
                loc.equations && loc.equations.length > 0
                  ? `公式 (${loc.equations[0].number}) 及 §${loc.sectionNumber}.${loc.paragraphIndex}`
                  : `§${loc.sectionNumber}.${loc.paragraphIndex} 第 ${loc.paragraphIndex} 段`,
              knowledgeLevelTag: 'K3',
              derivationAuthenticity: '补充推导',
              verificationStatus: '已核验',
              whatItIs: `针对用户在 ${recognizedLocationSummary} 提问「${userMessage}」生成的伴读导师深度解析。`,
              whyHereAndRole: `直接解答 §${loc.sectionNumber}.${loc.paragraphIndex} 中的阅读障碍，衔接已掌握的 K1 数学工具。`,
              mathOrPhysicalMechanism: finalReplyMarkdown.replace(/^📍.*?\n\n/, ''),
            },
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Gemini 伴读导师响应异常';
      res.status(500).json({ error: msg });
    }
  });

  // 10. Term-Linked arXiv Background Supplement Search Endpoint
  app.post('/api/arxiv-term-search', async (req, res) => {
    try {
      const { termZh, termEn, excludeArxivId, paperTitleZh, knowledgeLevel } = req.body as {
        termZh?: string;
        termEn?: string;
        excludeArxivId?: string;
        paperTitleZh?: string;
        knowledgeLevel?: string;
      };

      const cleanEn = (termEn || '').trim();
      const cleanZh = (termZh || '').trim();
      const searchSeed = cleanEn || cleanZh;

      if (!searchSeed) {
        res.status(400).json({ error: '请提供需要检索 arXiv 关联论文的物理术语。' });
        return;
      }

      const fetchArxivXml = async (searchQueryExpr: string, maxResults = 8): Promise<ArxivRelatedPaper[]> => {
        try {
          const url = `https://export.arxiv.org/api/query?search_query=${encodeURIComponent(
            searchQueryExpr
          )}&start=0&max_results=${maxResults}&sortBy=relevance&sortOrder=descending`;
          const resp = await fetch(url, {
            headers: { 'User-Agent': ACADEMIC_USER_AGENT },
            signal: AbortSignal.timeout(9000),
          });
          if (!resp.ok) return [];
          const xml = await resp.text();
          return parseArxivAtomXml(xml, { excludeArxivId, limit: 6 });
        } catch {
          return [];
        }
      };

      const normalizedEnSeed = cleanEn.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
      const effectiveQuerySeed = normalizedEnSeed || cleanZh;

      let papers: ArxivRelatedPaper[] = [];
      if (normalizedEnSeed.length >= 2) {
        const quoted = `"${normalizedEnSeed.replace(/"/g, '')}"`;
        papers = await fetchArxivXml(`ti:${quoted} OR abs:${quoted}`, 8);
      } else {
        papers = await fetchArxivXml(`all:${effectiveQuerySeed}`, 8);
      }

      if (papers.length < 2) {
        const oaPapers = await searchOpenAlexArxivPapers(effectiveQuerySeed, {
          excludeArxivId,
          limit: 6,
        });
        const existingIds = new Set(papers.map((p) => normalizeArxivIdentifier(p.arxivId)));
        for (const p of oaPapers) {
          const normId = normalizeArxivIdentifier(p.arxivId);
          if (normId && !existingIds.has(normId)) {
            papers.push(p);
            existingIds.add(normId);
          }
          if (papers.length >= 6) break;
        }
      }

      let backgroundGuideZh = '';
      let termGuideMeta: GenerationMeta = buildExternalApiMeta('arxiv-only');
      if (papers.length > 0) {
        const paperListContext = papers
          .slice(0, 4)
          .map(
            (p, idx) =>
              `${idx + 1}. [${p.arxivId}] ${p.title} (${p.primaryCategory}, ${p.publishedDate}) — ${p.abstractSummary.slice(0, 220)}`
          )
          .join('\n');

        const aiGuideRes = await generateWithCascadeDetailed(
          buildTermGuidePrompt({
            paperTitleZh,
            cleanZh,
            cleanEn,
            knowledgeLevel,
            paperListContext,
          })
        );
        backgroundGuideZh = aiGuideRes.text || '';
        termGuideMeta = aiGuideRes.meta;
      }

      if (!backgroundGuideZh) {
        backgroundGuideZh =
          papers.length > 0
            ? `已从 arXiv 学术库实时检索到 ${papers.length} 篇围绕「${cleanZh}（${cleanEn}）」展开的相关研究与综述论文，可作为理解当前论文核心方法与物理背景的延伸阅读。`
            : `暂未在即时接口中命中更多独立条目，您可通过下方 arXiv 官方检索链接进一步扩展检索「${effectiveQuerySeed}」。`;
      }

      res.json({
        termZh: cleanZh,
        termEn: cleanEn,
        searchQueryUsed: effectiveQuerySeed,
        backgroundGuideZh,
        papers,
        generationMeta: termGuideMeta,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'arXiv 术语关联检索失败';
      res.status(500).json({ error: msg });
    }
  });

  // 11. Mathematical Derivation Mind Map Generation Endpoint
  app.post('/api/derivation-mindmap', async (req, res) => {
    try {
      const {
        paperTitleZh,
        sectionNumber,
        sectionTitleZh,
        paragraph,
        knowledgeNodes = [],
        annotationDetailLevel,
      } = req.body as {
        paperTitleZh?: string;
        sectionNumber?: string;
        sectionTitleZh?: string;
        paragraph?: TranslatedParagraph;
        knowledgeNodes?: Array<{
          conceptNameZh: string;
          conceptNameEn: string;
          level: string;
        }>;
        annotationDetailLevel?: number;
      };

      if (!paragraph || !paragraph.id) {
        res.status(400).json({ error: '缺少用于生成推导思维导图的段落与公式数据。' });
        return;
      }

      const detailLevel = normalizeAnnotationDetailLevel(annotationDetailLevel);
      const secNum = sectionNumber || '1';
      const secTitle = sectionTitleZh || '核心理论推导';
      const fallbackTree = buildDeterministicDerivationMindMap(
        paragraph,
        secNum,
        secTitle,
        detailLevel
      );

      const k1List = knowledgeNodes
        .filter((n) => n.level === 'K1')
        .slice(0, 12)
        .map((n) => n.conceptNameZh)
        .join('、');
      const k3k4List = knowledgeNodes
        .filter((n) => n.level === 'K3' || n.level === 'K4')
        .slice(0, 12)
        .map((n) => n.conceptNameZh)
        .join('、');

      const equationsText = Array.isArray(paragraph.equations)
        ? paragraph.equations
            .map((e: { number: string; latex: string }) => `公式 (${e.number}): ${e.latex}`)
            .join('\n')
        : '';

      const prompt = buildDerivationMindMapPrompt({
        paperTitleZh,
        secNum,
        secTitle,
        paragraph,
        equationsText,
        fallbackTargetFormulaLatex: fallbackTree.targetFormulaLatex,
        fallbackEquationLabel: fallbackTree.equationLabel,
        k1List,
        k3k4List,
        detailLevel,
      });

      let finalTree = fallbackTree;
      const mindMapRes = await generateWithCascadeDetailed(prompt, { jsonMode: true });
      let effectiveMeta = mindMapRes.meta;

      if (mindMapRes.text) {
        const parsedRes = cleanAndParseJson<Record<string, unknown>>(mindMapRes.text);
        if (parsedRes.ok) {
          finalTree = normalizeDerivationMindMapTree(parsedRes.data, fallbackTree);
        } else {
          effectiveMeta = buildDegradedMeta('PARSE_ERROR', parsedRes.error, true);
          finalTree = fallbackTree;
        }
      }

      res.json({
        mindMap: {
          ...finalTree,
          generationMeta: effectiveMeta,
        },
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : '生成数学推导思维导图失败';
      res.status(500).json({ error: msg });
    }
  });
}

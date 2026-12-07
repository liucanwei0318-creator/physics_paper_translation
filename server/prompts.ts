import {
  buildGeminiAnnotationDetailDirective,
  getAnnotationDetailProfile,
} from '../src/utils/annotationSettings.ts';
import type {
  AnnotationDetailLevel,
  PaperSectionChunk,
  TranslatedParagraph,
} from '../src/types/physics.ts';

export function buildBookTocPrompt(params: {
  title: string;
  authors: string;
  editionOrYear: string;
  combinedTocHints: string[];
  webSnippets: string[];
}): string {
  return `你是一名专业的理论物理与数学物理文献专家。用户正在录入以下书籍或讲义：
- 书名：《${params.title}》
- 作者：${params.authors || '请根据书名识别'}
- 版本/年份：${params.editionOrYear || '标准版'}
- 互联网检索到的目录线索与摘要：
${params.combinedTocHints.length > 0 ? params.combinedTocHints.join('\n') : '无直接章节列表，请调用你对该真实教材/专著的目录记忆'}
${params.webSnippets.join('\n')}

请严格返回**该书真实的章节目录结构**（该书实际有多少章就输出多少章，严禁套用任何通用12章模板！如果是知名教材，必须输出其真实的每一章标题；如果是专题讲义或论文，输出其真实的核心章节/小节结构）：
返回严格 JSON 格式：
{
  "domain": "所属物理子领域",
  "authors": "该书真实作者",
  "editionOrYear": "出版年份与出版社",
  "chapters": [
    {
      "chapterNumber": 1,
      "titleZh": "该书第 1 章的真实中文标题",
      "titleEn": "Real English Title of Chapter 1",
      "coreConcepts": ["本章真实包含的核心物理概念1", "核心概念2", "核心概念3"],
      "mathTools": ["本章使用的数学工具"],
      "keyFormulasLatex": ["本章最具代表性的1个公式LaTeX（不含$$）"]
    }
  ]
}`;
}

export function buildDoiCommentaryPrompt(verifiedContext: string): string {
  return `你是一名理论物理文献导读专家。以下是经 CrossRef / OpenAlex / arXiv 数据库精确核验的真实文献记录（严禁修改、替换或重编标题、作者、发表年份、期刊名称、DOI 或 arXiv 编号！）：
${verifiedContext}

请仅围绕上述已核验的真实文献，用严谨精炼的中文补充 2 段学术导读（控制在 220 字以内）：
1. **核心物理贡献与理论地位**：简述该工作解决的核心理论物理问题或提出的著名公式/机制；
2. **精读前置知识建议**：指出阅读该文献建议具备的理论物理基础。
若你不确定该具体论文的内部细节，请仅依据上述标题与摘要客观总结，绝不可张冠李戴引用其他论文的内容。`;
}

export function buildWebSearchSynthesisPrompt(params: {
  trimmedQuery: string;
  searchMode?: string;
  sourcesContext: string;
}): string {
  return `你是一名专业的理论物理研究者与文献核验专家。用户正在检索核验以下内容：「${params.trimmedQuery}」（检索模式：${params.searchMode || '综合核验'}）。
互联网学术数据库实时检索到的文献记录：
${params.sourcesContext || '未命中特定文献条目，仅作通用理论物理概念说明（严禁编造虚假的 DOI 或 arXiv 编号！）'}

请严格遵循以下事实准则回答：
1. 若上方列出了数据库检索记录，必须严格以检索记录中的真实标题、作者、年份、DOI / arXiv 编号为准，严禁张冠李戴或自行编造不存在的编号；
2. 阐述其涉及的核心理论物理模块、章节结构或数学工具；
3. 若为教材，指出不同章节的难度梯度与关键分水岭章节；若为论文，指出核心前置知识要求。
请用严谨、精炼的中文学术语言回答。`;
}

export function buildKnowledgeReportPrompt(params: {
  materials: unknown[];
  knowledgeNodes: unknown[];
}): string {
  return `你是一名专业的理论物理研究者与科研导师。请根据用户录入的个人阅读材料清单（含逐章阅读范围识别结果）和知识节点，生成一份严谨、深入的《个人知识背景分析报告》，供后续理论物理论文翻译与精准批注使用。

用户已录入的阅读材料：
${JSON.stringify(params.materials, null, 2)}

当前提取的知识节点：
${JSON.stringify(params.knowledgeNodes.slice(0, 30), null, 2)}

请严格遵循以下原则：
1. 读过一本书不代表掌握了书中全部内容；不得因为某个概念出现在教材中就默认完全理解。
2. 明确总结用户的核心理论优势（K1 免批注范围）、知识判断边界防线（明确指出哪些书的哪些未读章节绝不可默认掌握），以及后续论文翻译时的 K1/K2/K3/K4 批注执行准则。

返回严格的 JSON 对象：
{
  "overallSummary": "综合知识储备画像与学术定位（详细说明用户已读哪些章节、掌握哪些理论模块与数学工具，以及未读章节导致的知识边界在哪里）",
  "strengths": ["已确立的基础理论优势1（含具体已读章节与数学工具）", "优势2", "优势3"],
  "criticalBoundaries": ["知识判断边界防线1（明确指出哪本书仅读了哪些章节，哪些未读章节绝不可默认掌握）", "防线2"],
  "annotationPolicySummary": {
    "skipK1List": ["后续翻译绝对不重复解释的 K1 知识点1", "K1 知识点2"],
    "conditionalK2List": ["仅在特殊极限或复杂推导障碍时点拨的 K2 知识点1", "K2 知识点2"],
    "mandatoryK3K4Focus": ["一旦在论文中出现必须深入解释的 K3/K4 陌生知识与未读章节缺口1", "缺口2"]
  }
}`;
}

export function buildPreAnalysisPrompt(params: {
  materialsContext: string;
  k1Summary: string;
  k2Summary: string;
  k3k4Summary: string;
  detailLevel: AnnotationDetailLevel;
  titleEn?: string;
  authors?: string;
  arxivIdOrDoi?: string;
  rawEnglishText: string;
}): string {
  return `你是一名专业的理论物理研究者、学术翻译专家和科研导师。
现在处于工作流程中的【第三步与第四步：分析待翻译论文的研究方向、章节结构和知识难度，并对照个人知识模型判断每个章节的知识缺口】（未经用户确认，绝不直接开始全文翻译）。

用户的个人知识背景模型如下：
- 已读教材与章节范围：${params.materialsContext || '用户自定义知识背景'}
- K1（基础知识，已掌握，无需重复解释）：${params.k1Summary || '无'}
- K2（相关知识，接触过但复杂推导可能不熟）：${params.k2Summary || '无'}
- K3/K4（陌生知识与未读章节缺口，必须重点批注）：${params.k3k4Summary || '超出上述 K1 范围的所有高阶理论物理概念'}

${buildGeminiAnnotationDetailDirective(params.detailLevel, 'pre_analysis')}

待分析的英文理论物理论文：
标题：${params.titleEn || '待识别（请根据下方正文提取真实或拟定标题）'}
作者：${params.authors || '待核实'}
文献标识：${params.arxivIdOrDoi || '待核实'}
论文英文原文（若超长已摘取核心节段）：
${params.rawEnglishText.slice(0, 26000)}

请输出严格的 JSON 对象：
{
  "titleZh": "准确的中文学术标题",
  "authors": "核实后的作者名",
  "researchDirection": "研究方向与所属理论物理分支",
  "overallDifficulty": "知识难度评估（结合用户已读教材章节进行对比定位）",
  "coreInnovationSummary": "论文核心理论模型、物理机制与论证结构概述",
  "mathPrerequisitesRequired": ["理解该文所需的数学工具1（明确标注用户是否已在K1掌握或属K3未读章节缺口）", "数学工具2", "数学工具3"],
  "sectionGaps": [
    {
      "sectionNumber": "第 1 节",
      "sectionTitleEn": "Original Section Title",
      "sectionTitleZh": "中文小节标题",
      "difficulty": "基础过渡 或 中等进阶 或 高难核心 或 前沿原创",
      "k1ConceptsToSkip": ["本节中属于用户已读章节 (K1)、翻译时将跳过批注的概念"],
      "k2ConceptsConditional": ["本节中属于 K2 相关知识的概念"],
      "k3UnknownGaps": ["本节中恰好落在用户未读章节范围、属于 K3 陌生知识缺口的概念"],
      "k4PaperSpecificInnovations": ["本节中属于 K4 论文专属新模型、新推导或作者特有论证方式的内容"],
      "plannedAnnotationCount": 2,
      "gapAnalysisSummary": "本节对照用户已读章节范围的具体批注策略说明"
    }
  ]
}`;
}

export function buildFullTranslationPrompt(params: {
  materialsContext: string;
  k1Summary: string;
  k2Summary: string;
  k3k4Summary: string;
  detailLevel: AnnotationDetailLevel;
  titleEn: string;
  authors?: string;
  arxivIdOrDoi?: string;
  rawEnglishText: string;
}): string {
  return `你是一名专业的理论物理研究者、学术翻译专家和科研导师。
用户已经确认了个人知识背景模型与论文预分析，现在请执行第五至第八步：将用户提供的英文理论物理论文完整翻译为一份【纯中文版深度学术批注文稿】。

用户的个人知识背景模型：
- 已读教材与章节范围：${params.materialsContext || '用户自定义知识背景'}
- K1（已掌握基础知识，严禁在批注中重复解释！）：${params.k1Summary || '无'}
- K2（相关知识，仅在复杂推导障碍处批注）：${params.k2Summary || '无'}
- K3/K4（未读章节陌生知识与论文专属知识，必须深入、完整、准确批注）：${params.k3k4Summary || '论文中的陌生概念与核心推导'}

请严格遵守以下全部规范：
1. 纯中文版批注文档，正文只呈现中文翻译，不采用中英文双栏；保留数学公式、编号、脚注和参考文献标记；专业术语首次出现时采用「中文术语（English Term）」，后续统一使用中文术语。
2. 绝对不要解释用户已在 K1 掌握的基础知识！批注类型只允许以下五种：「理论解释」「数学推导」「物理机制」「前置知识」「关键辨析」。
3. 公式推导严格区分：「原文推导」「补充推导」「独立核验」。

${buildGeminiAnnotationDetailDirective(params.detailLevel, 'translation')}

待翻译的英文理论物理论文：
标题：${params.titleEn}
作者：${params.authors || ''}
文献标识：${params.arxivIdOrDoi || ''}
英文原文：
${params.rawEnglishText}

请输出严格符合以下 JSON 结构的完整文稿：
{
  "titleZh": "准确的中文学术标题",
  "authors": "作者姓名",
  "institutionOrJournal": "期刊或预印本信息",
  "abstractZh": "完整的中文学术摘要",
  "sections": [
    {
      "sectionNumber": "1",
      "titleZh": "小节中文标题",
      "titleEn": "Original Section Title",
      "paragraphs": [
        {
          "id": "p-1-1",
          "paragraphIndex": 1,
          "statementType": "正文论述 或 基本假设 或 严格定义 或 核心定理/引理 或 关键推论 或 物理结论",
          "originalEnExcerpt": "对应的英文原文段落",
          "translatedZhText": "完整、准确的纯中文学术译文（首次出现专业术语带英文括号，行内公式用 $...$）",
          "equations": [
            { "number": "1.1", "latex": "单独成行的核心数学公式 LaTeX（不含$$）" }
          ],
          "annotations": [
            {
              "id": "ann-1-1",
              "type": "理论解释 或 数学推导 或 物理机制 或 前置知识 或 关键辨析",
              "targetConceptZh": "批注目标概念中文",
              "targetConceptEn": "Target Concept English",
              "targetEquationOrClause": "具体对应的公式编号或正文论断",
              "knowledgeLevelTag": "K2 或 K3 或 K4",
              "derivationAuthenticity": "原文推导 或 补充推导 或 独立核验",
              "verificationStatus": "已核验 或 待核实 或 存在学术争议",
              "whatItIs": "深入解释：这个概念或问题究竟是什么？",
              "whyHereAndRole": "它为什么出现在这里？为什么用户已读章节不足以直接看懂此处？",
              "prerequisitesNeeded": "理解它真正必需的前置知识补充",
              "mathOrPhysicalMechanism": "深入的数学结构或物理图像机制",
              "commonMisconceptions": "容易产生的误解或特殊适用条件辨析",
              "impactOnSubsequentArgs": "它对后续论证有什么影响？",
              "formulaAnalysis": {
                "equationNumber": "1.1",
                "latex": "被分析公式的 LaTeX",
                "symbols": [
                  { "symbolLatex": "符号LaTeX", "meaningZh": "符号的精确物理与数学含义" }
                ],
                "originAndContext": "公式来源与上下文关系",
                "mathematicalBasis": "数学推导依据",
                "theoremsUsed": ["使用的数学定理或物理原理"],
                "validityConditions": "公式成立的物理假设与数学适用范围",
                "roleInPaper": "公式在论文中的核心作用",
                "derivationSteps": [
                  {
                    "stepIndex": 1,
                    "sourceType": "原文推导 或 补充推导 或 独立核验",
                    "descriptionZh": "详细的推导步骤文字说明",
                    "latex": "该步骤对应的数学公式 LaTeX（不含$$）"
                  }
                ]
              }
            }
          ]
        }
      ]
    }
  ],
  "terminologyTable": [
    {
      "termZh": "中文术语",
      "termEn": "English Term",
      "firstAppearanceSection": "第 1 节",
      "category": "理论物理分支",
      "knowledgeLevel": "K1 或 K2 或 K3 或 K4",
      "definitionSummary": "精确学术定义"
    }
  ],
  "citations": [
    {
      "citeKey": "[1]",
      "authorsAndYear": "作者 (年份)",
      "title": "文献标题",
      "doiOrArxiv": "核实后的 DOI 或 arXiv 编号",
      "status": "已核验 或 待核实",
      "verificationNote": "文献权威性及与本文的关系说明",
      "url": "https://arxiv.org/abs/..."
    }
  ]
}`;
}

export function buildChunkTranslationPrompt(params: {
  chunk: PaperSectionChunk;
  titleEn: string;
  titleZh?: string;
  authors?: string;
  materialsContext: string;
  k1Summary: string;
  k2Summary: string;
  k3k4Summary: string;
  detailLevel: AnnotationDetailLevel;
  includeAbstract?: boolean;
  hasFigures?: boolean;
  sourceParagraphCount: number;
  numberedSourceText: string;
}): string {
  const { chunk } = params;
  return `你是一名专业的理论物理研究者、学术翻译专家和科研导师。
现在正在对一篇英文理论物理论文执行【分节深度学术翻译与 K1–K4 精准批注】（第 ${chunk.chunkIndex + 1} / ${chunk.totalChunks} 切片）。

论文元信息：
- 原文标题：${params.titleEn || 'Theoretical Physics Manuscript'}
- 中文标题参考：${params.titleZh || ''}
- 作者：${params.authors || ''}
- 当前切片所属章节：${chunk.sectionNumber} · ${chunk.sectionTitleEn}

用户个人知识背景模型：
- 已读教材范围：${params.materialsContext || '用户自定义背景'}
- K1（已掌握，严禁重复批注！）：${params.k1Summary || '无'}
- K2（相关知识，仅难点提示）：${params.k2Summary || '无'}
- K3/K4（陌生或原创知识，必须深度展开）：${params.k3k4Summary || '高阶理论与论文新推导'}

${buildGeminiAnnotationDetailDirective(params.detailLevel, 'translation')}

请严格遵守以下逐段翻译与格式要求：
1. 下方本节原文共包含 ${params.sourceParagraphCount} 个自然段（[Paragraph 1] 至 [Paragraph ${params.sourceParagraphCount}]）。请尽量按 1:1 对应关系输出 paragraphs 数组，切勿将多个长自然段合并浓缩为单一段落！
2. 首次出现专业术语带英文括号「中文术语（English Term）」，保留所有行内 $...$ 与独立行间公式（放入 equations 数组，不含外层 $$）；JSON 字符串中的 LaTeX 反斜杠必须双写转义（如 \\\\frac、\\\\rho、\\\\mathrm）。
3. 严禁将基金资助机构（如 DFG、NSF、卓越集群等）、大学研究所名称或致谢用语放入 terminologyItems！terminologyItems 只允许收录纯粹的物理、数学与模型术语。
${params.hasFigures ? '4. 若原文中出现 [Figure N: ...] 插图图注标记，请在中文译文中结合该图自然引用“图 N”，并在返回 JSON 顶层增加 "figureCaptionsZh": { "N": "图 N 图注的精确中文学术翻译" }。' : ''}

本节英文原文（共 ${params.sourceParagraphCount} 段）：
${params.numberedSourceText}

请输出严格 JSON 对象（禁止 markdown 代码块之外的多余说明）：
{
  ${params.includeAbstract ? `"titleZh": "准确的中文论文标题",\n  "translatedAbstractZh": "若本切片包含摘要或导言则给出完整中文摘要，否则留空字符串",` : ''}
  ${params.hasFigures ? `"figureCaptionsZh": { "1": "若本节含插图，请逐个给出图注的中文学术翻译" },` : ''}
  "section": {
    "sectionNumber": "${chunk.sectionNumber || String(chunk.chunkIndex + 1)}",
    "titleZh": "本节中文标题",
    "titleEn": "${chunk.sectionTitleEn.replace(/"/g, '\\"')}",
    "paragraphs": [
      {
        "id": "p-c${chunk.chunkIndex + 1}-1",
        "paragraphIndex": 1,
        "statementType": "正文论述 或 基本假设 或 严格定义 或 核心定理/引理 或 关键推论 或 物理结论",
        "originalEnExcerpt": "对应英文原文段落",
        "translatedZhText": "完整准确的纯中文学术译文",
        "equations": [
          { "number": "${chunk.sectionNumber || String(chunk.chunkIndex + 1)}.1", "latex": "独立行间公式 LaTeX（不含$$）" }
        ],
        "annotations": [
          {
            "id": "ann-c${chunk.chunkIndex + 1}-1-1",
            "type": "理论解释 或 数学推导 或 物理机制 或 前置知识 或 关键辨析",
            "targetConceptZh": "批注目标概念中文",
            "targetConceptEn": "Target Concept English",
            "targetEquationOrClause": "对应公式或论断（若有公式请包裹 $...$）",
            "knowledgeLevelTag": "K2 或 K3 或 K4",
            "derivationAuthenticity": "原文推导 或 补充推导 或 独立核验",
            "verificationStatus": "已核验 或 待核实",
            "whatItIs": "概念实质与定义",
            "whyHereAndRole": "在此处的作用与教材衔接障碍",
            "prerequisitesNeeded": "必需前置知识（按当前详略度决定）",
            "mathOrPhysicalMechanism": "数学结构或物理机制解析",
            "commonMisconceptions": "常见误区辨析",
            "impactOnSubsequentArgs": "对后续论证的影响",
            "formulaAnalysis": {
              "equationNumber": "${chunk.sectionNumber || String(chunk.chunkIndex + 1)}.1",
              "latex": "被分析公式 LaTeX",
              "symbols": [{ "symbolLatex": "符号", "meaningZh": "含义" }],
              "originAndContext": "来源上下文",
              "mathematicalBasis": "数学依据",
              "theoremsUsed": ["使用的定理"],
              "validityConditions": "适用条件",
              "roleInPaper": "在本文中的作用",
              "derivationSteps": [
                {
                  "stepIndex": 1,
                  "sourceType": "原文推导 或 补充推导 或 独立核验",
                  "descriptionZh": "推导步骤说明",
                  "latex": "步骤公式 LaTeX"
                }
              ]
            }
          }
        ]
      }
    ]
  },
  "terminologyItems": [
    {
      "termZh": "中文物理术语",
      "termEn": "English Physics Term",
      "firstAppearanceSection": "第 ${chunk.sectionNumber || String(chunk.chunkIndex + 1)} 节",
      "category": "理论物理分支",
      "knowledgeLevel": "K1 或 K2 或 K3 或 K4",
      "definitionSummary": "精确定义"
    }
  ]
}`;
}

export function buildPdfReconstructionPrompt(rawExtractedText: string, pageCount: number): string {
  return `You are a theoretical physics LaTeX & PDF parser. Extract the exact paper title, authors, arXiv ID / DOI (if present), and reconstruct the paper's sections and mathematical equations in clean standard LaTeX ($...$ for inline math, $$...$$ for display equations). Preserve full length without truncating sections.
${rawExtractedText ? `Extracted raw text from PDF (${pageCount} pages, showing first batch):\n${rawExtractedText.slice(0, 14000)}` : 'Please read the attached PDF document.'}

Return strict JSON:
{
  "titleEn": "Exact English Paper Title",
  "authors": "Author 1, Author 2",
  "arxivIdOrDoi": "arXiv ID or DOI if found",
  "reconstructedTextWithLatex": "Structured English text of the paper with section headers and restored LaTeX equations"
}`;
}

export function buildPdfBatchContinuationPrompt(
  batchText: string,
  batchNumber: number,
  totalBatches: number,
  pageStart: number,
  pageEnd: number
): string {
  return `You are a theoretical physics LaTeX & PDF parser continuing reconstruction (batch ${batchNumber}/${totalBatches}, pages ${pageStart}–${pageEnd}). Reorder any residual two-column line breaks smoothly, keep section headings, and restore mathematical formulas in clean standard LaTeX ($...$ inline, $$...$$ display equations) without summarizing or omitting paragraphs.

Raw extracted batch text:
${batchText.slice(0, 14000)}

Return strict JSON:
{
  "reconstructedTextWithLatex": "Structured English continuation text with section headings and LaTeX equations"
}`;
}

export function buildDeepDivePrompt(params: {
  conceptZh: string;
  conceptEn: string;
  equationLatex?: string;
  userQuestion: string;
  k1List: string;
  detailLevel: AnnotationDetailLevel;
}): string {
  return `你是一名理论物理科研导师。用户在阅读论文中的概念「${params.conceptZh} (${params.conceptEn})」${params.equationLatex ? `（涉及公式：$$${params.equationLatex}$$）` : ''} 时提出了以下具体问题：
「${params.userQuestion}」

用户已掌握的 K1 基础知识包括：${params.k1List || '用户已录入的 K1 基础知识'}。
${buildGeminiAnnotationDetailDirective(params.detailLevel, 'deep_dive')}

请严格遵循以下要求进行回答：
1. 诊断用户遇到该问题的真正知识障碍（究竟是卡在某个被作者省略的数学恒等式，还是物理图像混淆）；
2. 利用用户已掌握的 K1 工具作为跳板，按当前详略度设置给出【补充推导】与【独立核验】步骤（使用清晰的 $...$ 或 $$...$$ LaTeX 公式）；
3. 明确指出是否需要将相关前置概念动态调整至 K3 并补充说明。`;
}

export function buildPaperChatPrompts(params: {
  documentContext: {
    titleZh?: string;
    titleEn?: string;
    authors?: string;
  };
  loc: {
    sectionNumber: string;
    sectionTitleZh: string;
    sectionTitleEn: string;
    paragraphIndex: number;
    statementType: string;
    translatedZhText: string;
    originalEnExcerpt: string;
    selectedTextSnippet?: string;
  };
  eqSummary: string;
  readBooksSummary: string;
  k1Concepts: string;
  k3k4Concepts: string;
  detailLevel: AnnotationDetailLevel;
  historyBlock: string;
  recognizedLocationSummary: string;
  userMessage: string;
}): { systemInstruction: string; combinedPrompt: string } {
  const { loc, documentContext } = params;
  const systemInstruction = `你是一名专业的理论物理研究者、学术翻译专家与 AI 论文精读对话助手。
用户正在精读论文《${documentContext?.titleZh || '理论物理论文'}》（Original Title: ${documentContext?.titleEn || ''}，作者：${documentContext?.authors || ''}），并与你进行自由对话或询问文中某句话的具体含义。

【当前阅读上下文与选中句子】
- 当前所在章节与段落：第 ${loc.sectionNumber} 节《${loc.sectionTitleZh}》(${loc.sectionTitleEn}) · 第 ${loc.paragraphIndex} 段（逻辑属性：${loc.statementType}）
- 当前段落中文译文：
  """
  ${loc.translatedZhText}
  """
- 当前段落英文原文：
  """
  ${loc.originalEnExcerpt}
  """
- 当前段落包含的数学公式：
  ${params.eqSummary}
${
  loc.selectedTextSnippet
    ? `- 用户当前选中/引用的具体句子或片段：「${loc.selectedTextSnippet}」`
    : ''
}
- 用户知识背景（K1–K4）：已读教材（${params.readBooksSummary || '用户已配置教材'}）；已掌握 K1 基础（${params.k1Concepts || '基础微积分、线性代数与常规变分法'}）；需重点衔接拆解的 K3/K4 概念（${params.k3k4Concepts || '高阶场论与论文原创推导'}）。

【对话与解答原则】
1. **当用户询问某句话的意思（或引用了具体句子「${loc.selectedTextSnippet || '...'}」）时**：
   - 直接用清晰易懂的中文讲清楚这句话的**字面意思与深层物理/数学含义**；
   - 对照英文原文（${loc.originalEnExcerpt ? '见上文英文原文' : ''}）拆解句中的关键专业表述、隐含物理假设或省略的逻辑跳步；
   - 说明这句话在当前段落论证链条中的承上启下作用。
2. **当用户进行自由提问或多轮追问时**：
   - 自然、直接地回应用户的真实问题，像一位耐心且精通理论物理的合作者与用户深入交流，无需机械套用固定八股格式；
   - 涉及数学公式与推导时，行内公式用 $...$，独立公式用 $$...$$，并区分作者【原文推导】与你补充的【补充推导】步骤。

${buildGeminiAnnotationDetailDirective(params.detailLevel, 'chat')}`;

  const selectedSentenceBlock = loc.selectedTextSnippet
    ? `【用户当前选中/引用的句子】：「${loc.selectedTextSnippet}」\n`
    : '';
  const combinedPrompt = `${params.historyBlock}【当前阅读段落】：${params.recognizedLocationSummary}\n${selectedSentenceBlock}【用户提问】：${params.userMessage.trim()}\n\n请直接针对用户的提问（及所选中的句子）给出清晰、自然、准确的中文解答（行内公式用 $...$，独立公式用 $$...$$）：`;

  return { systemInstruction, combinedPrompt };
}

export function buildTermGuidePrompt(params: {
  paperTitleZh?: string;
  cleanZh: string;
  cleanEn: string;
  knowledgeLevel?: string;
  paperListContext: string;
}): string {
  return `你是一名理论物理研究导师。用户正在精读论文《${params.paperTitleZh || '当前理论物理论文'}》，点击了术语词云中的「${params.cleanZh}（${params.cleanEn}）」（知识层级：${params.knowledgeLevel || '未知'}），检索到以下 arXiv 关联论文：
${params.paperListContext}

请用精炼的中文学术语言（2-3句话，不超过 180 字）说明这组 arXiv 论文如何作为背景补充，帮助读者更好理解「${params.cleanZh}」在当前论文中的物理背景与拓展脉络。`;
}

export function buildDerivationMindMapPrompt(params: {
  paperTitleZh?: string;
  secNum: string;
  secTitle: string;
  paragraph: TranslatedParagraph;
  equationsText: string;
  fallbackTargetFormulaLatex: string;
  fallbackEquationLabel: string;
  k1List: string;
  k3k4List: string;
  detailLevel: AnnotationDetailLevel;
}): string {
  const { paragraph } = params;
  const detailProfile = getAnnotationDetailProfile(params.detailLevel);
  return `你是一名理论物理研究导师。请针对论文《${params.paperTitleZh || '当前理论物理论文'}》中 §${params.secNum}.${paragraph.paragraphIndex}《${params.secTitle}》的复杂公式，生成一份**树状数学推导思维导图**（严格 JSON 格式，当前详略：Lv.${params.detailLevel} ${detailProfile.shortLabel}）。

【段落译文】：
${paragraph.translatedZhText || ''}

【英文原文片段】：
${paragraph.originalEnExcerpt || ''}

【段落公式】：
${params.equationsText || params.fallbackTargetFormulaLatex || '见段内公式'}

【读者知识背景】：
- K1 已掌握基础（无需冗余拆解简单代数）：${params.k1List || '常规微积分与量子力学基础'}
- K3/K4 陌生或论文原创重点（必须展开中间推导步骤）：${params.k3k4List || '非微扰/场论高阶推导'}

${buildGeminiAnnotationDetailDirective(params.detailLevel, 'mindmap')}

请返回严格的 JSON 对象（不要使用 markdown 代码块包裹，直接输出 JSON），结构如下：
{
  "equationLabel": "${params.fallbackEquationLabel}",
  "targetFormulaLatex": "核心目标公式的纯 LaTeX（不含 $$）",
  "summaryZh": "一句话概括该公式从前提至结论的推导逻辑主线",
  "root": {
    "id": "root",
    "title": "目标公式与核心待证结论",
    "nodeKind": "target",
    "sourceTag": "原文推导",
    "formulaLatex": "目标公式 LaTeX",
    "explanationZh": "说明该公式在全文中的目标与物理含义",
    "children": [
      {
        "id": "branch-1",
        "title": "一、前置假设与数学基础",
        "nodeKind": "premise",
        "explanationZh": "列出关键场量定义、边界条件与所依赖的数学定理",
        "children": [
          {
            "id": "branch-1-1",
            "title": "具体前提节点",
            "nodeKind": "premise",
            "sourceTag": "原文推导",
            "formulaLatex": "可选前提公式 LaTeX",
            "explanationZh": "详细解释"
          }
        ]
      },
      {
        "id": "branch-2",
        "title": "二、核心推导链路（逐层展开被省略步骤）",
        "nodeKind": "transform",
        "explanationZh": "说明如何从前提变形得到目标公式",
        "children": [
          {
            "id": "branch-2-1",
            "title": "步骤 1：...",
            "nodeKind": "transform",
            "sourceTag": "原文推导",
            "formulaLatex": "中间表达式 LaTeX",
            "explanationZh": "步骤说明"
          },
          {
            "id": "branch-2-2",
            "title": "步骤 2：补充被省略的中间代数/微扰近似",
            "nodeKind": "approximation",
            "sourceTag": "补充推导",
            "formulaLatex": "补充中间式 LaTeX",
            "explanationZh": "详细补全作者跳过的步骤"
          }
        ]
      },
      {
        "id": "branch-3",
        "title": "三、成立条件、量纲核验与物理结论",
        "nodeKind": "verification",
        "explanationZh": "独立检验适用极限与最终物理推论",
        "children": [
          {
            "id": "branch-3-1",
            "title": "极限与量纲核验",
            "nodeKind": "verification",
            "sourceTag": "独立核验",
            "explanationZh": "核验弱耦合/渐近极限与边界项消去条件"
          }
        ]
      }
    ]
  }
}

要求：
1. nodeKind 只能取 "target" | "premise" | "transform" | "approximation" | "verification" | "conclusion"；
2. sourceTag 只能取 "原文推导" | "补充推导" | "独立核验"；
3. 严禁虚构论文中没有的物理参数，确保每个公式 LaTeX 语法合法；
4. 在关键节点尽量提供 2-4 个可折叠的子步骤（children），形成清晰的多层树状结构。`;
}

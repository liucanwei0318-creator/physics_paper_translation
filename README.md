# PhysicaAnnotate — 理论物理英文论文深度翻译与精准批注系统

[![CI](https://github.com/liucanwei0318-creator/physics_paper_translation/actions/workflows/ci.yml/badge.svg)](https://github.com/liucanwei0318-creator/physics_paper_translation/actions/workflows/ci.yml)
[![Live Demo](https://img.shields.io/badge/Live%20Demo-AI%20Studio-2563eb)](https://physics-paper-translation.ai.studio/)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.18.0-339933)](package.json)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)

**PhysicaAnnotate** 是一套面向理论物理与数学物理科研人员的全栈学术精读工作台。系统围绕**个人知识背景建模（K1–K4 四级掌握度）**与**防截断分节增量翻译引擎**构建，将英文预印本或期刊论文转化为包含严密数学推导还原、五类精准批注、伴读导师问答及联网文献核验的中文深度批注文稿。

在线体验地址：https://physics-paper-translation.ai.studio/

---

## 核心功能特性

1. **多模型调度、实时配额监控与自定义密钥（BYOK）**
   - **五档模型自由切换**：支持 **`gemini-4-hydrogen`**（推荐高速均衡主力）、**`gemini-4-neon`**、**`gemini-4-carbon`**、**`gemini-4-argon`**（深度推理旗舰）与 **`gemini-3.1-flash-lite`**（轻量极速省流），提供「智能级联容错（带失败冷却跳过）」与「严格锁定模型」两种调度模式及一键连通性实测。
   - **本地自定义 API Key（BYOK）**：支持在前端设置面板填入个人 Google AI Studio API Key（仅保存在当前浏览器本地存储，不落盘服务端），在公共配额拥塞时可无缝直连。
   - **官方配额精准监控**：按太平洋时间（`America/Los_Angeles`）实时统计各模型真实调用的 **RPD / RPM / TPM** 与重置倒计时（外部纯检索请求不误扣模型配额）。
2. **K1–K4 个人知识背景建模（模块 1）**
   - 内置 Landau、Weinberg、Peskin、Sakurai、Wald、Polchinski 等经典理论物理教材标准章节目录解析，自动合并重复录入书目，精细区分 K1（已掌握免冗余批注）、K2（接触过按需提示）、K3（未读知识缺口）与 K4（论文专属核心机制）。
3. **多源论文导入与可取消预分析（模块 2）**
   - 支持 **arXiv ID / URL 自动抓取**（结合 arXiv API、ar5iv LaTeXML HTML 与 OpenAlex 多源回退补齐元数据与公式）、**坐标感知双栏 PDF 智能重排与插图提取**（支持跨多批公式重建与扫描版 PDF 直传）及 **纯文本/LaTeX 粘贴**；预分析支持超时保护、中途取消与论文变更过期提醒。
4. **SSE 实时流式分节翻译与内嵌原论文插图（模块 3）**
   - 基于 **SSE 流式通道**（`/api/translate-chunk-stream`）实时预览正在生成的中文译文与公式，按论文自然章节智能切分长文，逐节生成中文学术译文、数学公式推导思维导图与五类深度批注，右侧 AI 伴读导师独立吸顶滚动。
   - **原论文插图内嵌还原**：自动提取 `ar5iv`（`<img>` / 内联 `<svg>`，经 SSRF 安全代理 `/api/arxiv-asset` 转发）及 PDF 内嵌图像，将原版物理插图与双语图注内嵌至对应译文段落，并支持点击直接结合插图提问。
5. **账号登录云同步、去重术语词云与多格式学术导出（模块 4 & 顶部导航）**
   - **账号登录与跨设备自动同步**：支持邮箱或用户名注册/登录个人账号（`scrypt` 加密存储 + 会话令牌），登录后自动将不同设备翻译的论文、知识背景、K1–K4 批注与伴读对话双向汇总保留在云端（支持手动触发与标签页切回自动刷新），换设备登录同一账号即可直接查看全部译文。
   - 自动汇总并按中英文规范及单复数去重全文专业术语表与交互式词云，支持联动检索 arXiv / OpenAlex 延伸文献。
   - **防幻觉文献核验**：基于 CrossRef、OpenAlex 与 arXiv 精确校验 DOI / 预印本编号，杜绝未命中时编造虚假文献。
   - **跨设备云端同步与 `.json` 快照**：除账号自动同步外，「历史论文库」仍保留基于安全随机口令的跨设备同步（`/api/workspace-sync`）与全量 `.json` 备份导入导出，统一由 **Upstash Redis REST / Vercel KV** 分布式存储或本地原子磁盘落盘承载。
   - 支持一键导出 **Markdown (`.md`, 含内嵌插图)**、**LaTeX 源码 (`.tex`, 适配 `XeLaTeX + ctexart + graphicx`)** 与 **BibTeX 引文库 (`.bib`)**。

---

## 运行环境要求与配置

- **Node.js**：`>= 22.18.0`（原生 TypeScript 服务端与 `node --test` 运行需要）
- **环境变量**：复制 [`.env.example`](.env.example) 为 `.env`（切勿提交真实密钥至版本库）

| 变量名 | 是否必填 | 说明 |
| --- | --- | --- |
| `GEMINI_API_KEY` | 可选 | 服务端公共 Google AI Studio API Key；不配时前端可在右上角设置面板填入个人 Key（BYOK） |
| `PORT` | 可选 | HTTP 服务监听端口，默认 `3000` |
| `ADMIN_API_TOKEN` | 可选 | 若设置，重置服务端公共用量台账需携带 `x-admin-token` 请求头 |
| `UPSTASH_REDIS_REST_URL` | 可选 | Upstash Redis / Vercel KV REST 地址；配置后多实例或容器重启仍保留账号与云端论文 |
| `UPSTASH_REDIS_REST_TOKEN` | 可选 | 与上方配套的 Upstash Redis / Vercel KV REST Token（未配置时自动降级为 `.data/` 原子落盘） |

### 本地开发与验证命令

```bash
# 1. 安装依赖
npm install

# 2. 本地热更新开发模式 (Express API + Vite)
npm run dev

# 3. 一键全量校验 (TypeScript 检查 + 71 项单元测试 + Vite 生产构建)
npm run check

# 4. 或分步执行
npm run lint     # tsc --noEmit
npm test         # node --test tests/*.test.ts
npm run build    # vite build

# 5. 启动生产服务 (默认监听 3000 端口)
npm start
```

---

## 后端 API 模块概览

| 路由模块 | 核心职责 |
| --- | --- |
| [`server/routes/authRoutes.ts`](server/routes/authRoutes.ts) | 账号注册/登录/退出（`/api/auth/*`）与跨设备双向工作区同步（`/api/auth/workspace/sync`） |
| [`server/routes/knowledgeRoutes.ts`](server/routes/knowledgeRoutes.ts) | 联网学术检索、教材真实目录提取、阶段一知识建模与 K1–K4 报告生成 |
| [`server/routes/paperRoutes.ts`](server/routes/paperRoutes.ts) | arXiv / ar5iv 原文与插图抓取、`/api/arxiv-asset` SSRF 安全图片代理、论文预分析 |
| [`server/routes/translationRoutes.ts`](server/routes/translationRoutes.ts) | 分节深度中文翻译、`/api/translate-chunk-stream` SSE 实时译文流 |
| [`server/routes/pdfRoutes.ts`](server/routes/pdfRoutes.ts) | 坐标感知双栏 PDF 文本与插图提取、公式重建（`/api/parse-pdf`） |
| [`server/routes/companionRoutes.ts`](server/routes/companionRoutes.ts) | 段落/句子上下文伴读问答、公式推导思维导图与 CrossRef/OpenAlex 文献核验 |
| [`server/routes/workspaceRoutes.ts`](server/routes/workspaceRoutes.ts) | 基于同步口令的手动云端快照推送/拉取（`/api/workspace-sync/*`） |
| [`server/routes/systemRoutes.ts`](server/routes/systemRoutes.ts) | 健康检查 `/api/health`、模型连通性探测 `/api/probe-models`、共享用量统计 |

---

## 目录结构说明

```text
physics_paper_translation/
├── server.ts                         # Express 应用入口、静态资源托管与优雅退出
├── server/
│   ├── academicApis.ts               # arXiv / ar5iv / CrossRef / OpenAlex / OpenLibrary 确定性检索
│   ├── authUtils.ts                  # 账号归一化、scrypt 密码哈希、Bearer/HttpOnly Cookie 会话校验
│   ├── geminiClient.ts               # Gemini 普通/流式调度、智能级联容错与共享台账统计
│   ├── prompts.ts                    # K1–K4 诊断、流式分节翻译与双栏 PDF 公式重建提示词
│   ├── stateStore.ts                 # 可插拔共享状态层 (Upstash Redis REST / 磁盘原子存储：用户/会话/工作区)
│   └── routes/                       # 分模块 API 路由 (auth, system, knowledge, paper, translation, pdf, companion, workspace)
├── src/
│   ├── App.tsx                       # 主工作台状态编排与四阶段导航
│   ├── components/
│   │   ├── AccountAuthModal.tsx      # 账号登录/注册与跨设备云端文档同步管理弹窗
│   │   ├── history/                  # 历史归档子视图：WorkspaceCloudSyncPanel
│   │   ├── knowledge/                # 阶段一子视图：KnowledgeReportCard, AddedMaterialCard, KnowledgeNodeMatrix, InlineWebSearchPanel, LiveScopePreviewBox
│   │   ├── layout/                   # 布局框架子视图：WorkspaceHeader, EmptyStageGateCard
│   │   ├── preanalysis/              # 阶段二子视图：PreAnalysisReportPanel, TranslationProgressPanel
│   │   ├── quota/                    # 设置中心子视图：OfficialQuotaMatrixSection, TokenUsageAuditSection
│   │   ├── translation/              # 阶段三子视图：AnnotationCard, CompanionChatPanel, ManuscriptFigureCard, ManuscriptParagraphCard, SplitPaneResizer, TranslationToolbar, TranslationStatusBanners
│   │   ├── verification/             # 阶段四子视图：TerminologyCloudSection
│   │   └── *.tsx                     # 四阶段工作台、KaTeX 渲染与多格式导出/历史档案/模型设置弹窗
│   ├── data/
│   │   ├── geminiModelProfiles.ts    # Gemini 五档模型档案与官方 Free/Tier 1 配额表
│   │   └── textbookCatalog.ts        # 经典物理教材标准目录库 (Landau, Peskin, Sakurai 等)
│   ├── hooks/                        # useKnowledgeWorkspace, useCompanionReading, useCloudAccountSync, useChunkedTranslation, useModalEscape
│   ├── types/                        # 前后端共享领域类型定义 (physics.ts)
│   ├── utils/                        # 浏览器客户端与配额 (apiClient, quotaTracker)、账号鉴权 (authClient)、分节切分/规范化、arXiv/插图标记与云端合并
├── tests/                            # Node 原生单元测试套件 (node --test tests/*.test.ts)
├── CHANGELOG.md                      # 版本演进与整理记录
└── LICENSE                           # Apache License 2.0
```

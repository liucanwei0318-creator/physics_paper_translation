# PhysicaAnnotate — 理论物理英文论文深度翻译与精准批注系统

**PhysicaAnnotate** 是一套面向理论物理与数学物理科研人员的全栈学术精读工作台。系统围绕**个人知识背景建模（K1–K4 四级掌握度）**与**防截断分节增量翻译引擎**构建，将英文预印本或期刊论文转化为包含严密数学推导还原、五类精准批注、伴读导师问答及联网文献核验的中文深度批注文稿。

---

## 核心功能特性

1. **多模型调度、实时配额监控与自定义密钥（BYOK）**
   - **五档模型自由切换**：支持 **`gemini-4-hydrogen`**（推荐高速均衡主力）、**`gemini-4-neon`**、**`gemini-4-carbon`**、**`gemini-4-argon`**（深度推理旗舰）与 **`gemini-3.1-flash-lite`**（轻量极速省流），提供「智能级联容错（带失败冷却跳过）」与「严格锁定模型」两种调度模式及一键连通性实测。
   - **本地自定义 API Key（BYOK）**：支持在前端设置面板填入个人 Google AI Studio API Key（仅保存在当前浏览器本地存储，不落盘服务端），在公共配额拥塞时可无缝直连。
   - **官方配额精准监控**：按太平洋时间（`America/Los_Angeles`）实时统计各模型真实调用的 **RPD / RPM / TPM** 与重置倒计时（外部纯检索请求不误扣模型配额）。
2. **K1–K4 个人知识背景建模（模块 1）**
   - 内置 Landau、Weinberg、Peskin、Sakurai、Wald、Polchinski 等经典理论物理教材标准章节目录解析，自动合并重复录入书目，精细区分 K1（已掌握免冗余批注）、K2（接触过按需提示）、K3（未读知识缺口）与 K4（论文专属核心机制）。
3. **多源论文导入与可取消预分析（模块 2）**
   - 支持 **arXiv ID / URL 自动抓取**（结合 arXiv API、ar5iv LaTeXML HTML 与 OpenAlex 多源回退补齐元数据与公式）、**PDF 原文解析**与**纯文本/LaTeX 粘贴**；预分析支持超时保护、中途取消与论文变更过期提醒。
4. **防截断分节深度翻译与边译边读（模块 3）**
   - 按论文自然章节智能切分长文，逐节生成中文学术译文、数学公式推导思维导图与五类深度批注。
   - 支持边译边存、断点续译、降级章节快速定位单节重试，并与本地历史论文库实时同步真实完成节数。
5. **去重术语词云、确定性文献核验与多格式学术导出（模块 4）**
   - 自动汇总并按中英文规范及单复数去重全文专业术语表与交互式词云，支持联动检索 arXiv / OpenAlex 延伸文献。
   - **防幻觉文献核验**：基于 CrossRef、OpenAlex 与 arXiv 精确校验 DOI / 预印本编号，杜绝未命中时编造虚假文献。
   - 支持一键导出 **Markdown (`.md`)**、**LaTeX 源码 (`.tex`, 适配 `XeLaTeX + ctexart`)** 与 **BibTeX 引文库 (`.bib`)**。

---

## 运行环境要求与快速开始

- **Node.js**：`>= 22.18.0`（直接运行 TypeScript 后端与 `node --test`）
- **环境变量**：复制 `.env.example` 为 `.env`（切勿提交真实密钥至版本库），或在启动后通过右上角模型设置面板填入个人 API Key：
  ```bash
  GEMINI_API_KEY="your_gemini_api_key"
  PORT=3000
  # 可选：若配置，则清理/重置服务端用量台账需携带 x-admin-token 请求头
  ADMIN_API_TOKEN=""
  ```

```bash
# 1. 安装依赖
npm install

# 2. 本地热更新开发模式 (API + Vite HMR)
npm run dev

# 3. 运行单元测试套件
npm test

# 4. TypeScript 严格类型检查
npm run lint

# 5. 构建生产环境分包产物
npm run build

# 6. 启动生产服务 (默认监听 3000 端口)
npm start
```

---

## 目录结构说明

```text
physics_paper_translation/
├── server.ts                         # Express 应用入口、静态资源托管与优雅退出
├── server/
│   ├── academicApis.ts               # arXiv / ar5iv / CrossRef / OpenAlex / OpenLibrary 确定性检索
│   ├── geminiClient.ts               # Gemini 调度、模型智能级联容错与服务端配额台账
│   ├── prompts.ts                    # K1–K4 诊断、深度翻译与公式推导提示词模板
│   └── routes/                       # 分模块 API 路由 (health, knowledge, paper, quota)
├── src/
│   ├── App.tsx                       # 主工作台状态编排与四阶段导航
│   ├── components/
│   │   ├── knowledge/                # 阶段一子视图：KnowledgeReportCard, AddedMaterialCard, KnowledgeNodeMatrix
│   │   ├── quota/                    # 设置中心子视图：OfficialQuotaMatrixSection, TokenUsageAuditSection
│   │   ├── translation/              # 阶段三子视图：AnnotationCard, CompanionChatPanel
│   │   └── *.tsx                     # 四阶段工作台、KaTeX 渲染与多格式导出/历史档案弹窗
│   ├── data/
│   │   ├── geminiModelProfiles.ts    # Gemini 五档模型档案与官方 Free/Tier 1 配额表
│   │   └── textbookCatalog.ts        # 经典物理教材标准目录库 (Landau, Peskin, Sakurai 等)
│   ├── hooks/                        # useChunkedTranslation, useModalEscape
│   ├── types/                        # 前后端共享领域类型定义 (physics.ts)
│   └── utils/                        # 分块翻译、范围解析、配额追踪、IndexedDB 归档与导出工具
└── tests/                            # Node 原生单元测试套件 (node --test tests/*.test.ts)
```

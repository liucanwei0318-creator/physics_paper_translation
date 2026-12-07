# 更新日志 (Changelog)

本文件记录 **PhysicaAnnotate** 的主要功能演进与工程架构整理里程碑。

## [1.0.0] - 2026-12-07

### 新增功能 (Added)
- **账号注册/登录与跨设备自动云端同步**：支持用户名或邮箱账号密码登录（`scrypt` 哈希 + `HttpOnly` Cookie / `Bearer` 30 天会话），在多设备间自动双向同步已译论文、教材知识图谱、公式导图、伴读对话与删除状态（支持 Upstash Redis REST 与磁盘原子落盘双后端）。
- **SSE 实时流式分节翻译与双栏 PDF 重排引擎**：新增 `/api/translate-chunk-stream` 实时预览正在生成的中文译文与 LaTeX 公式；新增 `pdfColumnLayout` 坐标排序算法与跨页公式重建，精准还原双栏物理论文阅读顺序。
- **ar5iv / PDF 原论文插图内嵌提取**：支持自动识别 `ar5iv` 页面图片/内联 `<svg>` 及 PDF 内嵌图像，经 SSRF 安全代理 `/api/arxiv-asset` 内嵌至中文译文对应段落。
- **手写/公式联动 AI 伴读与吸顶阅读分栏**：阶段三桌面端右侧伴读导师栏独立吸顶（`lg:sticky`），左侧文稿深度下滑时不跟随移出可视区域；支持自由拖拽分栏比例。

### 重构与工程治理 (Changed & Refactored)
- **前后端模块化拆解**：将路由拆分至 `server/routes/{auth,system,knowledge,paper,translation,pdf,companion,workspace}Routes.ts`，抽离前端状态 Hook（`useKnowledgeWorkspace`、`useCompanionReading`、`useCloudAccountSync`）与浏览器请求客户端 `apiClient.ts`，将最大单文件控制在 950 行以内。
- **仓库标准化治理**：新增 GitHub Actions CI 自动验证工作流（`.github/workflows/ci.yml`）、Apache 2.0 许可证、`.editorconfig` 与完善后的环境/接口文档。

### 修复 (Fixed)
- 修复 CrossRef 检索返回的文献标题原样展示 HTML 标签（如 `<i>...</i>`）的问题。
- 修复阶段一在实时预览中手动调整章节 K1/K2/K3 后提交时统计摘要与节点等级未同步更新的问题。
- 修复 KaTeX 边界渲染、长文分节截断回退、移动端 `390×844` 横向溢出以及多处前端输入安全校验。

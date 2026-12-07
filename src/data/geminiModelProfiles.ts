import type { GeminiAccountTier, SelectableGeminiModel } from '../types/physics.ts';

export interface OfficialModelRateLimit {
  rpm: number;
  tpm: number;
  rpd: number;
  tierLabelZh: string;
}

export const GEMINI_OFFICIAL_LIMITS: Record<
  GeminiAccountTier,
  Record<SelectableGeminiModel, OfficialModelRateLimit>
> = {
  free: {
    'gemini-4-hydrogen': {
      rpm: 15,
      tpm: 250_000,
      rpd: 500,
      tierLabelZh: '免费层级 (Free Tier)',
    },
    'gemini-4-neon': {
      rpm: 5,
      tpm: 250_000,
      rpd: 100,
      tierLabelZh: '免费层级 (Free Tier)',
    },
    'gemini-4-carbon': {
      rpm: 5,
      tpm: 250_000,
      rpd: 100,
      tierLabelZh: '免费层级 (Free Tier)',
    },
    'gemini-4-argon': {
      rpm: 5,
      tpm: 250_000,
      rpd: 100,
      tierLabelZh: '免费层级 (Free Tier)',
    },
    'gemini-3.1-flash-lite': {
      rpm: 30,
      tpm: 1_000_000,
      rpd: 1_500,
      tierLabelZh: '免费层级 (Free Tier)',
    },
  },
  tier1: {
    'gemini-4-hydrogen': {
      rpm: 1_000,
      tpm: 4_000_000,
      rpd: 10_000,
      tierLabelZh: '付费层级 (Tier 1)',
    },
    'gemini-4-neon': {
      rpm: 300,
      tpm: 4_000_000,
      rpd: 2_500,
      tierLabelZh: '付费层级 (Tier 1)',
    },
    'gemini-4-carbon': {
      rpm: 150,
      tpm: 2_000_000,
      rpd: 1_000,
      tierLabelZh: '付费层级 (Tier 1)',
    },
    'gemini-4-argon': {
      rpm: 150,
      tpm: 2_000_000,
      rpd: 1_000,
      tierLabelZh: '付费层级 (Tier 1)',
    },
    'gemini-3.1-flash-lite': {
      rpm: 4_000,
      tpm: 4_000_000,
      rpd: 10_000,
      tierLabelZh: '付费层级 (Tier 1)',
    },
  },
};

export interface GeminiModelProfile {
  model: SelectableGeminiModel;
  shortName: string;
  badgeText: string;
  titleZh: string;
  descriptionZh: string;
  speedRating: string;
  reasoningRating: string;
  recommendedForZh: string;
  freeTierWarningZh?: string;
}

export const GEMINI_MODEL_PROFILES: Record<SelectableGeminiModel, GeminiModelProfile> = {
  'gemini-4-hydrogen': {
    model: 'gemini-4-hydrogen',
    shortName: 'Hydrogen',
    badgeText: '推荐主力 · 高速均衡',
    titleZh: 'Gemini 4 Hydrogen (gemini-4-hydrogen)',
    descriptionZh:
      '兼顾理论物理公式推导精度与高吞吐响应速度，适合绝大多数长篇论文分节翻译、全局预分析与知识图谱建模。',
    speedRating: '极快 (Fast)',
    reasoningRating: '高 (High STEM)',
    recommendedForZh: '全文分节翻译、章节预分析、教材范围建模',
  },
  'gemini-4-neon': {
    model: 'gemini-4-neon',
    shortName: 'Neon',
    badgeText: '复杂推理 Pro · 需付费 Key',
    titleZh: 'Gemini 4 Neon (gemini-4-neon)',
    descriptionZh:
      'Google 最新一代 Gemini 4 Pro 旗舰模型，专精复杂数学推导、STEM 多步严密论证与跨文献综合分析。',
    speedRating: '中快 (Balanced Pro)',
    reasoningRating: '极高 (Gemini 4 Pro)',
    recommendedForZh: '复杂理论推导、长篇精读全局综合、疑难批注精校',
    freeTierWarningZh: '付费层级模型：未绑定付费 Key 时级联模式将自动回退至 Hydrogen',
  },
  'gemini-4-carbon': {
    model: 'gemini-4-carbon',
    shortName: 'Carbon',
    badgeText: '极限科学证明 · 需付费 Key',
    titleZh: 'Gemini 4 Carbon (gemini-4-carbon)',
    descriptionZh:
      '面向极端推理深度的科学证明模型，适合复杂物理定律边界校验、公理化推导审计与高难公式拆解。',
    speedRating: '中等 (Deep Proof)',
    reasoningRating: '巅峰 (Max Proof Depth)',
    recommendedForZh: '数学物理定理证明、推导漏洞审计、疑难公式逐步还原',
    freeTierWarningZh: '付费层级模型：未绑定付费 Key 时级联模式将自动回退至 Hydrogen',
  },
  'gemini-4-argon': {
    model: 'gemini-4-argon',
    shortName: 'Argon',
    badgeText: '深度推理专精 · 需付费 Key',
    titleZh: 'Gemini 4 Argon (gemini-4-argon)',
    descriptionZh:
      '针对复杂张量演算、高阶微扰圈图、全息纠缠熵与数学物理定理证明强化深度推理，适合疑难段落精读与伴读追问。',
    speedRating: '中等 (Deep Reasoning)',
    reasoningRating: '极高 (Flagship Pro)',
    recommendedForZh: '复杂数学推导还原、伴读导师深度追问、公式推导思维导图',
    freeTierWarningZh: '付费层级每日配额受限（100 RPD 参考），超限或无权限时自动级联回退',
  },
  'gemini-3.1-flash-lite': {
    model: 'gemini-3.1-flash-lite',
    shortName: 'Flash-Lite',
    badgeText: '轻量极速 · 低耗省流',
    titleZh: 'Gemini 3.1 Flash-Lite (gemini-3.1-flash-lite)',
    descriptionZh:
      '高性价比低延迟轻量模型，在保持标准学术术语准确性的同时大幅节省 Token 额度与等待时间。',
    speedRating: '瞬时 (Ultra-Fast)',
    reasoningRating: '标准 (Standard)',
    recommendedForZh: '联网文献检索综述、目录提取、低配额快速浏览',
  },
};

export type QuotaTaskType =
  | 'knowledge_retrieval'
  | 'paper_preanalysis'
  | 'full_translation'
  | 'deep_derivation';

export interface QuotaTaskProfile {
  id: QuotaTaskType;
  labelZh: string;
  shortLabelZh: string;
  descriptionZh: string;
  defaultModel: SelectableGeminiModel;
}

export const QUOTA_TASK_PROFILES: Record<QuotaTaskType, QuotaTaskProfile> = {
  knowledge_retrieval: {
    id: 'knowledge_retrieval',
    labelZh: '教材建模与联网检索',
    shortLabelZh: '教材与检索',
    descriptionZh: '教材目录解析、arXiv/CrossRef 文献检索与基础知识报告生成，侧重高吞吐低耗。',
    defaultModel: 'gemini-3.1-flash-lite',
  },
  paper_preanalysis: {
    id: 'paper_preanalysis',
    labelZh: '论文预分析与缺口评估',
    shortLabelZh: '论文预分析',
    descriptionZh: '全局章节难度评估与 K1–K4 知识缺口定位，兼顾结构化理解与响应速度。',
    defaultModel: 'gemini-4-hydrogen',
  },
  full_translation: {
    id: 'full_translation',
    labelZh: '全文分节翻译与批注',
    shortLabelZh: '分节全文翻译',
    descriptionZh: '长篇论文多并发分节中文学术翻译与五类精准批注生成，Token 消耗较高。',
    defaultModel: 'gemini-4-hydrogen',
  },
  deep_derivation: {
    id: 'deep_derivation',
    labelZh: '复杂推导与伴读问答',
    shortLabelZh: '深度推导问答',
    descriptionZh: '张量演算、公式思维导图拆解与疑难段落深度追问，优先考虑推理严密性。',
    defaultModel: 'gemini-4-argon',
  },
};

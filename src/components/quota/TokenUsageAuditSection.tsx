import React from 'react';
import { Activity, RefreshCw, RotateCcw } from 'lucide-react';
import type { GeminiUsageLogEntry } from '../../types/physics';
import type { QuotaUsageSummary } from '../../utils/quotaTracker';

interface TokenUsageAuditSectionProps {
  summary: QuotaUsageSummary;
  dailyTokenBudget: number;
  onChangeDailyTokenBudget: (budget: number) => void;
  budgetPresets: ReadonlyArray<{ label: string; value: number }>;
  isLoadingServer: boolean;
  onRefreshServerStats: () => void;
  effectiveEntries: GeminiUsageLogEntry[];
  onResetAll: () => void;
}

/** Renders the daily token budget dashboard and recent Gemini API audit call log table. */
export const TokenUsageAuditSection: React.FC<TokenUsageAuditSectionProps> = ({
  summary,
  dailyTokenBudget,
  onChangeDailyTokenBudget,
  budgetPresets,
  isLoadingServer,
  onRefreshServerStats,
  effectiveEntries,
  onResetAll,
}) => {
  return (
    <>
      {/* 3. Real-time Token Quota Dashboard & Stage Breakdown */}
      <section className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Activity className="w-4 h-4 text-blue-600 shrink-0" />
              <span>3. 个人每日 Token 预算与工作流消耗统计（UTC {summary.todayDateUtc}）</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              精确采集每次模型响应的输入 Prompt Tokens 与输出 Completion Tokens，掌握科研精读成本分布。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <label htmlFor="daily-budget-select" className="text-xs text-slate-600 whitespace-nowrap">
              个人日预算参考：
            </label>
            <select
              id="daily-budget-select"
              value={dailyTokenBudget}
              onChange={(e) => onChangeDailyTokenBudget(Number(e.target.value))}
              className="text-xs bg-white border border-slate-300 rounded px-2.5 py-1.5 text-slate-800 font-mono-tabular max-w-full"
            >
              {budgetPresets.map((preset) => (
                <option key={preset.value} value={preset.value}>
                  {preset.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={onRefreshServerStats}
              disabled={isLoadingServer}
              title="同步服务端最新统计"
              aria-label="同步服务端最新统计"
              className="p-1.5 bg-white border border-slate-200 hover:bg-slate-100 rounded text-slate-600 cursor-pointer shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingServer ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Compact Budget Progress & Inline Telemetry Strip */}
        <div className="bg-slate-50 border border-slate-200 rounded-md p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-800">
              今日已用总 Token：
              <span className="font-mono-tabular text-blue-600 ml-1">
                {summary.todayTotalTokens.toLocaleString()}
              </span>{' '}
              / {summary.dailyTokenBudget.toLocaleString()} Tokens
            </span>
            <span
              className={`font-mono-tabular font-semibold ${
                summary.todayBudgetPercent >= 85 ? 'text-amber-700' : 'text-emerald-700'
              }`}
            >
              已用 {summary.todayBudgetPercent}%
            </span>
          </div>
          <progress
            value={Math.min(summary.todayTotalTokens, summary.dailyTokenBudget)}
            max={summary.dailyTokenBudget}
            className="w-full h-2 overflow-hidden rounded-full bg-slate-200 accent-blue-600 block"
          />
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px] text-slate-600 font-mono-tabular pt-0.5">
            <span>
              今日调用 <strong className="text-slate-900">{summary.todayCalls}</strong> 次（成功{' '}
              {Math.max(0, summary.todayCalls - summary.todayDegradedCalls)} · 降级{' '}
              {summary.todayDegradedCalls}）
            </span>
            <span>
              输入 <strong className="text-slate-900">{summary.todayPromptTokens.toLocaleString()}</strong> tok · 输出{' '}
              <strong className="text-blue-700">{summary.todayCompletionTokens.toLocaleString()}</strong> tok
            </span>
            <span>
              平均耗时{' '}
              <strong className="text-slate-900">
                {summary.avgLatencyMs > 0 ? `${(summary.avgLatencyMs / 1000).toFixed(1)}s` : '—'}
              </strong>{' '}
              · 累计 <strong className="text-slate-900">{summary.allTimeTotalTokens.toLocaleString()}</strong> tok
            </span>
          </div>
        </div>

        {/* Breakdown by Model & Stage */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-slate-50/50 border border-slate-200 rounded-md p-3.5 space-y-2.5">
            <div className="text-xs font-bold text-slate-800">
              按 Gemini 模型统计 Token 累计分布
            </div>
            <div className="space-y-2">
              {summary.byModel.map((m) => (
                <div
                  key={m.model}
                  className="flex flex-wrap items-center justify-between gap-1 text-xs border-b border-slate-200/70 last:border-b-0 pb-1.5 last:pb-0"
                >
                  <div>
                    <span className="font-semibold text-slate-800">{m.shortName}</span>
                    <span className="text-[11px] font-mono-tabular text-slate-400 ml-1.5">
                      ({m.model})
                    </span>
                  </div>
                  <div className="font-mono-tabular text-slate-700">
                    {m.calls} 次 · {m.totalTokens.toLocaleString()} tok ({m.percentOfTotalTokens}%)
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-slate-50/50 border border-slate-200 rounded-md p-3.5 space-y-2.5">
            <div className="text-xs font-bold text-slate-800">按科研工作流阶段统计消耗</div>
            {summary.byStage.length === 0 ? (
              <div className="text-xs text-slate-400 py-2">
                当前暂无 AI 调用记录。执行预分析、分节翻译或伴读问答后将实时显示。
              </div>
            ) : (
              <div className="space-y-2">
                {summary.byStage.slice(0, 5).map((st) => (
                  <div
                    key={st.stageLabelZh}
                    className="flex flex-wrap items-center justify-between gap-1 text-xs border-b border-slate-200/70 last:border-b-0 pb-1.5 last:pb-0"
                  >
                    <span className="text-slate-700">{st.stageLabelZh}</span>
                    <span className="font-mono-tabular text-slate-700">
                      {st.calls} 次 · {st.totalTokens.toLocaleString()} tok ({st.percentOfTotalTokens}%)
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 4. Recent Call Audit Log */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-bold text-slate-800">
            4. 最近 AI 调用审计流水（共 {effectiveEntries.length} 条记录）
          </h3>
          {effectiveEntries.length > 0 && (
            <button
              type="button"
              onClick={onResetAll}
              className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-rose-600 cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>清空统计流水</span>
            </button>
          )}
        </div>

        {effectiveEntries.length === 0 ? (
          <div className="bg-slate-50 border border-slate-200 rounded-md p-6 text-center text-xs text-slate-500">
            暂无调用流水记录。当您点击「生成个人知识报告」「执行论文预分析」「开始全文分节翻译」或「伴读提问」时，每次调用的模型、输入/输出 Token 与耗时都会实时记录在此。
          </div>
        ) : (
          <div className="border border-slate-200 rounded-md overflow-x-auto max-h-56 overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 sticky top-0">
                <tr>
                  <th className="py-2 px-3 font-medium">时间</th>
                  <th className="py-2 px-3 font-medium">工作流阶段</th>
                  <th className="py-2 px-3 font-medium">请求模型 → 实际执行</th>
                  <th className="py-2 px-3 font-medium text-right">输入/输出 Token</th>
                  <th className="py-2 px-3 font-medium text-right">总 Token</th>
                  <th className="py-2 px-3 font-medium text-right">耗时</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono-tabular">
                {effectiveEntries.slice(0, 30).map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/80">
                    <td className="py-2 px-3 text-slate-500 whitespace-nowrap">
                      {new Date(item.timestamp).toLocaleTimeString('zh-CN', { hour12: false })}
                    </td>
                    <td className="py-2 px-3 font-sans text-slate-800 whitespace-nowrap">
                      {item.stageLabelZh}
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap">
                      <span className="text-slate-700">{item.requestedModel}</span>
                      <span className="text-slate-400 mx-1">→</span>
                      <span
                        className={
                          item.degraded
                            ? 'text-amber-700 font-semibold'
                            : 'text-blue-700 font-semibold'
                        }
                      >
                        {item.actualModel}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right text-slate-600 whitespace-nowrap">
                      {item.promptTokens.toLocaleString()} / {item.completionTokens.toLocaleString()}
                    </td>
                    <td className="py-2 px-3 text-right font-semibold text-slate-900 whitespace-nowrap">
                      {item.totalTokens.toLocaleString()}
                    </td>
                    <td className="py-2 px-3 text-right text-slate-500 whitespace-nowrap">
                      {(item.latencyMs / 1000).toFixed(1)}s
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
};

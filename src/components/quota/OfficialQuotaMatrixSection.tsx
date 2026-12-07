import React from 'react';
import { Clock, ExternalLink, Gauge } from 'lucide-react';
import type { GeminiAccountTier, SelectableGeminiModel } from '../../types/physics';
import type { OfficialModelQuotaStatus } from '../../utils/quotaTracker';

interface OfficialQuotaMatrixSectionProps {
  accountTier: GeminiAccountTier;
  onChangeAccountTier: (tier: GeminiAccountTier) => void;
  preferredModel: SelectableGeminiModel;
  onChangePreferredModel: (model: SelectableGeminiModel) => void;
  officialModelQuotas: OfficialModelQuotaStatus[];
  resetCountdown: {
    pacificDate: string;
    formattedCountdown: string;
    nextResetBeijingLabel: string;
  };
  formatCompactTokens: (num: number) => string;
  getBarAccentClass: (percent: number) => string;
}

/** Displays Google Gemini official RPD/RPM/TPM quota limits and live PT midnight reset countdown. */
export const OfficialQuotaMatrixSection: React.FC<OfficialQuotaMatrixSectionProps> = ({
  accountTier,
  onChangeAccountTier,
  preferredModel,
  onChangePreferredModel,
  officialModelQuotas,
  resetCountdown,
  formatCompactTokens,
  getBarAccentClass,
}) => {
  return (
    <section
      data-testid="official-quota-panel"
      className="bg-slate-50 border border-slate-200 rounded-lg p-4 sm:p-5 space-y-4"
    >
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
            <Gauge className="w-4 h-4 text-blue-600 shrink-0" />
            <span>2. Google Gemini 官方配额限额监控（RPD · RPM · TPM）</span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            按 Google 官方「太平洋时间午夜 (00:00 PT)」统计每日请求配额 (RPD) 与「60 秒滚动窗口」速率上限 (RPM / TPM)。
          </p>
        </div>

        {/* Account Tier Switcher: Free Tier vs Paid Tier 1 */}
        <div
          role="group"
          aria-label="选择 Google AI Studio 账户配额层级"
          className="flex flex-wrap items-center gap-1 p-1 bg-white border border-slate-200 rounded-md self-start shrink-0 max-w-full"
        >
          <button
            type="button"
            data-testid="tier-free"
            onClick={() => onChangeAccountTier('free')}
            className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              accountTier === 'free'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            免费层级 (Free Tier)
          </button>
          <button
            type="button"
            data-testid="tier-tier1"
            onClick={() => onChangeAccountTier('tier1')}
            className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              accountTier === 'tier1'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            付费层级 (Tier 1)
          </button>
        </div>
      </div>

      {/* Reset Countdown Banner */}
      <div className="bg-white border border-slate-200 rounded-md px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2 text-slate-700 min-w-0">
          <Clock className="w-3.5 h-3.5 text-blue-600 shrink-0" />
          <span>
            官方每日配额 (RPD) 重置倒计时（当前 PT 日期{' '}
            <span className="font-mono-tabular font-semibold text-slate-900">
              {resetCountdown.pacificDate}
            </span>
            ）：
          </span>
          <span
            data-testid="pt-reset-countdown"
            className="font-mono-tabular font-bold text-blue-700 text-sm"
          >
            {resetCountdown.formattedCountdown}
          </span>
        </div>
        <div className="text-[11px] font-mono-tabular text-slate-500">
          下次重置：{resetCountdown.nextResetBeijingLabel}（00:00 PT）
        </div>
      </div>

      {/* Unified Official Quota Comparison Matrix */}
      <div className="bg-white border border-slate-200 rounded-md overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead className="bg-slate-50/90 border-b border-slate-200 text-slate-500">
            <tr>
              <th className="py-2.5 px-3 font-medium">模型</th>
              <th className="py-2.5 px-3 font-medium">RPD（今日已用 / 官方上限）</th>
              <th className="py-2.5 px-3 font-medium text-right">RPM（60秒 / 上限）</th>
              <th className="py-2.5 px-3 font-medium text-right">TPM（60秒 / 上限）</th>
              <th className="py-2.5 px-3 font-medium text-right">状态 / 操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 font-mono-tabular">
            {officialModelQuotas.map((row) => {
              const isCurrent = row.model === preferredModel;
              const remainingRpd = Math.max(0, row.limits.rpd - row.todayRequests);
              return (
                <tr
                  key={row.model}
                  data-testid={`quota-matrix-row-${row.model}`}
                  className={isCurrent ? 'bg-blue-50/50' : 'hover:bg-slate-50/70'}
                >
                  <td className="py-2.5 px-3 font-sans whitespace-nowrap">
                    <span className="font-semibold text-slate-900">{row.shortName}</span>
                    <span className="text-[11px] font-mono-tabular text-slate-400 ml-1.5">
                      {row.model}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-slate-700 min-w-[200px]">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span>
                        <span
                          className={
                            row.rpdPercent >= 80
                              ? 'text-amber-700 font-bold'
                              : 'font-semibold text-slate-900'
                          }
                        >
                          {row.todayRequests.toLocaleString()}
                        </span>{' '}
                        / {row.limits.rpd.toLocaleString()} ({row.rpdPercent}%)
                      </span>
                      <span className="text-[11px] text-slate-500">
                        剩 {remainingRpd.toLocaleString()}
                      </span>
                    </div>
                    <progress
                      value={Math.min(row.todayRequests, row.limits.rpd)}
                      max={row.limits.rpd}
                      className={`w-full h-1.5 mt-1 overflow-hidden rounded-full bg-slate-100 block ${getBarAccentClass(
                        row.rpdPercent
                      )}`}
                    />
                  </td>
                  <td className="py-2.5 px-3 text-right text-slate-700 whitespace-nowrap">
                    {row.lastMinuteRequests} / {row.limits.rpm.toLocaleString()}
                    <span className="text-[11px] text-slate-400 ml-1">({row.rpmPercent}%)</span>
                  </td>
                  <td className="py-2.5 px-3 text-right text-slate-700 whitespace-nowrap">
                    {formatCompactTokens(row.lastMinuteTokens)} / {formatCompactTokens(row.limits.tpm)}
                    <span className="text-[11px] text-slate-400 ml-1">({row.tpmPercent}%)</span>
                  </td>
                  <td className="py-2.5 px-3 text-right font-sans whitespace-nowrap">
                    {isCurrent ? (
                      <span className="text-[11px] font-semibold text-blue-700">● 当前激活</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onChangePreferredModel(row.model)}
                        className="text-[11px] font-medium text-blue-600 hover:underline cursor-pointer"
                      >
                        切换至 {row.shortName}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
        <span>
          注：官方具体限额随账号信誉与最新文档动态调整；当触发{' '}
          <code className="px-1 py-0.5 bg-slate-200/70 rounded font-mono text-slate-800">429</code>{' '}
          限流时，智能级联模式会自动回退至余量更高的模型。
        </span>
        <a
          href="https://aistudio.google.com/app/rate-limit"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-blue-600 hover:underline font-medium shrink-0"
        >
          <span>前往 AI Studio 查看实时账户限额</span>
          <ExternalLink className="w-3 h-3" />
        </a>
      </div>
    </section>
  );
};

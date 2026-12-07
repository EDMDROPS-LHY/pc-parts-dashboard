import { useId } from 'react';
import { buildMarketRows, MARKETS } from '../api/normalize.js';
import TrendChart from './TrendChart.jsx';
import {
  changeArrow,
  changeClass,
  formatBandwidth,
  formatCount,
  formatDateTime,
  formatMemorySize,
  formatMoney,
  formatPercent,
  formatPerGb,
} from '../utils/money.js';

function MarketComparison({ row }) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="mb-3">
      <h3 id={headingId} className="mb-2 text-xs font-semibold text-slate-200">同型号三市场比价</h3>
      <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
        {MARKETS.map((market) => {
          const [quote] = buildMarketRows([row], market.id);
          const active = market.id === row.market;
          const time = formatDateTime(quote.publishedAt);
          return (
            <section
              key={market.id}
              aria-label={`${market.label}报价`}
              className={`min-w-0 rounded-lg border px-1.5 py-2 sm:px-2.5 ${active ? 'border-brand-400/40 bg-brand-500/10' : 'border-white/10 bg-slate-950/40'}`}
            >
              <h4 className="flex flex-wrap items-baseline gap-x-1.5 text-xs font-semibold text-slate-200">
                {market.label}
                <span className="text-[10px] font-normal text-slate-400">{quote.currency}</span>
              </h4>
              <p className="mt-1.5 break-words text-xs font-semibold text-white tnum sm:text-sm">
                {quote.hasQuote ? formatMoney(quote.price, quote.currency) : '暂无报价'}
              </p>
              <dl className="mt-1.5 space-y-1 text-[10px] text-slate-400">
                <div><dt className="inline">在售样本：</dt><dd className="inline tnum">{formatCount(quote.sampleCount)}</dd></div>
                <div><dt>报价时间</dt><dd className="tnum">{time}</dd></div>
              </dl>
              {quote.stale ? <p className="mt-1 text-[10px] text-amber-200">报价滞后</p> : null}
              {active ? <p className="mt-1 text-[10px] text-brand-300">当前市场</p> : null}
            </section>
          );
        })}
      </div>
      <p className="mt-2 text-[11px] leading-relaxed text-slate-400">
        各市场显示原币在售要价中位数，非成交价。成色、运费和税费可能不同，不按原币数字评选最低价。报价时间为北京时间。
      </p>
    </section>
  );
}

/**
 * 选中型号详情：三市场比价 + 当前市场指标及趋势。
 *
 * @param {{
 *   row: object|null,
 *   marketLabel: string,
 *   series: object,
 *   days: number,
 *   onDaysChange: (days: number) => void,
 *   historyLoading?: boolean,
 *   detailRef?: import('react').Ref<HTMLElement>,
 * }} props
 */
export default function DetailPanel({ row, marketLabel = '', series, days, onDaysChange, historyLoading = false, detailRef }) {
  if (!row) {
    return (
      <section className="panel p-4">
        <h2 className="panel-title mb-2">型号详情</h2>
        <div className="flex flex-col items-center justify-center gap-1 rounded-xl border border-white/5 bg-slate-950/30 px-4 py-12 text-center">
          <p className="text-xs text-slate-400">未选择型号</p>
          <p className="text-[10px] text-slate-600">点击上方价格表任意一行，查看趋势与详细参数</p>
        </div>
      </section>
    );
  }

  const externalUrl = row.buyUrl || row.pageUrl || 'https://vramglass.com';
  const inStockText = row.hasQuote ? `${formatCount(row.sampleCount)} 条在售` : '—';

  return (
    <section ref={detailRef} id="part-detail" tabIndex={-1} className="panel scroll-mt-4 p-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-400">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold text-white" title={row.name}>
            {row.name}
          </h2>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <span className="chip">{row.brand}</span>
            {row.memoryType ? <span className="chip">{row.memoryType}</span> : null}
            <span className="chip">{formatMemorySize(row.memoryGb)}</span>
            <span className="chip">{marketLabel || '当前市场'}</span>
            {row.stale ? (
              <span className="chip border-amber-400/40 bg-amber-500/10 text-amber-200">数据滞后</span>
            ) : null}
          </div>
        </div>
        <a
          className="btn-ghost shrink-0"
          href={externalUrl}
          target="_blank"
          rel="noreferrer noopener"
          title="在新标签页打开 VRAMGlass 的型号页"
        >
          去 VRAMGlass 查看
          <svg
            className="h-3 w-3"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M7 17 17 7" />
            <path d="M9 7h8v8" />
          </svg>
        </a>
      </div>

      <MarketComparison row={row} />

      {row.hasQuote ? (
        <div className="mb-3 flex flex-wrap items-end gap-4 rounded-xl border border-white/5 bg-slate-950/40 px-3 py-2.5">
          <div>
            <p className="stat-label">中位要价</p>
            <p className="text-2xl font-semibold leading-tight text-white tnum">
              {formatMoney(row.price, row.currency)}
            </p>
          </div>
          <div>
            <p className="stat-label">24 小时</p>
            <p className={`text-sm font-semibold tnum ${changeClass(row.change24h)}`}>
              {changeArrow(row.change24h)} {formatPercent(row.change24h)}
            </p>
          </div>
          <div>
            <p className="stat-label">价格区间 q1–q3</p>
            <p className="text-sm font-semibold text-slate-200 tnum">
              {formatMoney(row.q1, row.currency)} – {formatMoney(row.q3, row.currency)}
            </p>
          </div>
          <div>
            <p className="stat-label">每 GB</p>
            <p className="text-sm font-semibold text-slate-200 tnum">
              {formatPerGb(row.perGb, row.currency)}
            </p>
          </div>
          <div className="ml-auto text-right">
            <p className="stat-label">报价时间</p>
            <p className="text-[11px] text-slate-400 tnum">{formatDateTime(row.publishedAt)}</p>
          </div>
        </div>
      ) : (
        <div className="mb-3 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2.5 text-[11px] text-amber-200">
          该市场暂无报价（{marketLabel || '当前市场'}）。可切换到其他市场，或查看下方历史趋势。
        </div>
      )}

      <TrendChart
        series={series}
        currency={row.currency}
        days={days}
        onDaysChange={onDaysChange}
        title="价格趋势"
        loading={historyLoading}
      />

      <dl className="mt-3 grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-3">
        <div className="rounded-lg border border-white/5 bg-slate-950/40 px-2 py-1.5">
          <dt className="stat-label">{row.type === 'memory_kit' ? '容量' : '显存'}</dt>
          <dd className="font-semibold text-slate-200 tnum">
            {formatMemorySize(row.memoryGb)}
            {row.memoryType ? ` ${row.memoryType}` : ''}
          </dd>
        </div>
        <div className="rounded-lg border border-white/5 bg-slate-950/40 px-2 py-1.5">
          <dt className="stat-label">带宽</dt>
          <dd className="font-semibold text-slate-200 tnum">{formatBandwidth(row.bandwidthGbs)}</dd>
        </div>
        <div className="rounded-lg border border-white/5 bg-slate-950/40 px-2 py-1.5">
          <dt className="stat-label">每 GB 单价</dt>
          <dd className="font-semibold text-slate-200 tnum">{formatPerGb(row.perGb, row.currency)}</dd>
        </div>
        <div className="rounded-lg border border-white/5 bg-slate-950/40 px-2 py-1.5">
          <dt className="stat-label">在售条数</dt>
          <dd className="font-semibold text-slate-200 tnum">{inStockText}</dd>
        </div>
        <div className="rounded-lg border border-white/5 bg-slate-950/40 px-2 py-1.5">
          <dt className="stat-label">数据时间</dt>
          <dd className="font-semibold text-slate-200 tnum">{formatDateTime(row.publishedAt)}</dd>
        </div>
        <div className="rounded-lg border border-white/5 bg-slate-950/40 px-2 py-1.5">
          <dt className="stat-label">型号 ID</dt>
          <dd className="truncate font-mono text-[10px] font-semibold text-slate-400" title={row.id}>
            {row.id}
          </dd>
        </div>
      </dl>
    </section>
  );
}

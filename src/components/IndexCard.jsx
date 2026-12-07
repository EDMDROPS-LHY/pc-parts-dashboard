import { useMemo } from 'react';
import ChartBase, { TOOLTIP_STYLE } from './ChartBase.jsx';
import { changeArrow, changeClass, formatMonthDay, formatPercent, toNumber } from '../utils/money.js';

/**
 * 价格指数大卡：指数值 + 24h 涨跌 + 基准说明 + 30 天迷你趋势。
 *
 * 迷你图用的是本地累积的 indexPoints（history.json），而不是每次去打 API 的
 * /v1/price-index 历史 —— 免费额度只有 50 次/天，必须省着用。
 *
 * @param {{
 *   index: {value: number|null, base: number|null, devices: number|null, change24h: number|null, change7d: number|null, change30d: number|null, asOf: string},
 *   series: {date: string, value: number}[],
 *   marketLabel?: string,
 * }} props
 */
export default function IndexCard({ index, series, marketLabel = '', historyLoading = false }) {
  const points = Array.isArray(series) ? series : [];
  const value = toNumber(index?.value);
  const base = toNumber(index?.base);
  const devices = toNumber(index?.devices);

  const option = useMemo(() => {
    if (points.length < 2) return null;
    const labels = points.map((point) => formatMonthDay(point.date));
    const values = points.map((point) => point.value);

    return {
      animationDuration: 420,
      grid: { left: 0, right: 0, top: 6, bottom: 0 },
      tooltip: {
        ...TOOLTIP_STYLE,
        trigger: 'axis',
        axisPointer: { type: 'line', lineStyle: { color: 'rgba(56,189,248,0.35)' } },
        formatter: (params) => {
          const item = Array.isArray(params) ? params[0] : params;
          if (!item) return '';
          return `<div style="font-weight:600;margin-bottom:2px">${item.axisValueLabel}</div>指数：<b>${Number(
            item.value
          ).toFixed(1)}</b>`;
        },
      },
      xAxis: {
        type: 'category',
        data: labels,
        show: false,
        boundaryGap: false,
      },
      yAxis: {
        type: 'value',
        show: false,
        // 用「最小值上下留白」而不是从 0 起：指数波动只有个位数，从 0 起会看成一潭死水
        min: (range) => Math.floor(range.min - (range.max - range.min || 1) * 0.2),
        max: (range) => Math.ceil(range.max + (range.max - range.min || 1) * 0.2),
      },
      series: [
        {
          type: 'line',
          smooth: true,
          showSymbol: false,
          lineStyle: { width: 2, color: '#38bdf8' },
          areaStyle: {
            color: {
              type: 'linear',
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: 'rgba(56,189,248,0.42)' },
                { offset: 1, color: 'rgba(56,189,248,0.02)' },
              ],
            },
          },
          data: values,
        },
      ],
    };
  }, [points]);

  return (
    <section className="panel p-5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="panel-title">GPU 价格指数</h2>
          <p className="panel-hint">
            VRAMGlass 加权指数{marketLabel ? ` · ${marketLabel}` : ''}
          </p>
        </div>
        <span className="chip">基准 100</span>
      </div>

      <div className="mt-3 flex items-end gap-3">
        <p className="text-4xl font-semibold leading-none text-white tnum">
          {value === null ? '—' : value.toFixed(1)}
        </p>
        <div className="pb-1">
          <p className={`text-sm font-semibold tnum ${changeClass(index?.change24h)}`}>
            {changeArrow(index?.change24h)} {formatPercent(index?.change24h)}
          </p>
          <p className="text-[11px] text-slate-500">较 24 小时前</p>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 text-[11px]">
        <div className="rounded-lg border border-white/5 bg-slate-950/40 px-2 py-1.5">
          <p className="stat-label">7 天</p>
          <p className={`font-semibold tnum ${changeClass(index?.change7d)}`}>
            {formatPercent(index?.change7d)}
          </p>
        </div>
        <div className="rounded-lg border border-white/5 bg-slate-950/40 px-2 py-1.5">
          <p className="stat-label">30 天</p>
          <p className={`font-semibold tnum ${changeClass(index?.change30d)}`}>
            {formatPercent(index?.change30d)}
          </p>
        </div>
      </div>

      {option ? (
        <div className="mt-3">
          <ChartBase option={option} height={68} />
          <p className="mt-1 text-[10px] text-slate-500">近 {points.length} 天指数走势（本地累积快照）</p>
        </div>
      ) : (
        <div className="mt-3 flex min-h-[68px] items-center justify-center rounded-xl border border-white/5 bg-slate-950/30 px-3 py-4 text-[11px] text-slate-500">
          {historyLoading ? '正在加载指数趋势…' : '指数趋势将在累积 2 天以上快照后显示'}
        </div>
      )}

      <p className="mt-3 text-[11px] leading-relaxed text-slate-500">
        基准 {base === null ? '100' : Math.round(base)}，覆盖 {devices === null ? '—' : Math.round(devices)} 款在售显卡；
        指数上升表示整体要价走高。
      </p>
    </section>
  );
}

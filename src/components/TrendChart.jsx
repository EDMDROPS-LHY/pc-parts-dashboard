import { useMemo } from 'react';
import ChartBase, { AXIS_LABEL_STYLE, SPLIT_LINE_STYLE, TOOLTIP_STYLE } from './ChartBase.jsx';
import { formatMoney, formatMoneyCompact, formatMonthDay, formatPercent, changeClass } from '../utils/money.js';

/** 可选的趋势窗口 */
export const TREND_WINDOWS = [
  { id: 30, label: '30 天' },
  { id: 90, label: '90 天' },
];

/**
 * 单型号价格趋势折线图（30 / 90 天切换）。
 *
 * 数据来自本地累积的 history.json，不是 API 的 history 端点：
 * 那个端点一个型号一个市场扣一次额度，日常更新根本用不起（详见 src/lib/history.js 注释）。
 * 所以刚上线的头几天这里会显示「历史累积中」，这是预期行为，不是 bug。
 *
 * @param {{
 *   series: {points: {date: string, median: number}[], change: number|null, high: object|null, low: object|null},
 *   currency: string,
 *   days: number,
 *   onDaysChange: (days: number) => void,
 *   title?: string,
 * }} props
 */
export default function TrendChart({ series, currency = 'CNY', days = 30, onDaysChange, title = '价格趋势', loading = false }) {
  const points = Array.isArray(series?.points) ? series.points : [];
  const change = series?.change ?? null;

  const option = useMemo(() => {
    if (points.length < 2) return null;
    const labels = points.map((point) => formatMonthDay(point.date));
    const values = points.map((point) => point.median);

    return {
      animationDuration: 480,
      grid: { left: 8, right: 12, top: 18, bottom: 4, containLabel: true },
      tooltip: {
        ...TOOLTIP_STYLE,
        trigger: 'axis',
        axisPointer: { type: 'line', lineStyle: { color: 'rgba(56,189,248,0.35)' } },
        formatter: (params) => {
          const item = Array.isArray(params) ? params[0] : params;
          if (!item) return '';
          return `<div style="font-weight:600;margin-bottom:2px">${item.axisValueLabel}</div>中位要价：<b>${formatMoney(
            item.value,
            currency
          )}</b>`;
        },
      },
      xAxis: {
        type: 'category',
        data: labels,
        boundaryGap: false,
        axisLabel: { ...AXIS_LABEL_STYLE, hideOverlap: true },
        axisLine: { lineStyle: { color: 'rgba(148,163,184,0.2)' } },
        axisTick: { show: false },
      },
      yAxis: {
        type: 'value',
        scale: true,
        axisLabel: { ...AXIS_LABEL_STYLE, formatter: (value) => formatMoneyCompact(value, currency) },
        axisLine: { show: false },
        splitLine: SPLIT_LINE_STYLE,
      },
      series: [
        {
          type: 'line',
          smooth: true,
          showSymbol: points.length <= 40,
          symbolSize: 5,
          lineStyle: { width: 2.2, color: '#38bdf8' },
          itemStyle: { color: '#38bdf8' },
          areaStyle: {
            color: {
              type: 'linear',
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: 'rgba(56,189,248,0.38)' },
                { offset: 1, color: 'rgba(56,189,248,0.02)' },
              ],
            },
          },
          data: values,
        },
      ],
    };
  }, [points, currency]);

  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
        <div className="flex items-baseline gap-2">
          <h3 className="text-xs font-semibold text-slate-300">{title}</h3>
          <span className={`text-[11px] tnum ${changeClass(change)}`}>
            区间 {formatPercent(change)}
          </span>
        </div>
        <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-slate-950/60 p-0.5">
          {TREND_WINDOWS.map((window) => (
            <button
              key={window.id}
              type="button"
              onClick={() => (typeof onDaysChange === 'function' ? onDaysChange(window.id) : undefined)}
              aria-pressed={days === window.id}
              className={`rounded-md px-2 py-1 text-[10px] font-medium transition ${
                days === window.id
                  ? 'bg-brand-500/20 text-brand-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {window.label}
            </button>
          ))}
        </div>
      </div>

      <ChartBase
        option={option}
        height={216}
        empty={points.length < 2}
        emptyText={loading ? '正在加载历史趋势…' : '暂无历史数据（历史快照从首次抓取开始累积，需要至少 2 天）'}
      />

      {points.length >= 2 ? (
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-slate-500">
          <span>共 {points.length} 个快照点</span>
          <span>
            最高 {formatMoney(series?.high?.value, currency)}（{formatMonthDay(series?.high?.date)}）
          </span>
          <span>
            最低 {formatMoney(series?.low?.value, currency)}（{formatMonthDay(series?.low?.date)}）
          </span>
        </p>
      ) : null}
    </div>
  );
}

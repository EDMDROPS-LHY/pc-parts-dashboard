import { useMemo } from 'react';
import ChartBase, { AXIS_LABEL_STYLE, SPLIT_LINE_STYLE, TOOLTIP_STYLE } from './ChartBase.jsx';
import { formatMoney, formatMoneyCompact, formatPerGb } from '../utils/money.js';

/** 代际配色：DDR5 用品牌青蓝，DDR4 用靛蓝，深浅对比在同一张图里也能区分 */
const TYPE_COLORS = { DDR5: '#38bdf8', DDR4: '#818cf8' };

/** 气泡半径范围：总价越高气泡越大，但用开方压缩，避免贵的一条把其他都盖住 */
const MIN_RADIUS = 10;
const MAX_RADIUS = 40;

/**
 * 内存条气泡图：X = 容量(GB)，Y = 每 GB 单价，气泡大小 ∝ 总价，颜色按代际。
 *
 * 选气泡图的理由：内存条的核心关系是「容量 — 单价 — 总价」三个维度，
 * 折线/柱状都只能表达两个。气泡图能直接看出「大容量条的单位成本是否更便宜」。
 *
 * @param {{bubbles: object[], currency: string}} props
 */
export default function MemoryBubbleChart({ bubbles, currency = 'CNY' }) {
  const points = Array.isArray(bubbles) ? bubbles : [];

  const option = useMemo(() => {
    if (points.length === 0) return null;

    const maxPrice = points.reduce((max, point) => Math.max(max, Number(point.price) || 0), 0);
    const sizeOf = (price) => {
      if (!maxPrice) return MIN_RADIUS;
      const ratio = Math.sqrt(Math.max(0, Number(price) || 0) / maxPrice);
      return MIN_RADIUS + (MAX_RADIUS - MIN_RADIUS) * ratio;
    };

    const buildSeries = (type) => {
      const rows = points.filter((point) => point.memoryType === type);
      if (rows.length === 0) return null;
      return {
        name: type,
        type: 'scatter',
        data: rows.map((point) => ({
          // ECharts 的 value 数组 + 自定义字段：既能画图，又能在 tooltip 里拿到型号名
          value: [point.memoryGb, point.perGb],
          name: point.name,
          price: point.price,
          id: point.id,
        })),
        symbolSize: (value, params) => sizeOf(params?.data?.price),
        itemStyle: {
          color: `${TYPE_COLORS[type]}cc`,
          borderColor: TYPE_COLORS[type],
          borderWidth: 1,
        },
        emphasis: { itemStyle: { color: TYPE_COLORS[type] } },
      };
    };

    const series = [buildSeries('DDR5'), buildSeries('DDR4')].filter(Boolean);

    return {
      animationDuration: 460,
      grid: { left: 8, right: 16, top: 28, bottom: 4, containLabel: true },
      legend: {
        top: 0,
        right: 0,
        itemWidth: 10,
        itemHeight: 10,
        textStyle: { color: '#94a3b8', fontSize: 11 },
      },
      tooltip: {
        ...TOOLTIP_STYLE,
        trigger: 'item',
        formatter: (params) => {
          const data = params?.data || {};
          const capacity = Number(data.value?.[0]);
          return [
            `<div style="font-weight:600;margin-bottom:4px">${data.name || ''}</div>`,
            `容量：<b>${Number.isFinite(capacity) ? `${capacity} GB` : '—'}</b>`,
            `每 GB：<b>${formatPerGb(data.value?.[1], currency)}</b>`,
            `总价：<b>${formatMoney(data.price, currency)}</b>`,
          ].join('<br/>');
        },
      },
      xAxis: {
        type: 'value',
        name: '容量 (GB)',
        nameTextStyle: { color: '#64748b', fontSize: 10 },
        scale: true,
        axisLabel: { ...AXIS_LABEL_STYLE, formatter: (value) => `${value}G` },
        axisLine: { show: false },
        axisTick: { show: false },
        splitLine: SPLIT_LINE_STYLE,
      },
      yAxis: {
        type: 'value',
        name: '每 GB 单价',
        nameTextStyle: { color: '#64748b', fontSize: 10 },
        scale: true,
        axisLabel: { ...AXIS_LABEL_STYLE, formatter: (value) => formatMoneyCompact(value, currency) },
        axisLine: { show: false },
        splitLine: SPLIT_LINE_STYLE,
      },
      series,
    };
  }, [points, currency]);

  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <h3 className="text-xs font-semibold text-slate-300">容量 · 单价分布</h3>
        <span className="panel-hint">气泡越大总价越高</span>
      </div>
      <ChartBase
        option={option}
        height={240}
        empty={points.length === 0}
        emptyText="该市场暂无内存条报价"
      />
    </div>
  );
}

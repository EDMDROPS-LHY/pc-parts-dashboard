import MemoryBubbleChart from './MemoryBubbleChart.jsx';
import {
  changeArrow,
  changeClass,
  formatMoney,
  formatPercent,
  formatPerGb,
  toNumber,
} from '../utils/money.js';

/**
 * 内存专区的单组卡片（DDR5 / DDR4 各一张）。
 * @param {{
 *   title: string,
 *   rows: object[],
 *   accent: string,
 *   onSelect?: (id: string) => void,
 *   selectedId?: string,
 * }} props
 */
function MemoryGroup({ title, rows, accent, onSelect, selectedId }) {
  const list = Array.isArray(rows) ? rows : [];

  return (
    <div className="rounded-xl border border-white/5 bg-slate-950/40 p-2.5">
      <div className="mb-1.5 flex items-center justify-between">
        <h3 className="text-[11px] font-semibold" style={{ color: accent }}>
          {title}
        </h3>
        <span className="text-[10px] text-slate-600">{list.length} 款</span>
      </div>

      {list.length === 0 ? (
        <p className="py-6 text-center text-[11px] text-slate-500">该市场暂无{title}报价</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {list.map((row) => {
            const speed = toNumber(row.speedMhz);
            const spec = [
              speed ? `${Math.round(speed)} MHz` : '',
              row.formFactor === 'server' ? '服务器 RDIMM' : '桌面 DIMM',
            ]
              .filter(Boolean)
              .join(' · ');

            return (
              <li
                key={row.id}
                className="rounded-lg px-1.5 py-1 transition hover:bg-white/5"
                title={row.name}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="min-w-0 truncate text-[11px] text-slate-300">{row.name}</span>
                  <span className="shrink-0 text-[11px] font-semibold text-slate-100 tnum">
                    {row.hasQuote ? formatMoney(row.price, row.currency) : '—'}
                  </span>
                </div>
                <div className="mt-0.5 flex items-baseline justify-between gap-2">
                  <span className="truncate text-[10px] text-slate-500">{spec || row.memoryType}</span>
                  <span className="shrink-0 text-[10px] text-slate-500 tnum">
                    {row.hasQuote ? `每 GB ${formatPerGb(row.perGb, row.currency)}` : '暂无报价'}
                    {row.hasQuote ? (
                      <span className={`ml-1.5 ${changeClass(row.change24h)}`}>
                        {changeArrow(row.change24h)} {formatPercent(row.change24h)}
                      </span>
                    ) : null}
                  </span>
                  {onSelect ? (
                    <button
                      type="button"
                      className="shrink-0 rounded-md px-1.5 py-1 text-[10px] font-medium text-brand-300 hover:bg-brand-500/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-400"
                      aria-label={`比价：${row.name}`}
                      aria-controls="part-detail"
                      aria-current={selectedId === row.id ? 'true' : undefined}
                      onClick={() => onSelect(row.id)}
                    >
                      比价
                    </button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/**
 * 内存专区：DDR5 / DDR4 分组卡片 + 气泡图。
 *
 * @param {{
 *   groups: {ddr5: object[], ddr4: object[], others?: object[]},
 *   bubbles: object[],
 *   currency: string,
 *   marketLabel: string,
 * }} props
 */
export default function MemorySection({ groups, bubbles, currency = 'CNY', marketLabel = '', onSelect, selectedId }) {
  const ddr5 = Array.isArray(groups?.ddr5) ? groups.ddr5 : [];
  const ddr4 = Array.isArray(groups?.ddr4) ? groups.ddr4 : [];
  const others = Array.isArray(groups?.others) ? groups.others : [];
  const total = ddr5.length + ddr4.length + others.length;

  return (
    <section className="panel flex min-h-0 flex-col p-4">
      <div className="mb-2 flex items-center justify-between">
        <div>
          <h2 className="panel-title">内存专区</h2>
          <p className="panel-hint">{marketLabel ? `${marketLabel} · ` : ''}DDR5 / DDR4 每 GB 单价对比</p>
        </div>
      </div>

      {total === 0 ? (
        <div className="mb-2 flex flex-col items-center justify-center gap-1 rounded-xl border border-white/5 bg-slate-950/30 px-3 py-8 text-center">
          <p className="text-xs text-slate-400">该市场暂无报价</p>
          <p className="text-[10px] text-slate-600">切换到其他市场，或等待下一次抓取</p>
        </div>
      ) : (
        <div className="mb-2 flex flex-col gap-2">
          <MemoryGroup title="DDR5" rows={ddr5} accent="#38bdf8" onSelect={onSelect} selectedId={selectedId} />
          <MemoryGroup title="DDR4" rows={ddr4} accent="#818cf8" onSelect={onSelect} selectedId={selectedId} />
          {others.length > 0 ? (
            <MemoryGroup title="其他代际" rows={others} accent="#94a3b8" onSelect={onSelect} selectedId={selectedId} />
          ) : null}
        </div>
      )}

      <MemoryBubbleChart bubbles={bubbles} currency={currency} />
      <p className="mt-1 text-[10px] text-slate-600">
        横轴为单条容量，纵轴为每 GB 要价；同容量下单价越低越划算。
      </p>
    </section>
  );
}

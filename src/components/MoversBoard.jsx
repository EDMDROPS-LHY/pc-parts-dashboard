import { changeArrow, changeClass, formatMoney, formatPercent } from '../utils/money.js';

/**
 * 24 小时涨跌榜：涨幅 Top 5 / 跌幅 Top 5 双列。
 *
 * 涨红跌绿（国内习惯）。榜单只收「有 24h 数据」的型号 ——
 * 把没数据的型号画成 0% 会让榜单看起来「一片持平」，反而掩盖了真实行情。
 *
 * @param {{
 *   movers: {gainers: object[], losers: object[]},
 *   limit?: number,
 *   selectedId?: string,
 *   onSelect?: (id: string) => void,
 *   marketLabel?: string,
 * }} props
 */
export default function MoversBoard({ movers, limit = 5, selectedId = '', onSelect, marketLabel = '' }) {
  const gainers = Array.isArray(movers?.gainers) ? movers.gainers.slice(0, limit) : [];
  const losers = Array.isArray(movers?.losers) ? movers.losers.slice(0, limit) : [];

  /**
   * 单列渲染。
   * @param {object[]} rows
   * @param {string} title
   * @param {string} emptyText
   * @param {string} toneClass
   */
  const renderColumn = (rows, title, emptyText, toneClass) => (
    <div className="rounded-xl border border-white/5 bg-slate-950/40 p-2.5">
      <div className="mb-1.5 flex items-center justify-between">
        <h3 className={`text-[11px] font-semibold ${toneClass}`}>{title}</h3>
        <span className="text-[10px] text-slate-600">Top {limit}</span>
      </div>

      {rows.length === 0 ? (
        <p className="py-6 text-center text-[11px] text-slate-500">{emptyText}</p>
      ) : (
        <ol className="flex flex-col gap-1">
          {rows.map((row, index) => {
            const active = row.id === selectedId;
            return (
              <li key={row.id}>
                <button
                  type="button"
                  onClick={() => (typeof onSelect === 'function' ? onSelect(row.id) : undefined)}
                  aria-pressed={active}
                  className={`flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left transition ${
                    active ? 'bg-brand-500/15 ring-1 ring-brand-400/30' : 'hover:bg-white/5'
                  }`}
                >
                  <span className="w-4 shrink-0 text-[10px] text-slate-600 tnum">{index + 1}</span>
                  <span className="min-w-0 flex-1 truncate text-[11px] text-slate-300" title={row.name}>
                    {row.name}
                  </span>
                  <span className="shrink-0 text-[11px] text-slate-400 tnum">
                    {formatMoney(row.price, row.currency)}
                  </span>
                  <span className={`w-14 shrink-0 text-right text-[11px] font-semibold tnum ${toneClass}`}>
                    {changeArrow(row.change24h)} {formatPercent(row.change24h)}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );

  return (
    <section className="panel p-4">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="panel-title">24 小时涨跌榜</h2>
        <span className="panel-hint">{marketLabel ? `${marketLabel} · ` : ''}涨红跌绿</span>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
        {renderColumn(gainers, '涨幅 Top 5', '今日无上涨型号', changeClass(1))}
        {renderColumn(losers, '跌幅 Top 5', '今日无下跌型号', changeClass(-1))}
      </div>
    </section>
  );
}

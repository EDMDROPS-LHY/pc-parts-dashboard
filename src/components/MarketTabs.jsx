import { CURRENCY_META } from '../utils/money.js';

/**
 * 市场切换 Tab。
 *
 * 切换市场会影响全站所有价格：货币符号、价格数值、涨跌、涨跌榜、内存专区、
 * 趋势图都跟着换。所以这里不做任何局部状态 —— 选中值由 App 持有并落 localStorage，
 * 保证「刷新后还是我上次看的市场」。
 *
 * @param {{
 *   markets: {id: string, label: string, currency: string, hint: string, available?: boolean}[],
 *   active: string,
 *   onChange: (id: string) => void,
 * }} props
 */
export default function MarketTabs({ markets, active, onChange }) {
  const list = Array.isArray(markets) ? markets : [];

  return (
    <div className="panel flex flex-col gap-2 p-2 sm:flex-row sm:items-center sm:justify-between">
      <div
        role="tablist"
        aria-label="选择市场"
        className="flex w-full items-center gap-1 rounded-xl border border-white/10 bg-slate-950/60 p-1 sm:w-auto"
      >
        {list.map((market) => {
          const selected = market.id === active;
          const currency = CURRENCY_META[market.currency] || CURRENCY_META.CNY;
          return (
            <button
              key={market.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => onChange(market.id)}
              title={market.hint}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition sm:flex-none ${
                selected
                  ? 'bg-brand-500/20 text-brand-200 shadow-[inset_0_0_0_1px_rgba(56,189,248,0.35)]'
                  : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
              }`}
            >
              <span>{market.label}</span>
              <span className={`tnum text-[10px] ${selected ? 'text-brand-300/80' : 'text-slate-500'}`}>
                {currency.symbol} {market.currency}
              </span>
              {/* 该市场一条报价都没有时给个灰点，避免用户点进去才发现是空的 */}
              {market.available === false ? (
                <span className="h-1.5 w-1.5 rounded-full bg-slate-600" title="该市场暂无报价" />
              ) : null}
            </button>
          );
        })}
      </div>

      <p className="px-1 text-[11px] text-slate-500">
        切换市场后，全站价格、货币符号与涨跌榜同步变化 · 不做汇率换算
      </p>
    </div>
  );
}

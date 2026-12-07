import { useMemo, useState } from 'react';
import { BRANDS, filterByBrand, searchRows, sortRows } from '../api/normalize.js';
import {
  changeArrow,
  changeClass,
  formatCount,
  formatMemorySize,
  formatMoney,
  formatPercent,
} from '../utils/money.js';

/** 排序选项（默认价格从高到低，最贵的型号通常是用户第一眼要看的） */
const SORT_OPTIONS = [
  { id: 'price', label: '价格' },
  { id: 'change', label: '24h 涨跌' },
  { id: 'memory', label: '显存' },
];

/**
 * 型号价格表（仅显卡）+ 搜索 / 品牌筛选 / 排序。
 *
 * 为什么表格里保留「无报价」的型号：切到某个市场时，部分型号可能一条报价都没有。
 * 如果直接把这些行删掉，用户会以为型号从库里消失了；保留行 + 价格显示「—」
 * 才是准确表达「这个型号在该市场暂时没有要价」。
 *
 * @param {{
 *   rows: object[],
 *   marketLabel: string,
 *   currency: string,
 *   selectedId: string,
 *   onSelect: (id: string) => void,
 * }} props
 */
export default function PartsTable({ rows, marketLabel = '', selectedId = '', onSelect }) {
  const [query, setQuery] = useState('');
  const [brand, setBrand] = useState('all');
  const [sortMode, setSortMode] = useState('price');

  const list = Array.isArray(rows) ? rows : [];
  const quotedCount = list.filter((row) => row.hasQuote).length;

  const visible = useMemo(
    () => sortRows(filterByBrand(searchRows(list, query), brand), sortMode),
    [list, query, brand, sortMode]
  );

  const handleSelect = (id) => {
    if (typeof onSelect === 'function') onSelect(id);
  };

  return (
    <section className="panel p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="panel-title">型号价格表</h2>
          <p className="panel-hint">
            {marketLabel ? `${marketLabel} · ` : ''}
            中位要价，共 {quotedCount} / {list.length} 款有报价
          </p>
        </div>
        <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-slate-950/60 p-0.5">
          {SORT_OPTIONS.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => setSortMode(option.id)}
              aria-pressed={sortMode === option.id}
              className={`rounded-md px-2 py-1 text-[10px] font-medium transition ${
                sortMode === option.id
                  ? 'bg-brand-500/20 text-brand-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        <label className="relative flex-1">
          <span className="sr-only">搜索型号</span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索型号，如 5070 / RX 9070"
            className="w-full rounded-xl border border-white/10 bg-slate-950/60 px-3 py-1.5 text-xs text-slate-200 placeholder:text-slate-600 focus:border-brand-400/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400/40"
          />
        </label>
        <div className="flex items-center gap-1 overflow-x-auto">
          {['all', ...BRANDS].map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setBrand(item)}
              aria-pressed={brand === item}
              className={`shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-medium transition ${
                brand === item
                  ? 'border-brand-400/40 bg-brand-500/15 text-brand-200'
                  : 'border-white/10 bg-white/5 text-slate-400 hover:text-slate-200'
              }`}
            >
              {item === 'all' ? '全部' : item}
            </button>
          ))}
        </div>
      </div>

      {/* 表格区固定最大高度并内部滚动：型号多时不会把右侧列顶得很长，
          桌面三栏的视觉高度才拉得平 */}
      <div className="max-h-[420px] overflow-auto rounded-xl border border-white/5">
        <table className="w-full border-collapse text-[11px]">
          <thead className="sticky top-0 z-10 bg-slate-900/95 backdrop-blur">
            <tr className="text-left text-[10px] uppercase tracking-wider text-slate-500">
              <th scope="col" className="px-2 py-2 font-medium">
                型号
              </th>
              <th scope="col" className="hidden px-2 py-2 font-medium sm:table-cell">
                显存
              </th>
              <th scope="col" className="px-2 py-2 text-right font-medium">
                中位价
              </th>
              <th scope="col" className="px-2 py-2 text-right font-medium">
                24h
              </th>
              <th scope="col" className="hidden px-2 py-2 text-right font-medium md:table-cell">
                在售
              </th>
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-3 py-10 text-center text-[11px] text-slate-500">
                  {list.length === 0 ? '该市场暂无报价' : '没有匹配的型号，试试清空搜索或换品牌'}
                </td>
              </tr>
            ) : (
              visible.map((row) => {
                const active = row.id === selectedId;
                return (
                  <tr
                    key={row.id}
                    onClick={() => handleSelect(row.id)}
                    tabIndex={0}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        handleSelect(row.id);
                      }
                    }}
                    aria-current={active ? 'true' : undefined}
                    className={`cursor-pointer border-t border-white/5 transition ${
                      active ? 'bg-brand-500/10' : 'hover:bg-white/5'
                    }`}
                  >
                    <td className="max-w-[160px] px-2 py-1.5">
                      <span className="flex items-center gap-1.5">
                        <span
                          aria-hidden="true"
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                            row.hasQuote ? 'bg-brand-400' : 'bg-slate-600'
                          }`}
                        />
                        <span className="truncate text-slate-200" title={row.name}>
                          {row.name}
                        </span>
                        <span className="hidden shrink-0 rounded bg-white/5 px-1 text-[9px] text-slate-500 lg:inline">
                          {row.brand}
                        </span>
                      </span>
                    </td>
                    <td className="hidden px-2 py-1.5 text-slate-400 tnum sm:table-cell">
                      {formatMemorySize(row.memoryGb)}
                    </td>
                    <td className="cell-num px-2 py-1.5 text-slate-100">
                      {row.hasQuote ? formatMoney(row.price, row.currency) : '—'}
                    </td>
                    <td className={`cell-num px-2 py-1.5 ${changeClass(row.change24h)}`}>
                      {row.hasQuote ? `${changeArrow(row.change24h)} ${formatPercent(row.change24h)}` : '—'}
                    </td>
                    <td className="hidden px-2 py-1.5 text-right text-slate-500 tnum md:table-cell">
                      {formatCount(row.sampleCount)}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <p className="mt-2 text-[10px] text-slate-600">
        点击任意行查看三市场比价、30 / 90 天趋势与详细参数。
      </p>
    </section>
  );
}

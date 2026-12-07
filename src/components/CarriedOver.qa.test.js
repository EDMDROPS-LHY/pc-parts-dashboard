/**
 * @vitest-environment jsdom
 *
 * 第 2 轮 QA 独立断言：沿用分类（carriedOver）的涨跌文案 + 上一轮结论的回归抽查。
 *
 * 全部 fixture 由本文件自行构造，**不复用** render.test.js / ComponentsSection.qa.test.js 的数据，
 * 避免「两边写错同一处 → 假通过」。
 */

import { describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { render, screen, within } from '@testing-library/react';
import ComponentsSection from './ComponentsSection.jsx';

/**
 * 造一份单分类快照。
 * @param {object} options
 * @param {object[]} options.items
 * @param {boolean} [options.carriedOver] 分类级「沿用上一轮」标记
 * @param {object|null} [options.changeBasis]
 * @returns {object}
 */
function doc({ items, carriedOver, changeBasis = { windowDays: 7, usedDate: '2026-12-03', usedDays: 4, method: 'history' } }) {
  const category = {
    key: 'case',
    name: '机箱',
    group: 'core',
    sortHint: 'popular',
    specLabels: ['类型'],
    total: 200,
    count: items.length,
    fetchedAt: '2026-12-06T05:45:14.042Z',
    items,
  };
  if (carriedOver) category.carriedOver = true;
  const base = {
    generatedAt: '2026-12-07T06:08:19.789Z',
    note: '美国零售价（最低价），非中国行情，不含运费税费',
    source: { name: 'PCPartPicker', url: 'https://pcpartpicker.com', currency: 'USD' },
    categories: [category],
  };
  if (changeBasis) base.changeBasis = changeBasis;
  return base;
}

/**
 * 一条「取不到基准」的商品（rebuildCarriedOver 的产物形态：四个字段全 null）。
 * @param {object} [overrides]
 * @returns {object}
 */
function noBasisItem(overrides = {}) {
  return {
    id: 'case-a',
    name: '机箱 A',
    url: '',
    price: 90.99,
    prevPrice: null,
    change: null,
    prevDate: null,
    changeBasisDays: null,
    suspect: false,
    rating: 4.4,
    ratingCount: 60,
    brand: 'QA',
    specs: { 类型: '中塔' },
    ...overrides,
  };
}

const table = () => screen.getByRole('table');
const html = (d) => renderToStaticMarkup(h(ComponentsSection, { data: d, status: 'ready' }));

describe('第2轮：沿用分类的涨跌占位文案', () => {
  it('carriedOver 分类 + change/prevPrice 全 null → 「本轮该分类未更新」，且不含「首次快照」', () => {
    const d = doc({ items: [noBasisItem()], carriedOver: true });
    render(h(ComponentsSection, { data: d, status: 'ready' }));

    const row = within(table()).getByText('机箱 A').closest('tr');
    const cell = within(row).getByText('—');
    expect(cell.getAttribute('title')).toBe('本轮该分类未更新，且取不到 7 天前的基准价');
    expect(cell.getAttribute('title')).not.toContain('首次快照');
    expect(row.textContent).not.toContain('首次快照');
  });

  it('非沿用分类同输入 → 仍是「首次快照，暂无对比基准」', () => {
    const d = doc({ items: [noBasisItem()], carriedOver: false });
    render(h(ComponentsSection, { data: d, status: 'ready' }));

    const row = within(table()).getByText('机箱 A').closest('tr');
    const cell = within(row).getByText('—');
    expect(cell.getAttribute('title')).toBe('首次快照，暂无对比基准');
    expect(cell.getAttribute('title')).not.toContain('本轮该分类未更新');
  });

  it('表格与手机卡片两条路径都写同一句文案（各 1 次，共 2 次）', () => {
    const carried = html(doc({ items: [noBasisItem()], carriedOver: true }));
    expect(carried.match(/title="本轮该分类未更新，且取不到 7 天前的基准价"/g)).toHaveLength(2);
    expect(carried).not.toContain('首次快照');

    const normal = html(doc({ items: [noBasisItem()], carriedOver: false }));
    expect(normal.match(/title="首次快照，暂无对比基准"/g)).toHaveLength(2);
    expect(normal).not.toContain('本轮该分类未更新');
  });

  it('carriedOver 但本次无报价（prevPrice 非 null）→ 文案退回「该商品本次无报价」，不误报「取不到基准」', () => {
    const d = doc({
      items: [noBasisItem({ change: null, prevPrice: 88.5 })],
      carriedOver: true,
    });
    render(h(ComponentsSection, { data: d, status: 'ready' }));
    const row = within(table()).getByText('机箱 A').closest('tr');
    expect(within(row).getByText('—').getAttribute('title')).toBe('该商品本次无报价');
  });
});

describe('第2轮：上一轮 B9/B10 结论回归抽查（5 条）', () => {
  it('抽查1 真持平 change:0 → 0.0%、灰、无箭头、无 -0.0%', () => {
    const d = doc({
      items: [noBasisItem({ id: 'f', name: '持平行', price: 100, prevPrice: 100, change: 0, prevDate: '2026-12-03', changeBasisDays: 4 })],
    });
    render(h(ComponentsSection, { data: d, status: 'ready' }));
    const row = within(table()).getByText('持平行').closest('tr');
    const cell = within(row).getByText('0.0%');
    expect(cell.className).toContain('text-slate-400');
    expect(row.textContent).not.toContain('▲');
    expect(row.textContent).not.toContain('▼');
    expect(html(d)).not.toContain('-0.0%');
  });

  it('抽查2 change:-0.0005 → -0.1% 且判 down（显示与方向同源）', () => {
    const d = doc({
      items: [noBasisItem({ id: 'h', name: '半格行', price: 99.95, prevPrice: 100, change: -0.0005, prevDate: '2026-12-03', changeBasisDays: 4 })],
    });
    render(h(ComponentsSection, { data: d, status: 'ready' }));
    const row = within(table()).getByText('半格行').closest('tr');
    const cell = within(row).getByText(/-0\.1%/);
    expect(cell.className).toContain('text-down');
    expect(row.textContent).toContain('▼');
  });

  it('抽查3 suspect:true → 琥珀色 + ⚠ + tooltip 三段信息，且无红绿', () => {
    const d = doc({
      items: [noBasisItem({
        id: 's', name: '异常行', price: 2699, prevPrice: 906.99, change: 1.9758,
        prevDate: '2026-12-03', changeBasisDays: 4, suspect: true,
      })],
    });
    render(h(ComponentsSection, { data: d, status: 'ready' }));
    const row = within(table()).getByText('异常行').closest('tr');
    const cell = within(row).getByText(/\+197\.6%/);
    expect(cell.className).toContain('text-amber-300');
    expect(cell.className).not.toContain('text-up');
    expect(cell.className).not.toContain('text-down');
    expect(cell.textContent).toContain('⚠');
    const title = cell.getAttribute('title');
    expect(title).toContain('基准价可能异常');
    expect(title).toContain('$906.99');
    expect(title).toContain('2026-12-03');
    expect(title).toContain('超过 50%');
  });

  it('抽查4 changeBasis 缺失 → 不崩、不谎称 7 天、无 undefined', () => {
    const d = doc({
      items: [noBasisItem({ id: 'n', name: '无口径行', price: 100, prevPrice: 90, change: 0.1111, prevDate: '2026-12-03', changeBasisDays: 4 })],
      changeBasis: null,
    });
    expect(() => html(d)).not.toThrow();
    const out = html(d);
    expect(out).not.toContain('涨跌对比 7 天前');
    expect(out).not.toContain('涨跌暂对比上一轮');
    expect(out).not.toContain('undefined');
    expect(out).toContain('无口径行');
  });

  it('抽查5 沿用分类里带真实涨跌的行仍正常染色（carriedOver 不污染有基准的行）', () => {
    const d = doc({
      items: [noBasisItem({ id: 'r', name: '沿用有涨', price: 110, prevPrice: 100, change: 0.1, prevDate: '2026-12-03', changeBasisDays: 3 })],
      carriedOver: true,
    });
    render(h(ComponentsSection, { data: d, status: 'ready' }));
    const row = within(table()).getByText('沿用有涨').closest('tr');
    const cell = within(row).getByText(/\+10\.0%/);
    expect(cell.className).toContain('text-up');
    expect(cell.getAttribute('title')).toBe('3 天前 $100.00（2026-12-03）');
  });
});

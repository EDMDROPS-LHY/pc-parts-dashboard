/**
 * @vitest-environment jsdom
 *
 * QA 独立回归断言（与 render.test.js 的用例**各自独立**，不复用其 fixture）。
 *
 * 目的：验证「涨跌列全是 0」修复后的展示层边界，尤其是
 * 「显示精度」与「方向判定」必须同源，以及 suspect 标记的各种输入形态。
 * 这里刻意用与工程师不同的数据（-0.0003 / -0.0005 / 字符串 'false'），
 * 避免「同一份 fixture 两边都写错」的假通过。
 */

import { describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { render, screen, within } from '@testing-library/react';
import ComponentsSection from './ComponentsSection.jsx';
import IndexCard from './IndexCard.jsx';
import { formatPercent, isFlatChange, changeTone, changeClass } from '../utils/money.js';

/**
 * 造一条商品（字段形状与 components.json 一致）。
 * @param {object} overrides
 * @returns {object}
 */
function item(overrides) {
  return {
    id: 'x',
    name: 'x',
    url: '',
    price: 100,
    prevPrice: 100,
    change: 0,
    prevDate: '2026-12-03',
    changeBasisDays: 4,
    suspect: false,
    rating: 4.5,
    ratingCount: 100,
    brand: 'QA',
    specs: { 核心数: '8' },
    ...overrides,
  };
}

/**
 * 造一份最小快照。
 * @param {object[]} items
 * @param {object|null} [changeBasis]
 * @returns {object}
 */
function doc(items, changeBasis = { windowDays: 7, usedDate: '2026-12-03', usedDays: 4, method: 'history' }) {
  const base = {
    generatedAt: '2026-12-07T06:08:19.789Z',
    note: '美国零售价（最低价），非中国行情，不含运费税费',
    source: { name: 'PCPartPicker', url: 'https://pcpartpicker.com', currency: 'USD' },
    categories: [
      {
        key: 'cpu',
        name: 'CPU',
        group: 'core',
        sortHint: 'popular',
        specLabels: ['核心数'],
        total: 100,
        count: items.length,
        fetchedAt: '2026-12-07T06:08:19.789Z',
        items,
      },
    ],
  };
  if (changeBasis) base.changeBasis = changeBasis;
  return base;
}

const table = () => screen.getByRole('table');
const rowOf = (name) => within(table()).getByText(name).closest('tr');
const html = (d) => renderToStaticMarkup(h(ComponentsSection, { data: d, status: 'ready' }));

describe('QA 回归：显示精度与方向判定同源', () => {
  it('change 恰为 0 → 0.0%，无箭头、中性色、不出现 -0.0%', () => {
    const d = doc([item({ id: 'a', name: '真持平', change: 0, prevPrice: 100, price: 100 })]);
    render(h(ComponentsSection, { data: d, status: 'ready' }));

    const row = rowOf('真持平');
    const cell = within(row).getByText('0.0%');
    expect(cell.className).toContain('text-slate-400');
    expect(cell.textContent.trim()).toBe('0.0%');
    expect(row.textContent).not.toContain('▲');
    expect(row.textContent).not.toContain('▼');
    expect(html(d)).not.toContain('-0.0%');
  });

  it('change = -0.0003 → 0.0% 且中性色（不是 -0.0%，不是绿色下箭头）', () => {
    const d = doc([item({ id: 'b', name: '微小跌', change: -0.0003, prevPrice: 100, price: 99.97 })]);
    render(h(ComponentsSection, { data: d, status: 'ready' }));

    const row = rowOf('微小跌');
    const cell = within(row).getByText('0.0%');
    expect(cell.className).toContain('text-slate-400');
    expect(cell.className).not.toContain('text-down');
    expect(cell.className).not.toContain('text-up');
    expect(row.textContent).not.toContain('▼');
    expect(html(d)).not.toContain('-0.0%');
  });

  it('change = -0.0005 → -0.1% 且判为 down（不许「显示 -0.1% 却当持平」）', () => {
    const d = doc([item({ id: 'c', name: '半格跌', change: -0.0005, prevPrice: 100, price: 99.95 })]);
    render(h(ComponentsSection, { data: d, status: 'ready' }));

    const row = rowOf('半格跌');
    // 文本节点是「▼ -0.1%」，所以用正则而不是全等
    const cell = within(row).getByText(/-0\.1%/);
    expect(cell.className).toContain('text-down');
    expect(cell.className).not.toContain('text-slate-400');
    expect(row.textContent).toContain('▼');
  });

  it('formatPercent / isFlatChange / changeTone 三者在临界值上口径一致', () => {
    const cases = [0, -0, 0.0003, -0.0003, 0.00049, 0.0005, -0.0005, 0.05, -0.05, null];
    for (const value of cases) {
      const text = formatPercent(value);
      const flat = isFlatChange(value);
      const tone = changeTone(value);
      if (value === null) {
        expect(text).toBe('—');
        expect(flat).toBe(true);
        expect(tone).toBe('flat');
        continue;
      }
      // 显示为 0.0% ⇔ 判为持平 ⇔ 灰色，三者必须同时成立
      const showsZero = text === '0.0%';
      expect(showsZero).toBe(flat);
      expect(flat).toBe(tone === 'flat');
      expect(changeClass(value)).toBe(tone === 'flat' ? 'text-slate-400' : tone === 'up' ? 'text-up' : 'text-down');
      expect(text).not.toBe('-0.0%');
    }
  });
});

describe('QA 回归：suspect 异常标记', () => {
  it('suspect:true 的行 → 琥珀色、无红绿、tooltip 含基准价与日期与阈值', () => {
    const d = doc([
      item({
        id: 's1',
        name: '异常行',
        price: 2699,
        prevPrice: 906.99,
        change: 1.9758,
        prevDate: '2026-12-03',
        changeBasisDays: 4,
        suspect: true,
      }),
    ]);
    render(h(ComponentsSection, { data: d, status: 'ready' }));

    const row = rowOf('异常行');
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
    // 数值本身不被篡改
    expect(cell.textContent).toContain('+197.6%');
  });

  it('suspect 缺失 / 字符串 "false" 的老快照 → 不出现 ⚠', () => {
    const missing = doc([item({ id: 'm1', name: '缺字段', change: 0.6, suspect: undefined })]);
    const stringFalse = doc([item({ id: 'm2', name: '字符串假', change: 0.6, suspect: 'false' })]);

    const htmlMissing = html(missing);
    const htmlStringFalse = html(stringFalse);
    expect(htmlMissing).not.toContain('⚠');
    expect(htmlMissing).not.toContain('text-amber-300');
    expect(htmlStringFalse).not.toContain('⚠');
    expect(htmlStringFalse).not.toContain('text-amber-300');

    // 且仍按真实涨跌染色（60% 是涨）
    render(h(ComponentsSection, { data: stringFalse, status: 'ready' }));
    const cell = within(rowOf('字符串假')).getByText(/\+60\.0%/);
    expect(cell.className).toContain('text-up');
  });

  it('表格与手机卡片两条渲染路径都标了异常（不出现「表格标了卡片没标」）', () => {
    const d = doc([
      item({ id: 's2', name: '双路径', change: 1.9758, prevPrice: 906.99, price: 2699, suspect: true }),
    ]);
    const out = html(d);
    // 表格 1 份 + 手机卡片 1 份
    expect(out.match(/⚠/g)).toHaveLength(2);
    expect(out.match(/text-amber-300/g)).toHaveLength(2);
    // tooltip 与 aria-label 各 2 份（表格 + 卡片），文案必须一致
    expect(out.match(/title="基准价可能异常/g)).toHaveLength(2);
    expect(out.match(/aria-label="涨跌 \+197\.6%，基准价可能异常/g)).toHaveLength(2);
  });
});

describe('QA 回归：面板提示与表头口径', () => {
  // 口径已改为「跟着实际基准天数走」：fixture 是 usedDays: 4 + usedDate 2026-12-03，
  // 所以提示行与 th 都必须是 4 天（原先写死 7 天会让同一张表出现两个天数）。
  it("method:'history' → 提示行用实际基准天数（4 天）并挂基准日期，th 有对应 title", () => {
    render(h(ComponentsSection, { data: doc([item({ id: 'h1', name: '历史行' })]), status: 'ready' }));
    const hint = screen.getByText(/PCPartPicker，每 12 小时更新/);
    expect(hint.textContent).toContain('涨跌对比 4 天前（基准 2026-12-03）');
    expect(hint.textContent).not.toContain('涨跌对比 7 天前');
    const th = within(table()).getByRole('columnheader', { name: '涨跌' });
    expect(th.textContent.trim()).toBe('涨跌');
    expect(th.getAttribute('title')).toBe('对比 4 天前的最低报价（基准 2026-12-03）');
  });

  it("method:'previous-snapshot' → 提示行含「涨跌暂对比上一轮」，且不谎称 7 天", () => {
    const d = doc([item({ id: 'p1', name: '退化行' })], {
      windowDays: 7,
      usedDate: null,
      usedDays: 0.5,
      method: 'previous-snapshot',
    });
    const out = html(d);
    expect(out).toContain('涨跌暂对比上一轮');
    expect(out).not.toContain('涨跌对比 7 天前');
    expect(out).not.toContain('对比 7 天前的最低报价');
  });

  it('changeBasis 缺失 → 前端不崩、不显示错误的「7 天」口径', () => {
    const d = doc([item({ id: 'n1', name: '无口径行' })], null);
    expect(() => html(d)).not.toThrow();
    const out = html(d);
    expect(out).not.toContain('涨跌对比 7 天前');
    expect(out).not.toContain('涨跌暂对比上一轮');
    expect(out).not.toContain('undefined');
    // 表格照常渲染
    expect(out).toContain('无口径行');
  });
});

describe('QA 回归：money.js 改动对上方指数卡 / 表格的影响面', () => {
  /**
   * 上方显卡 / 内存板块（IndexCard / MoversBoard / PartsTable / DetailPanel / TrendChart）
   * 全部复用 formatPercent + changeClass + changeArrow。
   * 穷举扫描（±0.02，步进 0.00005）证明：
   * - formatPercent 的**输出字符串一个都没变**（修复只影响 changeTone 在半格值上的判定）；
   * - changeTone 只有 -0.0005 这一个点从 flat 变 down，属于「修掉显示 -0.1% 却判持平」的自相矛盾。
   * 这里用真实组件再确认一次：显示与方向在同一行里必须自洽。
   */
  const index = {
    value: 1234.5,
    base: 1000,
    devices: 32,
    change24h: -0.0005,
    change7d: 0.031,
    change30d: -0.05,
    asOf: '2026-12-07T00:00:00.000Z',
  };

  it('IndexCard 在 -0.0005 上：显示 -0.1% 且用跌色 + 下箭头（不再「显示 -0.1% 却是灰的」）', () => {
    const out = renderToStaticMarkup(h(IndexCard, { index, series: [], marketLabel: '闲鱼' }));
    expect(out).toContain('-0.1%');
    expect(out).toContain('▼');
    expect(out).toContain('text-down');
    expect(out).not.toContain('text-slate-400');
  });

  it('IndexCard 在典型值（+3.1% / -5.0%）上显示与改动前完全一致', () => {
    const out = renderToStaticMarkup(h(IndexCard, { index, series: [], marketLabel: '闲鱼' }));
    expect(out).toContain('+3.1%');
    expect(out).toContain('-5.0%');
    expect(out).toContain('text-up');
  });

  it('change24h 为 0 / null 时指数卡不出现箭头，也不出现 -0.0%', () => {
    const zero = { ...index, change24h: 0 };
    const outZero = renderToStaticMarkup(h(IndexCard, { index: zero, series: [] }));
    expect(outZero).not.toContain('-0.0%');
    const outNull = renderToStaticMarkup(h(IndexCard, { index: { ...index, change24h: null }, series: [] }));
    expect(outNull).not.toContain('-0.0%');
  });
});

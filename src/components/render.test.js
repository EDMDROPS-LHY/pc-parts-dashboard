/**
 * @vitest-environment jsdom
 *
 * 组件层测试：SSR 冒烟（构建 ECharts option 不抛错 + 关键文案存在）+ 少量交互断言。
 *
 * 为什么整份文件用 jsdom：交互用例需要真实 DOM 与事件；SSR 用例在 jsdom 下
 * 用 renderToStaticMarkup 同样成立（useEffect 不执行，不会真的去初始化 canvas）。
 * 这样一份文件覆盖两类场景，不用在两个环境之间来回切。
 */

import { describe, expect, it, vi } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { fireEvent, render, screen, within } from '@testing-library/react';
import DetailPanel from './DetailPanel.jsx';
import ErrorBar from './ErrorBar.jsx';
import Footer from './Footer.jsx';
import Header from './Header.jsx';
import IndexCard from './IndexCard.jsx';
import MarketTabs from './MarketTabs.jsx';
import MemorySection from './MemorySection.jsx';
import MoversBoard from './MoversBoard.jsx';
import PartsTable from './PartsTable.jsx';
import SampleBanner from './SampleBanner.jsx';
import TrendChart from './TrendChart.jsx';
import { buildMarketRows, buildView, MARKETS, normalizeItem } from '../api/normalize.js';
import { selectItemSeries } from '../lib/history.js';

/** 与接口形状一致的原始条目（quotes 是数组） */
const RAW_ITEMS = [
  {
    id: 'rtx-5070',
    name: 'GeForce RTX 5070',
    type: 'device',
    memory_gb: 12,
    memory_type: 'GDDR7',
    bandwidth_gbs: 672,
    page_url: 'https://vramglass.com/hardware/rtx-5070',
    quotes: [
      {
        market: 'ebay',
        status: 'ok',
        currency: 'USD',
        median: 600,
        q1: 560,
        q3: 650,
        sample_count: 42,
        change_24h: 0.03,
        published_at: '2025-01-10T05:00:00.000Z',
        buy_url: 'https://www.ebay.com/itm/1',
      },
      { market: 'xianyu', status: 'ok', currency: 'CNY', median: 3999, q1: 3700, q3: 4300, sample_count: 18, change_24h: -0.02 },
      { market: 'amazon_jp', status: 'no_quote', currency: null, median: null },
    ],
  },
  {
    id: 'rtx-5080',
    name: 'GeForce RTX 5080',
    type: 'device',
    memory_gb: 16,
    memory_type: 'GDDR7',
    bandwidth_gbs: 960,
    quotes: [
      { market: 'ebay', status: 'ok', currency: 'USD', median: 1400, change_24h: 0.01, sample_count: 30 },
      { market: 'xianyu', status: 'ok', currency: 'CNY', median: 9500, change_24h: -0.035, sample_count: 22 },
    ],
  },
  {
    id: 'rx-9070',
    name: 'Radeon RX 9070',
    type: 'device',
    memory_gb: 16,
    memory_type: 'GDDR6',
    bandwidth_gbs: 645,
    quotes: [
      { market: 'ebay', status: 'ok', currency: 'USD', median: 620, change_24h: 0.05, sample_count: 9 },
      { market: 'xianyu', status: 'ok', currency: 'CNY', median: 4500, change_24h: 0.01, sample_count: 7 },
    ],
  },
  {
    id: 'ddr5-6000-32gb',
    name: 'DDR5 6000 32GB 套条',
    type: 'memory_kit',
    memory_gb: 32,
    memory_type: 'DDR5',
    speed_mhz: 6000,
    form_factor: 'desktop',
    quotes: [
      { market: 'ebay', status: 'ok', currency: 'USD', median: 105, change_24h: 0.02, sample_count: 12 },
      { market: 'amazon_jp', status: 'ok', currency: 'JPY', median: 16800, change_24h: -0.01, sample_count: 8 },
      { market: 'xianyu', status: 'ok', currency: 'CNY', median: 780, change_24h: 0.015, sample_count: 6 },
    ],
  },
  {
    id: 'ddr4-2666-32gb-server',
    name: 'DDR4 2666 32GB 服务器 RDIMM',
    type: 'memory_kit',
    memory_gb: 32,
    memory_type: 'DDR4',
    speed_mhz: 2666,
    form_factor: 'server',
    quotes: [
      { market: 'ebay', status: 'ok', currency: 'USD', median: 115, change_24h: -0.02, sample_count: 5 },
      { market: 'xianyu', status: 'ok', currency: 'CNY', median: 820, change_24h: -0.005, sample_count: 3 },
    ],
  },
];

const DOC = {
  generatedAt: '2025-01-10T06:00:00.000Z',
  index: { value: 116.6, base: 100, devices: 42, change24h: 0.031, change7d: -0.012, change30d: 0.085 },
  items: RAW_ITEMS,
};

/** 造 12 天趋势序列 */
const HISTORY = {
  version: 1,
  updatedAt: '2025-01-10T06:00:00.000Z',
  indexPoints: Array.from({ length: 12 }, (_, index) => ({
    date: `2025-01-${String(index + 1).padStart(2, '0')}`,
    value: 100 + index,
  })),
  points: Array.from({ length: 12 }, (_, index) => ({
    date: `2025-01-${String(index + 1).padStart(2, '0')}`,
    market: 'ebay',
    id: 'rtx-5070',
    median: 560 + index * 5,
    currency: 'USD',
    perGb: 46.67 + index,
  })),
};

const view = buildView(DOC, 'ebay');
const xianyuView = buildView(DOC, 'xianyu');

describe('SSR 冒烟：Header / Footer / 提示条', () => {
  it('Header 渲染站名、副标题与更新时间（北京时间）', () => {
    const html = renderToStaticMarkup(
      h(Header, { updatedAt: '2025-01-10T06:00:00.000Z', refreshing: false, onRefresh: () => {} })
    );
    expect(html).toContain('电脑配件价格看板');
    expect(html).toContain('显卡 / 内存');
    expect(html).toContain('2025-01-10 14:00');
    expect(html).toContain('刷新');
  });

  it('Header 在无更新时间与示例数据时分别给出占位与标记', () => {
    const html = renderToStaticMarkup(
      h(Header, { updatedAt: null, refreshing: true, onRefresh: () => {}, isSample: true, stale: true })
    );
    expect(html).toContain('—');
    expect(html).toContain('示例数据');
    expect(html).toContain('快照可能过期');
    expect(html).toContain('刷新中');
  });

  it('SampleBanner 仅在示例数据时出现，并说明「不是真实行情」', () => {
    const shown = renderToStaticMarkup(h(SampleBanner, { isSample: true, error: 'HTTP 504' }));
    expect(shown).toContain('当前展示示例数据，接入真实数据源后自动更新');
    expect(shown).toContain('不是真实行情');
    expect(shown).toContain('HTTP 504');
    expect(renderToStaticMarkup(h(SampleBanner, { isSample: false }))).toBe('');
  });

  it('ErrorBar 分「无数据硬错误」与「历史缺失降级」两种文案', () => {
    const hard = renderToStaticMarkup(
      h(ErrorBar, { error: 'HTTP 500', historyError: null, onRetry: () => {}, refreshing: false, hasData: false })
    );
    expect(hard).toContain('价格数据加载失败');
    expect(hard).toContain('role="alert"');
    expect(hard).toContain('重试');

    const soft = renderToStaticMarkup(
      h(ErrorBar, { error: 'HTTP 500', historyError: 'history.json 404', onRetry: () => {}, refreshing: false, hasData: true })
    );
    expect(soft).toContain('历史趋势数据暂不可用');
    expect(soft).not.toContain('价格数据加载失败');

    expect(
      renderToStaticMarkup(h(ErrorBar, { error: null, historyError: null, onRetry: () => {}, refreshing: false }))
    ).toBe('');
  });

  it('Footer 标注来源、口径与示例免责', () => {
    const html = renderToStaticMarkup(
      h(Footer, { generatedAt: '2025-01-10T06:00:00.000Z', isSample: true })
    );
    expect(html).toContain('VRAMGlass');
    expect(html).toContain('在售要价的中位数');
    expect(html).toContain('不是成交价');
    expect(html).toContain('2025-01-10 14:00');
    expect(html).toContain('示例数据');
  });
});

describe('SSR 冒烟：市场 Tab / 指数卡 / 涨跌榜', () => {
  it('MarketTabs 渲染三个市场与各自货币', () => {
    const html = renderToStaticMarkup(h(MarketTabs, { markets: MARKETS, active: 'ebay', onChange: () => {} }));
    expect(html).toContain('闲鱼');
    expect(html).toContain('eBay');
    expect(html).toContain('日亚');
    expect(html).toContain('CNY');
    expect(html).toContain('USD');
    expect(html).toContain('JPY');
    expect(html).toContain('aria-selected="true"');
  });

  it('IndexCard 渲染指数值、24h 涨跌与基准说明', () => {
    const series = HISTORY.indexPoints.map((point) => ({ date: point.date, value: point.value }));
    const html = renderToStaticMarkup(h(IndexCard, { index: DOC.index, series }));
    expect(html).toContain('GPU 价格指数');
    expect(html).toContain('116.6');
    expect(html).toContain('+3.1%');
    expect(html).toContain('基准 100');
    expect(html).toContain('42 款在售显卡');
  });

  it('IndexCard 指数缺失时显示占位，且不渲染空图', () => {
    const html = renderToStaticMarkup(h(IndexCard, { index: null, series: [] }));
    expect(html).toContain('—');
    expect(html).toContain('指数趋势将在累积 2 天以上快照后显示');
  });

  it('MoversBoard 双列展示涨幅/跌幅 Top 5，涨红跌绿', () => {
    const html = renderToStaticMarkup(h(MoversBoard, { movers: view.movers, marketLabel: 'eBay' }));
    expect(html).toContain('24 小时涨跌榜');
    expect(html).toContain('涨幅 Top 5');
    expect(html).toContain('跌幅 Top 5');
    expect(html).toContain('text-up');
    expect(html).toContain('text-down');
    expect(html).toContain('Radeon RX 9070');
    expect(html).toContain('$620.00');
  });

  it('MoversBoard 某一侧无数据时显示空态文案而不是空白', () => {
    const html = renderToStaticMarkup(
      h(MoversBoard, { movers: { gainers: [], losers: [] }, marketLabel: '日亚' })
    );
    expect(html).toContain('今日无上涨型号');
    expect(html).toContain('今日无下跌型号');
  });
});

describe('SSR 冒烟：价格表与详情', () => {
  it('PartsTable 渲染型号、显存、中位价与在售条数', () => {
    const html = renderToStaticMarkup(
      h(PartsTable, { rows: view.devices, marketLabel: 'eBay', currency: 'USD', selectedId: 'rtx-5070', onSelect: () => {} })
    );
    expect(html).toContain('型号价格表');
    expect(html).toContain('GeForce RTX 5070');
    expect(html).toContain('12 GB');
    expect(html).toContain('$600.00');
    expect(html).toContain('+3.0%');
    expect(html).toContain('aria-current="true"');
  });

  it('PartsTable 在整列无报价时显示「该市场暂无报价」', () => {
    const amazon = buildMarketRows(RAW_ITEMS.map(normalizeItem), 'amazon_jp');
    const html = renderToStaticMarkup(
      h(PartsTable, { rows: [], marketLabel: '日亚', currency: 'JPY', selectedId: '', onSelect: () => {} })
    );
    expect(html).toContain('该市场暂无报价');
    // 有行但都无报价时，价格列显示占位符而不是 NaN
    const withRows = renderToStaticMarkup(
      h(PartsTable, { rows: amazon.filter((row) => row.type === 'device'), marketLabel: '日亚', onSelect: () => {} })
    );
    expect(withRows).not.toContain('NaN');
    expect(withRows).toContain('—');
  });

  it('DetailPanel 渲染选中型号的参数、区间与外链', () => {
    const row = view.devices.find((item) => item.id === 'rtx-5070');
    const series = selectItemSeries(HISTORY, { id: 'rtx-5070', market: 'ebay', days: 30 });
    const html = renderToStaticMarkup(
      h(DetailPanel, { row, marketLabel: 'eBay', series, days: 30, onDaysChange: () => {} })
    );
    expect(html).toContain('GeForce RTX 5070');
    expect(html).toContain('$600.00');
    expect(html).toContain('$560.00 – $650.00');
    expect(html).toContain('672 GB/s');
    expect(html).toContain('去 VRAMGlass 查看');
    expect(html).toContain('30 天');
    expect(html).toContain('90 天');
    expect(html).toContain('共 12 个快照点');
  });

  it('DetailPanel 无选中型号时给出引导空态', () => {
    const html = renderToStaticMarkup(
      h(DetailPanel, { row: null, marketLabel: 'eBay', series: { points: [] }, days: 30, onDaysChange: () => {} })
    );
    expect(html).toContain('未选择型号');
    expect(html).toContain('点击上方价格表任意一行');
  });

  it('DetailPanel 该市场无报价时明确提示，而不是显示 0 元', () => {
    const row = buildMarketRows(RAW_ITEMS.map(normalizeItem), 'amazon_jp').find((item) => item.id === 'rtx-5070');
    const html = renderToStaticMarkup(
      h(DetailPanel, { row, marketLabel: '日亚', series: { points: [] }, days: 30, onDaysChange: () => {} })
    );
    expect(html).toContain('该市场暂无报价');
    expect(html).not.toContain('¥0');
  });

  it('TrendChart 无历史数据时显示累积说明', () => {
    const html = renderToStaticMarkup(
      h(TrendChart, { series: { points: [] }, currency: 'USD', days: 30, onDaysChange: () => {} })
    );
    expect(html).toContain('暂无历史数据');
    expect(html).toContain('历史快照从首次抓取开始累积');
  });
});

describe('SSR 冒烟：内存专区', () => {
  it('渲染 DDR5 / DDR4 分组、规格与每 GB 单价', () => {
    const html = renderToStaticMarkup(
      h(MemorySection, {
        groups: view.memoryGroups,
        bubbles: view.memoryKits.filter((row) => row.hasQuote),
        currency: 'USD',
        marketLabel: 'eBay',
      })
    );
    expect(html).toContain('内存专区');
    expect(html).toContain('DDR5');
    expect(html).toContain('DDR4');
    expect(html).toContain('6000 MHz');
    expect(html).toContain('服务器 RDIMM');
    expect(html).toContain('每 GB');
    expect(html).toContain('容量 · 单价分布');
  });

  it('该市场无内存报价时显示空态', () => {
    const html = renderToStaticMarkup(
      h(MemorySection, { groups: { ddr5: [], ddr4: [], others: [] }, bubbles: [], currency: 'JPY', marketLabel: '日亚' })
    );
    expect(html).toContain('该市场暂无报价');
    expect(html).toContain('该市场暂无内存条报价');
  });
});

describe('交互：市场切换与表格筛选', () => {
  it('点击不同市场 Tab 会回调对应 id（App 据此重算全站价格）', () => {
    const onChange = vi.fn();
    render(h(MarketTabs, { markets: MARKETS, active: 'xianyu', onChange }));
    fireEvent.click(screen.getByRole('tab', { name: /eBay/ }));
    expect(onChange).toHaveBeenCalledWith('ebay');
    fireEvent.click(screen.getByRole('tab', { name: /日亚/ }));
    expect(onChange).toHaveBeenLastCalledWith('amazon_jp');
  });

  it('市场切换后同一型号价格取对应市场的值', () => {
    const ebayRow = buildMarketRows(RAW_ITEMS.map(normalizeItem), 'ebay').find((row) => row.id === 'rtx-5070');
    const xianyuRow = buildMarketRows(RAW_ITEMS.map(normalizeItem), 'xianyu').find((row) => row.id === 'rtx-5070');
    expect(ebayRow.price).toBe(600);
    expect(xianyuRow.price).toBe(3999);

    const { unmount } = render(
      h(PartsTable, { rows: [ebayRow], marketLabel: 'eBay', selectedId: '', onSelect: () => {} })
    );
    expect(screen.getByText('$600.00')).toBeTruthy();
    unmount();

    render(h(PartsTable, { rows: [xianyuRow], marketLabel: '闲鱼', selectedId: '', onSelect: () => {} }));
    expect(screen.getByText('¥3,999')).toBeTruthy();
    expect(screen.queryByText('$600.00')).toBeNull();
  });

  it('搜索框按型号名过滤', () => {
    render(h(PartsTable, { rows: view.devices, marketLabel: 'eBay', selectedId: '', onSelect: () => {} }));
    const input = screen.getByPlaceholderText(/搜索型号/);
    fireEvent.change(input, { target: { value: '5080' } });
    expect(screen.getByText('GeForce RTX 5080')).toBeTruthy();
    expect(screen.queryByText('GeForce RTX 5070')).toBeNull();

    fireEvent.change(input, { target: { value: 'zzz' } });
    expect(screen.getByText(/没有匹配的型号/)).toBeTruthy();
  });

  it('品牌筛选只保留对应品牌', () => {
    render(h(PartsTable, { rows: view.devices, marketLabel: 'eBay', selectedId: '', onSelect: () => {} }));
    fireEvent.click(screen.getByRole('button', { name: 'AMD' }));
    expect(screen.getByText('Radeon RX 9070')).toBeTruthy();
    expect(screen.queryByText('GeForce RTX 5070')).toBeNull();
  });

  it('点击行会回调型号 id（用于联动详情卡）', () => {
    const onSelect = vi.fn();
    render(h(PartsTable, { rows: view.devices, marketLabel: 'eBay', selectedId: '', onSelect }));
    const row = screen.getByText('Radeon RX 9070').closest('tr');
    fireEvent.click(row);
    expect(onSelect).toHaveBeenCalledWith('rx-9070');
  });

  it('涨跌榜点击也能选中型号', () => {
    const onSelect = vi.fn();
    render(h(MoversBoard, { movers: view.movers, marketLabel: 'eBay', onSelect }));
    const list = screen.getByText('涨幅 Top 5').closest('div').parentElement;
    fireEvent.click(within(list).getByText('Radeon RX 9070'));
    expect(onSelect).toHaveBeenCalledWith('rx-9070');
  });

  it('切换 30 / 90 天会回调窗口天数', () => {
    const onDaysChange = vi.fn();
    const row = view.devices.find((item) => item.id === 'rtx-5070');
    const series = selectItemSeries(HISTORY, { id: 'rtx-5070', market: 'ebay', days: 30 });
    render(
      h(DetailPanel, { row, marketLabel: 'eBay', series, days: 30, onDaysChange })
    );
    fireEvent.click(screen.getByRole('button', { name: '90 天' }));
    expect(onDaysChange).toHaveBeenCalledWith(90);
  });
});

describe('视图模型与组件口径一致', () => {
  it('同一份快照下，闲鱼视图的价格全部用 ¥ 呈现', () => {
    const html = renderToStaticMarkup(
      h(PartsTable, {
        rows: xianyuView.devices,
        marketLabel: '闲鱼',
        currency: 'CNY',
        selectedId: '',
        onSelect: () => {},
      })
    );
    expect(html).toContain('¥3,999');
    expect(html).toContain('¥9,500');
    expect(html).not.toContain('$600.00');
  });

  it('涨跌榜与表格使用同一份数据（不会一个红一个绿）', () => {
    const row = view.devices.find((item) => item.id === 'rtx-5070');
    expect(row.change24h).toBe(0.03);
    expect(view.movers.gainers.some((item) => item.id === 'rtx-5070')).toBe(true);
  });
});

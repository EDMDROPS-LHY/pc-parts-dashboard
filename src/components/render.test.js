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
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from '../App.jsx';
import { clearPriceCache } from '../api/prices.js';
import { clearComponentsCache } from '../api/components.js';
import ComponentsSection from './ComponentsSection.jsx';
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

/**
 * 全品类配件快照（第二数据源：PCPartPicker · 美国零售价 USD）。
 * 刻意保留一个 price 为 null 的商品（Intel Core i5-12400F），用来断言「无报价不参与排序」。
 */
const COMPONENTS_DOC = {
  generatedAt: '2025-01-10T06:00:00.000Z',
  source: { name: 'PCPartPicker', via: 'api.sh', url: 'https://pcpartpicker.com', region: 'us', currency: 'USD' },
  note: '美国零售价（最低价），非中国行情，不含运费税费',
  categories: [
    {
      key: 'cpu',
      name: 'CPU',
      group: 'core',
      sortHint: 'popular',
      specLabels: ['核心数', 'TDP'],
      total: 1441,
      count: 3,
      fetchedAt: '2025-01-10T05:00:00.000Z',
      items: [
        {
          id: 'cpu-9800x3d',
          name: 'AMD Ryzen 7 9800X3D',
          url: 'https://pcpartpicker.com/product/cpu-9800x3d/',
          price: 444,
          prevPrice: 450,
          change: -0.0133,
          rating: 4.9,
          ratingCount: 512,
          brand: 'AMD',
          specs: { 核心数: '8', TDP: '120 W' },
        },
        {
          id: 'cpu-14600k',
          name: 'Intel Core i5-14600K',
          url: '',
          price: 219,
          prevPrice: 209,
          change: 0.0478,
          rating: 4.7,
          ratingCount: 1200,
          brand: 'Intel',
          specs: { 核心数: '14', TDP: '125 W' },
        },
        {
          id: 'cpu-12400f',
          name: 'Intel Core i5-12400F',
          url: '',
          price: null,
          prevPrice: 109,
          change: null,
          rating: 4.6,
          ratingCount: 1500,
          brand: 'Intel',
          specs: { 核心数: '6' },
        },
      ],
    },
    {
      key: 'monitor',
      name: '显示器',
      group: 'core',
      sortHint: 'price-asc',
      specLabels: ['尺寸', '分辨率'],
      total: 820,
      count: 2,
      items: [
        {
          id: 'mon-a',
          name: 'LG 27GP850-B',
          url: 'https://pcpartpicker.com/product/mon-a/',
          price: 296,
          prevPrice: 309,
          change: -0.0421,
          rating: 4.6,
          ratingCount: 980,
          brand: 'LG',
          specs: { 尺寸: '27"', 分辨率: '2560 x 1440' },
        },
        {
          id: 'mon-b',
          name: 'AOC 24G2',
          url: '',
          price: 149,
          prevPrice: 159,
          change: -0.0629,
          rating: 4.6,
          ratingCount: 1100,
          brand: 'AOC',
          specs: { 尺寸: '24"', 分辨率: '1920 x 1080' },
        },
      ],
    },
    {
      key: 'keyboard',
      name: '键盘',
      group: 'peripheral',
      sortHint: 'rating',
      specLabels: ['类型', '连接方式'],
      total: 640,
      count: 1,
      items: [
        {
          id: 'kb-a',
          name: 'Keychron Q1 Pro',
          url: '',
          price: 199,
          prevPrice: 199,
          change: 0,
          rating: 4.7,
          ratingCount: 420,
          brand: 'Keychron',
          specs: { 类型: 'Mechanical', 连接方式: 'Wireless' },
        },
      ],
    },
  ],
};

describe('SSR 冒烟：Header / Footer / 提示条', () => {
  it('Header 渲染站名、副标题与更新时间（北京时间）', () => {
    const html = renderToStaticMarkup(
      h(Header, { updatedAt: '2025-01-10T06:00:00.000Z', refreshing: false, onRefresh: () => {} })
    );
    expect(html).toContain('Conlor的电脑装机行情');
    expect(html).toContain('显卡 / 内存');
    expect(html).toContain('2025-01-10 14:00');
    expect(html).toContain('重新加载行情');
    expect(html).toContain('不触发数据抓取');
  });

  it('Header 在无更新时间与示例数据时分别给出占位与标记', () => {
    const html = renderToStaticMarkup(
      h(Header, { updatedAt: null, refreshing: true, onRefresh: () => {}, isSample: true, stale: true })
    );
    expect(html).toContain('—');
    expect(html).toContain('示例数据');
    expect(html).toContain('部分报价延迟');
    expect(html).toContain('加载中…');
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

describe('同型号三市场比价', () => {
  it('并排显示原币、样本、时间和滞后标记，缺价市场不借用其他报价', () => {
    const model = { ...RAW_ITEMS[0], quotes: RAW_ITEMS[0].quotes.map((quote) => (
      quote.market === 'ebay' ? { ...quote, stale: true } : quote
    )) };
    const row = buildView({ ...DOC, items: [model] }, 'xianyu').devices[0];
    const { rerender } = render(h(DetailPanel, { row, marketLabel: '闲鱼' }));
    const comparison = screen.getByRole('region', { name: '同型号三市场比价' });
    const xianyu = within(comparison).getByRole('region', { name: '闲鱼报价' });
    const ebay = within(comparison).getByRole('region', { name: 'eBay报价' });
    const japan = within(comparison).getByRole('region', { name: '日亚报价' });
    expect(within(xianyu).getByText('¥3,999')).toBeTruthy();
    expect(within(xianyu).getByText('当前市场')).toBeTruthy();
    expect(within(ebay).getByText('$600.00')).toBeTruthy();
    expect(within(ebay).getByText('42')).toBeTruthy();
    expect(within(ebay).getByText('2025-01-10 13:00')).toBeTruthy();
    expect(within(ebay).getByText('报价滞后')).toBeTruthy();
    expect(within(japan).getByText('JPY')).toBeTruthy();
    expect(within(japan).getByText('暂无报价')).toBeTruthy();
    rerender(h(DetailPanel, { row: buildView({ ...DOC, items: [model] }, 'amazon_jp').devices[0], marketLabel: '日亚' }));
    expect(within(japan).getByText('当前市场')).toBeTruthy();
    expect(within(xianyu).getByText('¥3,999')).toBeTruthy();
  });
});

describe('整站行情加载', () => {
  it('报价不等待历史，配件按需加载，全站刷新失败时保留两路旧数据', async () => {
    let intersect;
    let releaseHistory;
    let refreshMode = false;
    const fail = () => ({ ok: false, status: 503 });
    const json = (value) => ({ ok: true, text: async () => JSON.stringify(value) });
    const fetchMock = vi.fn(async (url) => {
      if (url.endsWith('/prices.json')) return refreshMode ? fail() : json(DOC);
      if (url.endsWith('/components.json')) return refreshMode ? fail() : json(COMPONENTS_DOC);
      if (url.endsWith('/history.json')) return new Promise((resolve) => { releaseHistory = () => resolve(json(HISTORY)); });
      return fail();
    });
    clearPriceCache();
    clearComponentsCache();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback) { intersect = callback; }
      observe() {}
      disconnect() {}
    });
    try {
      const { unmount } = render(h(App));
      try {
        expect(await screen.findByRole('heading', { name: '型号价格表' })).toBeTruthy();
        const memoryName = 'DDR5 6000 32GB 套条';
        fireEvent.click(screen.getByRole('button', { name: `比价：${memoryName}` }));
        expect(screen.getByRole('heading', { name: memoryName })).toBeTruthy();
        expect(document.activeElement.id).toBe('part-detail');
        const comparison = screen.getByRole('region', { name: '同型号三市场比价' });
        expect(within(within(comparison).getByRole('region', { name: '日亚报价' })).getByText('¥16,800')).toBeTruthy();
        expect(screen.getByText('正在加载历史趋势…')).toBeTruthy();
        expect(fetchMock.mock.calls.some(([url]) => url.endsWith('/components.json'))).toBe(false);
        await act(async () => releaseHistory());
        act(() => intersect([{ isIntersecting: true }]));
        expect(await screen.findByRole('heading', { name: '全品类配件行情' })).toBeTruthy();
        const button = screen.getByRole('button', { name: '重新加载行情' });
        await waitFor(() => expect(button.disabled).toBe(false));
        refreshMode = true;
        fireEvent.click(button);
        expect(await screen.findByText(/显卡／内存行情重新加载失败/)).toBeTruthy();
        expect(await screen.findByText(/配件行情重新加载失败/)).toBeTruthy();
        expect(screen.getByText('GeForce RTX 5070', { selector: 'td span[title]' })).toBeTruthy();
        expect(screen.getAllByText('AMD Ryzen 7 9800X3D').length).toBeGreaterThan(0);
        expect(fetchMock.mock.calls.filter(([url]) => url.endsWith('/prices.json'))).toHaveLength(2);
        expect(fetchMock.mock.calls.filter(([url]) => url.endsWith('/components.json'))).toHaveLength(2);
        expect(fetchMock.mock.calls.some(([url]) => url.includes('/sample-'))).toBe(false);
      } finally {
        unmount();
      }
    } finally {
      vi.unstubAllGlobals();
      clearPriceCache();
      clearComponentsCache();
    }
  });
});

describe('SSR 冒烟：全品类配件行情（第二数据源 · USD）', () => {
  it('展示本站覆盖量，按实际匹配更新计数，并在无结果时保留来源目录入口', () => {
    const data = { ...COMPONENTS_DOC, categories: COMPONENTS_DOC.categories.map((category) => ({ ...category, total: 1431 })) };
    render(h(ComponentsSection, { data }));
    expect(screen.getByText(/搜索仅限当前分类的本站已收录型号/).textContent).toContain('来源目录 1,431 款');
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索配件型号或规格' }), { target: { value: 'unlisted-model' } });
    expect(screen.getByText(/当前匹配 0 款/)).toBeTruthy();
    expect(screen.getByText(/已收录配件中没有匹配结果/)).toBeTruthy();
    expect(screen.getByRole('link', { name: /查看来源目录/ }).getAttribute('href')).toBe('https://pcpartpicker.com/products/cpu/');
  });

  it('渲染标题、口径标注、分组 Tab 与表格行', () => {
    const html = renderToStaticMarkup(h(ComponentsSection, { data: COMPONENTS_DOC, status: 'ready' }));
    expect(html).toContain('全品类配件行情');
    expect(html).toContain('美国零售价 · USD');
    expect(html).toContain('PCPartPicker');
    // 分组小标题：核心配件 / 外设
    expect(html).toContain('核心配件');
    expect(html).toContain('外设');
    // 分类 Tab（显示器在第二个分类，键盘在外设组）
    expect(html).toContain('显示器');
    expect(html).toContain('键盘');
    // 表头来自快照 specLabels
    expect(html).toContain('核心数');
    expect(html).toContain('TDP');
    // 行内容：美元价格 + 涨跌 + 评分
    expect(html).toContain('AMD Ryzen 7 9800X3D');
    expect(html).toContain('$444.00');
    expect(html).toContain('-1.3%');
    expect(html).toContain('★');
    // 口径说明必须出现，避免被误读成国内价
    expect(html).toContain('非中国行情');
  });

  it('外链带 target="_blank" 与 rel="noopener noreferrer"', () => {
    const html = renderToStaticMarkup(h(ComponentsSection, { data: COMPONENTS_DOC, status: 'ready' }));
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it('无报价的商品显示占位符而不是 $0.00', () => {
    const html = renderToStaticMarkup(h(ComponentsSection, { data: COMPONENTS_DOC, status: 'ready' }));
    expect(html).toContain('Intel Core i5-12400F');
    expect(html).not.toContain('$0.00');
    expect(html).toContain('—');
  });

  it('分类无数据时显示「该分类暂无数据」，不留白板', () => {
    const emptyDoc = {
      ...COMPONENTS_DOC,
      categories: [{ key: 'cpu', name: 'CPU', group: 'core', specLabels: [], count: 0, total: 0, items: [] }],
    };
    const html = renderToStaticMarkup(h(ComponentsSection, { data: emptyDoc, status: 'ready' }));
    expect(html).toContain('该分类暂无数据');
  });

  it('完整空数据（两个文件都不可用）也给出空态而不是崩溃', () => {
    const html = renderToStaticMarkup(h(ComponentsSection, { data: null, status: 'ready' }));
    expect(html).toContain('该分类暂无数据');
  });

  it('示例数据时在板块内单独提示，不占用顶部大横幅', () => {
    const html = renderToStaticMarkup(
      h(ComponentsSection, { data: COMPONENTS_DOC, isSample: true, error: 'HTTP 404', status: 'ready' })
    );
    expect(html).toContain('配件示例数据');
    expect(html).toContain('HTTP 404');
    expect(html).toContain('APISH_KEY');
  });

  it('加载中渲染骨架（复用 Skeleton.jsx），失败时给出重试入口', () => {
    const loading = renderToStaticMarkup(h(ComponentsSection, { data: null, status: 'loading' }));
    expect(loading).toContain('animate-pulse');
    expect(loading).not.toContain('全品类配件行情');

    const failed = renderToStaticMarkup(
      h(ComponentsSection, { data: null, status: 'error', error: '配件快照结构异常', onRetry: () => {} })
    );
    expect(failed).toContain('配件数据加载失败');
    expect(failed).toContain('重试');
  });
});

describe('交互：全品类配件的分类 / 搜索 / 品牌 / 排序', () => {
  /** 桌面表格（手机卡片列表也在 DOM 里，断言时要限定范围，避免同名文本命中两次） */
  const table = () => screen.getByRole('table');
  const firstRowText = () => within(table()).getAllByRole('row')[1].textContent;

  it('切分类后只显示该分类的商品，品牌筛选自动回到「全部」', () => {
    render(h(ComponentsSection, { data: COMPONENTS_DOC, status: 'ready' }));
    expect(within(table()).getByText('AMD Ryzen 7 9800X3D')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: /显示器/ }));
    expect(within(table()).getByText('LG 27GP850-B')).toBeTruthy();
    expect(within(table()).queryByText('AMD Ryzen 7 9800X3D')).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: /键盘/ }));
    expect(within(table()).getByText('Keychron Q1 Pro')).toBeTruthy();
  });

  it('搜索按型号名过滤（忽略大小写），无结果时给出清空提示', () => {
    render(h(ComponentsSection, { data: COMPONENTS_DOC, status: 'ready' }));
    const input = screen.getByPlaceholderText(/搜索型号或规格/);

    fireEvent.change(input, { target: { value: '14600k' } });
    expect(within(table()).getByText('Intel Core i5-14600K')).toBeTruthy();
    expect(within(table()).queryByText('AMD Ryzen 7 9800X3D')).toBeNull();

    fireEvent.change(input, { target: { value: 'zzz' } });
    expect(screen.getByText(/已收录配件中没有匹配结果/)).toBeTruthy();
  });

  it('搜索能命中规格值（如 120 W）', () => {
    render(h(ComponentsSection, { data: COMPONENTS_DOC, status: 'ready' }));
    fireEvent.change(screen.getByPlaceholderText(/搜索型号或规格/), { target: { value: '120 w' } });
    expect(within(table()).getByText('AMD Ryzen 7 9800X3D')).toBeTruthy();
    expect(within(table()).queryByText('Intel Core i5-14600K')).toBeNull();
  });

  it('品牌下拉按当前分类动态生成，选中后只留该品牌', () => {
    render(h(ComponentsSection, { data: COMPONENTS_DOC, status: 'ready' }));
    const select = screen.getByRole('combobox');
    expect(Array.from(select.options).map((option) => option.value)).toEqual(['all', 'AMD', 'Intel']);

    fireEvent.change(select, { target: { value: 'Intel' } });
    expect(within(table()).getByText('Intel Core i5-14600K')).toBeTruthy();
    expect(within(table()).queryByText('AMD Ryzen 7 9800X3D')).toBeNull();
  });

  it('价格升序把最便宜的排最前，无报价的沉到最后', () => {
    render(h(ComponentsSection, { data: COMPONENTS_DOC, status: 'ready' }));
    fireEvent.click(screen.getByRole('button', { name: '价格↑' }));
    expect(firstRowText()).toContain('Intel Core i5-14600K');
    expect(screen.getByRole('button', { name: '价格↑' }).getAttribute('aria-pressed')).toBe('true');

    const rows = within(table()).getAllByRole('row').slice(1);
    expect(rows[rows.length - 1].textContent).toContain('Intel Core i5-12400F');
  });

  it('价格降序把最贵的排最前', () => {
    render(h(ComponentsSection, { data: COMPONENTS_DOC, status: 'ready' }));
    fireEvent.click(screen.getByRole('button', { name: '价格↓' }));
    expect(firstRowText()).toContain('AMD Ryzen 7 9800X3D');
  });

  it('热度排序按评价数降序（有报价的在前）', () => {
    render(h(ComponentsSection, { data: COMPONENTS_DOC, status: 'ready' }));
    fireEvent.click(screen.getByRole('button', { name: '热度' }));
    expect(firstRowText()).toContain('Intel Core i5-14600K');

    // 换成显示器分类：用户显式选过的排序会保留（不被 sortHint 覆盖），热度第一是 AOC（1100 > 980）
    fireEvent.click(screen.getByRole('tab', { name: /显示器/ }));
    expect(screen.getByRole('button', { name: '热度' }).getAttribute('aria-pressed')).toBe('true');
    expect(firstRowText()).toContain('AOC 24G2');
  });

  it('未手动选排序时，进入分类使用该分类的 sortHint（显示器 = 价格升）', () => {
    render(h(ComponentsSection, { data: COMPONENTS_DOC, status: 'ready' }));
    fireEvent.click(screen.getByRole('tab', { name: /显示器/ }));
    expect(screen.getByRole('button', { name: '价格↑' }).getAttribute('aria-pressed')).toBe('true');
    expect(firstRowText()).toContain('AOC 24G2');
  });

  it('切换排序不会改变其它分类的状态（板块自成一体）', () => {
    render(h(ComponentsSection, { data: COMPONENTS_DOC, status: 'ready' }));
    fireEvent.click(screen.getByRole('button', { name: '评分' }));
    fireEvent.click(screen.getByRole('tab', { name: /显示器/ }));
    expect(screen.getByRole('button', { name: '评分' }).getAttribute('aria-pressed')).toBe('true');
    expect(within(table()).getByText('LG 27GP850-B')).toBeTruthy();
  });
});

describe('涨跌列：历史基线口径的展示', () => {
  /**
   * 带 7 天基准的历史快照（真实形状）：
   * - 涨 2.96%（有箭头、红色）
   * - 持平 0.01%（四舍五入后 0.0%，必须灰、无箭头）
   * - 退化为上一轮快照（prevDate 为 null、changeBasisDays 为 0.5）
   */
  const BASIS_DOC = {
    ...COMPONENTS_DOC,
    generatedAt: '2026-12-07T06:08:19.789Z',
    changeBasis: { windowDays: 7, usedDate: '2026-12-03', usedDays: 4, method: 'history' },
    categories: [
      {
        key: 'cpu',
        name: 'CPU',
        group: 'core',
        sortHint: 'popular',
        specLabels: ['核心数'],
        total: 1441,
        count: 4,
        fetchedAt: '2026-12-07T06:08:19.789Z',
        items: [
          {
            id: 'cpu-9600x',
            name: 'AMD Ryzen 5 9600X',
            url: '',
            price: 174,
            prevPrice: 169,
            change: 0.0296,
            prevDate: '2026-12-03',
            changeBasisDays: 4,
            rating: 4.8,
            ratingCount: 300,
            brand: 'AMD',
            specs: { 核心数: '6' },
          },
          {
            id: 'cpu-265k',
            name: 'Intel Core Ultra 7 265K',
            url: '',
            price: 169.98,
            prevPrice: 169.97,
            change: 0.0001,
            prevDate: '2026-12-03',
            changeBasisDays: 4,
            rating: 4.6,
            ratingCount: 120,
            brand: 'Intel',
            specs: { 核心数: '20' },
          },
          {
            id: 'cpu-9800x3d',
            name: 'AMD Ryzen 7 9800X3D',
            url: '',
            price: 444,
            prevPrice: 450,
            change: -0.0133,
            prevDate: null,
            changeBasisDays: 0.5,
            rating: 4.9,
            ratingCount: 512,
            brand: 'AMD',
            specs: { 核心数: '8' },
          },
        ],
      },
    ],
  };

  const table = () => screen.getByRole('table');
  const rowOf = (name) => within(table()).getByText(name).closest('tr');

  it('表头「涨跌」的 title 用**实际**基准天数（4 天），文本仍是「涨跌」（窄屏不挤爆）', () => {
    render(h(ComponentsSection, { data: BASIS_DOC, status: 'ready' }));
    const header = within(table()).getByRole('columnheader', { name: '涨跌' });
    expect(header.textContent.trim()).toBe('涨跌');
    // 该 fixture 的 changeBasis 是 { windowDays: 7, usedDays: 4, usedDate: '2026-12-03' }
    expect(header.getAttribute('title')).toBe('对比 4 天前的最低报价（基准 2026-12-03）');
  });

  it('面板提示与行内 tooltip 说同一个天数（不会「表头说 7 天、每行说 4 天」）', () => {
    render(h(ComponentsSection, { data: BASIS_DOC, status: 'ready' }));
    // 芯片标签也是「美国零售价 · USD」，所以要限定到 panel-hint 那一行
    const hint = screen.getByText(/PCPartPicker，每 12 小时更新/);
    expect(hint.className).toContain('panel-hint');
    expect(hint.textContent).toContain('涨跌对比 4 天前（基准 2026-12-03）');
    expect(hint.textContent).not.toContain('涨跌对比 7 天前');
    // 行内 tooltip 的天数必须与提示行一致
    const cell = within(rowOf('AMD Ryzen 5 9600X')).getByText(/\+3\.0%/);
    expect(cell.getAttribute('title')).toContain('4 天前');
  });

  it('窄屏不断词：口径短语整串裹在 whitespace-nowrap 里（390px 不会把「7 天前」拆成「7 天 / 前」）', () => {
    render(h(ComponentsSection, { data: BASIS_DOC, status: 'ready' }));
    const hint = screen.getByText(/PCPartPicker，每 12 小时更新/);
    // 行内容器加 text-balance：折行时各行长短更均匀，不会把最后一小节挤成一个孤字
    expect(hint.className).toContain('text-balance');
    const nowrapTexts = Array.from(hint.querySelectorAll('span.whitespace-nowrap')).map((el) => el.textContent);
    // 整串短语落在同一个小节里 —— 中文任意两字之间都能断行，
    // 只有把短语锁进 nowrap 元素，浏览器才会「要么整串留下、要么整体换行」
    expect(nowrapTexts).toContain('· 涨跌对比 4 天前（基准 2026-12-03）');
    // 锁行元素的**首个字符必须是「·」而不是空格**：分隔符前的空格留在外面当断点，
    // 否则「更新」后面无处可断，浏览器会把「更新」拆成「更 / 新」（390px 实测踩过这个坑）
    expect(nowrapTexts.every((text) => !text.startsWith(' '))).toBe(true);
    // 分隔符仍在（空格 + span 一起构成），提示行整体文案与改动前逐字一致
    expect(hint.textContent).toContain(' · 涨跌对比 4 天前（基准 2026-12-03）');
    // 分类计数小节同样锁行，避免行尾吊着一个孤零零的「 · 」
    expect(nowrapTexts.some((text) => /^· \S.* \d+\/\d+ 款有报价$/.test(text))).toBe(true);
  });

  it('历史已满 7 天时两边都简化为「7 天前」，不挂日期', () => {
    const fullWeek = {
      ...BASIS_DOC,
      changeBasis: { windowDays: 7, usedDate: '2026-11-30', usedDays: 7, method: 'history' },
    };
    render(h(ComponentsSection, { data: fullWeek, status: 'ready' }));
    const hint = screen.getByText(/PCPartPicker，每 12 小时更新/);
    expect(hint.textContent).toContain('涨跌对比 7 天前');
    expect(hint.textContent).not.toContain('基准');
    const header = within(table()).getByRole('columnheader', { name: '涨跌' });
    expect(header.getAttribute('title')).toBe('对比 7 天前的最低报价');
  });

  it('单行 tooltip 写「4 天前 $169.00（2026-12-03）」，不再是含糊的「上次」', () => {
    render(h(ComponentsSection, { data: BASIS_DOC, status: 'ready' }));
    const cell = within(rowOf('AMD Ryzen 5 9600X')).getByText(/\+3\.0%/);
    expect(cell.getAttribute('title')).toBe('4 天前 $169.00（2026-12-03）');
    expect(cell.textContent).toContain('▲');
  });

  it('退化为上一轮快照的行写「上一轮 $450.00」，不编造日期', () => {
    render(h(ComponentsSection, { data: BASIS_DOC, status: 'ready' }));
    const cell = within(rowOf('AMD Ryzen 7 9800X3D')).getByText(/-1\.3%/);
    expect(cell.getAttribute('title')).toBe('上一轮 $450.00');
    expect(cell.textContent).toContain('▼');
  });

  it('四舍五入后为 0 的行显示 0.0%、灰色、不画箭头（不出现 -0.0%）', () => {
    render(h(ComponentsSection, { data: BASIS_DOC, status: 'ready' }));
    const row = rowOf('Intel Core Ultra 7 265K');
    const cell = within(row).getByText('0.0%');
    expect(cell.className).toContain('text-slate-400');
    expect(cell.textContent.trim()).toBe('0.0%');
    expect(row.textContent).not.toContain('▼');
    expect(row.textContent).not.toContain('▲');
    expect(renderToStaticMarkup(h(ComponentsSection, { data: BASIS_DOC, status: 'ready' }))).not.toContain('-0.0%');
  });

  it('历史不足时提示写「涨跌暂对比上一轮」，表头不谎称 7 天', () => {
    const fallbackDoc = {
      ...BASIS_DOC,
      changeBasis: { windowDays: 7, usedDate: null, usedDays: 0.5, method: 'previous-snapshot' },
    };
    const html = renderToStaticMarkup(h(ComponentsSection, { data: fallbackDoc, status: 'ready' }));
    expect(html).toContain('涨跌暂对比上一轮');
    expect(html).not.toContain('涨跌对比 7 天前');
    expect(html).not.toContain('对比 7 天前的最低报价');
  });

  it('手机卡片使用同一套涨跌逻辑（不会一个 0.0% 一个 -0.0%）', () => {
    const html = renderToStaticMarkup(h(ComponentsSection, { data: BASIS_DOC, status: 'ready' }));
    // 桌面表格 + 手机卡片各一份，同一个数值必须得到同样的文案
    expect(html.match(/0\.0%/g)).toHaveLength(2);
    expect(html.match(/4 天前 \$169\.00（2026-12-03）/g)).toHaveLength(2);
  });
});

describe('异常波动标记：⚠ + 琥珀色 + 写清基准', () => {
  /**
   * 一条 +197.6%（基准看着像残次价） + 一条正常 -1.3%。
   * 数值原样展示，只靠标记提示「这个基准可能有问题」。
   */
  const SUSPECT_DOC = {
    ...COMPONENTS_DOC,
    changeBasis: { windowDays: 7, usedDate: '2026-12-03', usedDays: 4, method: 'history' },
    categories: [
      {
        key: 'monitor',
        name: '显示器',
        group: 'peripheral',
        sortHint: 'price-asc',
        specLabels: ['尺寸'],
        total: 820,
        count: 2,
        items: [
          {
            id: 'mon-bfg2ft',
            name: 'Asus ROG Swift OLED PG27UCDM',
            url: '',
            price: 2699,
            prevPrice: 906.99,
            change: 1.9758,
            prevDate: '2026-12-03',
            changeBasisDays: 4,
            suspect: true,
            rating: 4.7,
            ratingCount: 41,
            brand: 'ASUS',
            specs: { 尺寸: '27"' },
          },
          {
            id: 'mon-quiet',
            name: 'LG 27GP850-B',
            url: '',
            price: 296,
            prevPrice: 300,
            change: -0.0133,
            prevDate: '2026-12-03',
            changeBasisDays: 4,
            suspect: false,
            rating: 4.6,
            ratingCount: 980,
            brand: 'LG',
            specs: { 尺寸: '27"' },
          },
        ],
      },
    ],
  };

  const table = () => screen.getByRole('table');
  const rowOf = (name) => within(table()).getByText(name).closest('tr');

  it('异常行渲染 ⚠ + 琥珀色，数值与百分比原样保留', () => {
    render(h(ComponentsSection, { data: SUSPECT_DOC, status: 'ready' }));
    const cell = within(rowOf('Asus ROG Swift OLED PG27UCDM')).getByText(/\+197\.6%/);
    expect(cell.className).toContain('text-amber-300');
    expect(cell.className).not.toContain('text-up');
    expect(cell.textContent).toContain('⚠');
    expect(cell.textContent).toContain('▲');
  });

  it('异常行 tooltip 写清「基准价可能异常」+ 基准日期 + 阈值', () => {
    render(h(ComponentsSection, { data: SUSPECT_DOC, status: 'ready' }));
    const cell = within(rowOf('Asus ROG Swift OLED PG27UCDM')).getByText(/\+197\.6%/);
    expect(cell.getAttribute('title')).toBe(
      '基准价可能异常：4 天前 $906.99（2026-12-03），单次波动超过 50%'
    );
  });

  it('异常行的整格有读屏文案（不是让读屏用户去读 ⚠ 符号）', () => {
    render(h(ComponentsSection, { data: SUSPECT_DOC, status: 'ready' }));
    // 列序：型号 / 尺寸 / 价格 / 涨跌 / 评分 / 外链 —— 直接按 aria-label 找更稳
    const cell = rowOf('Asus ROG Swift OLED PG27UCDM').querySelector('td[aria-label]');
    expect(cell.getAttribute('aria-label')).toContain('基准价可能异常');
    expect(cell.getAttribute('aria-label')).toContain('2026-12-03');
  });

  it('非异常行不得出现 ⚠，仍是红绿语义', () => {
    render(h(ComponentsSection, { data: SUSPECT_DOC, status: 'ready' }));
    const row = rowOf('LG 27GP850-B');
    expect(row.textContent).not.toContain('⚠');
    const cell = within(row).getByText(/-1\.3%/);
    expect(cell.className).toContain('text-down');
  });

  it('手机卡片与表格都标（不会「表格标了、卡片没标」）', () => {
    const html = renderToStaticMarkup(h(ComponentsSection, { data: SUSPECT_DOC, status: 'ready' }));
    expect(html.match(/⚠/g)).toHaveLength(2);
    // 琥珀色只在异常行出现（表格 1 + 卡片 1），不会外溢到正常行
    expect(html.match(/text-amber-300/g)).toHaveLength(2);
  });

  it('退化到上一轮快照的异常行 tooltip 不编造日期', () => {
    const fallback = {
      ...SUSPECT_DOC,
      categories: [
        {
          ...SUSPECT_DOC.categories[0],
          items: [
            {
              ...SUSPECT_DOC.categories[0].items[0],
              prevDate: null,
              changeBasisDays: 0.5,
            },
          ],
        },
      ],
    };
    render(h(ComponentsSection, { data: fallback, status: 'ready' }));
    const cell = within(rowOf('Asus ROG Swift OLED PG27UCDM')).getByText(/\+197\.6%/);
    expect(cell.getAttribute('title')).toBe('基准价可能异常：上一轮 $906.99，单次波动超过 50%');
  });

  it('老快照没有 suspect 字段时按正常行渲染（不误标）', () => {
    const legacy = {
      ...SUSPECT_DOC,
      categories: [
        {
          ...SUSPECT_DOC.categories[0],
          items: [{ ...SUSPECT_DOC.categories[0].items[0], suspect: undefined }],
        },
      ],
    };
    const html = renderToStaticMarkup(h(ComponentsSection, { data: legacy, status: 'ready' }));
    expect(html).not.toContain('⚠');
    expect(html).not.toContain('text-amber-300');
  });
});

describe('沿用上一次快照的分类：无基准时显示「—」，不伪装成首次快照', () => {
  const CARRIED_DOC = {
    ...COMPONENTS_DOC,
    changeBasis: { windowDays: 7, usedDate: '2026-12-01', usedDays: 3, method: 'history' },
    categories: [
      {
        key: 'case',
        name: '机箱',
        group: 'core',
        sortHint: 'popular',
        specLabels: [],
        total: 6912,
        count: 1,
        carriedOver: true,
        fetchedAt: '2026-12-04T07:10:00.000Z',
        items: [
          {
            id: 'case-x',
            name: 'NZXT H5 Flow',
            url: '',
            price: 79,
            prevPrice: null,
            change: null,
            prevDate: null,
            changeBasisDays: null,
            suspect: false,
            rating: 4.6,
            ratingCount: 120,
            brand: 'NZXT',
            specs: {},
          },
        ],
      },
    ],
  };

  it('tooltip 写「本轮该分类未更新」，不写「首次快照」', () => {
    render(h(ComponentsSection, { data: CARRIED_DOC, status: 'ready' }));
    const row = within(screen.getByRole('table')).getByText('NZXT H5 Flow').closest('tr');
    // 列序：型号 / 价格 / 涨跌 / 评分 / 外链（该分类没有规格列），涨跌是第 3 个 td
    const cell = row.querySelectorAll('td')[2].querySelector('span[title]');
    expect(cell.textContent.trim()).toBe('—');
    expect(cell.getAttribute('title')).toBe('本轮该分类未更新，且取不到 7 天前的基准价');
    expect(cell.getAttribute('title')).not.toContain('首次快照');
  });

  it('非沿用分类仍用「首次快照，暂无对比基准」', () => {
    const fresh = {
      ...CARRIED_DOC,
      categories: [{ ...CARRIED_DOC.categories[0], carriedOver: false }],
    };
    const html = renderToStaticMarkup(h(ComponentsSection, { data: fresh, status: 'ready' }));
    expect(html).toContain('首次快照，暂无对比基准');
    expect(html).not.toContain('本轮该分类未更新');
  });
});

describe('人民币折算次行（美元主价 + ≈¥ 参考值）', () => {
  /**
   * 带汇率的快照：
   * - 一条 $2,699（折算 ≈¥18,002，按提示行口径手算 2699 × 6.67 = 18002.33）+16.2% 涨价；
   * - 一条 price 为 null（页面显示「—」，绝不能再补一个「≈¥—」）。
   */
  const FX_DOC = {
    ...COMPONENTS_DOC,
    changeBasis: { windowDays: 7, usedDate: '2026-12-03', usedDays: 4, method: 'history' },
    fx: { from: 'USD', to: 'CNY', rate: 6.674023, asOf: '2026-12-07', source: 'er-api', stale: false },
    categories: [
      {
        key: 'monitor',
        name: '显示器',
        group: 'core',
        sortHint: 'price-desc',
        specLabels: ['尺寸'],
        total: 820,
        count: 2,
        fetchedAt: '2026-12-07T06:08:19.789Z',
        items: [
          {
            id: 'mon-2699',
            name: 'Asus ROG Swift OLED PG27UCDM',
            url: '',
            price: 2699,
            prevPrice: 2323.5,
            change: 0.1616,
            prevDate: '2026-12-03',
            changeBasisDays: 4,
            rating: 4.7,
            ratingCount: 41,
            brand: 'ASUS',
            specs: { 尺寸: '27"' },
          },
          {
            id: 'mon-null',
            name: 'AOC 24G2',
            url: '',
            price: null,
            prevPrice: 159,
            change: null,
            rating: 4.6,
            ratingCount: 1100,
            brand: 'AOC',
            specs: { 尺寸: '24"' },
          },
        ],
      },
    ],
  };

  const table = () => screen.getByRole('table');
  const tableRow = (name) => within(table()).getByText(name).closest('tr');
  const cardRow = (name) => screen.getAllByText(name).map((el) => el.closest('li')).find(Boolean);

  it('桌面表格：美元主价 + ≈¥ 次行，数字与手算一致', () => {
    render(h(ComponentsSection, { data: FX_DOC, status: 'ready' }));
    const row = tableRow('Asus ROG Swift OLED PG27UCDM');
    expect(within(row).getByText('$2,699.00')).toBeTruthy();
    const cny = within(row).getByText('≈¥18,002');
    expect(cny.className).toContain('text-[10px]');
    expect(cny.className).toContain('whitespace-nowrap');
    // 读屏念两遍价格是噪音：主价已经念过了
    expect(cny.getAttribute('aria-hidden')).toBe('true');
  });

  it('手机卡片：同一套 formatCny（两条渲染路径各命中一次）', () => {
    render(h(ComponentsSection, { data: FX_DOC, status: 'ready' }));
    const card = cardRow('Asus ROG Swift OLED PG27UCDM');
    expect(card).toBeTruthy();
    expect(within(card).getByText('$2,699.00')).toBeTruthy();
    expect(within(card).getByText('≈¥18,002')).toBeTruthy();
    // 桌面 + 手机两条路径都渲染了折算值，且数字完全一致
    expect(screen.getAllByText('≈¥18,002')).toHaveLength(2);
  });

  it('无报价的行不出现「≈¥—」（没有报价 ≠ 折算失败）', () => {
    render(h(ComponentsSection, { data: FX_DOC, status: 'ready' }));
    const row = tableRow('AOC 24G2');
    expect(row.textContent).toContain('—');
    expect(row.textContent).not.toContain('≈¥—');
    const html = renderToStaticMarkup(h(ComponentsSection, { data: FX_DOC, status: 'ready' }));
    expect(html).not.toContain('≈¥—');
  });

  it('负价的行不渲染折算次行（不能挂一条孤零零的「—」）', () => {
    // 负价是脏数据：主价 `-$3.00` 本身已是可疑信号，
    // 折算行若渲染出 formatCny 对负值返回的「—」，价格列下方就多一条既不是数字也不像占位的横杠
    const negativeDoc = {
      ...FX_DOC,
      categories: [
        {
          ...FX_DOC.categories[0],
          items: [
            {
              id: 'neg-price',
              name: 'Broken Price Sample',
              url: '',
              price: -3,
              prevPrice: null,
              change: null,
              rating: null,
              ratingCount: null,
              brand: 'ASUS',
              specs: { 尺寸: '27"' },
            },
          ],
        },
      ],
    };
    render(h(ComponentsSection, { data: negativeDoc, status: 'ready' }));

    // 桌面表格：价格格只有主价，没有折算 span，文本里也没有「—」
    const row = tableRow('Broken Price Sample');
    const priceCell = row.querySelector('td.cell-num');
    expect(priceCell.textContent).toBe('-$3.00');
    expect(priceCell.querySelector('span[aria-hidden="true"]')).toBeNull();

    // 手机卡片：右栏只有「主价 + 涨跌占位」两个块，没有折算 span
    const card = cardRow('Broken Price Sample');
    const cardPriceBlock = card.querySelector('div.shrink-0');
    expect(cardPriceBlock.querySelector('span[aria-hidden="true"]')).toBeNull();
    expect(cardPriceBlock.textContent).toContain('-$3.00');

    // 整页也不该出现折算占位符
    const html = renderToStaticMarkup(h(ComponentsSection, { data: negativeDoc, status: 'ready' }));
    expect(html).not.toContain('≈¥—');
    expect(html).not.toContain('≈¥');
  });

  it('fx 为 null 时页面没有 ≈¥、也没有折算口径短语，价格照常显示', () => {
    const html = renderToStaticMarkup(h(ComponentsSection, { data: COMPONENTS_DOC, status: 'ready' }));
    expect(html).not.toContain('≈¥');
    // 正文（textContent，不含 title 属性）里不该出现任何折算措辞：
    // chip 的 title 永远写着「人民币为折算参考值」，那是口径声明，不是折算值
    const { container } = render(h(ComponentsSection, { data: COMPONENTS_DOC, status: 'ready' }));
    expect(container.textContent).not.toContain('≈¥');
    expect(container.textContent).not.toContain('折算');
    expect(container.textContent).toContain('$444.00');
    expect(container.textContent).toContain('美国零售价 · USD');
  });

  it('面板提示带上折算口径短语（当天汇率挂日期）', () => {
    render(h(ComponentsSection, { data: FX_DOC, status: 'ready' }));
    const hint = screen.getByText(/PCPartPicker，每 12 小时更新/);
    expect(hint.textContent).toContain('折算按 1 USD = 6.67 CNY（2026-12-07）');
    // 折算短语整串锁行：汇率、币种、日期不许被折行拆开
    const nowrapTexts = Array.from(hint.querySelectorAll('span.whitespace-nowrap')).map((el) => el.textContent);
    expect(nowrapTexts).toContain('· 折算按 1 USD = 6.67 CNY（2026-12-07）');
    // 前导空格必须留在 nowrap 元素外面当断点（否则 390px 会把「更新」拆成「更 / 新」）
    expect(nowrapTexts.every((text) => !text.startsWith(' '))).toBe(true);
    expect(hint.textContent).toContain(' · 折算按 1 USD');
  });

  it('stale 汇率写「上一轮汇率」，不挂旧日期假装当日', () => {
    const staleDoc = {
      ...FX_DOC,
      fx: { ...FX_DOC.fx, source: 'previous-snapshot', stale: true },
    };
    render(h(ComponentsSection, { data: staleDoc, status: 'ready' }));
    const hint = screen.getByText(/PCPartPicker，每 12 小时更新/);
    expect(hint.textContent).toContain('折算按 1 USD = 6.67 CNY（上一轮汇率）');
    expect(hint.textContent).not.toContain('2026-12-07');
    // 折算值本身照常显示 —— 过期汇率仍然是同一个量级
    expect(within(table()).getByText('≈¥18,002')).toBeTruthy();
  });

  it('兜底汇率写「≈ … （兜底值）」，措辞比任何正常来源都保守', () => {
    const fallbackDoc = {
      ...FX_DOC,
      fx: { rate: 6.67, asOf: '2026-12-08', source: 'fallback', stale: true },
    };
    render(h(ComponentsSection, { data: fallbackDoc, status: 'ready' }));
    const hint = screen.getByText(/PCPartPicker，每 12 小时更新/);
    expect(hint.textContent).toContain('折算按 1 USD ≈ 6.67 CNY（兜底值）');
  });

  it('百万以上的脏价格用「万」压宽度（≈¥222.2万 而不是 ≈¥2,221,951）', () => {
    // 真实快照里最贵的一条 SSD（整箱料号价）：333126.06 × 6.67 = 2221950.82
    const dirtyDoc = {
      ...FX_DOC,
      categories: [
        {
          ...FX_DOC.categories[0],
          items: [
            {
              id: 'ssd-dirty',
              name: 'Mushkin Source HC',
              url: '',
              price: 333126.06,
              prevPrice: 71639.99,
              change: 3.6501,
              rating: 4.5,
              ratingCount: 8,
              brand: 'Mushkin',
              specs: { 尺寸: '2.5"' },
            },
          ],
        },
      ],
    };
    render(h(ComponentsSection, { data: dirtyDoc, status: 'ready' }));
    // 桌面表格 + 手机卡片各一处，且都不出现长千分位串
    expect(screen.getAllByText('≈¥222.2万')).toHaveLength(2);
    expect(screen.queryByText('≈¥2,221,951')).toBeNull();
    expect(screen.queryByText('≈¥2,223,291')).toBeNull();
    const row = tableRow('Mushkin Source HC');
    expect(row.textContent).toContain('$333,126.06');
    // 涨跌仍然原样（+365.0%），没有被汇率乘过
    expect(within(row).getByText(/\+365\.0%/)).toBeTruthy();
  });

  it('涨跌百分比不参与任何换算（change 是比率，与币种无关）', () => {
    render(h(ComponentsSection, { data: FX_DOC, status: 'ready' }));
    const row = tableRow('Asus ROG Swift OLED PG27UCDM');
    const changeCell = within(row).getByText(/\+16\.2%/);
    expect(changeCell.textContent).not.toContain('≈');
    expect(changeCell.textContent).not.toContain('¥');
    // 加汇率前后涨跌文案逐字一致
    const withFx = renderToStaticMarkup(h(ComponentsSection, { data: FX_DOC, status: 'ready' }));
    const withoutFx = renderToStaticMarkup(h(ComponentsSection, { data: { ...FX_DOC, fx: undefined }, status: 'ready' }));
    expect(withFx).toContain('+16.2%');
    expect(withoutFx).toContain('+16.2%');
  });

  it('芯片可见文字不变（窄屏挤不下），title 说清「折算参考值 ≠ 国内成交价」', () => {
    render(h(ComponentsSection, { data: FX_DOC, status: 'ready' }));
    const chip = screen.getByText('美国零售价 · USD', { selector: '.chip' });
    expect(chip.textContent).toBe('美国零售价 · USD');
    expect(chip.getAttribute('title')).toBe(
      '价格为 PCPartPicker 美国零售最低价；人民币为按当日汇率折算的参考值，非国内成交价'
    );
    // 不能出现「国内价 / 京东价 / 淘宝价」这类让人误以为是国内成交价的字眼
    const html = renderToStaticMarkup(h(ComponentsSection, { data: FX_DOC, status: 'ready' }));
    expect(html).not.toContain('京东价');
    expect(html).not.toContain('淘宝价');
    expect(html).not.toContain('国内行情');
  });
});

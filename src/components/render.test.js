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
    expect(html).toContain('刷新');
  });

  it('Header 在无更新时间与示例数据时分别给出占位与标记', () => {
    const html = renderToStaticMarkup(
      h(Header, { updatedAt: null, refreshing: true, onRefresh: () => {}, isSample: true, stale: true })
    );
    expect(html).toContain('—');
    expect(html).toContain('示例数据');
    expect(html).toContain('部分报价延迟');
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

describe('SSR 冒烟：全品类配件行情（第二数据源 · USD）', () => {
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
    expect(screen.getByText(/没有匹配的配件/)).toBeTruthy();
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

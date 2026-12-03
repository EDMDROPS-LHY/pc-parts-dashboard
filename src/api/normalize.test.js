import { describe, expect, it } from 'vitest';
import {
  BRANDS,
  DEFAULT_MARKET,
  MARKETS,
  buildMarketRows,
  buildMemoryBubbles,
  buildMovers,
  buildView,
  detectBrand,
  filterByBrand,
  getMarketMeta,
  groupMemory,
  groupQuotes,
  hasAnyQuote,
  isKnownMarket,
  isUsableQuote,
  normalizeDoc,
  normalizeItem,
  perGbPrice,
  pickDevices,
  pickMemoryKits,
  searchRows,
  sortRows,
} from './normalize.js';

/**
 * 归一化层单元测试（src/api/normalize.js）。
 * 这里断言的是「页面模型的形状与取值」—— 组件拿到的就是这个对象，
 * 所以字段缺失、多市场串味、status 过滤这些坑必须在这一层被测住。
 */

/** 一份贴近真实接口形状的快照（quotes 是数组，字段是 snake_case） */
const RAW_DOC = {
  generatedAt: '2025-01-10T06:00:00.000Z',
  source: { name: 'VRAMGlass', url: 'https://vramglass.com' },
  index: { value: 116.6, base: 100, devices: 42, change_24h: 0.031, change_7d: -0.012, change_30d: 0.085 },
  markets: [
    { id: 'xianyu', label: '闲鱼', currency: 'CNY' },
    { id: 'ebay', label: 'eBay', currency: 'USD' },
    { id: 'amazon_jp', label: '日亚', currency: 'JPY' },
  ],
  items: [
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
          median_usd: 600,
          per_gb_usd: 50,
          sample_count: 42,
          change_24h: 0.03,
          published_at: '2025-01-10T05:00:00.000Z',
          stale: false,
          buy_url: 'https://www.ebay.com/itm/1',
        },
        {
          market: 'xianyu',
          status: 'ok',
          currency: 'CNY',
          median: 3999,
          q1: 3700,
          q3: 4300,
          sample_count: 18,
          change_24h: -0.02,
          published_at: '2025-01-10T04:00:00.000Z',
        },
        { market: 'amazon_jp', status: 'no_quote', currency: null, median: null },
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
      id: 'arc-pro-b70',
      name: 'Arc Pro B70',
      type: 'device',
      memory_gb: 24,
      quotes: [
        { market: 'ebay', status: 'ok', currency: 'USD', median: 620, change_24h: -0.04, sample_count: 5 },
        { market: 'xianyu', status: 'not_collected', currency: null, median: null },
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
      ],
    },
    {
      id: 'ddr4-3200-16gb',
      name: 'DDR4 3200 16GB 套条',
      type: 'memory_kit',
      memory_gb: 16,
      memory_type: 'DDR4',
      speed_mhz: 3200,
      form_factor: 'desktop',
      quotes: [
        { market: 'ebay', status: 'ok', currency: 'USD', median: 35, change_24h: -0.02, sample_count: 6 },
        { market: 'xianyu', status: 'ok', currency: 'CNY', median: 210, change_24h: 0.005, sample_count: 4 },
      ],
    },
  ],
};

describe('市场元信息', () => {
  it('三个市场齐全且顺序固定', () => {
    expect(MARKETS.map((market) => market.id)).toEqual(['xianyu', 'ebay', 'amazon_jp']);
    expect(MARKETS.map((market) => market.currency)).toEqual(['CNY', 'USD', 'JPY']);
    expect(DEFAULT_MARKET).toBe('xianyu');
  });

  it('按 id 取元信息，未知 id 不抛错', () => {
    expect(getMarketMeta('ebay').label).toBe('eBay');
    expect(getMarketMeta('nope').label).toBe('未知市场');
    expect(isKnownMarket('amazon_jp')).toBe(true);
    expect(isKnownMarket('taobao')).toBe(false);
  });
});

describe('品牌推断（接口不给 brand 字段）', () => {
  it('根据型号名识别三大品牌', () => {
    expect(detectBrand('GeForce RTX 5070')).toBe('NVIDIA');
    expect(detectBrand('GeForce GTX 1080')).toBe('NVIDIA');
    expect(detectBrand('Radeon RX 9070 XT')).toBe('AMD');
    expect(detectBrand('Intel Arc Pro B60')).toBe('Intel');
    expect(detectBrand('Arc B580')).toBe('Intel');
    expect(detectBrand('')).toBe('其他');
    expect(detectBrand(null)).toBe('其他');
  });

  it('RX 不会被误判成 RTX', () => {
    expect(detectBrand('RX 7900 XTX')).toBe('AMD');
    expect(BRANDS).toEqual(['NVIDIA', 'AMD', 'Intel']);
  });
});

describe('报价分组与可用性判定', () => {
  it('数组形式的 quotes 按市场分组并转成数字', () => {
    const quotes = groupQuotes(RAW_DOC.items[0].quotes);
    expect(Object.keys(quotes).sort()).toEqual(['amazon_jp', 'ebay', 'xianyu']);
    expect(quotes.ebay.median).toBe(600);
    expect(quotes.xianyu.change24h).toBe(-0.02);
    expect(quotes.ebay.sampleCount).toBe(42);
  });

  it('兼容对象形式的 quotes（静态 JSON 形状）', () => {
    const quotes = groupQuotes({ ebay: { status: 'ok', median: 100 }, xianyu: { status: 'ok', median: 800 } });
    expect(quotes.ebay.median).toBe(100);
    expect(quotes.xianyu.median).toBe(800);
  });

  it('脏数据（null / 空数组 / 非对象）不抛异常', () => {
    expect(groupQuotes(null)).toEqual({});
    expect(groupQuotes([])).toEqual({});
    expect(groupQuotes([null, 1, 'x'])).toEqual({});
  });

  it('只有 status=ok 且有中位价才算可用报价', () => {
    expect(isUsableQuote({ status: 'ok', median: 100 })).toBe(true);
    expect(isUsableQuote({ status: 'no_quote', median: null })).toBe(false);
    expect(isUsableQuote({ status: 'not_collected', median: 100 })).toBe(false);
    expect(isUsableQuote({ status: 'market_disabled', median: 100 })).toBe(false);
    expect(isUsableQuote({ status: 'ok', median: null })).toBe(false);
    expect(isUsableQuote(null)).toBe(false);
  });

  it('每 GB 单价：容量缺失或为 0 时返回 null，不编造数字', () => {
    expect(perGbPrice(600, 12)).toBe(50);
    expect(perGbPrice(3999, 12)).toBe(333.25);
    expect(perGbPrice(600, 0)).toBeNull();
    expect(perGbPrice(600, null)).toBeNull();
    expect(perGbPrice(null, 12)).toBeNull();
  });
});

describe('normalizeItem 字段兜底', () => {
  it('snake_case 字段被正确读取', () => {
    const item = normalizeItem(RAW_DOC.items[0]);
    expect(item.memoryGb).toBe(12);
    expect(item.memoryType).toBe('GDDR7');
    expect(item.bandwidthGbs).toBe(672);
    expect(item.pageUrl).toBe('https://vramglass.com/hardware/rtx-5070');
    expect(item.brand).toBe('NVIDIA');
    expect(item.availableMarkets).toEqual(['xianyu', 'ebay']);
  });

  it('内存条类型与形态保留', () => {
    const item = normalizeItem(RAW_DOC.items[4]);
    expect(item.type).toBe('memory_kit');
    expect(item.memoryType).toBe('DDR5');
    expect(item.speedMhz).toBe(6000);
    expect(item.formFactor).toBe('desktop');
  });

  it('字段全缺时降级为安全默认值（id 兜底为名称）', () => {
    const item = normalizeItem({ id: 'unknown-1' });
    expect(item.name).toBe('unknown-1');
    expect(item.type).toBe('device');
    expect(item.memoryGb).toBeNull();
    expect(item.bandwidthGbs).toBeNull();
    expect(item.pageUrl).toBe('');
    expect(item.availableMarkets).toEqual([]);
  });
});

describe('buildMarketRows：按市场取值，绝不串味', () => {
  const items = RAW_DOC.items.map(normalizeItem);

  it('同一型号切换市场后价格与货币都跟着变', () => {
    const ebay = buildMarketRows(items, 'ebay').find((row) => row.id === 'rtx-5070');
    const xianyu = buildMarketRows(items, 'xianyu').find((row) => row.id === 'rtx-5070');

    expect(ebay.price).toBe(600);
    expect(ebay.currency).toBe('USD');
    expect(ebay.change24h).toBe(0.03);
    expect(ebay.perGb).toBe(50);

    expect(xianyu.price).toBe(3999);
    expect(xianyu.currency).toBe('CNY');
    expect(xianyu.change24h).toBe(-0.02);
    expect(xianyu.perGb).toBe(333.25);
  });

  it('该市场没有可用报价时 price 为 null，但行仍然保留', () => {
    const rows = buildMarketRows(items, 'amazon_jp');
    const rtx = rows.find((row) => row.id === 'rtx-5070');
    expect(rtx.price).toBeNull();
    expect(rtx.hasQuote).toBe(false);
    expect(rtx.change24h).toBeNull();
    expect(rtx.perGb).toBeNull();
    // 行没被删掉 —— 用户仍然能看到这个型号存在
    expect(rows).toHaveLength(items.length);
  });

  it('没有报价时兜底链接回落到型号页', () => {
    const rows = buildMarketRows(items, 'amazon_jp');
    const rtx = rows.find((row) => row.id === 'rtx-5070');
    expect(rtx.buyUrl).toBe('https://vramglass.com/hardware/rtx-5070');
  });

  it('有 buy_url 时优先用 buy_url', () => {
    const rows = buildMarketRows(items, 'ebay');
    const rtx = rows.find((row) => row.id === 'rtx-5070');
    expect(rtx.buyUrl).toBe('https://www.ebay.com/itm/1');
  });

  it('过滤非 ok 状态的报价（not_collected 视为无报价）', () => {
    const rows = buildMarketRows(items, 'xianyu');
    const arc = rows.find((row) => row.id === 'arc-pro-b70');
    expect(arc.hasQuote).toBe(false);
    expect(arc.price).toBeNull();
  });
});

describe('涨跌榜排序', () => {
  const rows = buildMarketRows(RAW_DOC.items.map(normalizeItem), 'ebay');

  it('涨幅榜按涨幅从大到小，只含上涨的', () => {
    const { gainers } = buildMovers(rows, 5);
    expect(gainers.map((row) => row.id)).toEqual([
      'rx-9070',
      'rtx-5070',
      'ddr5-6000-32gb',
      'rtx-5080',
    ]);
    expect(gainers[0].change24h).toBe(0.05);
    expect(gainers.every((row) => row.change24h > 0)).toBe(true);
  });

  it('跌幅榜按跌幅从大到小（跌得最狠的在最前）', () => {
    const { losers } = buildMovers(rows, 5);
    expect(losers.map((row) => row.id)).toEqual(['arc-pro-b70', 'ddr4-3200-16gb']);
    expect(losers[0].change24h).toBe(-0.04);
    expect(losers.every((row) => row.change24h < 0)).toBe(true);
  });

  it('limit 生效，且无 24h 数据的行不会混进榜单', () => {
    const { gainers, losers } = buildMovers(rows, 2);
    expect(gainers).toHaveLength(2);
    expect(losers).toHaveLength(2);

    const mixed = [
      { id: 'a', name: 'A', hasQuote: true, change24h: 0.02 },
      { id: 'b', name: 'B', hasQuote: false, change24h: null },
      { id: 'c', name: 'C', hasQuote: true, change24h: null },
    ];
    const movers = buildMovers(mixed, 5);
    expect(movers.gainers.map((row) => row.id)).toEqual(['a']);
    expect(movers.losers).toEqual([]);
  });

  it('全部持平 / 无数据时两个榜单都为空', () => {
    const flat = [{ id: 'x', name: 'X', hasQuote: true, change24h: 0 }];
    expect(buildMovers(flat, 5)).toEqual({ gainers: [], losers: [] });
  });
});

describe('筛选、搜索、排序', () => {
  const rows = buildMarketRows(RAW_DOC.items.map(normalizeItem), 'ebay');
  const devices = pickDevices(rows);

  it('只保留显卡 / 只保留内存条', () => {
    expect(devices).toHaveLength(4);
    expect(pickMemoryKits(rows).map((row) => row.id)).toEqual(['ddr5-6000-32gb', 'ddr4-3200-16gb']);
  });

  it('价格排序：无报价的行永远排最后', () => {
    const amazonRows = buildMarketRows(RAW_DOC.items.map(normalizeItem), 'amazon_jp');
    const sorted = sortRows(amazonRows, 'price');
    const quoted = sorted.filter((row) => row.hasQuote);
    expect(quoted.map((row) => row.price)).toEqual([...quoted.map((row) => row.price)].sort((a, b) => b - a));
    const firstUnquoted = sorted.findIndex((row) => !row.hasQuote);
    if (firstUnquoted >= 0) {
      expect(sorted.slice(firstUnquoted).every((row) => !row.hasQuote)).toBe(true);
    }
  });

  it('涨跌排序与显存排序', () => {
    expect(sortRows(devices, 'change').map((row) => row.id)).toEqual([
      'rx-9070',
      'rtx-5070',
      'rtx-5080',
      'arc-pro-b70',
    ]);
    expect(sortRows(devices, 'memory').map((row) => row.id)).toEqual([
      'arc-pro-b70',
      'rtx-5080',
      'rx-9070',
      'rtx-5070',
    ]);
  });

  it('排序不修改原数组', () => {
    const original = devices.map((row) => row.id);
    sortRows(devices, 'price');
    expect(devices.map((row) => row.id)).toEqual(original);
  });

  it('型号搜索大小写不敏感、忽略首尾空格', () => {
    expect(searchRows(devices, 'rtx').map((row) => row.id)).toEqual(['rtx-5070', 'rtx-5080']);
    expect(searchRows(devices, '  RX  ').map((row) => row.id)).toEqual(['rx-9070']);
    expect(searchRows(devices, '')).toHaveLength(4);
    expect(searchRows(devices, 'zzz')).toEqual([]);
  });

  it('品牌筛选，all 表示不过滤', () => {
    expect(filterByBrand(devices, 'NVIDIA')).toHaveLength(2);
    expect(filterByBrand(devices, 'AMD')).toHaveLength(1);
    expect(filterByBrand(devices, 'Intel')).toHaveLength(1);
    expect(filterByBrand(devices, 'all')).toHaveLength(4);
  });
});

describe('内存分组与气泡数据', () => {
  const kits = pickMemoryKits(buildMarketRows(RAW_DOC.items.map(normalizeItem), 'ebay'));

  it('按代际分组，组内容量升序', () => {
    const groups = groupMemory(kits);
    expect(groups.ddr5.map((row) => row.id)).toEqual(['ddr5-6000-32gb']);
    expect(groups.ddr4.map((row) => row.id)).toEqual(['ddr4-3200-16gb']);
    expect(groups.others).toEqual([]);
  });

  it('代际缺失时落到 others，不丢数据', () => {
    const groups = groupMemory([{ id: 'x', name: 'X', memoryType: '', memoryGb: 8, price: 1 }]);
    expect(groups.others).toHaveLength(1);
  });

  it('气泡数据：容量、每 GB、总价、代际都对得上', () => {
    const bubbles = buildMemoryBubbles(kits);
    const ddr5 = bubbles.find((bubble) => bubble.id === 'ddr5-6000-32gb');
    expect(ddr5.memoryGb).toBe(32);
    expect(ddr5.perGb).toBe(3.28);
    expect(ddr5.price).toBe(105);
    expect(ddr5.memoryType).toBe('DDR5');
  });

  it('无报价的内存条不进气泡图（没有 Y 值画不出点）', () => {
    const amazonKits = pickMemoryKits(
      buildMarketRows(RAW_DOC.items.map(normalizeItem), 'amazon_jp')
    );
    const bubbles = buildMemoryBubbles(amazonKits);
    // amazon_jp 只有 ddr5-6000-32gb 有报价
    expect(bubbles.map((bubble) => bubble.id)).toEqual(['ddr5-6000-32gb']);
  });
});

describe('buildView 视图模型', () => {
  it('三个市场切换后，型号价格分别取自各自市场', () => {
    const xianyu = buildView(RAW_DOC, 'xianyu');
    const ebay = buildView(RAW_DOC, 'ebay');
    const amazon = buildView(RAW_DOC, 'amazon_jp');

    const priceOf = (view, id) => view.devices.find((row) => row.id === id)?.price;
    expect(priceOf(xianyu, 'rtx-5070')).toBe(3999);
    expect(priceOf(ebay, 'rtx-5070')).toBe(600);
    expect(priceOf(amazon, 'rtx-5070')).toBeNull();

    expect(xianyu.market.currency).toBe('CNY');
    expect(ebay.market.currency).toBe('USD');
    expect(amazon.market.currency).toBe('JPY');
  });

  it('非法市场回退默认市场', () => {
    const view = buildView(RAW_DOC, 'taobao');
    expect(view.activeMarket).toBe(DEFAULT_MARKET);
  });

  it('指数缺失字段时降级为 null 而不是 NaN', () => {
    const view = buildView({ items: RAW_DOC.items }, 'ebay');
    expect(view.index.value).toBeNull();
    expect(view.index.change24h).toBeNull();
    expect(view.generatedAt).toBe('');
  });

  it('分市场指数：切市场就换一套指数，不与扁平值混用', () => {
    const doc = {
      ...RAW_DOC,
      index: {
        byMarket: {
          xianyu: { value: 104.82, devices: 55, change_24h: 0.004 },
          ebay: { value: 116.64, devices: 50, change_24h: -0.0103 },
          amazon_jp: { value: 114.23, devices: 36, change_24h: 0.002 },
        },
      },
    };
    expect(buildView(doc, 'xianyu').index).toMatchObject({ value: 104.82, devices: 55 });
    expect(buildView(doc, 'ebay').index).toMatchObject({ value: 116.64, devices: 50 });
    expect(buildView(doc, 'amazon_jp').index.value).toBe(114.23);
  });

  it('分市场指数缺少当前市场时退回扁平 index（示例数据不会空白）', () => {
    const doc = {
      ...RAW_DOC,
      index: { byMarket: { ebay: { value: 116.64 } }, value: 110.5 },
    };
    expect(buildView(doc, 'xianyu').index.value).toBe(110.5);
    expect(buildView(doc, 'ebay').index.value).toBe(116.64);
  });

  it('空数据不抛异常，hasQuote 为 false', () => {
    expect(() => buildView(null, 'ebay')).not.toThrow();
    const view = buildView(null, 'ebay');
    expect(view.devices).toEqual([]);
    expect(view.memoryKits).toEqual([]);
    expect(view.hasQuote).toBe(false);
    expect(view.itemCount).toBe(0);
  });

  it('markets 带 available 标记，可提示「该市场暂无报价」', () => {
    const doc = {
      items: [
        {
          id: 'only-ebay',
          name: 'RTX 5070',
          type: 'device',
          memory_gb: 12,
          quotes: [{ market: 'ebay', status: 'ok', currency: 'USD', median: 600 }],
        },
      ],
    };
    const view = buildView(doc, 'xianyu');
    expect(view.markets.find((market) => market.id === 'ebay').available).toBe(true);
    expect(view.markets.find((market) => market.id === 'xianyu').available).toBe(false);
    expect(view.hasQuote).toBe(false);
    expect(hasAnyQuote(view.devices)).toBe(false);
  });

  it('统计项与涨跌榜随市场变化', () => {
    const view = buildView(RAW_DOC, 'xianyu');
    expect(view.itemCount).toBe(6);
    // 闲鱼有报价的：rtx-5070 / rx-9070 / rtx-5080 / ddr4-3200-16gb
    expect(view.marketQuoteCount).toBe(4);
    expect(view.movers.gainers.map((row) => row.id)).toEqual(['rx-9070', 'ddr4-3200-16gb']);
    expect(view.movers.losers.map((row) => row.id)).toEqual(['rtx-5080', 'rtx-5070']);
  });

  it('normalizeDoc 保留来源信息与 stale 标记', () => {
    const doc = normalizeDoc({ ...RAW_DOC, stale: true });
    expect(doc.source.name).toBe('VRAMGlass');
    expect(doc.stale).toBe(true);
    expect(doc.items).toHaveLength(6);
  });
});

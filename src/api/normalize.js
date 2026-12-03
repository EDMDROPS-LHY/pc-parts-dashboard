import { toNumber } from '../utils/money.js';

/**
 * prices.json → 页面模型的归一化层（纯函数，无副作用，可单测）。
 *
 * 设计原则：
 * 1. 任何字段缺失都不抛异常，一律降级为 null / 空数组，由展示层决定占位符；
 * 2. 原始快照（API 形状，quotes 是数组）保持不动，页面模型另建一层，
 *    这样「接口改字段」只影响这个文件，不用去改一堆组件；
 * 3. 三个市场的价格不能混用：所有价格相关的函数都必须显式传 market，
 *    避免出现「用闲鱼的价格配 eBay 的货币符号」这类串味问题。
 */

/** 市场元信息（顺序即 Tab 顺序） */
export const MARKETS = [
  { id: 'xianyu', label: '闲鱼', currency: 'CNY', hint: '中国 · 二手 / 全新' },
  { id: 'ebay', label: 'eBay', currency: 'USD', hint: '美国 · 二手 / 全新' },
  { id: 'amazon_jp', label: '日亚', currency: 'JPY', hint: '日本 · 全新' },
];

/** 默认市场：国内用户先看闲鱼 */
export const DEFAULT_MARKET = 'xianyu';

/** 品牌筛选项（内存条不进这个维度，见 README「型号价格表只列显卡」） */
export const BRANDS = ['NVIDIA', 'AMD', 'Intel'];

/**
 * 按 id 取市场元信息；未知市场降级为「未知市场」而不是抛错。
 * @param {string} id
 * @returns {{id: string, label: string, currency: string, hint: string}}
 */
export function getMarketMeta(id) {
  const hit = MARKETS.find((market) => market.id === id);
  if (hit) return hit;
  return { id: typeof id === 'string' ? id : '', label: '未知市场', currency: 'CNY', hint: '' };
}

/**
 * 是否是可用的市场 id。
 * @param {unknown} id
 * @returns {boolean}
 */
export function isKnownMarket(id) {
  return MARKETS.some((market) => market.id === id);
}

/**
 * 从型号名推断品牌。
 * 接口不返回 brand 字段，这里靠型号前缀判断 —— 显卡命名体系足够稳定（RTX / RX / Arc）。
 * @param {string} name
 * @returns {string} 'NVIDIA' | 'AMD' | 'Intel' | '其他'
 */
export function detectBrand(name) {
  const text = typeof name === 'string' ? name : '';
  if (/\bRTX\b|\bGTX\b|geforce/i.test(text)) return 'NVIDIA';
  if (/\bRX\b|radeon/i.test(text)) return 'AMD';
  if (/arc\b|intel/i.test(text)) return 'Intel';
  return '其他';
}

/**
 * 报价数组 → { marketId: quote }，并清洗每个字段。
 * @param {unknown} quotes 接口的 quotes 数组（也容忍对象映射）
 * @returns {Record<string, object>}
 */
export function groupQuotes(quotes) {
  const result = {};
  const list = Array.isArray(quotes)
    ? quotes
    : quotes && typeof quotes === 'object'
      ? Object.entries(quotes).map(([market, quote]) => ({
          market: quote && typeof quote === 'object' && typeof quote.market === 'string' ? quote.market : market,
          ...(quote && typeof quote === 'object' ? quote : {}),
        }))
      : [];

  list.forEach((raw) => {
    if (!raw || typeof raw !== 'object') return;
    const market = typeof raw.market === 'string' ? raw.market : '';
    if (!market) return;
    result[market] = {
      market,
      status: typeof raw.status === 'string' ? raw.status : 'unknown',
      currency: typeof raw.currency === 'string' ? raw.currency : getMarketMeta(market).currency,
      median: toNumber(raw.median),
      q1: toNumber(raw.q1),
      q3: toNumber(raw.q3),
      medianUsd: toNumber(raw.median_usd ?? raw.medianUsd),
      perGbUsd: toNumber(raw.per_gb_usd ?? raw.perGbUsd),
      sampleCount: toNumber(raw.sample_count ?? raw.sampleCount),
      change24h: toNumber(raw.change_24h ?? raw.change24h),
      publishedAt: typeof raw.published_at === 'string' ? raw.published_at : typeof raw.publishedAt === 'string' ? raw.publishedAt : '',
      stale: raw.stale === true,
      buyUrl: typeof raw.buy_url === 'string' ? raw.buy_url : typeof raw.buyUrl === 'string' ? raw.buyUrl : '',
    };
  });

  return result;
}

/**
 * 报价是否可用于展示（status 必须是 ok 且有中位价）。
 * @param {object|null|undefined} quote
 * @returns {boolean}
 */
export function isUsableQuote(quote) {
  return Boolean(quote) && quote.status === 'ok' && toNumber(quote.median) !== null;
}

/**
 * 每 GB 单价 = 中位价 / 容量。容量缺失或为 0 时返回 null（不编造数字）。
 * @param {unknown} median
 * @param {unknown} memoryGb
 * @returns {number|null}
 */
export function perGbPrice(median, memoryGb) {
  const price = toNumber(median);
  const size = toNumber(memoryGb);
  if (price === null || size === null || size <= 0) return null;
  return Number((price / size).toFixed(2));
}

/**
 * 归一化单个型号。
 * @param {object} raw prices.json 里的 item
 * @returns {object}
 */
export function normalizeItem(raw) {
  const id = typeof raw?.id === 'string' ? raw.id : '';
  const name = typeof raw?.name === 'string' && raw.name ? raw.name : id || '未知型号';
  const type = raw?.type === 'memory_kit' ? 'memory_kit' : 'device';
  const memoryGb = toNumber(raw?.memoryGb ?? raw?.memory_gb);
  const quotes = groupQuotes(raw?.quotes);
  const availableMarkets = MARKETS.map((market) => market.id).filter((market) => isUsableQuote(quotes[market]));

  return {
    id,
    name,
    type,
    brand: typeof raw?.brand === 'string' && raw.brand ? raw.brand : detectBrand(name),
    memoryGb,
    memoryType: typeof raw?.memoryType === 'string' ? raw.memoryType : typeof raw?.memory_type === 'string' ? raw.memory_type : '',
    bandwidthGbs: toNumber(raw?.bandwidthGbs ?? raw?.bandwidth_gbs),
    speedMhz: toNumber(raw?.speedMhz ?? raw?.speed_mhz),
    formFactor: raw?.formFactor === 'server' || raw?.form_factor === 'server' ? 'server' : 'desktop',
    pageUrl: typeof raw?.pageUrl === 'string' ? raw.pageUrl : typeof raw?.page_url === 'string' ? raw.page_url : '',
    quotes,
    availableMarkets,
  };
}

/**
 * 归一化指数（单个市场的一张卡）。
 * @param {unknown} raw
 * @returns {{value: number|null, base: number|null, devices: number|null, change24h: number|null, change7d: number|null, change30d: number|null, currency: string, asOf: string}}
 */
function normalizeIndexEntry(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return {
    value: toNumber(source.value),
    base: toNumber(source.base),
    devices: toNumber(source.devices),
    change24h: toNumber(source.change24h ?? source.change_24h),
    change7d: toNumber(source.change7d ?? source.change_7d),
    change30d: toNumber(source.change30d ?? source.change_30d),
    currency: typeof source.currency === 'string' ? source.currency : '',
    asOf: typeof source.asOf === 'string' ? source.asOf : typeof source.as_of === 'string' ? source.as_of : '',
  };
}

/**
 * 指数按市场分别归一化。
 *
 * 为什么不是一张卡：VRAMGlass 的 GPU 指数是**分市场**算的（同一天闲鱼 104.82 /
 * eBay 116.64 / 日亚 114.23），一张卡给三个 Tab 共用，切到闲鱼却显示 eBay 的指数
 * 属于数据串味，比没有更糟。这里保留 byMarket，由 buildView 按当前市场取。
 *
 * @param {unknown} index prices.json 的 index 字段
 * @returns {{flat: object, byMarket: Record<string, object>}}
 */
export function normalizeIndex(index) {
  const source = index && typeof index === 'object' ? index : {};
  const byMarket = {};
  if (source.byMarket && typeof source.byMarket === 'object' && !Array.isArray(source.byMarket)) {
    Object.entries(source.byMarket).forEach(([market, entry]) => {
      const normalized = normalizeIndexEntry(entry);
      if (normalized.value !== null) byMarket[market] = normalized;
    });
  }
  // 老快照 / 示例数据是扁平结构（index.value），继续支持，作为所有市场的兜底
  return { flat: normalizeIndexEntry(source), byMarket };
}

/**
 * 归一化整份快照。
 * @param {unknown} doc
 * @returns {object}
 */
export function normalizeDoc(doc) {
  const source = doc && typeof doc === 'object' ? doc : {};
  const items = Array.isArray(source.items) ? source.items.map(normalizeItem).filter((item) => item.id) : [];
  const index = normalizeIndex(source.index);

  return {
    generatedAt: typeof source.generatedAt === 'string' ? source.generatedAt : '',
    source: {
      name: typeof source.source?.name === 'string' ? source.source.name : 'VRAMGlass',
      url: typeof source.source?.url === 'string' ? source.source.url : 'https://vramglass.com',
    },
    index: index.flat,
    indexByMarket: index.byMarket,
    stale: source.stale === true,
    items,
  };
}

/**
 * 取出某市场下可展示的行（无报价的型号也保留，price 为 null，表格里显示「—」）。
 * 保留行是为了让用户在切到「无报价」的市场时看到型号仍在，只是没有报价 ——
 * 这比整张表突然变空、用户以为页面坏了要好。
 *
 * @param {object[]} items normalizeItem 的结果数组
 * @param {string} market
 * @returns {object[]}
 */
export function buildMarketRows(items, market) {
  const list = Array.isArray(items) ? items : [];
  const meta = getMarketMeta(market);

  return list.map((item) => {
    const quote = item.quotes?.[market] || null;
    const usable = isUsableQuote(quote);
    return {
      ...item,
      market,
      quote,
      hasQuote: usable,
      price: usable ? quote.median : null,
      currency: usable ? quote.currency || meta.currency : meta.currency,
      change24h: usable ? quote.change24h : null,
      perGb: usable ? perGbPrice(quote.median, item.memoryGb) : null,
      sampleCount: usable ? quote.sampleCount : null,
      q1: usable ? quote.q1 : null,
      q3: usable ? quote.q3 : null,
      buyUrl: usable ? quote.buyUrl || item.pageUrl : item.pageUrl,
      stale: usable ? quote.stale === true : false,
      publishedAt: usable ? quote.publishedAt : '',
    };
  });
}

/**
 * 只保留显卡行（型号价格表的口径：显卡有显存/带宽/品牌三个可筛维度，内存另有专区）。
 * @param {object[]} rows
 * @returns {object[]}
 */
export function pickDevices(rows) {
  return (Array.isArray(rows) ? rows : []).filter((row) => row.type === 'device');
}

/**
 * 只保留内存条行。
 * @param {object[]} rows
 * @returns {object[]}
 */
export function pickMemoryKits(rows) {
  return (Array.isArray(rows) ? rows : []).filter((row) => row.type === 'memory_kit');
}

/**
 * 排序函数。缺值（无报价）永远排最后，不参与方向比较。
 * @param {object[]} rows
 * @param {'price'|'change'|'memory'} mode
 * @returns {object[]} 新数组
 */
export function sortRows(rows, mode) {
  const list = Array.isArray(rows) ? rows.slice() : [];

  // 取排序键；无报价行返回 null 表示「排最后」
  const keyOf = (row) => {
    if (!row?.hasQuote) return null;
    if (mode === 'change') return toNumber(row.change24h);
    if (mode === 'memory') return toNumber(row.memoryGb);
    return toNumber(row.price);
  };

  return list.sort((left, right) => {
    const a = keyOf(left);
    const b = keyOf(right);
    if (a === null && b === null) return left.name.localeCompare(right.name, 'zh-CN');
    if (a === null) return 1;
    if (b === null) return -1;
    if (a !== b) return b - a; // 价格 / 涨跌 / 显存都是「大的在前」
    return left.name.localeCompare(right.name, 'zh-CN');
  });
}

/**
 * 型号名搜索（大小写不敏感，忽略首尾空格）。
 * @param {object[]} rows
 * @param {string} query
 * @returns {object[]}
 */
export function searchRows(rows, query) {
  const list = Array.isArray(rows) ? rows : [];
  const keyword = typeof query === 'string' ? query.trim().toLowerCase() : '';
  if (!keyword) return list.slice();
  return list.filter((row) => String(row?.name || '').toLowerCase().includes(keyword));
}

/**
 * 品牌筛选。
 * @param {object[]} rows
 * @param {string} brand 'all' 表示不过滤
 * @returns {object[]}
 */
export function filterByBrand(rows, brand) {
  const list = Array.isArray(rows) ? rows : [];
  if (!brand || brand === 'all') return list.slice();
  return list.filter((row) => row.brand === brand);
}

/**
 * 24 小时涨跌榜：涨幅 Top N / 跌幅 Top N。
 * 没有 24h 数据的行直接剔除（不能把「没数据」当成 0% 混进持平组）。
 * @param {object[]} rows 某个市场的行
 * @param {number} [limit]
 * @returns {{gainers: object[], losers: object[]}}
 */
export function buildMovers(rows, limit = 5) {
  const size = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 5;
  const withChange = (Array.isArray(rows) ? rows : []).filter(
    (row) => row?.hasQuote && toNumber(row.change24h) !== null
  );

  const gainers = withChange
    .filter((row) => toNumber(row.change24h) > 0)
    .sort((left, right) => right.change24h - left.change24h || left.name.localeCompare(right.name, 'zh-CN'))
    .slice(0, size);

  const losers = withChange
    .filter((row) => toNumber(row.change24h) < 0)
    .sort((left, right) => left.change24h - right.change24h || left.name.localeCompare(right.name, 'zh-CN'))
    .slice(0, size);

  return { gainers, losers };
}

/**
 * 内存专区分组：DDR5 / DDR4，组内按容量升序 → 价格升序。
 * @param {object[]} rows
 * @returns {{ddr5: object[], ddr4: object[], others: object[]}}
 */
export function groupMemory(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const bucket = { ddr5: [], ddr4: [], others: [] };

  list.forEach((row) => {
    const type = String(row?.memoryType || '').toUpperCase();
    if (type.includes('DDR5')) bucket.ddr5.push(row);
    else if (type.includes('DDR4')) bucket.ddr4.push(row);
    else bucket.others.push(row);
  });

  const sortGroup = (group) =>
    group.sort((left, right) => {
      const sizeA = toNumber(left.memoryGb) ?? Number.POSITIVE_INFINITY;
      const sizeB = toNumber(right.memoryGb) ?? Number.POSITIVE_INFINITY;
      if (sizeA !== sizeB) return sizeA - sizeB;
      const priceA = toNumber(left.price) ?? Number.POSITIVE_INFINITY;
      const priceB = toNumber(right.price) ?? Number.POSITIVE_INFINITY;
      if (priceA !== priceB) return priceA - priceB;
      return left.name.localeCompare(right.name, 'zh-CN');
    });

  return {
    ddr5: sortGroup(bucket.ddr5),
    ddr4: sortGroup(bucket.ddr4),
    others: sortGroup(bucket.others),
  };
}

/**
 * 气泡图数据：X = 容量 GB，Y = 每 GB 单价，气泡大小 ∝ 总价，颜色按代际。
 * 无报价的型号跳过（没有 Y 值就画不出点）。
 * @param {object[]} rows
 * @returns {object[]}
 */
export function buildMemoryBubbles(rows) {
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => row?.hasQuote && toNumber(row.perGb) !== null && toNumber(row.memoryGb) !== null)
    .map((row) => ({
      id: row.id,
      name: row.name,
      memoryGb: row.memoryGb,
      perGb: row.perGb,
      price: row.price,
      currency: row.currency,
      memoryType: String(row.memoryType || '').toUpperCase().includes('DDR5') ? 'DDR5' : 'DDR4',
    }));
}

/**
 * 该市场是否有任何可用报价（用于空态判断）。
 * @param {object[]} rows
 * @returns {boolean}
 */
export function hasAnyQuote(rows) {
  return (Array.isArray(rows) ? rows : []).some((row) => row?.hasQuote);
}

/**
 * 组装页面视图模型。App 只依赖这个返回值，组件不直接碰原始快照。
 *
 * @param {unknown} doc prices.json（或 sample-prices.json）内容
 * @param {string} [market] 当前市场
 * @returns {{
 *   generatedAt: string, stale: boolean, source: object,
 *   index: object, markets: object[], activeMarket: string, market: object,
 *   devices: object[], memoryKits: object[], memoryGroups: object,
 *   movers: {gainers: object[], losers: object[]},
 *   hasQuote: boolean, itemCount: number, marketQuoteCount: number,
 * }}
 */
export function buildView(doc, market = DEFAULT_MARKET) {
  const normalized = normalizeDoc(doc);
  const activeMarket = isKnownMarket(market) ? market : DEFAULT_MARKET;
  const meta = getMarketMeta(activeMarket);

  const rows = buildMarketRows(normalized.items, activeMarket);
  const devices = pickDevices(rows);
  const memoryKits = pickMemoryKits(rows);

  return {
    generatedAt: normalized.generatedAt,
    stale: normalized.stale,
    source: normalized.source,
    // 当前市场有独立指数就用它；没有（老快照 / 示例数据）才退回扁平 index
    index: normalized.indexByMarket[activeMarket] || normalized.index,
    indexByMarket: normalized.indexByMarket,
    markets: MARKETS.map((entry) => ({
      ...entry,
      // 该市场在快照里是否有任何报价（Tab 上做个小圆点提示，避免用户点进去才发现是空的）
      available: normalized.items.some((item) => item.availableMarkets.includes(entry.id)),
    })),
    activeMarket,
    market: meta,
    devices,
    memoryKits,
    memoryGroups: groupMemory(memoryKits),
    movers: buildMovers(rows),
    hasQuote: hasAnyQuote(rows),
    itemCount: normalized.items.length,
    marketQuoteCount: rows.filter((row) => row.hasQuote).length,
  };
}

export { toNumber };

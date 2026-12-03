/**
 * 历史快照的累积与读取（纯函数，无副作用，脚本与前端共用）。
 *
 * 为什么不用 API 的 /history 端点做日常更新：
 * 免费额度只有 50 次/天，而 /v1/prices/{id}/history 是「一个型号一个市场一次」，
 * 30 个型号 × 3 市场 = 90 次，一次刷新就把额度烧干净。
 * 所以策略是：每 6 小时抓一次快照，把「当天的中位价」追加进本地 history.json 自己攒趋势；
 * API 的 history 端点只在首次初始化（--history-limit）时补一段底子。
 *
 * 数据结构刻意用扁平的 points 数组而不是嵌套树：
 *   { date, market, id, median, currency, perGb }
 * 这样「同日去重」就是一次以 `${date}|${market}|${id}` 为键的覆盖写，
 * 天然幂等 —— 同一天手动重跑 Actions 不会产生重复点。
 */

/** 当前结构版本；结构变更时自增，读取端据此丢弃旧文件 */
export const HISTORY_VERSION = 1;

/** 保留天数。30 天趋势图 + 90 天趋势图都能覆盖，又不会把仓库撑大 */
export const HISTORY_KEEP_DAYS = 180;

/** 一天的毫秒数 */
const DAY_MS = 24 * 60 * 60 * 1000;

/** 缺值占位符（与前端保持一致，避免重复定义） */
const PLACEHOLDER = '—';

/**
 * 安全转数字。
 * @param {unknown} value
 * @returns {number|null}
 */
function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

/**
 * 取 UTC 日期键 'YYYY-MM-DD'。
 * 用 UTC 而不是本地时区：History 由 CI（UTC）写入、被浏览器读取，
 * 两边必须基于同一日历，否则同一天会写出两个不同的日期键。
 * @param {unknown} value ISO 串 / 毫秒数 / Date
 * @returns {string}
 */
export function utcDateKey(value) {
  let date = null;
  if (value instanceof Date) {
    date = Number.isNaN(value.getTime()) ? null : value;
  } else if (typeof value === 'number' && Number.isFinite(value)) {
    const parsed = new Date(value);
    date = Number.isNaN(parsed.getTime()) ? null : parsed;
  } else if (typeof value === 'string' && value.trim()) {
    const parsed = new Date(value);
    date = Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  if (!date) return '';
  return date.toISOString().slice(0, 10);
}

/**
 * 日期键 → 毫秒时间戳（当天 00:00 UTC）。
 * @param {string} key
 * @returns {number}
 */
export function dateKeyToMs(key) {
  if (typeof key !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return Number.NaN;
  const ms = Date.parse(`${key}T00:00:00.000Z`);
  return Number.isFinite(ms) ? ms : Number.NaN;
}

/**
 * 全空的历史结构。
 * @returns {{version: number, updatedAt: string, indexPoints: object[], points: object[]}}
 */
export function createEmptyHistory() {
  return { version: HISTORY_VERSION, updatedAt: '', indexPoints: [], points: [] };
}

/**
 * 把任意来源的历史数据洗成合法结构。
 * 损坏的字段一律降级为空数组，绝不让读取端抛异常 —— 这是前端首屏的兜底依赖。
 * @param {unknown} raw
 * @returns {{version: number, updatedAt: string, indexPoints: object[], points: object[]}}
 */
export function normalizeHistory(raw) {
  const base = createEmptyHistory();
  if (!raw || typeof raw !== 'object') return base;

  const indexPoints = Array.isArray(raw.indexPoints)
    ? raw.indexPoints
        .map((row) => {
          const date = utcDateKey(row?.date);
          const value = toNumber(row?.value);
          const market = typeof row?.market === 'string' ? row.market : '';
          // 只有分市场的点才带 market 字段：扁平点保持 {date, value} 的旧形状，
          // 免得老快照 / 示例数据的历史文件被无意义地改写。
          return market ? { date, value, market } : { date, value };
        })
        .filter((row) => row.date && row.value !== null)
    : [];

  const points = Array.isArray(raw.points)
    ? raw.points
        .map((row) => ({
          date: utcDateKey(row?.date),
          market: typeof row?.market === 'string' ? row.market : '',
          id: typeof row?.id === 'string' ? row.id : '',
          median: toNumber(row?.median),
          currency: typeof row?.currency === 'string' ? row.currency : '',
          perGb: toNumber(row?.perGb),
        }))
        .filter((row) => row.date && row.market && row.id && row.median !== null)
    : [];

  return {
    version: HISTORY_VERSION,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
    indexPoints,
    points,
  };
}

/**
 * 报价数组兜底：接口给的是数组，示例数据也照抄数组；这里额外容忍对象映射，
 * 免得某天改了静态 JSON 的形状就整页崩掉。
 * @param {unknown} quotes
 * @returns {object[]}
 */
function toQuoteArray(quotes) {
  if (Array.isArray(quotes)) return quotes.filter((quote) => quote && typeof quote === 'object');
  if (quotes && typeof quotes === 'object') {
    return Object.entries(quotes).map(([market, quote]) => ({
      market: typeof quote?.market === 'string' ? quote.market : market,
      ...(quote && typeof quote === 'object' ? quote : {}),
    }));
  }
  return [];
}

/**
 * 从快照里抽出指数点（按市场分开存）。
 *
 * 指数是**分市场**的（闲鱼 / eBay / 日亚 各一套值），所以历史点带 market 字段；
 * 老快照 / 示例数据是扁平的 `index.value`，此时写一条不带 market 的点，
 * 读取时对所有市场都可见（见 selectIndexSeries 的兼容分支）。
 *
 * @param {unknown} doc
 * @param {string} date
 * @returns {{indexPoints: object[], indexPoint: object|null}}
 */
function collectIndexPoints(doc, date) {
  const rows = [];
  const byMarket = doc?.index?.byMarket;
  if (byMarket && typeof byMarket === 'object' && !Array.isArray(byMarket)) {
    Object.entries(byMarket).forEach(([market, entry]) => {
      const value = toNumber(entry?.value);
      if (!market || value === null) return;
      rows.push({ date, market, value });
    });
  }

  if (rows.length === 0) {
    const flatValue = toNumber(doc?.index?.value);
    if (flatValue !== null) rows.push({ date, value: flatValue });
  }

  // indexPoint 是历史遗留的「单点」出口（脚本日志与老测试在用），
  // 取闲鱼优先、否则第一条，保持行为稳定。
  const indexPoint = rows.find((row) => row.market === 'xianyu') || rows[0] || null;
  return { indexPoints: rows, indexPoint };
}

/**
 * 从一份 prices.json 快照里抽出「今天要追加的历史点」。
 * 只收 status === 'ok' 且有中位价的报价：no_quote / not_collected 写进去会在趋势图上
 * 造出假的断崖（0 元），那比缺数据更误导人。
 * @param {unknown} doc prices.json 内容
 * @returns {{date: string, points: object[], indexPoint: object|null, indexPoints: object[]}}
 */
export function collectSnapshotPoints(doc) {
  const date = utcDateKey(doc?.generatedAt);
  if (!date) return { date: '', points: [], indexPoint: null, indexPoints: [] };

  const items = Array.isArray(doc?.items) ? doc.items : [];
  const points = [];

  items.forEach((item) => {
    const id = typeof item?.id === 'string' ? item.id : '';
    if (!id) return;
    const memoryGb = toNumber(item?.memoryGb ?? item?.memory_gb);
    toQuoteArray(item?.quotes).forEach((quote) => {
      const market = typeof quote?.market === 'string' ? quote.market : '';
      if (!market || quote?.status !== 'ok') return;
      const median = toNumber(quote?.median);
      if (median === null) return;
      const perGb = memoryGb && memoryGb > 0 ? Number((median / memoryGb).toFixed(4)) : null;
      points.push({
        date,
        market,
        id,
        median,
        currency: typeof quote?.currency === 'string' ? quote.currency : '',
        perGb,
      });
    });
  });

  return { date, points, ...collectIndexPoints(doc, date) };
}

/**
 * 合并任意来源的历史点（同日同市场同型号覆盖写，幂等）。
 *
 * 裁剪锚点用「数据里最新的那一天」而不是 wall clock：
 * 如果 Actions 挂了两周没人管，用今天做锚点会把整段历史裁到只剩一行；
 * 用数据自身的最新日期做锚点，恢复抓取后能接着往后追加。
 *
 * @param {unknown} existing 已有的 history（可为 null）
 * @param {{date: string, market: string, id: string, median: number, currency?: string, perGb?: number|null}[]} incomingPoints
 * @param {{date: string, value: number}[]} [incomingIndexPoints]
 * @param {{keepDays?: number, updatedAt?: string}} [options]
 * @returns {{version: number, updatedAt: string, indexPoints: object[], points: object[]}}
 */
export function mergeHistoryWithPoints(existing, incomingPoints, incomingIndexPoints = [], options = {}) {
  const keepDays =
    Number.isFinite(options.keepDays) && options.keepDays > 0
      ? Math.floor(options.keepDays)
      : HISTORY_KEEP_DAYS;
  const previous = normalizeHistory(existing);

  // 键 → 记录，后写的覆盖先写的（本次快照覆盖历史，同日重跑也只会有一行）
  const pointMap = new Map();
  previous.points.forEach((row) => {
    pointMap.set(`${row.date}|${row.market}|${row.id}`, row);
  });

  (Array.isArray(incomingPoints) ? incomingPoints : []).forEach((row) => {
    const date = utcDateKey(row?.date);
    const market = typeof row?.market === 'string' ? row.market : '';
    const id = typeof row?.id === 'string' ? row.id : '';
    const median = toNumber(row?.median);
    if (!date || !market || !id || median === null) return;
    const perGb = toNumber(row?.perGb);
    pointMap.set(`${date}|${market}|${id}`, {
      date,
      market,
      id,
      median,
      currency: typeof row?.currency === 'string' ? row.currency : '',
      perGb,
    });
  });

  const mergedPoints = Array.from(pointMap.values());

  const indexMap = new Map();
  // 指数点的主键是「日期 + 市场」：同一天三个市场各有一条，只按日期做键会互相覆盖
  const indexKeyOf = (date, market) => `${date}|${market || ''}`;
  previous.indexPoints.forEach((row) => {
    indexMap.set(indexKeyOf(row.date, row.market), row);
  });
  (Array.isArray(incomingIndexPoints) ? incomingIndexPoints : []).forEach((row) => {
    const date = utcDateKey(row?.date);
    const value = toNumber(row?.value);
    const market = typeof row?.market === 'string' ? row.market : '';
    if (!date || value === null) return;
    indexMap.set(indexKeyOf(date, market), market ? { date, market, value } : { date, value });
  });
  const mergedIndex = Array.from(indexMap.values());

  // 裁剪锚点：所有数据里最新的日期
  const allDates = [...mergedPoints.map((row) => row.date), ...mergedIndex.map((row) => row.date)].filter(Boolean);
  const anchorMs = allDates.reduce((max, date) => {
    const ms = dateKeyToMs(date);
    return Number.isFinite(ms) && ms > max ? ms : max;
  }, 0);
  const cutoffMs = anchorMs > 0 ? anchorMs - (keepDays - 1) * DAY_MS : Number.NEGATIVE_INFINITY;
  const keep = (date) => {
    const ms = dateKeyToMs(date);
    return Number.isFinite(ms) ? ms >= cutoffMs : false;
  };

  // 排序：日期升序 → 市场 → 型号。乱序输入也能得到稳定的输出，
  // git diff 才不会因为 Map 插入顺序不同而抖出无关变更。
  const points = mergedPoints
    .filter((row) => keep(row.date))
    .sort((left, right) => {
      if (left.date !== right.date) return left.date < right.date ? -1 : 1;
      if (left.market !== right.market) return left.market < right.market ? -1 : 1;
      return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
    });

  const indexPoints = mergedIndex
    .filter((row) => keep(row.date))
    .sort((left, right) => {
      if (left.date !== right.date) return left.date < right.date ? -1 : 1;
      const leftMarket = left.market || '';
      const rightMarket = right.market || '';
      return leftMarket < rightMarket ? -1 : leftMarket > rightMarket ? 1 : 0;
    });

  const updatedAt =
    typeof options.updatedAt === 'string' && options.updatedAt
      ? options.updatedAt
      : previous.updatedAt || utcDateKey(new Date());

  return { version: HISTORY_VERSION, updatedAt, indexPoints, points };
}

/**
 * 合并一份 prices.json 快照到历史（脚本主流程用这个）。
 * @param {unknown} existing
 * @param {unknown} doc prices.json 内容
 * @param {{keepDays?: number, updatedAt?: string}} [options]
 * @returns {{version: number, updatedAt: string, indexPoints: object[], points: object[]}}
 */
export function mergeHistory(existing, doc, options = {}) {
  const { points, indexPoints } = collectSnapshotPoints(doc);
  return mergeHistoryWithPoints(existing, points, indexPoints, {
    ...options,
    updatedAt:
      options.updatedAt || (typeof doc?.generatedAt === 'string' ? doc.generatedAt : undefined),
  });
}

/**
 * 取某个型号在某市场的趋势序列。
 * 时间窗以「该序列最后一天」为锚点往前推，而不是拿今天推：
 * 静态文件可能几小时没更新（Actions 排队），用今天做锚点会让最后一段被裁掉。
 *
 * @param {unknown} history
 * @param {{id: string, market: string, days?: number}} params
 * @returns {{
 *   points: {date: string, median: number, perGb: number|null}[],
 *   first: number|null, last: number|null, change: number|null,
 *   high: {value: number, date: string}|null, low: {value: number, date: string}|null,
 * }}
 */
export function selectItemSeries(history, params = {}) {
  const clean = normalizeHistory(history);
  const id = typeof params.id === 'string' ? params.id : '';
  const market = typeof params.market === 'string' ? params.market : '';
  const days = Number.isFinite(params.days) && params.days > 0 ? Math.floor(params.days) : 90;

  const rows = clean.points
    .filter((row) => row.id === id && row.market === market)
    .sort((left, right) => (left.date < right.date ? -1 : left.date > right.date ? 1 : 0));

  if (rows.length === 0) {
    return { points: [], first: null, last: null, change: null, high: null, low: null };
  }

  const anchorMs = dateKeyToMs(rows[rows.length - 1].date);
  const cutoffMs = Number.isFinite(anchorMs) ? anchorMs - (days - 1) * DAY_MS : Number.NEGATIVE_INFINITY;
  const points = rows
    .filter((row) => {
      const ms = dateKeyToMs(row.date);
      return Number.isFinite(ms) ? ms >= cutoffMs : true;
    })
    .map((row) => ({ date: row.date, median: row.median, perGb: row.perGb }));

  const first = points.length > 0 ? points[0].median : null;
  const last = points.length > 0 ? points[points.length - 1].median : null;
  const change = first && last !== null && first !== 0 ? Number(((last - first) / first).toFixed(6)) : null;

  let high = null;
  let low = null;
  points.forEach((point) => {
    if (!high || point.median > high.value) high = { value: point.median, date: point.date };
    if (!low || point.median < low.value) low = { value: point.median, date: point.date };
  });

  return { points, first, last, change, high, low };
}

/**
 * 取价格指数的趋势序列（首页迷你图用）。
 *
 * 指数是分市场的，所以按市场过滤：优先取该市场的点，取不到（老数据 / 示例数据
 * 只有扁平点）再退回不带 market 的点。不传 market 时保持旧行为（全部点）。
 *
 * @param {unknown} history
 * @param {number} [days] 默认 30 天
 * @param {string} [market] 当前市场（'xianyu' / 'ebay' / 'amazon_jp'）
 * @returns {{date: string, value: number}[]}
 */
export function selectIndexSeries(history, days = 30, market = '') {
  const clean = normalizeHistory(history);
  const wantMarket = typeof market === 'string' ? market.trim() : '';
  const scoped = wantMarket
    ? clean.indexPoints.filter((row) => row.market === wantMarket)
    : clean.indexPoints;
  const fallback = wantMarket
    ? clean.indexPoints.filter((row) => !row.market)
    : [];
  const rows = (scoped.length > 0 ? scoped : fallback)
    .slice()
    .sort((left, right) => (left.date < right.date ? -1 : left.date > right.date ? 1 : 0));
  if (rows.length === 0) return [];
  const anchorMs = dateKeyToMs(rows[rows.length - 1].date);
  const span = Number.isFinite(days) && days > 0 ? Math.floor(days) : 30;
  const cutoffMs = Number.isFinite(anchorMs) ? anchorMs - (span - 1) * DAY_MS : Number.NEGATIVE_INFINITY;
  return rows
    .filter((row) => {
      const ms = dateKeyToMs(row.date);
      return Number.isFinite(ms) ? ms >= cutoffMs : true;
    })
    .map((row) => ({ date: row.date, value: row.value }));
}

export { PLACEHOLDER };

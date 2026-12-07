/**
 * 全品类配件抓取脚本的**纯函数层**（无网络、无文件、无副作用，可直接单测）。
 *
 * 为什么把逻辑从 fetch-components.mjs 里抽出来：
 * 抓取脚本本身「读 env → 发请求 → 写文件」，几乎全是副作用，很难断言；
 * 而真正容易出错的恰恰是纯逻辑部分 —— 涨跌计算（除以 0 / 首次无基准）、
 * specs 键名映射（上游少给一个键就整列报错）、品牌推断（一个正则写错就全变「其他」）。
 * 抽到这里之后，测试可以只 import 这个文件，不会触发任何网络请求。
 */

/** 接口基址（api.sh 转发的 PCPartPicker 数据） */
export const API_BASE = 'https://api.api.sh/pcpartpicker/v1';

/** 写进快照的固定元信息：口径必须跟着数据一起走，否则脱离 README 就没人知道这是美元零售价 */
export const COMPONENTS_SOURCE = {
  name: 'PCPartPicker',
  via: 'api.sh',
  url: 'https://pcpartpicker.com',
  region: 'us',
  currency: 'USD',
};

/** 口径说明（前端在板块内原样展示这段文案） */
export const COMPONENTS_NOTE = '美国零售价（最低价），非中国行情，不含运费税费';

/** 每页条数上限（接口固定 100，这里只用于说明，不翻页） */
export const PAGE_SIZE = 100;

/**
 * 安全的数字转换：非法值一律 null，绝不返回 NaN。
 * 抓取侧不依赖 src/utils/money.js，是为了让脚本能在「前端代码还没构建」时独立运行。
 * @param {unknown} value
 * @returns {number|null}
 */
export function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

/**
 * 品牌识别表（顺序敏感：先匹配到的胜出）。
 *
 * 为什么不直接把厂商标原样截取：PCPartPicker 的 name 里没有独立的品牌字段，
 * 而同一品牌在型号名里的写法五花八门（"ASUS ROG"、"ROG"、"ASUS TUF"），
 * 用一组按优先级排列的正则收敛到规范名，前端品牌下拉才不会出现十几个同义项。
 */
export const BRAND_PATTERNS = [
  { brand: 'AMD', pattern: /\bamd\b|\bryzen\b|radeon|threadripper/i },
  { brand: 'Intel', pattern: /\bintel\b|\bcore\s+(?:ultra|i[3579])\b/i },
  { brand: 'NVIDIA', pattern: /\bnvidia\b|\bgeforce\b|\brtx\b/i },
  { brand: 'ASUS', pattern: /\basus\b|\brog\b|\btuf gaming\b/i },
  { brand: 'MSI', pattern: /\bmsi\b|\bmag\b|\bmpg\b|\bmeg\b/i },
  { brand: 'Gigabyte', pattern: /\bgigabyte\b|aorus/i },
  { brand: 'ASRock', pattern: /\basrock\b/i },
  { brand: 'Samsung', pattern: /\bsamsung\b|\b980\s+pro\b|\b990\s+pro\b|\b870\s+evo\b|\bodyssey\b/i },
  { brand: 'WD', pattern: /\bwd\b|western digital|\bsn\d{3,4}x?\b/i },
  { brand: 'Seagate', pattern: /\bseagate\b|barracuda|ironwolf/i },
  { brand: 'Crucial', pattern: /\bcrucial\b/i },
  { brand: 'Kingston', pattern: /\bkingston\b/i },
  { brand: 'SK Hynix', pattern: /sk\s*hynix/i },
  { brand: 'Corsair', pattern: /\bcorsair\b/i },
  { brand: 'Seasonic', pattern: /\bseasonic\b/i },
  { brand: 'EVGA', pattern: /\bevga\b/i },
  { brand: 'Super Flower', pattern: /super\s*flower/i },
  { brand: 'be quiet!', pattern: /be[\s-]?quiet/i },
  { brand: 'Thermaltake', pattern: /thermaltake/i },
  { brand: 'NZXT', pattern: /\bnzxt\b/i },
  { brand: 'Lian Li', pattern: /lian\s*li/i },
  { brand: 'Fractal Design', pattern: /fractal/i },
  { brand: 'Phanteks', pattern: /phanteks/i },
  { brand: 'Cooler Master', pattern: /cooler\s*master/i },
  { brand: 'Montech', pattern: /montech/i },
  { brand: 'Noctua', pattern: /\bnoctua\b/i },
  { brand: 'Thermalright', pattern: /thermalright/i },
  { brand: 'DeepCool', pattern: /deepcool/i },
  { brand: 'Arctic', pattern: /\barctic\b/i },
  { brand: 'Scythe', pattern: /\bscythe\b/i },
  { brand: 'Dell', pattern: /\bdell\b|alienware/i },
  { brand: 'LG', pattern: /\blg\b/i },
  { brand: 'BenQ', pattern: /\bbenq\b/i },
  { brand: 'AOC', pattern: /\baoc\b/i },
  { brand: 'Sony', pattern: /\bsony\b/i },
  { brand: 'Apple', pattern: /\bapple\b|airpods/i },
  { brand: 'Logitech', pattern: /logitech/i },
  { brand: 'Razer', pattern: /\brazer\b/i },
  { brand: 'SteelSeries', pattern: /steelseries/i },
  { brand: 'HyperX', pattern: /hyperx/i },
  { brand: 'Audio-Technica', pattern: /audio[\s-]?technica/i },
  { brand: 'Beyerdynamic', pattern: /beyerdynamic/i },
  { brand: 'Sennheiser', pattern: /sennheiser/i },
  { brand: 'Keychron', pattern: /keychron/i },
  { brand: 'Ducky', pattern: /\bducky\b/i },
  { brand: 'Wooting', pattern: /wooting/i },
  { brand: 'Royal Kludge', pattern: /royal\s*kludge/i },
  { brand: 'Zowie', pattern: /\bzowie\b/i },
  { brand: 'Pulsar', pattern: /\bpulsar\b/i },
  { brand: 'Finalmouse', pattern: /finalmouse/i },
  { brand: 'Pwnage', pattern: /pwnage/i },
  { brand: 'EPOS', pattern: /\bepos\b/i },
  // 下面这批是「本轮真实数据里占比不低、但以前漏掉」的品牌：
  // 不加的话硬盘有 31%、机箱 19%、键盘 20% 会掉进「其他」，品牌筛选基本只剩一个大杂烩。
  { brand: 'Silicon Power', pattern: /silicon\s*power/i },
  { brand: 'Redragon', pattern: /redragon/i },
  { brand: 'Patriot', pattern: /\bpatriot\b/i },
  { brand: 'Acer', pattern: /\bacer\b|predator/i },
  { brand: 'HYTE', pattern: /\bhyte\b/i },
  { brand: 'Glorious', pattern: /glorious/i },
  { brand: 'TEAMGROUP', pattern: /team\s*group/i },
  { brand: 'Lexar', pattern: /\blexar\b/i },
  { brand: 'Antec', pattern: /\bantec\b/i },
  { brand: 'Jonsbo', pattern: /jonsbo/i },
  { brand: 'MCHOSE', pattern: /mchose/i },
  { brand: 'Verbatim', pattern: /verbatim/i },
  { brand: 'Rosewill', pattern: /rosewill/i },
  { brand: 'Sceptre', pattern: /sceptre/i },
  { brand: 'Turtle Beach', pattern: /turtle\s*beach/i },
  { brand: 'Bang & Olufsen', pattern: /bang\s*&\s*olufsen|bang\s+and\s+olufsen/i },
  { brand: 'HiFiMAN', pattern: /hifiman/i },
  { brand: 'PNY', pattern: /\bpny\b/i },
  { brand: 'SilverStone', pattern: /silver\s*stone/i },
  { brand: 'Pixio', pattern: /\bpixio\b/i },
  { brand: 'HP', pattern: /\bhp\b|omen/i },
  { brand: 'Microsoft', pattern: /microsoft|surface/i },
  { brand: 'ADATA', pattern: /\badata\b|xpg/i },
  { brand: 'Sabrent', pattern: /sabrent/i },
  { brand: 'Mushkin', pattern: /mushkin/i },
  { brand: 'GAMDIAS', pattern: /gamdias/i },
  { brand: 'Zalman', pattern: /zalman/i },
  { brand: 'MUSETEX', pattern: /musetex/i },
  { brand: 'ID-COOLING', pattern: /id[\s-]?cooling/i },
  { brand: 'Alphacool', pattern: /alphacool/i },
  { brand: 'Philips', pattern: /\bphilips\b/i },
  { brand: 'KOORUI', pattern: /koorui/i },
];

/**
 * 从型号名推断品牌。
 * @param {string} name
 * @returns {string} 规范品牌名，识别不出时为 '其他'
 */
export function inferBrand(name) {
  const text = typeof name === 'string' ? name : '';
  if (!text.trim()) return '其他';
  const hit = BRAND_PATTERNS.find((entry) => entry.pattern.test(text));
  return hit ? hit.brand : '其他';
}

/**
 * 把上游 specs（英文键、每个分类键名都不同）映射成「中文表头 → 英文原值」。
 *
 * 三条硬规则：
 * 1. 缺失键静默跳过 —— 上游少给字段只应让某一列变少，不能让整次抓取失败；
 * 2. 空字符串 / null / 对象一律视为缺失（有人会返回 `{ value: '8' }`，这种也不要）；
 * 3. 原值保持上游原文（"8"、"4.7 GHz"），不做单位换算 —— 换算规则每个分类都不同，
 *    猜错比不换算更糟。
 *
 * @param {unknown} rawSpecs 上游的 specs 对象
 * @param {Array<{label: string, keys: string[]}>} specFields 有序字段映射
 * @returns {Record<string, string>} 中文键 → 值（可能少于 specFields 的条数）
 */
export function mapSpecs(rawSpecs, specFields) {
  const source = rawSpecs && typeof rawSpecs === 'object' && !Array.isArray(rawSpecs) ? rawSpecs : {};
  const result = {};
  const fields = Array.isArray(specFields) ? specFields : [];

  fields.forEach((field) => {
    if (!field || typeof field.label !== 'string' || !field.label) return;
    const keys = Array.isArray(field.keys) ? field.keys : [];
    for (const key of keys) {
      if (typeof key !== 'string' || !key) continue;
      const value = source[key];
      if (value === null || value === undefined) continue;
      const text =
        typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '';
      if (!text) continue;
      result[field.label] = text;
      break;
    }
  });

  return result;
}

/**
 * 计算相对上次快照的涨跌。
 *
 * 边界处理（都是抓取首轮就会遇到的真实情况）：
 * - 首次运行没有基准 → `prevPrice: null, change: null`，前端显示「—」而不是 0%；
 * - 上次有价、这次没有（缺货）→ `change: null`（不能把 null 当 0 混进涨跌）；
 * - 上次价格是 0（脏数据）→ 不做除法，`change: null`（避免 Infinity）。
 *
 * @param {unknown} price 本次价格
 * @param {unknown} prevPrice 上次价格
 * @returns {{prevPrice: number|null, change: number|null}} change 为小数，保留 4 位
 */
export function computeChange(price, prevPrice) {
  const next = toNumber(price);
  const prev = toNumber(prevPrice);
  if (next === null || prev === null || prev <= 0) {
    return { prevPrice: prev, change: null };
  }
  return { prevPrice: prev, change: Number(((next - prev) / prev).toFixed(4)) };
}

/**
 * 从「上一次的 components.json」里建 id → 价格 的索引。
 * 文件缺失、结构损坏、价格是 null 都不影响：拿不到的 id 就是「没有基准」。
 *
 * @param {unknown} doc 上一次的快照
 * @returns {Map<string, number>}
 */
export function buildPrevPriceIndex(doc) {
  const index = new Map();
  const categories = doc && typeof doc === 'object' && Array.isArray(doc.categories) ? doc.categories : [];
  categories.forEach((category) => {
    const items = Array.isArray(category?.items) ? category.items : [];
    items.forEach((item) => {
      const id = typeof item?.id === 'string' ? item.id : '';
      const price = toNumber(item?.price);
      if (!id || price === null) return;
      index.set(id, price);
    });
  });
  return index;
}

/* ------------------------------------------------------------------------ *
 * 历史价格基线（data/component-history.json）
 *
 * 为什么需要一份独立的历史文件：
 * 涨跌原本对比「上一轮快照」，而两轮只隔 12 小时 —— PCPartPicker 的「美国零售最低价」
 * 在 12 小时内绝大多数不动，于是 90% 以上的行算出的 change 恰好是 0，整列看起来就像坏了。
 * 更糟的是 CI 排队重跑（concurrency: cancel-in-progress: false）时，第二轮读到的
 * 「上一轮快照」其实是几分钟前刚提交的那一轮，基线直接等于当前价，整表全 0。
 *
 * 把每一轮的价格按「天」固化到一个独立的文件里，7 天前 vs 今天才有意义；
 * 「一天一个槽位」顺带解决了同日多轮互相覆盖的问题 —— 同一天只保留最后一轮的价格，
 * 几分钟内跑两轮不会产生两个只差 5 分钟的样本。
 * ------------------------------------------------------------------------ */

/** 历史库默认保留天数（30 天 × 1000 商品 ≈ 3 万个数字，紧凑写盘 < 1MB） */
export const HISTORY_RETENTION_DAYS = 30;

/** 涨跌对比的目标窗口（天） */
export const CHANGE_BASIS_WINDOW_DAYS = 7;

/** 退化为「上一轮快照」时假定的间隔：两轮 cron 相隔 12 小时 */
export const PREVIOUS_SNAPSHOT_BASIS_DAYS = 0.5;

/**
 * 「基准价可能异常」的波动阈值（小数，0.5 = 50%）。
 *
 * 为什么是 50%：这是**美国零售最低价**，不是二手成交价也不是闪购价。
 * 7 天里真实涨跌超过一半的情况极少见（真降价会伴随换代 / 清仓，通常也能在下一轮延续），
 * 越线更可能是上游给了残次品价、变体价（不同容量 / 颜色）或组合价 ——
 * 例如某个 27 寸 OLED 显示器一天里从 $906.99 跳到 $2699。
 *
 * 越过这条线**只打标记，不删数据、不改数值**：我们无法判断哪个价才是错的，
 * 篡改数值或藏起该行等于替用户做了错误的决定；标记 + 写清基准日，
 * 让用户自己看出「这条涨跌可能是脏数据」才是诚实的做法。
 */
export const SUSPECT_CHANGE_THRESHOLD = 0.5;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 把任意时间值归一成 UTC 日期 `YYYY-MM-DD`；非法值返回 null。
 *
 * 为什么统一用 UTC 而不是本地时区：CI 机器是 UTC、开发者可能在任何时区，
 * 而历史槽位必须两边算出同一天，否则同一轮抓取会被写成两个不同的日期。
 *
 * @param {unknown} value ISO 串 / 'YYYY-MM-DD' / 毫秒数 / Date
 * @returns {string|null}
 */
export function toUtcDay(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string') {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
    if (!match) return null;
    const day = `${match[1]}-${match[2]}-${match[3]}`;
    const parsed = new Date(`${day}T00:00:00.000Z`);
    if (Number.isNaN(parsed.getTime())) return null;
    // 拒绝 2026-02-31 这类「看似合法、实际会被 Date 顺延到 3 月」的日期：
    // 顺延后写进历史会凭空多出一个不存在的交易日
    return parsed.toISOString().slice(0, 10) === day ? day : null;
  }
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}

/**
 * 日期整体平移若干天（负数向前）。
 * @param {unknown} day
 * @param {number} offsetDays
 * @returns {string|null}
 */
export function shiftUtcDay(day, offsetDays) {
  const base = toUtcDay(day);
  const offset = Number(offsetDays);
  if (!base || !Number.isFinite(offset)) return null;
  return new Date(Date.parse(`${base}T00:00:00.000Z`) + offset * DAY_MS).toISOString().slice(0, 10);
}

/**
 * 两个日期相差多少天（to - from）。
 * @param {unknown} from
 * @param {unknown} to
 * @returns {number|null}
 */
export function diffUtcDays(from, to) {
  const start = toUtcDay(from);
  const end = toUtcDay(to);
  if (!start || !end) return null;
  return Math.round(
    (Date.parse(`${end}T00:00:00.000Z`) - Date.parse(`${start}T00:00:00.000Z`)) / DAY_MS
  );
}

/**
 * 历史库的行键：`分类key:商品id`。
 *
 * 为什么不用纯商品 id：不同分类的商品偶尔会撞 id（上游 id 是短哈希），
 * 带上分类前缀后，孤立硬盘和整机里的一条内存不会互相污染价格曲线。
 *
 * @param {string} categoryKey
 * @param {string} id
 * @returns {string}
 */
export function historyKey(categoryKey, id) {
  const category = typeof categoryKey === 'string' ? categoryKey.trim() : '';
  const itemId = typeof id === 'string' ? id.trim() : '';
  if (!itemId) return '';
  return category ? `${category}:${itemId}` : itemId;
}

/**
 * 拆回 `{ categoryKey, id }`（只在需要把行键还原成商品 id 时用）。
 * @param {string} key
 * @returns {{categoryKey: string, id: string}}
 */
export function splitHistoryKey(key) {
  const text = typeof key === 'string' ? key.trim() : '';
  const at = text.indexOf(':');
  if (at <= 0) return { categoryKey: '', id: text };
  return { categoryKey: text.slice(0, at), id: text.slice(at + 1) };
}

/**
 * 归一化保留天数。
 * @param {unknown} value
 * @returns {number}
 */
function normalizeRetention(value) {
  const days = Number(value);
  if (!Number.isFinite(days) || days <= 0) return HISTORY_RETENTION_DAYS;
  return Math.max(1, Math.floor(days));
}

/**
 * 把任意输入（可能是 null / 损坏的 JSON / 手工编辑过的文件）整理成合法历史库。
 *
 * 三条自我修复规则：
 * 1. 非法日期、重复日期直接丢弃（重复时保留先出现的列）；
 * 2. `dates` 一律升序，`prices` 的列跟着一起重排 —— 只排序日期不动列，会让每天的价错位；
 * 3. 每行长度强制等于 `dates.length`，缺列补 null。
 *
 * @param {unknown} raw
 * @returns {{version: number, updatedAt: string|null, retentionDays: number, dates: string[], ids: string[], prices: Array<Array<number|null>>}}
 */
export function normalizeHistory(raw) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const retentionDays = normalizeRetention(source.retentionDays);
  const rawDates = Array.isArray(source.dates) ? source.dates : [];
  const rawIds = Array.isArray(source.ids) ? source.ids : [];
  const rawPrices = Array.isArray(source.prices) ? source.prices : [];

  const seen = new Set();
  const columns = [];
  rawDates.forEach((value, index) => {
    const day = toUtcDay(value);
    if (!day || seen.has(day)) return;
    seen.add(day);
    columns.push({ day, index });
  });
  columns.sort((left, right) => (left.day < right.day ? -1 : left.day > right.day ? 1 : 0));

  let dates = columns.map((column) => column.day);
  let ids = [];
  let prices = [];

  rawIds.forEach((value, index) => {
    const key = typeof value === 'string' ? value.trim() : '';
    if (!key) return;
    const row = Array.isArray(rawPrices[index]) ? rawPrices[index] : [];
    ids.push(key);
    prices.push(columns.map((column) => toNumber(row[column.index])));
  });

  if (dates.length > retentionDays) {
    const drop = dates.length - retentionDays;
    dates = dates.slice(drop);
    prices = prices.map((row) => row.slice(drop));
  }

  return {
    version: 1,
    updatedAt: typeof source.updatedAt === 'string' && source.updatedAt ? source.updatedAt : null,
    retentionDays,
    dates,
    ids,
    prices,
  };
}

/**
 * 把「本轮抓到的价格」写入历史库（不可变：返回新对象，便于单测直接对照）。
 *
 * @param {unknown} history 现有历史库（null / 损坏都当作空库）
 * @param {unknown} date 该轮对应的 UTC 日期 `YYYY-MM-DD`
 * @param {Map<string, number|null>} priceById 行键（`分类key:商品id`）→ 价格
 * @param {number} [retentionDays]
 * @returns {object} 新的历史库
 */
export function upsertHistorySample(history, date, priceById, retentionDays = HISTORY_RETENTION_DAYS) {
  const base = normalizeHistory(history);
  const limit = normalizeRetention(retentionDays);
  const day = toUtcDay(date);
  const source = priceById instanceof Map ? priceById : new Map();
  if (!day) return { ...base, retentionDays: limit };

  let dates = base.dates.slice();
  let ids = base.ids.slice();
  let prices = base.prices.map((row) => row.slice());

  let column = dates.indexOf(day);
  if (column === -1) {
    // 正常情况是追加到末尾；但补跑历史日期（手动 --only 回填）也要保持升序，
    // 所以按日期找到插入点，并给每行补一个空槽
    let insertAt = dates.length;
    for (let index = 0; index < dates.length; index += 1) {
      if (dates[index] > day) {
        insertAt = index;
        break;
      }
    }
    dates.splice(insertAt, 0, day);
    prices.forEach((row) => row.splice(insertAt, 0, null));
    column = insertAt;
  }

  const rowOf = new Map(ids.map((id, index) => [id, index]));
  source.forEach((value, rawKey) => {
    const key = typeof rawKey === 'string' ? rawKey.trim() : '';
    if (!key) return;
    const price = toNumber(value);
    // null / 非法价不写入：宁可留空槽，也不能把「今天没报价」写成「今天 0 元」，
    // 否则 7 天后算涨跌会得到除以 0 的 Infinity
    if (price === null) return;
    let rowIndex = rowOf.get(key);
    if (rowIndex === undefined) {
      rowIndex = prices.length;
      rowOf.set(key, rowIndex);
      ids.push(key);
      prices.push(new Array(dates.length).fill(null));
    }
    prices[rowIndex][column] = price;
  });

  if (dates.length > limit) {
    const drop = dates.length - limit;
    dates = dates.slice(drop);
    prices = prices.map((row) => row.slice(drop));
  }

  // 整行都已经没有价格（商品下架很久、样本又被裁掉了）时删掉这一行：
  // 否则 30 天窗口里不断换新的商品会让 ids 只增不减，历史库一年后膨胀到没法看。
  // 删行不影响结果 —— 取不到历史价时本来就退回上一轮快照。
  const keptIds = [];
  const keptPrices = [];
  ids.forEach((id, index) => {
    const row = prices[index];
    if (!row.some((value) => value !== null)) return;
    keptIds.push(id);
    keptPrices.push(row);
  });
  ids = keptIds;
  prices = keptPrices;

  return { version: 1, updatedAt: base.updatedAt, retentionDays: limit, dates, ids, prices };
}

/**
 * 选涨跌基准日（纯函数，规则见下）。
 *
 * 选择顺序（越靠前越优先）：
 * 1. 候选 = 所有「至少 1 天前」的样本（今天刚写的样本不能当基准，否则 change 恒为 0）；
 * 2. 恰好在 `today - windowDays` 那一天 → 直接用；
 * 3. 否则取与目标「天差绝对值」最小的那天，平局取更早的一天（宁可多算一天，不臆造空档）；
 * 4. 候选为空（历史只有今天 / 空库）→ 退化为「上一轮快照」（days = 0.5）；
 * 5. 上一轮也拿不到 → 由调用方给出 `prevPrice: null, change: null`。
 *
 * @param {unknown} history
 * @param {unknown} today UTC 日期
 * @param {{windowDays?: number}} [options]
 * @returns {{date: string|null, days: number, method: 'history'|'previous-snapshot'}}
 */
export function selectBasisDate(history, today, options = {}) {
  const doc = normalizeHistory(history);
  const todayDay = toUtcDay(today);
  const requested = Number(options?.windowDays);
  const windowDays = Number.isFinite(requested) && requested > 0 ? Math.max(1, Math.floor(requested)) : CHANGE_BASIS_WINDOW_DAYS;

  if (!todayDay) return { date: null, days: PREVIOUS_SNAPSHOT_BASIS_DAYS, method: 'previous-snapshot' };

  // diffUtcDays(sample, today) 才是「距今几天」（to - from），反过来会得到负数，
  // 结果是「所有样本都被当成未来」→ 候选为空 → 永远退化成上一轮快照
  const candidates = doc.dates.filter((day) => {
    const gap = diffUtcDays(day, todayDay);
    return gap !== null && gap >= 1;
  });
  if (candidates.length === 0) {
    return { date: null, days: PREVIOUS_SNAPSHOT_BASIS_DAYS, method: 'previous-snapshot' };
  }

  const target = shiftUtcDay(todayDay, -windowDays);
  if (target && candidates.includes(target)) return { date: target, days: windowDays, method: 'history' };

  let best = candidates[0];
  let bestGap = Math.abs(diffUtcDays(target, best) ?? Number.POSITIVE_INFINITY);
  for (const candidate of candidates.slice(1)) {
    const gap = Math.abs(diffUtcDays(target, candidate) ?? Number.POSITIVE_INFINITY);
    // 平局取更早的一天（diff > 0 表示 candidate 比 best 更早）
    const earlier = (diffUtcDays(candidate, best) ?? 0) > 0;
    if (gap < bestGap || (gap === bestGap && earlier)) {
      best = candidate;
      bestGap = gap;
    }
  }
  return { date: best, days: diffUtcDays(best, todayDay) ?? PREVIOUS_SNAPSHOT_BASIS_DAYS, method: 'history' };
}

/**
 * 把「待算涨跌的商品」整理成 `{ key, id }` 列表。
 * 支持三种写法：`'cpu:g94BD3'`、`'g94BD3'`、`{ categoryKey, id }` / `{ key }`。
 * @param {unknown} ids
 * @returns {Array<{key: string, id: string}>}
 */
function normalizeBaselineIds(ids) {
  const list = Array.isArray(ids) ? ids : [];
  const result = [];
  const seen = new Set();
  list.forEach((entry) => {
    let key = '';
    let id = '';
    if (typeof entry === 'string') {
      const text = entry.trim();
      if (!text) return;
      const parts = splitHistoryKey(text);
      id = parts.id;
      key = parts.categoryKey ? text : id;
    } else if (entry && typeof entry === 'object') {
      id = typeof entry.id === 'string' ? entry.id.trim() : '';
      if (!id) return;
      const categoryKey = typeof entry.categoryKey === 'string' && entry.categoryKey.trim()
        ? entry.categoryKey.trim()
        : typeof entry.category === 'string' ? entry.category.trim() : '';
      key = typeof entry.key === 'string' && entry.key.trim() ? entry.key.trim() : historyKey(categoryKey, id);
    }
    if (!id || !key || seen.has(key)) return;
    seen.add(key);
    result.push({ key, id });
  });
  return result;
}

/**
 * 为一批商品取历史基准价。
 *
 * 逐商品的取值顺序：
 * 1. `basisDate` 当天该商品的价格；
 * 2. 当天缺价 → 向**更早**的日期找该商品最近的有价样本（仍然至少 1 天前）——
 *    这样「今天才上榜、昨天没报价」的商品不会凭空算出涨跌；
 * 3. 历史里都没有 → 退回上一轮快照价（`date: null`，`days: 0.5`）；
 * 4. 上一轮也没有 → `price: null`，前端显示 `—`。
 *
 * @param {unknown} history
 * @param {Array<string|{key?: string, categoryKey?: string, id?: string}>} ids
 * @param {unknown} basisDate `selectBasisDate` 给出的基准日；null 表示历史不足
 * @param {Map<string, number>} [prevIndex] 上一轮快照的 id → 价格
 * @param {{today?: unknown}} [options] 传 today 才能算出每条的 `days`
 * @returns {Map<string, {price: number|null, date: string|null, days: number|null}>}
 */
export function buildHistoryBaseline(history, ids, basisDate, prevIndex = new Map(), options = {}) {
  const doc = normalizeHistory(history);
  const prev = prevIndex instanceof Map ? prevIndex : new Map();
  const todayDay = toUtcDay(options?.today);
  let basis = toUtcDay(basisDate);
  // 兜底：基准日必须是「至少 1 天前」。调用方（selectBasisDate）本该保证这一点，
  // 但一旦有人直接传了今天，整列 change 会立刻全是 0 —— 这正是我们要修的病，
  // 所以这里宁可退化为上一轮快照，也不接受「今天 vs 今天」。
  if (basis && todayDay) {
    const gap = diffUtcDays(basis, todayDay);
    if (gap === null || gap < 1) basis = null;
  }
  const dateColumn = new Map(doc.dates.map((day, index) => [day, index]));
  const idRow = new Map(doc.ids.map((id, index) => [id, index]));

  const result = new Map();
  normalizeBaselineIds(ids).forEach(({ key, id }) => {
    let price = null;
    let sampleDate = null;

    if (basis && dateColumn.has(basis)) {
      const column = dateColumn.get(basis);
      const rowIndex = idRow.get(key);
      if (rowIndex !== undefined) {
        const value = doc.prices[rowIndex]?.[column];
        if (value !== null && value !== undefined) {
          price = value;
          sampleDate = basis;
        } else {
          // 当天缺价：向更早的日期找该商品最近的有价样本
          for (let earlier = column - 1; earlier >= 0; earlier -= 1) {
            const earlierDate = doc.dates[earlier];
            const gap = todayDay ? diffUtcDays(earlierDate, todayDay) : null;
            // 向前找也必须「至少 1 天前」：今天的样本当基准就是 change = 0 的老问题
            if (gap !== null && gap < 1) continue;
            const candidate = doc.prices[rowIndex]?.[earlier];
            if (candidate !== null && candidate !== undefined) {
              price = candidate;
              sampleDate = earlierDate;
              break;
            }
          }
        }
      }
    }

    if (price !== null && sampleDate) {
      result.set(id, {
        price,
        date: sampleDate,
        days: todayDay ? diffUtcDays(sampleDate, todayDay) : null,
      });
      return;
    }

    const prevPrice = toNumber(prev.get(id));
    if (prevPrice !== null) {
      result.set(id, { price: prevPrice, date: null, days: PREVIOUS_SNAPSHOT_BASIS_DAYS });
      return;
    }

    result.set(id, { price: null, date: null, days: null });
  });

  return result;
}

/**
 * 把「基准」的两种形态（纯价格数字 / `{price, date, days}`）统一成同一种。
 * 保留纯数字形态是为了兼容 `buildPrevPriceIndex` 的调用方。
 *
 * @param {unknown} value
 * @param {number|null} [fallbackDays]
 * @returns {{price: number|null, date: string|null, days: number|null}}
 */
function resolveBasisEntry(value, fallbackDays = null) {
  if (value && typeof value === 'object') {
    return {
      price: toNumber(value.price),
      date: toUtcDay(value.date),
      days: toNumber(value.days) ?? toNumber(fallbackDays),
    };
  }
  const price = toNumber(value);
  if (price === null) return { price: null, date: null, days: null };
  const days = toNumber(fallbackDays);
  return { price, date: null, days: days === null ? PREVIOUS_SNAPSHOT_BASIS_DAYS : days };
}

/**
 * 归一化单个商品（上游 products[] 的一项）。
 * @param {unknown} raw
 * @param {Array<{label: string, keys: string[]}>} [specFields]
 * @param {Map<string, number|{price: number|null, date?: string|null, days?: number|null}>} [prevIndex]
 *   值可以是纯价格（上一轮快照），也可以是 `{price, date, days}`（历史基线）
 * @param {{basisDays?: number|null}} [options]
 * @returns {object|null} 没有 id 的条目返回 null（无法去重、也无法做涨跌基准）
 */
export function normalizeProduct(raw, specFields = [], prevIndex = new Map(), options = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!id) return null;

  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id;
  const price = toNumber(raw.price);
  const prevMap = prevIndex instanceof Map ? prevIndex : new Map();
  const basis = resolveBasisEntry(prevMap.get(id), options?.basisDays);
  const { prevPrice, change } = computeChange(price, basis.price);

  return {
    id,
    name,
    url: typeof raw.url === 'string' ? raw.url : '',
    image: typeof raw.image === 'string' ? raw.image : '',
    price,
    prevPrice,
    change,
    // prevDate / changeBasisDays 让前端能写出「4 天前 $127.27（2026-12-03）」，
    // 而不是含糊的「上次」—— 用户看到 0.0% 时必须能自己判断基准有多远
    prevDate: basis.date,
    changeBasisDays: basis.days,
    // 单次波动过大时只标记，不修改 price / prevPrice / change，也不影响排序：
    // change 为 null（没基准 / 本次无报价）时必须是 false，绝不能让 null 混成「异常」
    suspect: change !== null && Math.abs(change) >= SUSPECT_CHANGE_THRESHOLD,
    rating: toNumber(raw.rating),
    ratingCount: toNumber(raw.rating_count ?? raw.ratingCount),
    brand: typeof raw.brand === 'string' && raw.brand.trim() ? raw.brand.trim() : inferBrand(name),
    specs: mapSpecs(raw.specs, specFields),
  };
}

/**
 * 分类内排序：有报价的在前（热度降序），无报价的整段沉到最后。
 *
 * 为什么无报价的要沉底而不是删掉：保留商品名能让用户知道「这个型号在库里、只是暂时没报价」；
 * 但让它参与价格排序会把 null 当成 0，表格上就会出现一堆无价商品夹在中间。
 *
 * @param {object[]} items
 * @returns {object[]} 新数组
 */
export function sortComponentItems(items) {
  const list = Array.isArray(items) ? items.slice() : [];
  return list.sort((left, right) => {
    const priceA = toNumber(left?.price);
    const priceB = toNumber(right?.price);
    if (priceA === null && priceB !== null) return 1;
    if (priceB === null && priceA !== null) return -1;
    const countA = toNumber(left?.ratingCount);
    const countB = toNumber(right?.ratingCount);
    if ((countA ?? -1) !== (countB ?? -1)) return (countB ?? -1) - (countA ?? -1);
    return String(left?.name || '').localeCompare(String(right?.name || ''), 'en');
  });
}

/**
 * 组装单个分类的快照块。
 * @param {{
 *   category: object,
 *   payload: object|null,
 *   prevIndex?: Map<string, number>,
 *   basisById?: Map<string, {price: number|null, date: string|null, days: number|null}>|null,
 *   basisDays?: number|null,
 *   fetchedAt?: string,
 * }} options
 *   `basisById` 优先于 `prevIndex`：前者是历史基线（带日期），后者是上一轮快照（只有价格）。
 * @returns {object|null}
 */
export function buildCategoryBlock(options) {
  const {
    category,
    payload,
    prevIndex = new Map(),
    basisById = null,
    basisDays = null,
    fetchedAt = new Date().toISOString(),
  } = options || {};
  if (!category || typeof category.key !== 'string') return null;

  const basisSource = basisById instanceof Map ? basisById : prevIndex;
  const products = payload && Array.isArray(payload.products) ? payload.products : [];
  const byId = new Map();
  for (const raw of products) {
    const item = normalizeProduct(raw, category.specFields, basisSource, { basisDays });
    if (item && !byId.has(item.id)) byId.set(item.id, item);
  }
  const items = sortComponentItems([...byId.values()]);

  const configured = Array.isArray(category.specFields) ? category.specFields : [];

  // 只保留「在本轮数据里真的有值」的规格列。
  // 上游每类只给 4–6 个字段，而且偶尔整段字段会消失（例如某天主板不再返回 Chipset）；
  // 若照抄配置，页面就会出现一整列全是「—」的死列，比少一列更难看。
  // 阈值取 5%：偶发一两条有值不算一列（那种列看不出任何规律，纯噪声）。
  const minHits = Math.max(1, Math.ceil(items.length * 0.05));
  const hits = new Map();
  items.forEach((item) => {
    Object.keys(item.specs || {}).forEach((label) => {
      hits.set(label, (hits.get(label) || 0) + 1);
    });
  });
  const specLabels = configured
    .filter((field) => (hits.get(field.label) || 0) >= minHits)
    .map((field) => field.label);

  return {
    key: category.key,
    name: category.name,
    group: category.group,
    sortHint: category.sortHint,
    // specLabels 必须写进快照：表头顺序由 specFields 决定，
    // 而每个商品的 specs 可能缺列，前端无法从数据反推完整表头
    specLabels,
    total: toNumber(payload?.total),
    count: items.length,
    fetchedAt,
    items,
  };
}

export async function collectProductPages(loadPage, pageLimit = 1) {
  const products = [];
  let total = null;
  let requests = 0;
  let credits = 0;

  for (let page = 1; page <= pageLimit; page += 1) {
    try {
      const { payload, requests: pageRequests } = await loadPage(page);
      requests += pageRequests;
      credits += toNumber(payload?.credits_used) ?? 1;
      if (!Array.isArray(payload?.products)) throw new Error('接口响应缺少商品列表');
      total ??= toNumber(payload.total);
      products.push(...payload.products);
      if (!payload.products.length || (total !== null && products.length >= total)) break;
    } catch (error) {
      return {
        error: `第 ${page} 页：${error?.message || error}`,
        requests: requests + (toNumber(error?.attempts) ?? 0),
        credits,
      };
    }
  }
  return { payload: { products, total }, requests, credits };
}

/**
 * 归一化文档级的涨跌基准说明。
 *
 * 为什么要写进快照而不是让前端自己猜：前端既没有历史文件也不该知道抓取细节，
 * 「这一列涨跌到底跟哪天比」必须跟着数据一起走，否则用户只能靠猜。
 *
 * @param {unknown} value
 * @returns {{windowDays: number, usedDate: string|null, usedDays: number|null, method: 'history'|'previous-snapshot'|'none'}}
 */
export function normalizeChangeBasis(value) {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const method =
    raw.method === 'history' || raw.method === 'previous-snapshot' ? raw.method : 'none';
  const usedDays = toNumber(raw.usedDays);
  return {
    windowDays: toNumber(raw.windowDays) ?? CHANGE_BASIS_WINDOW_DAYS,
    usedDate: toUtcDay(raw.usedDate),
    usedDays: usedDays === null ? (method === 'history' ? null : PREVIOUS_SNAPSHOT_BASIS_DAYS) : usedDays,
    method,
  };
}

/**
 * 重算「沿用上一次快照」的分类块里每一行的涨跌。
 *
 * 为什么必须重算：某个分类本轮抓取失败时，主流程会把上一次的 block 原样塞进结果，
 * 而 block 里每行的 `change / prevPrice / prevDate / changeBasisDays / suspect` 都是**上一轮的旧值**。
 * 一旦这个分类连续失败几天，那个 Tab 就会整列回到修复前的 `0.0%` 和过期日期 ——
 * 用户会以为「涨跌全 0」的毛病又回来了。
 *
 * 三条硬规则：
 * 1. 基准相对**这个 block 自己的快照日期**（`fetchedAt`）选取，而不是今天 ——
 *    这些价格本来就是旧的，拿今天的基准去比等于撒谎（也会把「几天没更新」伪装成「没涨没跌」）；
 * 2. 绝不允许把「当前这一轮的价格索引」当 prevIndex 传进来：那是用今天的价去比旧价，方向反了。
 *    所以本函数只接受历史库，内部固定用空 Map 作为兜底；
 * 3. 拿不到基准时 `prevPrice / change / prevDate / changeBasisDays` 一律 null、`suspect` 为 false。
 *    宁可让前端显示 `—`，也不能显示一个假的 `0.0%`。
 *
 * @param {object} block 上一次快照里的分类块（结构同 buildCategoryBlock 的产物）
 * @param {{history?: unknown}} [options]
 * @returns {object|null} 新的 block（不修改入参）
 */
export function rebuildCarriedOver(block, options = {}) {
  if (!block || typeof block !== 'object') return null;
  const items = Array.isArray(block.items) ? block.items : [];
  const history = options.history;
  const blockDay = toUtcDay(block.fetchedAt);

  // 没有 fetchedAt（老快照 / 手工数据）就彻底不给基准：连「哪天」都不知道，算出来的涨跌没有意义
  const basis = blockDay ? selectBasisDate(history, blockDay, { windowDays: CHANGE_BASIS_WINDOW_DAYS }) : null;
  const baseline = blockDay && basis
    ? buildHistoryBaseline(
        history,
        items.map((item) => ({ categoryKey: block.key, id: item?.id })),
        basis.date,
        new Map(),
        { today: blockDay }
      )
    : new Map();

  return {
    ...block,
    items: items.map((item) => {
      const entry = baseline.get(item?.id);
      const prevPrice = entry ? toNumber(entry.price) : null;
      const { change } = computeChange(item?.price, prevPrice);
      return {
        ...item,
        prevPrice: change === null ? null : prevPrice,
        change,
        prevDate: change === null ? null : entry?.date ?? null,
        changeBasisDays: change === null ? null : entry?.days ?? null,
        suspect: change !== null && Math.abs(change) >= SUSPECT_CHANGE_THRESHOLD,
      };
    }),
  };
}

/**
 * 为「本轮没有刷新」的分类准备要沿用的 block：重算涨跌 + 打上 `carriedOver` 标记。
 *
 * 两类调用方都走这里，避免其中一处忘了重算：
 * 1. 抓取失败的分类（沿用上一次的 block）；
 * 2. `--only=cpu,case` 这类手动局刷时**没被请求**的分类 —— 它们同样没刷新，
 *    原样推旧 block 的话，那些 Tab 会一直保留修复前的 `0.0%` 和 `prevDate: undefined`。
 *
 * `carriedOver: true` 对两种情形都是准确的语义（这份数据本轮确实没刷新），
 * 前端 tooltip 会如实写「本轮该分类未更新…」，而不是把没基准的行说成「首次快照」。
 *
 * @param {object} previous 上一次快照里的分类块
 * @param {{history?: unknown}} [options]
 * @returns {object|null} 新的 block（带 carriedOver: true）；入参非法时返回 null，由调用方兜底
 */
export function carryOverBlock(previous, options = {}) {
  const rebuilt = rebuildCarriedOver(previous, options);
  if (!rebuilt) return null;
  return { ...rebuilt, carriedOver: true };
}

/**
 * 归一化要写进快照顶层的 `fx` 块（美元 → 人民币折算口径）。
 *
 * 为什么写盘前还要再校验一遍：这份数据是「乘进每一个价格」的乘数，
 * 一旦哪天降级逻辑写错、把 0 或 NaN 写进文件，前端就会整列显示 ≈¥0 / ≈¥NaN。
 * 宁可整块不写（前端会自动不显示折算），也不能把一个错乘数留在仓库里。
 *
 * @param {unknown} raw resolveFx 的产物（或手工编辑过的 fx）
 * @returns {{from: string, to: string, rate: number, asOf: string|null, source: string, stale: boolean}|null}
 */
export function normalizeFxSnapshot(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rate = toNumber(raw.rate);
  if (rate === null || rate <= 0) return null;
  return {
    from: typeof raw.from === 'string' && raw.from ? raw.from : 'USD',
    to: typeof raw.to === 'string' && raw.to ? raw.to : 'CNY',
    rate,
    // asOf 只收严格日期：前端提示行会把它原样拼进「（2026-12-07）」
    asOf: toUtcDay(raw.asOf),
    source: typeof raw.source === 'string' && raw.source ? raw.source : 'fallback',
    stale: raw.stale === true,
  };
}

/**
 * 组装整份 components.json。
 * @param {object[]} blocks buildCategoryBlock 的结果数组（已过滤 null）
 * @param {{
 *   now?: string|number|Date,
 *   requests?: number,
 *   creditsUsed?: number,
 *   failed?: string[],
 *   changeBasis?: {windowDays?: number, usedDate?: string|null, usedDays?: number|null, method?: string},
 *   fx?: object|null,
 * }} [options]
 * @returns {object}
 */
export function buildComponentsDoc(blocks, options = {}) {
  const categories = Array.isArray(blocks) ? blocks.filter(Boolean) : [];
  const rawNow = options.now === undefined ? Date.now() : options.now;
  const date = rawNow instanceof Date ? rawNow : new Date(rawNow);
  const generatedAt = Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
  const fx = normalizeFxSnapshot(options.fx);

  return {
    generatedAt,
    source: { ...COMPONENTS_SOURCE },
    note: COMPONENTS_NOTE,
    // 口径必须跟着数据走：这一列涨跌是「对比 7 天前」还是「对比上一轮」，由这里说了算
    changeBasis: normalizeChangeBasis(options.changeBasis),
    // 折算口径同理：前端不猜汇率，只读这里。没有 fx 时整个字段不出现（而不是写 null），
    // 老快照与示例数据因此天然是「无折算」形态，不需要另写一套判断
    ...(fx ? { fx } : {}),
    usage: {
      requests: toNumber(options.requests) ?? categories.length,
      creditsUsed: toNumber(options.creditsUsed) ?? categories.length,
    },
    failedCategories: Array.isArray(options.failed) ? options.failed.slice() : [],
    categories,
  };
}

/**
 * 产物结构校验（抓取脚本写盘前、来 workflow 校验步骤都用它）。
 * 只校验「够不够画页面」：至少一个分类、且至少一个分类有商品。
 * @param {unknown} doc
 * @returns {boolean}
 */
export function isValidComponentsDoc(doc) {
  if (!doc || typeof doc !== 'object') return false;
  const categories = Array.isArray(doc.categories) ? doc.categories : [];
  if (categories.length === 0) return false;
  return categories.some((category) => Array.isArray(category?.items) && category.items.length > 0);
}

/**
 * 拼接口 URL（--dry-run 与单测都用它，保证「打印的 URL」就是「实际请求的 URL」）。
 * @param {string} categoryKey
 * @param {number} [page]
 * @param {string} [base] 可覆盖基址（本地自测用 mock 服务，线上不传）
 * @returns {string}
 */
export function buildProductsUrl(categoryKey, page = 1, base = API_BASE) {
  const params = new URLSearchParams({
    category: typeof categoryKey === 'string' ? categoryKey : '',
    page: String(Number.isFinite(Number(page)) && Number(page) > 0 ? Math.floor(Number(page)) : 1),
  });
  const root = typeof base === 'string' && base.trim() ? base.replace(/\/+$/, '') : API_BASE;
  return `${root}/products?${params.toString()}`;
}

/**
 * 解析命令行参数。
 * @param {string[]} [argv]
 * @returns {{dryRun: boolean, only: string|null, concurrency: number}}
 */
export function parseScriptArgs(argv = []) {
  const args = { dryRun: false, only: null, concurrency: 3 };

  (Array.isArray(argv) ? argv : []).forEach((raw) => {
    const arg = String(raw || '');
    if (arg === '--dry-run' || arg === '-n') {
      args.dryRun = true;
      return;
    }
    if (arg.startsWith('--only=')) {
      const value = arg.slice('--only='.length).trim();
      args.only = value || null;
      return;
    }
    if (arg.startsWith('--concurrency=')) {
      const value = Number(arg.split('=')[1]);
      // 上限压到 5：对方没有速率限制，但并发过高只会让自己先被限流或超时
      if (Number.isFinite(value) && value > 0) args.concurrency = Math.min(5, Math.floor(value));
    }
  });

  return args;
}

/**
 * 并发受限的任务执行器（保持结果顺序与任务顺序一致）。
 *
 * 为什么限制并发：默认 3。10 个分类一次打完既无必要也会让失败重试更难读日志；
 * 串行又太慢（每次请求往返约 1–3 秒）。
 *
 * @template T
 * @param {Array<() => Promise<T>>} tasks
 * @param {number} [limit]
 * @returns {Promise<T[]>}
 */
export async function runWithConcurrency(tasks, limit = 3) {
  const list = Array.isArray(tasks) ? tasks : [];
  const size = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 1;
  const results = new Array(list.length);
  let cursor = 0;

  const worker = async () => {
    while (cursor < list.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await list[index]();
    }
  };

  const workerCount = Math.min(size, list.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

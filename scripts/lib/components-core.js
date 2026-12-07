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

/**
 * 归一化单个商品（上游 products[] 的一项）。
 * @param {unknown} raw
 * @param {Array<{label: string, keys: string[]}>} [specFields]
 * @param {Map<string, number>} [prevIndex]
 * @returns {object|null} 没有 id 的条目返回 null（无法去重、也无法做涨跌基准）
 */
export function normalizeProduct(raw, specFields = [], prevIndex = new Map()) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!id) return null;

  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id;
  const price = toNumber(raw.price);
  const prevMap = prevIndex instanceof Map ? prevIndex : new Map();
  const { prevPrice, change } = computeChange(price, prevMap.get(id));

  return {
    id,
    name,
    url: typeof raw.url === 'string' ? raw.url : '',
    image: typeof raw.image === 'string' ? raw.image : '',
    price,
    prevPrice,
    change,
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
 *   fetchedAt?: string,
 * }} options
 * @returns {object|null}
 */
export function buildCategoryBlock(options) {
  const { category, payload, prevIndex = new Map(), fetchedAt = new Date().toISOString() } = options || {};
  if (!category || typeof category.key !== 'string') return null;

  const products = payload && Array.isArray(payload.products) ? payload.products : [];
  const byId = new Map();
  for (const raw of products) {
    const item = normalizeProduct(raw, category.specFields, prevIndex);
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
 * 组装整份 components.json。
 * @param {object[]} blocks buildCategoryBlock 的结果数组（已过滤 null）
 * @param {{now?: string|number|Date, requests?: number, creditsUsed?: number, failed?: string[]}} [options]
 * @returns {object}
 */
export function buildComponentsDoc(blocks, options = {}) {
  const categories = Array.isArray(blocks) ? blocks.filter(Boolean) : [];
  const rawNow = options.now === undefined ? Date.now() : options.now;
  const date = rawNow instanceof Date ? rawNow : new Date(rawNow);
  const generatedAt = Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();

  return {
    generatedAt,
    source: { ...COMPONENTS_SOURCE },
    note: COMPONENTS_NOTE,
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

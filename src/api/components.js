import { fetchJson, MEMORY_TTL_MS, resolveDataUrl } from './prices.js';
import { toNumber } from '../utils/money.js';

/**
 * 全品类配件的数据层（只读静态 JSON）。
 *
 * 为什么**不**复用 normalize.js 的 buildView：
 * buildView 是按「market」切 GPU / 内存条的 —— 它假设每一行都有 quotes[market]。
 * 而本数据源只有美国零售价（USD），没有闲鱼 / eBay / 日亚之分。
 * 一旦混进 buildView，切到「闲鱼」时这些美元配件会被整段过滤掉，
 * 页面就会出现「明明有数据却空白」的错位。所以这里另起一层：
 * 单一市场、单一货币、独立板块、独立的筛选与排序。
 *
 * 数据源分工（别混用）：
 * - VRAMGlass（prices.json）：显卡 / 内存条，三市场，在售要价中位数；
 * - PCPartPicker（components.json）：其余配件，美国零售最低价，USD。
 *
 * 同样不直连第三方接口：key 只存在于 CI（GitHub Actions Secrets），
 * 前端只消费构建进 dist 的静态文件。
 */

/** 真实快照（Actions 每 12 小时更新） */
export const COMPONENTS_PATH = 'data/components.json';
/** 示例快照（仓库自带，保证「没接 key 也能完整跑起来」） */
export const SAMPLE_COMPONENTS_PATH = 'data/sample-components.json';

/** 单一货币：本口径只有美元 */
export const COMPONENTS_CURRENCY = 'USD';

/** 分组 → 中文小标题（Tab 上的分组标签） */
export const GROUP_LABELS = {
  core: '核心配件',
  peripheral: '外设',
};

/** 排序选项（顺序即按钮顺序） */
export const SORT_MODES = [
  { id: 'popular', label: '热度' },
  { id: 'price-asc', label: '价格↑' },
  { id: 'price-desc', label: '价格↓' },
  { id: 'rating', label: '评分' },
];

/** 默认排序（分类配置没给 sortHint 时兜底） */
export const DEFAULT_SORT = 'popular';

/** 模块级内存缓存：key → { value, at } */
const memoryCache = new Map();

/**
 * 读内存缓存（TTL 默认 5 分钟，与 prices.js 一致）。
 * @param {string} key
 * @param {number} [ttl]
 * @returns {any|null}
 */
function readMemory(key, ttl = MEMORY_TTL_MS) {
  const hit = memoryCache.get(key);
  if (!hit) return null;
  if (!Number.isFinite(hit.at) || Date.now() - hit.at > ttl) {
    memoryCache.delete(key);
    return null;
  }
  return hit.value;
}

/**
 * 写内存缓存。
 * @param {string} key
 * @param {any} value
 * @returns {void}
 */
function writeMemory(key, value) {
  memoryCache.set(key, { value, at: Date.now() });
}

/** 清空内存缓存（测试与手动刷新用） */
export function clearComponentsCache() {
  memoryCache.clear();
}

/**
 * 快照结构校验：至少一个分类且至少一个分类有商品。
 *
 * 这里有意与 scripts/lib/components-core.js 的同名函数各写一份：
 * 前端 bundle 不能 import scripts/ 下的文件（那是 Node 侧脚本，混进来会污染产物），
 * 而这条校验只有 5 行，重复的代价远小于错误的依赖方向。
 *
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
 * 归一化单条商品的涨跌基准日期（`YYYY-MM-DD`），非法值降级为 null。
 * @param {unknown} value
 * @returns {string|null}
 */
function normalizeBasisDate(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

/**
 * 归一化文档级的涨跌基准说明。
 *
 * 这里与 scripts/lib/components-core.js 的 normalizeChangeBasis 各写一份：
 * 前端 bundle 不能 import scripts/ 下的文件（Node 侧脚本混进产物会拖垮构建），
 * 而这层只做「缺字段降级」，重复代价远小于错误的依赖方向。
 *
 * @param {unknown} raw
 * @returns {{windowDays: number, usedDate: string|null, usedDays: number|null, method: 'history'|'previous-snapshot'|'none'}}
 */
export function normalizeChangeBasis(raw) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const method =
    source.method === 'history' || source.method === 'previous-snapshot' ? source.method : 'none';
  const usedDays = toNumber(source.usedDays);
  return {
    // 快照没写窗口（旧版数据 / 示例数据）时按 7 天展示，避免文案出现 undefined
    windowDays: toNumber(source.windowDays) ?? 7,
    usedDate: normalizeBasisDate(source.usedDate),
    usedDays: usedDays === null ? (method === 'history' ? null : 0.5) : usedDays,
    method,
  };
}

/**
 * 把涨跌基准口径渲染成「行内 tooltip 之外」的两处文案片段。
 *
 * 为什么要单独抽出来：面板提示与表头 tooltip 必须和**行内 tooltip 说同一件事**。
 * 历史库不足 7 天时，实际基准是 4 天前（12-03），行内写「4 天前 $127.27（2026-12-03）」，
 * 而面板还写「涨跌对比 7 天前」——同一张表两个天数，用户一眼就能看出矛盾。
 * 所以文案一律跟着**实际基准天数 `usedDays`** 走，`windowDays` 只用来判断「是否已满窗口」。
 *
 * 四种输入（都有单测）：
 * - 满 7 天（`usedDays === windowDays`）→ 简化成「对比 7 天前」，不挂日期（句子别太长）；
 * - 不足 7 天 → 「对比 4 天前（基准 2026-12-03）」；
 * - 退化到上一轮快照 → 「涨跌暂对比上一轮」；
 * - `changeBasis` 缺失 / 老版本数据 → 两段都返回空字符串（不显示，绝不谎称 7 天）。
 *
 * 为什么还要拆出 `phrase`：窄屏防断词要用 `whitespace-nowrap` 把整句锁住，但**前导的「 · 」
 * 必须留在 nowrap 元素外面**。因为 `·`（U+00B7）前面默认不允许断行，若把「 · 涨跌对比 …」
 * 整块锁进 nowrap，浏览器就找不到「更新」后面的合法断点，只能退回去把「更新」拆成
 * 「更 / 新」——断词从「7 天前」转移到「更新」身上，问题看起来修好了其实没修好。
 * 所以分隔符单独成一个文本节点（自带可断的空格），段落里锁住的只有短语本身。
 *
 * @param {unknown} changeBasis 快照里的 `changeBasis`（或已归一化的同结构对象）
 * @returns {{hint: string, phrase: string, headerTitle: string}}
 *   `hint`：panel-hint 后面追加的片段（自带前导「 · 」；空串表示不显示）
 *   `phrase`：`hint` 去掉前导「 · 」的部分，供 `whitespace-nowrap` 包住
 *   `headerTitle`：`<th>涨跌` 的 title（空串表示不挂 tooltip）
 */
export function formatBasisLabel(changeBasis) {
  const basis = normalizeChangeBasis(changeBasis);
  if (basis.method === 'previous-snapshot') {
    const phrase = '涨跌暂对比上一轮';
    return { hint: ` · ${phrase}`, phrase, headerTitle: '对比上一轮快照的最低报价（历史不足 7 天）' };
  }
  if (basis.method !== 'history') return { hint: '', phrase: '', headerTitle: '' };

  const windowDays = basis.windowDays;
  // 只有拿到整数天数才敢写进句子；缺 usedDays（老快照）就退回窗口天数
  const usedDays =
    Number.isFinite(basis.usedDays) && basis.usedDays > 0 ? Math.round(basis.usedDays) : windowDays;

  if (!basis.usedDate || usedDays === windowDays) {
    // 历史已满窗口：不需要再挂日期（「对比 7 天前（基准 …）」反而会让窄屏提示折行）
    const phrase = `涨跌对比 ${usedDays} 天前`;
    return { hint: ` · ${phrase}`, phrase, headerTitle: `对比 ${usedDays} 天前的最低报价` };
  }
  const phrase = `涨跌对比 ${usedDays} 天前（基准 ${basis.usedDate}）`;
  return {
    hint: ` · ${phrase}`,
    phrase,
    headerTitle: `对比 ${usedDays} 天前的最低报价（基准 ${basis.usedDate}）`,
  };
}

/**
 * 人民币折算口径：可用来源的固定集合。
 *
 * 四个 id 与 scripts/lib/fx-rate.js 的产出严格同名，前端只用来决定提示文案的措辞，
 * 不做任何换算判断 —— 换算永远只读 `rate`。
 */
// 与 scripts/lib/fx-rate.js:31 的 FX_SOURCE_IDS 保持同步：新增来源 id 时两处都要加，
// 否则前端会静默落到 'unknown'（文案退化成挂日期的正常档，看不出这是新来源）
const FX_SOURCE_IDS = ['er-api', 'frankfurter', 'previous-snapshot', 'fallback'];

/**
 * 汇率的显示精度：提示行写「1 USD = 6.67 CNY」，并且**参与乘法的就是这个 6.67**。
 *
 * 固定两位的理由和 formatCny 取整一致 —— 这一行讲的是量级，
 * 把 6.674023 原样写进提示行只会让窄屏那行更长、更难读。
 */
const FX_LABEL_DECIMALS = 2;

/**
 * 归一化快照顶层的 `fx`（汇率块），不可用时整块返回 null。
 *
 * 为什么宁可直接丢掉、也不做「缺字段猜一个默认值」：
 * 这个数字会被乘进页面上的每一个价格。rate 是 0 时整列价格会变成 ≈¥0，
 * 是 NaN 时整列变成 ≈¥NaN —— 两种都是「看起来像坏了」的展示，
 * 而完全没有折算次行反而最干净：用户只会看到美元价，不会看到错的人民币价。
 *
 * **返回的 `rate` 已经收敛到提示行写的那个数**（两位小数），不是快照里的原始精度。
 * 这是「对外宣称的口径必须就是实际执行的口径」的强制要求：
 * 提示行写 6.67、页面却按 6.674023 算，用户拿面板上的汇率手算会对不上
 * （$2,699 × 6.674023 = 18,013，而面板写的是 6.67，手算只有 18,002）——
 * 这和「表头写 7 天、行内写 4 天」是同一类自相矛盾，只是金额小一点。
 * 少掉的 0.06% 精度换来「手算能对上」，值得。
 *
 * @param {unknown} rawFx 快照里的 `fx`（rate 是原始精度，由抓取侧保留）
 * @returns {{rate: number, asOf: string|null, source: string, stale: boolean, label: string}|null}
 */
export function normalizeFx(rawFx) {
  const raw = rawFx && typeof rawFx === 'object' && !Array.isArray(rawFx) ? rawFx : {};
  const parsed = toNumber(raw.rate);
  // 硬门槛之一：原始值必须是正数。0 会把所有价格乘成 0，负数会给出负价
  if (parsed === null || parsed <= 0) return null;

  // 收敛到两位小数，并让 rate 与文案里的数字**是同一个值**
  const rateText = parsed.toFixed(FX_LABEL_DECIMALS);
  const rate = Number(rateText);
  // 取整之后必须再判一次：像 0.004 这样的合法正数会被 toFixed(2) 变成 "0.00"，
  // 若直接拿去乘，整列价格又会变成 ≈¥0（契约要闭合，不能留这种口子）
  if (!Number.isFinite(rate) || rate <= 0) return null;

  const source = typeof raw.source === 'string' && raw.source.trim() ? raw.source.trim() : 'fallback';
  const asOf = normalizeBasisDate(raw.asOf);
  // 兜底来源本身就是「不知道当天汇率」，强制标记为 stale，避免文案出现「按兜底汇率折算（某日）」
  const stale = raw.stale === true || source === 'fallback';
  const known = FX_SOURCE_IDS.includes(source) ? source : 'unknown';

  return {
    rate,
    asOf,
    source: known,
    stale,
    // 口径短语与提示行完全同源：面板提示直接把 label 塞进 nowrap 的 span 里，
    // 不再在组件里另写一套句子（否则改一处漏一处，两处说法迟早对不上）
    label: buildFxLabel({ rateText, asOf, source: known, stale }),
  };
}

/**
 * 拼折算口径短语（不含前导「 · 」—— 分隔符与断点由展示层负责）。
 *
 * 三种措辞对应三种可信度，越不可信写得越保守：
 * - 兜底常量：连上一轮快照都没有，写「≈」告诉用户这个数只是量级；
 * - 上一轮汇率：有数但过期，明确写「上一轮汇率」，不挂一个旧日期假装是今天的；
 * - 正常：主源 / 备源拿到的当天汇率，挂上接口返回的日期。
 *
 * @param {{rateText: string, asOf: string|null, source: string, stale: boolean}} props
 * @returns {string} 例如 折算按 1 USD = 6.67 CNY（2026-12-07）
 */
function buildFxLabel({ rateText, asOf, source, stale }) {
  if (source === 'fallback') return `折算按 1 USD ≈ ${rateText} CNY（兜底值）`;
  if (stale) return `折算按 1 USD = ${rateText} CNY（上一轮汇率）`;
  return `折算按 1 USD = ${rateText} CNY（${asOf || '汇率日期未知'}）`;
}

/**
 * 归一化单个商品：字段缺失一律降级为 null / 空值，由展示层决定占位符。
 * @param {unknown} raw
 * @returns {object|null}
 */
export function normalizeComponentItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!id) return null;

  const specs = {};
  if (raw.specs && typeof raw.specs === 'object' && !Array.isArray(raw.specs)) {
    Object.entries(raw.specs).forEach(([label, value]) => {
      if (typeof value === 'string' && value.trim()) specs[label] = value;
      else if (typeof value === 'number' && Number.isFinite(value)) specs[label] = String(value);
    });
  }

  return {
    id,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id,
    url: typeof raw.url === 'string' ? raw.url : '',
    image: typeof raw.image === 'string' ? raw.image : '',
    price: toNumber(raw.price),
    prevPrice: toNumber(raw.prevPrice),
    change: toNumber(raw.change),
    // 基准日期与「距今天数」：前端 tooltip 要靠它们写出「4 天前 $127.27（2026-12-03）」。
    // 退化为上一轮快照时 prevDate 是 null、changeBasisDays 是 0.5（约 12 小时）
    prevDate: normalizeBasisDate(raw.prevDate),
    changeBasisDays: toNumber(raw.changeBasisDays),
    // 异常波动标记：只认真正的 true，其余（字符串 'false' / null / 缺字段）一律 false，
    // 否则示例数据或老快照会莫名其妙多出一堆「基准价可能异常」
    suspect: raw.suspect === true,
    rating: toNumber(raw.rating),
    ratingCount: toNumber(raw.ratingCount ?? raw.rating_count),
    brand: typeof raw.brand === 'string' && raw.brand.trim() ? raw.brand.trim() : '其他',
    specs,
  };
}

/**
 * 归一化分类块（保留快照里的 specLabels 顺序，前端表头直接用它）。
 * @param {unknown} raw
 * @returns {object|null}
 */
export function normalizeComponentCategory(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const key = typeof raw.key === 'string' ? raw.key.trim() : '';
  if (!key) return null;

  const items = (Array.isArray(raw.items) ? raw.items : []).map(normalizeComponentItem).filter(Boolean);
  const specLabels = Array.isArray(raw.specLabels)
    ? raw.specLabels.filter((label) => typeof label === 'string' && label)
    : [];

  // 快照没给 specLabels（老版本数据 / 手工编辑）时，用商品里出现过的规格键按出现顺序补齐，
  // 保证表头最多少一列，但不会整张表没有规格列
  const labels = specLabels.length > 0 ? specLabels : Array.from(new Set(items.flatMap((item) => Object.keys(item.specs))));

  const group = raw.group === 'peripheral' ? 'peripheral' : 'core';

  return {
    key,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : key,
    group,
    groupLabel: GROUP_LABELS[group] || '其他',
    sortHint: typeof raw.sortHint === 'string' ? raw.sortHint : DEFAULT_SORT,
    specLabels: labels,
    total: toNumber(raw.total),
    count: items.length,
    fetchedAt: typeof raw.fetchedAt === 'string' ? raw.fetchedAt : '',
    carriedOver: raw.carriedOver === true,
    items,
  };
}

/**
 * 归一化整份快照的分类列表。
 * @param {unknown} doc
 * @returns {object[]}
 */
export function normalizeComponentCategories(doc) {
  const categories = doc && typeof doc === 'object' && Array.isArray(doc.categories) ? doc.categories : [];
  return categories.map(normalizeComponentCategory).filter(Boolean);
}

/**
 * 前端筛选：品牌（'all' 不过滤）+ 关键词（型号名 / 品牌 / 规格值）。
 * 关键词匹配规格值是有意的 —— 用户会搜 "AM5"、"DDR5"、"144 Hz" 这种规格词，
 * 只搜型号名会让这些搜索全部落空。
 *
 * @param {object[]} rows
 * @param {{brand?: string, query?: string}} [options]
 * @returns {object[]}
 */
function normalizeSearchText(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase();
}

function compactSearchText(value) {
  return value.replace(/[^\p{L}\p{N}]+/gu, '');
}

export function filterComponentRows(rows, options = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const brand = typeof options.brand === 'string' && options.brand ? options.brand : 'all';
  const tokens = normalizeSearchText(options.query).trim().split(/\s+/).map(compactSearchText).filter(Boolean);
  const compactQuery = tokens.join('');

  return list.filter((row) => {
    if (brand !== 'all' && row.brand !== brand) return false;
    if (!compactQuery) return true;
    const fields = [row.name, row.brand, ...Object.values(row.specs || {})].map(normalizeSearchText);
    const compactFields = fields.map(compactSearchText);
    return compactFields.some((field) => field.includes(compactQuery)) ||
      tokens.every((token) => compactFields.some((field) => field.includes(token)));
  });
}

/**
 * 前端排序。
 *
 * 「无报价的行永远排最后」是对所有排序模式统一生效的硬规则：
 * 价格是 null 时任何价格方向都没有意义，把 null 当 0 会让它挤到最便宜的位置，
 * 用户会以为「这台机箱只要 0 美元」。热度 / 评分模式下同样沉底，
 * 保证用户看到的顺序稳定、可解释。
 *
 * @param {object[]} rows
 * @param {string} [mode] 'popular' | 'price-asc' | 'price-desc' | 'rating'
 * @returns {object[]} 新数组
 */
export function sortComponentRows(rows, mode = DEFAULT_SORT) {
  const list = Array.isArray(rows) ? rows.slice() : [];
  const sortMode = SORT_MODES.some((option) => option.id === mode) ? mode : DEFAULT_SORT;

  const countOf = (row) => toNumber(row?.ratingCount) ?? -1;
  const ratingOf = (row) => toNumber(row?.rating);
  const priceOf = (row) => toNumber(row?.price);

  return list.sort((left, right) => {
    const priceA = priceOf(left);
    const priceB = priceOf(right);
    if (priceA === null && priceB !== null) return 1;
    if (priceB === null && priceA !== null) return -1;

    if (sortMode === 'price-asc' || sortMode === 'price-desc') {
      if (priceA !== null && priceB !== null && priceA !== priceB) {
        return sortMode === 'price-asc' ? priceA - priceB : priceB - priceA;
      }
    } else if (sortMode === 'rating') {
      const ratingA = ratingOf(left);
      const ratingB = ratingOf(right);
      if (ratingA !== null && ratingB === null) return -1;
      if (ratingB !== null && ratingA === null) return 1;
      if ((ratingA ?? 0) !== (ratingB ?? 0)) return (ratingB ?? 0) - (ratingA ?? 0);
      if (countOf(left) !== countOf(right)) return countOf(right) - countOf(left);
    } else {
      if (countOf(left) !== countOf(right)) return countOf(right) - countOf(left);
      if ((ratingOf(left) ?? -1) !== (ratingOf(right) ?? -1)) return (ratingOf(right) ?? -1) - (ratingOf(left) ?? -1);
    }

    return String(left?.name || '').localeCompare(String(right?.name || ''), 'en');
  });
}

/**
 * 组装页面上「全品类配件行情」板块的视图模型（纯函数）。
 *
 * @param {unknown} doc components.json（或 sample-components.json）
 * @param {{categoryKey?: string, brand?: string, query?: string, sort?: string}} [options]
 * @returns {{
 *   generatedAt: string, note: string, source: {name: string, url: string}, currency: string,
 *   fx: {rate: number, asOf: string|null, source: string, stale: boolean, label: string}|null,
 *   changeBasis: {windowDays: number, usedDate: string|null, usedDays: number|null, method: string},
 *   categories: object[], activeCategory: object|null, specLabels: string[],
 *   brands: string[], rows: object[], sort: string, brand: string, query: string,
 *   totalRows: number, quotedCount: number, hasItems: boolean, filteredEmpty: boolean,
 * }}
 */
export function buildComponentView(doc, options = {}) {
  const source = doc && typeof doc === 'object' ? doc : {};
  const categories = normalizeComponentCategories(source);

  const requestedKey = typeof options.categoryKey === 'string' ? options.categoryKey : '';
  const activeCategory = categories.find((category) => category.key === requestedKey) || categories[0] || null;
  const allRows = activeCategory ? activeCategory.items : [];

  const brands = Array.from(new Set(allRows.map((row) => row.brand).filter(Boolean))).sort((left, right) =>
    left.localeCompare(right, 'en')
  );

  // 切分类后原本选中的品牌可能不存在（例如 CPU 里没有 ASUS）：静默退回「全部」，
  // 否则用户看到的是空表 + 「没有匹配的配件」，会误以为该分类没数据
  const requestedBrand = typeof options.brand === 'string' && options.brand ? options.brand : 'all';
  const brand = requestedBrand !== 'all' && !brands.includes(requestedBrand) ? 'all' : requestedBrand;

  const query = typeof options.query === 'string' ? options.query : '';
  const sortHint = activeCategory?.sortHint || DEFAULT_SORT;
  const sort = SORT_MODES.some((option) => option.id === options.sort)
    ? options.sort
    : SORT_MODES.some((option) => option.id === sortHint)
      ? sortHint
      : DEFAULT_SORT;

  const rows = sortComponentRows(filterComponentRows(allRows, { brand, query }), sort);

  return {
    generatedAt: typeof source.generatedAt === 'string' ? source.generatedAt : '',
    note: typeof source.note === 'string' ? source.note : '',
    source: {
      name: typeof source.source?.name === 'string' ? source.source.name : 'PCPartPicker',
      url: typeof source.source?.url === 'string' ? source.source.url : 'https://pcpartpicker.com',
      via: typeof source.source?.via === 'string' ? source.source.via : '',
    },
    currency: typeof source.source?.currency === 'string' ? source.source.currency : COMPONENTS_CURRENCY,
    // 人民币折算口径：整块要么可用、要么是 null（null 时页面完全不显示折算，也不写「汇率不可用」）
    fx: normalizeFx(source.fx),
    // 涨跌口径跟着数据走：表头 tooltip 与面板提示都读这里，前端不猜窗口天数
    changeBasis: normalizeChangeBasis(source.changeBasis),
    categories: categories.map((category) => ({
      key: category.key,
      name: category.name,
      group: category.group,
      groupLabel: category.groupLabel,
      count: category.count,
      total: category.total,
      hasItems: category.count > 0,
      sortHint: category.sortHint,
    })),
    activeCategory,
    specLabels: activeCategory ? activeCategory.specLabels : [],
    brands,
    rows,
    sort,
    brand,
    query,
    totalRows: allRows.length,
    quotedCount: allRows.filter((row) => row.price !== null).length,
    hasItems: allRows.length > 0,
    filteredEmpty: allRows.length > 0 && rows.length === 0,
  };
}

/**
 * 加载配件快照，失败时回退示例数据。
 *
 * isSample 必须来自「实际读了哪个文件」，不能在调用处猜 —— 否则会出现
 * 「真实数据配示例提示」这种自相矛盾的展示。
 *
 * @param {{force?: boolean, fetchImpl?: Function}} [options]
 * @returns {Promise<{data: object|null, isSample: boolean, error: string|null, sourceUrl: string}>}
 */
export async function loadComponents(options = {}) {
  const fetchImpl = options.fetchImpl;
  const cacheKey = 'components';
  const allowSample = options.allowSample !== false;
  if (!options.force) {
    const cached = readMemory(cacheKey);
    if (cached && (allowSample || !cached.isSample)) return cached;
  }

  const realUrl = resolveDataUrl(COMPONENTS_PATH);
  let error = null;

  try {
    const doc = await fetchJson(realUrl, { fetchImpl });
    if (!isValidComponentsDoc(doc)) throw new Error('配件快照结构异常');
    const result = { data: doc, isSample: false, error: null, sourceUrl: realUrl };
    writeMemory(cacheKey, result);
    return result;
  } catch (firstError) {
    error = firstError instanceof Error ? firstError.message : String(firstError);
  }

  if (!allowSample) return { data: null, isSample: false, error, sourceUrl: realUrl };

  const sampleUrl = resolveDataUrl(SAMPLE_COMPONENTS_PATH);
  try {
    const doc = await fetchJson(sampleUrl, { fetchImpl });
    if (!isValidComponentsDoc(doc)) throw new Error('示例数据结构异常');
    const result = { data: doc, isSample: true, error, sourceUrl: sampleUrl };
    writeMemory(cacheKey, result);
    return result;
  } catch (secondError) {
    const sampleMessage = secondError instanceof Error ? secondError.message : String(secondError);
    return {
      data: null,
      isSample: true,
      error: `${error || '配件快照加载失败'}；示例数据也不可用（${sampleMessage}）`,
      sourceUrl: sampleUrl,
    };
  }
}

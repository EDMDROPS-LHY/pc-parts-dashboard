import { isValidSnapshot } from './validate.js';

/**
 * 前端数据层：只读我们自己的静态 JSON（public/data/*.json）。
 *
 * 为什么绝对不能直连 VRAMGlass：
 * 1. 接口要求 Authorization 头，key 一旦出现在前端 bundle 里就等于公开泄露；
 * 2. 官方明确禁止浏览器跨域调用；
 * 3. 免费额度 50 次/天，让每个访客各扣一次额度，半天就打光了。
 * 所以抓取放在 GitHub Actions 里，前端只消费构建进 dist 的静态文件。
 *
 * 返回的是原始快照（quotes 仍是数组），归一化交给 api/normalize.js 的 buildView 一次完成，
 * 避免在此处归一化后又被上层再洗一遍。
 */

/** 真实快照（Actions 每 6 小时更新） */
const PRICES_PATH = 'data/prices.json';
/** 示例快照：仓库内自带，保证「没接 key 也能完整跑起来」 */
const SAMPLE_PATH = 'data/sample-prices.json';
/** 示例历史：真实历史尚未累积时用它撑起趋势图 */
const SAMPLE_HISTORY_PATH = 'data/sample-history.json';
/** 累积历史（趋势图数据源） */
const HISTORY_PATH = 'data/history.json';

/** 内存缓存 TTL：静态文件本身每 6 小时才变一次，5 分钟足够减少重复请求 */
export const MEMORY_TTL_MS = 5 * 60 * 1000;

/** 单次请求超时（毫秒）。超时后走示例数据兜底，不让首屏一直转圈 */
export const REQUEST_TIMEOUT_MS = 8000;

/** 模块级内存缓存：key → { value, at } */
const memoryCache = new Map();

/**
 * 拼出带 base 前缀的静态资源地址。
 * vite 的 base 是 '/pc/'，直接写 '/data/prices.json' 会打到天气站的根路径上，
 * 必须走 import.meta.env.BASE_URL 才不会串站。
 * @param {string} path 相对路径，如 'data/prices.json'
 * @returns {string}
 */
export function resolveDataUrl(path) {
  const base =
    (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.BASE_URL) || '/';
  const normalizedBase = String(base).endsWith('/') ? String(base) : `${base}/`;
  const normalizedPath = String(path || '').replace(/^\/+/, '');
  return `${normalizedBase}${normalizedPath}`;
}

/**
 * 读内存缓存。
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
export function clearPriceCache() {
  memoryCache.clear();
}

/**
 * 带超时的 JSON 请求。
 * 静态 JSON 用 cache: 'no-store'：这类文件靠文件名区分版本，
 * 缓存 304 会让「刚部署完还看到旧价」成为最难排查的那类问题。
 *
 * @param {string} url
 * @param {{fetchImpl?: Function, timeoutMs?: number}} [options]
 * @returns {Promise<any>}
 */
export async function fetchJson(url, options = {}) {
  const fetchImpl = options.fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!fetchImpl) throw new Error('当前环境不支持 fetch');

  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : REQUEST_TIMEOUT_MS;
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => {
        controller.abort();
      }, timeoutMs)
    : null;

  try {
    const response = await fetchImpl(url, {
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: controller ? controller.signal : undefined,
    });

    if (!response || response.ok === false) {
      const status = response?.status ?? 0;
      throw new Error(`请求失败（HTTP ${status || '未知'}）`);
    }

    const text = await response.text();
    // nginx 的 SPA 回退会把缺失的 JSON 变成 index.html 返回 200，
    // 直接 JSON.parse 会抛 "Unexpected token '<'"，所以先做一次粗判并给出人话错误
    const trimmed = String(text || '').trim();
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
      throw new Error('返回的不是 JSON（可能被 SPA 回退成了 HTML）');
    }
    return JSON.parse(trimmed);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * 加载价格快照，失败时回退示例数据。
 *
 * 返回值里的 isSample 决定页面顶部是否显示琥珀提示条 —— 这个标记必须来自
 * 「实际用了哪个文件」，不能在调用处猜，否则数据与提示会不一致。
 *
 * @param {{force?: boolean, fetchImpl?: Function}} [options]
 * @returns {Promise<{data: object|null, isSample: boolean, error: string|null, sourceUrl: string}>}
 */
export async function loadPrices(options = {}) {
  const fetchImpl = options.fetchImpl;
  const cacheKey = 'prices';
  const allowSample = options.allowSample !== false;
  if (!options.force) {
    const cached = readMemory(cacheKey);
    if (cached && (allowSample || !cached.isSample)) return cached;
  }

  const realUrl = resolveDataUrl(PRICES_PATH);
  let error = null;

  try {
    const doc = await fetchJson(realUrl, { fetchImpl });
    if (!isValidSnapshot(doc)) throw new Error('价格快照结构异常');
    const result = { data: doc, isSample: false, error: null, sourceUrl: realUrl };
    writeMemory(cacheKey, result);
    return result;
  } catch (firstError) {
    error = firstError instanceof Error ? firstError.message : String(firstError);
  }

  if (!allowSample) return { data: null, isSample: false, error, sourceUrl: realUrl };

  const sampleUrl = resolveDataUrl(SAMPLE_PATH);
  try {
    const doc = await fetchJson(sampleUrl, { fetchImpl });
    if (!isValidSnapshot(doc)) throw new Error('示例数据结构异常');
    const result = {
      data: doc,
      isSample: true,
      // 真实数据失败的原因要透传到 UI，否则用户只看到「示例数据」却不知道为什么
      error,
      sourceUrl: sampleUrl,
    };
    writeMemory(cacheKey, result);
    return result;
  } catch (secondError) {
    const sampleMessage = secondError instanceof Error ? secondError.message : String(secondError);
    return {
      data: null,
      isSample: true,
      error: `${error || '价格快照加载失败'}；示例数据也不可用（${sampleMessage}）`,
      sourceUrl: sampleUrl,
    };
  }
}

/**
 * 加载累积历史。历史缺失不是致命错误：趋势图退化成空态即可，页面其余部分照常。
 *
 * allowSample 的语义（很重要，别随手改成 true）：
 * - 只有「价格快照也是示例数据」时才允许回退 sample-history，否则会出现
 *   「真实价格 + 演示趋势」的混合视图 —— 用户会把它当成真实历史来做判断；
 * - 回退成功时 error 置空：数据已经有了，不该再弹「历史不可用」的红/黄条，
 *   来源是不是示例由 isSample 单独表达。
 *
 * @param {{force?: boolean, fetchImpl?: Function, allowSample?: boolean}} [options]
 * @returns {Promise<{history: object|null, error: string|null, isSample: boolean}>}
 */
export async function loadHistory(options = {}) {
  const fetchImpl = options.fetchImpl;
  const allowSample = options.allowSample !== false;
  const cacheKey = allowSample ? 'history' : 'history:real-only';
  if (!options.force) {
    const cached = readMemory(cacheKey);
    if (cached) return cached;
  }

  const url = resolveDataUrl(HISTORY_PATH);
  let error = null;

  try {
    const doc = await fetchJson(url, { fetchImpl });
    const result = { history: doc && typeof doc === 'object' ? doc : null, error: null, isSample: false };
    writeMemory(cacheKey, result);
    return result;
  } catch (firstError) {
    error = firstError instanceof Error ? firstError.message : String(firstError);
  }

  if (!allowSample) {
    const result = { history: null, error, isSample: false };
    writeMemory(cacheKey, result);
    return result;
  }

  try {
    const doc = await fetchJson(resolveDataUrl(SAMPLE_HISTORY_PATH), { fetchImpl });
    const result = {
      history: doc && typeof doc === 'object' ? doc : null,
      error: null,
      isSample: true,
    };
    writeMemory(cacheKey, result);
    return result;
  } catch (secondError) {
    const message = secondError instanceof Error ? secondError.message : String(secondError);
    const result = {
      history: null,
      // 失败结果也缓存：静态文件缺失是长期状态，没必要每 5 分钟重试一次
      error: `${error}；示例历史也不可用（${message}）`,
      isSample: true,
    };
    writeMemory(cacheKey, result);
    return result;
  }
}

export { PRICES_PATH, SAMPLE_PATH, SAMPLE_HISTORY_PATH, HISTORY_PATH };

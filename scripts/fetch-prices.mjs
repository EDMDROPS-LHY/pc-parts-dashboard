#!/usr/bin/env node
/**
 * VRAMGlass → 静态快照抓取脚本。
 *
 * 为什么用「抓取 + 静态文件」而不是前端直连：
 * key 只能存在于服务端 / CI（进前端 bundle 等于公开），且官方禁止浏览器跨域调用；
 * 免费额度 50 次/天，每个访客各扣一次额度根本撑不住。
 *
 * 用法：
 *   VRAMGLASS_KEY=xxx node scripts/fetch-prices.mjs
 *   node scripts/fetch-prices.mjs --dry-run                 # 只打印将要请求的 URL，不发请求
 *   VRAMGLASS_KEY=xxx node scripts/fetch-prices.mjs --history-limit=10
 *
 * 额度预算（每次运行）：
 *   /v1/usage            0 次
 *   /v1/price-index      3 次（闲鱼 / eBay / 日亚各一次，指数是「分市场」的，混用会串味）
 *   /v1/prices 批量       4 次（32 个 id / 每批 10 个）
 *   /v1/prices/{id}/history  N 次（仅 --history-limit=N 时，默认 0）
 * 每 6 小时一次 → 一天 4 轮 × 7 次 = 28 次，落在 50 次/天以内（留 22 次给手动补抓）。
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { ALL_IDS, BATCH_SIZE, GPU_IDS, ID_HINTS, MARKET_IDS, chunkIds } from './hardware-ids.js';
import { HISTORY_KEEP_DAYS, createEmptyHistory, mergeHistory, mergeHistoryWithPoints } from '../src/lib/history.js';
import { countUsableQuotes, isValidSnapshot } from '../src/api/validate.js';

// 允许本地用 mock 服务替换（仅用于自测脚本，线上不设置这个变量）
const API_BASE = process.env.VRAMGLASS_API_BASE || 'https://api.vramglass.com/v1';
const PROJECT_ROOT = process.cwd();
const PRICES_FILE = path.join(PROJECT_ROOT, 'public', 'data', 'prices.json');
const HISTORY_FILE = path.join(PROJECT_ROOT, 'data', 'history.json');
// data/history.json 是唯一真源（长期累积、可回溯），但前端读的是 public/data/history.json
// —— 那个文件会被 vite 原样拷进 dist/data/。两份都写，否则 CI 每轮只更新根目录那份，
// 线上趋势图会一直停在最后一次手工同步的时间点上（不会报错，只会静默不动）。
const HISTORY_MIRROR = path.join(PROJECT_ROOT, 'public', 'data', 'history.json');

/** 市场元信息（写进快照，前端据此渲染 Tab 与货币） */
const MARKET_META = {
  xianyu: { label: '闲鱼', currency: 'CNY', enabled: true },
  ebay: { label: 'eBay', currency: 'USD', enabled: true },
  amazon_jp: { label: '日亚', currency: 'JPY', enabled: true },
};

// ---------------------------------------------------------------------------
// 参数解析
// ---------------------------------------------------------------------------

/**
 * 解析命令行参数。
 * @param {string[]} argv
 * @returns {{dryRun: boolean, historyLimit: number, market: string}}
 */
function parseArgs(argv) {
  const args = { dryRun: false, historyLimit: 0, market: MARKET_IDS.join(',') };

  argv.forEach((raw) => {
    const arg = String(raw || '');
    if (arg === '--dry-run' || arg === '-n') {
      args.dryRun = true;
      return;
    }
    if (arg.startsWith('--history-limit=')) {
      const value = Number(arg.split('=')[1]);
      args.historyLimit = Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
      return;
    }
    if (arg.startsWith('--market=')) {
      const value = arg.split('=')[1];
      if (value) args.market = value;
    }
  });

  return args;
}

const args = parseArgs(process.argv.slice(2));

// ---------------------------------------------------------------------------
// 工具
// ---------------------------------------------------------------------------

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 安全的数字转换（null 表示缺失，绝不返回 NaN） */
function num(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * 读本地 JSON；文件不存在或损坏时返回 null（不抛异常）。
 * @param {string} filePath
 * @returns {Promise<any|null>}
 */
async function readJson(filePath) {
  try {
    const text = await readFile(filePath, 'utf8');
    return JSON.parse(text);
  } catch (error) {
    return null;
  }
}

/**
 * 写 JSON（目录不存在时自动创建，末尾补换行让 diff 友好）。
 * @param {string} filePath
 * @param {any} data
 * @returns {Promise<void>}
 */
async function writeJson(filePath, data) {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

/** 带状态码的接口错误，便于上层按 404 / 429 / 401 分别处理 */
class ApiError extends Error {
  constructor(message, status, body) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

// ---------------------------------------------------------------------------
// 接口调用
// ---------------------------------------------------------------------------

/**
 * 调用 VRAMGlass 接口，内含重试策略：
 * - 429：按 Retry-After 等待后重试 1 次（额度是按分钟限流的，等一分钟就恢复了）
 * - 5xx：指数退避重试 2 次
 * - 401 / 403：直接抛（key 无效或需要付费套餐，重试没有意义）
 * - 404：直接抛（由调用方决定是否跳过该 id）
 *
 * @param {string} apiPath 以 / 开头的路径
 * @param {{key: string, method?: string}} options
 * @returns {Promise<any>}
 */
async function callApi(apiPath, options) {
  const url = `${API_BASE}${apiPath}`;
  const maxAttempts = 3;
  let lastError = null;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    let response;
    try {
      response = await fetch(url, {
        method: options.method || 'GET',
        headers: {
          Authorization: `Bearer ${options.key}`,
          Accept: 'application/json',
        },
      });
    } catch (networkError) {
      lastError = new Error(`网络错误：${networkError?.message || networkError}`);
      if (attempt < maxAttempts - 1) {
        await sleep(1000 * (attempt + 1));
        continue;
      }
      throw lastError;
    }

    if (response.ok) return response.json();

    const bodyText = await response.text().catch(() => '');
    const status = response.status;

    if (status === 429) {
      const retryAfter = num(response.headers.get('retry-after'));
      const waitMs = Math.max(1, retryAfter ?? 20) * 1000;
      lastError = new ApiError(`额度限流（429），Retry-After ${retryAfter ?? '未提供'}s`, status, bodyText);
      if (attempt < maxAttempts - 1) {
        console.warn(`  ! ${lastError.message}，等待 ${Math.round(waitMs / 1000)}s 后重试…`);
        await sleep(waitMs);
        continue;
      }
      throw lastError;
    }

    if (status >= 500) {
      lastError = new ApiError(`服务端错误（${status}）`, status, bodyText);
      if (attempt < maxAttempts - 1) {
        console.warn(`  ! ${lastError.message}，退避重试…`);
        await sleep(1200 * (attempt + 1));
        continue;
      }
      throw lastError;
    }

    // 4xx（401 / 403 / 404）不重试
    const hint =
      status === 401
        ? 'API key 无效（401 invalid_token），请检查 secrets.VRAMGLASS_KEY'
        : status === 403
          ? '该端点需要付费套餐（403 pro_required）'
          : status === 404
            ? '未知的型号 id（404 unknown_id）'
            : `请求失败（${status}）`;
    throw new ApiError(`${hint}：${bodyText.slice(0, 200)}`, status, bodyText);
  }

  throw lastError || new Error('未知请求错误');
}

/**
 * 查今日额度（不消耗额度），仅用于日志与降级判断。
 * 失败不阻断主流程 —— 额度查询是「锦上添花」，不该因为它整体失败。
 *
 * 注意字段名：接口返回的是 used_today / daily_limit（snake_case，且没有 remaining），
 * 这里统一收敛成 used / limit / remaining 再往下传，避免页面与日志各读各的。
 *
 * @param {string} key
 * @returns {Promise<{used: number|null, limit: number|null, remaining: number|null, resetAt: string, plan: string}|null>}
 */
async function fetchUsage(key) {
  try {
    const raw = await callApi('/usage', { key });
    const used = num(raw?.used_today ?? raw?.used);
    const limit = num(raw?.daily_limit ?? raw?.limit);
    const remaining = used === null || limit === null ? null : Math.max(0, limit - used);
    const resetAt = typeof raw?.reset_at === 'string' ? raw.reset_at : '';
    console.log(
      `额度：已用 ${used ?? '?'} / ${limit ?? '?'}，剩余 ${remaining ?? '?'}，重置 ${resetAt || 'UTC 0 点'}（${
        raw?.plan || '未知套餐'
      }）`
    );
    if (remaining !== null && remaining < 12) {
      console.warn('  ! 今日额度偏低，本轮抓完可能只剩个位数；建议先别手动重跑。');
    }
    return { used, limit, remaining, resetAt, plan: typeof raw?.plan === 'string' ? raw.plan : '' };
  } catch (error) {
    console.warn(`  ! 额度查询失败（不影响抓取）：${error.message}`);
    return null;
  }
}

/**
 * 抓取**单个市场**的 GPU 价格指数。
 *
 * 接口返回的是 { market, currency, updated_at, indices: [
 *   {id:'gpu', value, change_24h, change_7d, change_30d, members}, {id:'gpu-low'|'gpu-mid'|'gpu-high'…} ] }，
 * 指数本身**按市场分别计算**（闲鱼 104.82 / eBay 116.64 / 日亚 114.23，同一天三套值），
 * 所以必须一个市场一次请求，不能只抓默认的 eBay 再给三个 Tab 共用。
 *
 * @param {string} key
 * @param {string} market
 * @returns {Promise<object|null>}
 */
async function fetchIndexForMarket(key, market) {
  try {
    const payload = await callApi(`/price-index?market=${encodeURIComponent(market)}`, { key });
    const indices = Array.isArray(payload?.indices) ? payload.indices : [];
    // 总指数 id 恒为 'gpu'；取不到就退化为第一条，绝不因为上游改名就整卡空着
    const total = indices.find((row) => row?.id === 'gpu') || indices[0] || null;
    const value = num(total?.value);
    if (value === null) {
      console.warn(`  ! ${market} 的 price-index 没有可用 value，该市场指数卡留空`);
      return null;
    }
    return {
      value,
      base: 100, // 接口约定：首次观测日指数 = 100，响应里不再重复给 base
      devices: num(total?.members),
      change24h: num(total?.change_24h),
      change7d: num(total?.change_7d),
      change30d: num(total?.change_30d),
      currency: typeof payload?.currency === 'string' ? payload.currency : MARKET_META[market]?.currency || '',
      asOf: typeof payload?.updated_at === 'string' ? payload.updated_at : new Date().toISOString(),
    };
  } catch (error) {
    console.warn(`  ! ${market} 的 price-index 抓取失败：${error.message}`);
    return null;
  }
}

/**
 * 抓取三个市场的指数。任何一个市场失败都只丢它自己，不影响另外两个。
 * @param {string} key
 * @returns {Promise<{byMarket: Record<string, object>, credits: number}>}
 */
async function fetchIndexes(key) {
  const byMarket = {};
  let credits = 0;
  for (const market of MARKET_IDS) {
    credits += 1; // 无论成功失败都发了一次请求
    const index = await fetchIndexForMarket(key, market);
    if (index) byMarket[market] = index;
  }
  return { byMarket, credits };
}

/**
 * 清洗单个报价：只保留页面需要的字段，并把 API 的 snake_case 原样保留
 * （前端 normalize 层同时认 snake_case 与 camelCase）。
 * @param {object} raw
 * @returns {object}
 */
function cleanQuote(raw) {
  return {
    market: typeof raw?.market === 'string' ? raw.market : '',
    status: typeof raw?.status === 'string' ? raw.status : 'unknown',
    currency: typeof raw?.currency === 'string' ? raw.currency : null,
    median: num(raw?.median),
    q1: num(raw?.q1),
    q3: num(raw?.q3),
    median_usd: num(raw?.median_usd),
    per_gb_usd: num(raw?.per_gb_usd),
    sample_count: num(raw?.sample_count),
    change_24h: num(raw?.change_24h),
    published_at: typeof raw?.published_at === 'string' ? raw.published_at : null,
    stale: raw?.stale === true,
    buy_url: typeof raw?.buy_url === 'string' ? raw.buy_url : null,
  };
}

/**
 * 清洗单个型号：API 字段优先，缺失字段用 id 清单里的兜底值补齐。
 * @param {object} raw
 * @returns {object|null}
 */
function cleanItem(raw) {
  const id = typeof raw?.id === 'string' ? raw.id : '';
  if (!id) return null;
  const hint = ID_HINTS[id] || {};
  const type = raw?.type === 'memory_kit' ? 'memory_kit' : 'device';
  const memoryGb = num(raw?.memory_gb) ?? num(hint.memoryGb);

  return {
    id,
    name: typeof raw?.name === 'string' && raw.name ? raw.name : hint.name || id,
    type,
    brand: typeof raw?.brand === 'string' && raw.brand ? raw.brand : hint.brand || '其他',
    memory_gb: memoryGb ?? null,
    memory_type: typeof raw?.memory_type === 'string' ? raw.memory_type : hint.memoryType || null,
    bandwidth_gbs: num(raw?.bandwidth_gbs) ?? num(hint.bandwidthGbs),
    speed_mhz: num(raw?.speed_mhz) ?? num(hint.speedMhz),
    form_factor: hint.formFactor || 'desktop',
    page_url: typeof raw?.page_url === 'string' ? raw.page_url : null,
    quotes: (Array.isArray(raw?.quotes) ? raw.quotes : [])
      .map(cleanQuote)
      .filter((quote) => quote.market && MARKET_META[quote.market]),
  };
}

/**
 * 从 404 的响应体里挖出接口明确点名的未知 id。
 *
 * 接口返回形如 {"error":{"code":"unknown_id","message":"…","unknown":["rx-9070"]}}。
 * 直接读这个数组，比「二分拆批直到找出坏 id」便宜得多：
 * 10 个 id 里混 1 个坏 id，二分要额外发 4 次请求，读数组只要 1 次。
 *
 * @param {unknown} body
 * @returns {string[]}
 */
function parseUnknownIds(body) {
  if (typeof body !== 'string' || !body.trim()) return [];
  try {
    const payload = JSON.parse(body);
    const list = payload?.error?.unknown ?? payload?.unknown;
    return Array.isArray(list) ? list.filter((id) => typeof id === 'string' && id) : [];
  } catch {
    return [];
  }
}

/** 已被接口判定为不存在的 id（本进程内记住，后续批次不再白试） */
const badIds = new Set();

/**
 * 抓取一批 id 的报价（一次最多 10 个 id）。
 *
 * 404 的处理：批量接口只要命中一个未知 id 就会整批 404，直接放弃会连带丢掉
 * 同批其余 9 个正常型号。所以先按响应体里的 unknown 精确剔除、只重试一次；
 * 响应体解析不出来时才退回二分拆批（旧策略，最多 log2(10) 级额外请求）。
 *
 * @param {string[]} ids
 * @param {{key: string, market: string, depth?: number}} options
 * @returns {Promise<object[]>}
 */
async function fetchBatch(ids, options) {
  const depth = options.depth ?? 0;
  const pending = ids.filter((id) => !badIds.has(id));
  if (pending.length === 0) return [];
  if (pending.length !== ids.length) {
    console.warn(`  ! 跳过已知无效 id：${ids.filter((id) => badIds.has(id)).join(', ')}`);
  }

  const query = new URLSearchParams({
    ids: pending.join(','),
    market: options.market,
    lang: 'zh',
  });

  try {
    const payload = await callApi(`/prices?${query.toString()}`, { key: options.key });
    const items = Array.isArray(payload?.items) ? payload.items : [];
    return items.map(cleanItem).filter(Boolean);
  } catch (error) {
    if (error?.status === 404 && pending.length > 1 && depth < 4) {
      const unknown = parseUnknownIds(error.body).filter((id) => pending.includes(id));
      if (unknown.length > 0 && unknown.length < pending.length) {
        unknown.forEach((id) => badIds.add(id));
        console.warn(`  ! 接口点名未知 id：${unknown.join(', ')}（从本批剔除后重试，不拆批）`);
        return fetchBatch(
          pending.filter((id) => !unknown.includes(id)),
          { ...options, depth: depth + 1 }
        );
      }
      console.warn(`  ! 批量请求命中未知 id 且响应未点名，拆分重试（${pending.length} 个 id 拆两半）`);
      const mid = Math.ceil(pending.length / 2);
      const [left, right] = await Promise.all([
        fetchBatch(pending.slice(0, mid), { ...options, depth: depth + 1 }),
        fetchBatch(pending.slice(mid), { ...options, depth: depth + 1 }),
      ]);
      return [...left, ...right];
    }
    console.warn(`  ! 跳过 ${pending.join(', ')}：${error.message}`);
    return [];
  }
}

/**
 * 抓取单个型号的历史（仅初始化时用；日常趋势靠本地累积）。
 * @param {string} id
 * @param {{key: string, market: string, days: number}} options
 * @returns {Promise<object[]>} 历史点（date/market/id/median/currency/perGb）
 */
async function fetchItemHistory(id, options) {
  const query = new URLSearchParams({ days: String(options.days), market: options.market });
  try {
    const payload = await callApi(`/prices/${encodeURIComponent(id)}/history?${query.toString()}`, {
      key: options.key,
    });
    const points = Array.isArray(payload?.points) ? payload.points : [];
    const hint = ID_HINTS[id] || {};
    const memoryGb = num(hint.memoryGb);
    return points
      .map((point) => {
        const date = typeof point?.date === 'string' ? point.date.slice(0, 10) : '';
        const median = num(point?.median);
        if (!date || median === null) return null;
        return {
          date,
          market: options.market,
          id,
          median,
          currency: MARKET_META[options.market]?.currency || '',
          perGb: memoryGb && memoryGb > 0 ? Number((median / memoryGb).toFixed(4)) : null,
        };
      })
      .filter(Boolean);
  } catch (error) {
    // 历史是「有更好，没有也能跑」的数据，失败只记录
    console.warn(`  ! 历史抓取失败（${id} / ${options.market}）：${error.message}`);
    return [];
  }
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

/**
 * dry-run：只打印将要发出的请求，不消耗任何额度。
 * @returns {void}
 */
function printPlan() {
  const batches = chunkIds(ALL_IDS, BATCH_SIZE);
  console.log('[dry-run] 未发出任何请求，以下是将要请求的内容：');
  console.log(`  1. GET ${API_BASE}/usage                                  （额度查询，0 次消耗）`);
  MARKET_IDS.forEach((market, index) => {
    console.log(`  ${index + 2}. GET ${API_BASE}/price-index?market=${market}            （1 次，${MARKET_META[market].label}指数）`);
  });
  batches.forEach((batch, index) => {
    const query = new URLSearchParams({ ids: batch.join(','), market: args.market, lang: 'zh' });
    console.log(`  ${index + 2 + MARKET_IDS.length}. GET ${API_BASE}/prices?${query.toString()}  （1 次，${batch.length} 个 id）`);
  });
  console.log(
    `  共 ${ALL_IDS.length} 个 id（GPU ${GPU_IDS.length} 个），预计消耗 ${MARKET_IDS.length + batches.length} 次额度`
  );
  if (args.historyLimit > 0) {
    const targets = GPU_IDS.slice(0, args.historyLimit);
    console.log(`  额外：${targets.length} 个 history 请求（每个 id 1 次）→ ${targets.map((id) => `/prices/${id}/history`).join(', ')}`);
  } else {
    console.log('  额外：未指定 --history-limit，跳过历史端点（推荐）');
  }
}

async function main() {
  console.log('=== VRAMGlass 价格快照抓取 ===');

  if (args.dryRun) {
    printPlan();
    return;
  }

  const key = process.env.VRAMGLASS_KEY;
  if (!key || !String(key).trim()) {
    console.error('');
    console.error('[FAIL] 缺少环境变量 VRAMGLASS_KEY，本次未写入任何文件。');
    console.error('');
    console.error('  修复方式（三步）：');
    console.error('  1. 到 https://vramglass.com 注册免费账号，拿到 API key；');
    console.error('  2. 本地：在项目根目录创建 .env 后执行 `export VRAMGLASS_KEY=xxx`（或直接 export）；');
    console.error('     GitHub：仓库 Settings → Secrets and variables → Actions → New repository secret，名称 VRAMGLASS_KEY；');
    console.error('  3. 重新运行本脚本，或到 Actions 页面手动 Run 一次 workflow。');
    console.error('');
    console.error('  提示：没有 key 时前端会显示仓库内置的示例数据（public/data/sample-prices.json），');
    console.error('        页面顶部会有一条琥珀色提示说明「当前为示例数据」。');
    process.exitCode = 1;
    return;
  }

  const startedAt = new Date();
  const usage = await fetchUsage(key);
  const { byMarket: indexByMarket } = await fetchIndexes(key);

  console.log(`抓取 ${ALL_IDS.length} 个型号的报价…`);
  const batches = chunkIds(ALL_IDS, BATCH_SIZE);
  const collected = [];
  for (let i = 0; i < batches.length; i += 1) {
    const batch = batches[i];
    console.log(`  批次 ${i + 1}/${batches.length}：${batch.length} 个 id`);
    const items = await fetchBatch(batch, { key, market: args.market });
    collected.push(...items);
  }

  // 按 id 清单顺序稳定输出，避免批次乱序导致 diff 抖动
  const orderOf = new Map(ALL_IDS.map((id, index2) => [id, index2]));
  const items = collected.sort((left, right) => (orderOf.get(left.id) ?? 999) - (orderOf.get(right.id) ?? 999));

  if (items.length === 0) {
    console.error('[FAIL] 一条数据都没抓到（可能是 key 失效或接口变更），未写入任何文件，线上快照保持不变。');
    process.exitCode = 1;
    return;
  }

  const markets = MARKET_IDS.map((id) => ({
    id,
    label: MARKET_META[id].label,
    currency: MARKET_META[id].currency,
    enabled: MARKET_META[id].enabled,
  }));

  const anyStale = items.some((item) => item.quotes.some((quote) => quote.stale === true));

  // 抓完再查一次额度（0 次消耗）：快照里写的「剩余」要包含本轮消耗，
  // 拿开跑前的数字会让页面上的额度永远偏乐观一轮。
  const usageAfter = await fetchUsage(key);
  const usageFinal = usageAfter || usage;
  const generatedAt = new Date().toISOString();

  const doc = {
    generatedAt,
    source: {
      name: 'VRAMGlass',
      url: 'https://vramglass.com',
      api: API_BASE,
      note: '在售要价的中位数（非成交价），数据取自 eBay 美国 / 闲鱼 / 日本亚马逊',
    },
    index: Object.keys(indexByMarket).length > 0 ? { byMarket: indexByMarket } : null,
    markets,
    items,
    usage: usageFinal
      ? { used: usageFinal.used, limit: usageFinal.limit, remaining: usageFinal.remaining }
      : null,
    stale: anyStale,
    notes: [
      'median/q1/q3 为该市场在售要价的分位数，change_24h 为小数（0.03 = +3%）',
      'status: ok 表示有报价；no_quote / not_collected / market_disabled 表示该市场本次没有可用报价',
      'index.byMarket 是按市场分别计算的 GPU 加权指数（首次观测 = 100），三个市场不可混用',
      `抓取耗时 ${Math.round((Date.now() - startedAt.getTime()) / 1000)}s，型号 ${items.length} 个，可用报价 ${countUsableQuotes(
        { items }
      )} 条`,
    ],
  };

  if (!isValidSnapshot(doc)) {
    console.error('[FAIL] 生成的快照未通过结构校验（items 为空或 quotes 缺失），未写入文件。');
    process.exitCode = 1;
    return;
  }

  // ---- 历史累积 ----
  const existingHistory = (await readJson(HISTORY_FILE)) || createEmptyHistory();
  let history = mergeHistory(existingHistory, doc, { keepDays: HISTORY_KEEP_DAYS });
  const beforePoints = existingHistory?.points?.length ?? 0;

  if (args.historyLimit > 0) {
    const targets = GPU_IDS.slice(0, args.historyLimit);
    console.log(`补抓 ${targets.length} 个型号的历史（仅初始化时用，之后靠本地累积）…`);
    const apiHistoryPoints = [];
    for (const id of targets) {
      // 只补 eBay：三个市场全补会把额度翻三倍，而趋势图的形状用单一市场也说得清
      const points = await fetchItemHistory(id, { key, market: 'ebay', days: 90 });
      console.log(`  ${id}：${points.length} 个历史点`);
      apiHistoryPoints.push(...points);
      await sleep(300); // 温和限速，避免触发 20 次/分钟的限制
    }
    if (apiHistoryPoints.length > 0) {
      history = mergeHistoryWithPoints(history, apiHistoryPoints, [], {
        keepDays: HISTORY_KEEP_DAYS,
        updatedAt: generatedAt,
      });
    }
  }

  await writeJson(PRICES_FILE, doc);
  await writeJson(HISTORY_FILE, history);
  await writeJson(HISTORY_MIRROR, history);

  console.log('');
  console.log(`[ OK ] 写入 ${path.relative(PROJECT_ROOT, PRICES_FILE)}：${items.length} 个型号，快照时间 ${generatedAt}`);
  console.log(
    `[ OK ] 写入 ${path.relative(PROJECT_ROOT, HISTORY_FILE)}：历史点 ${beforePoints} → ${history.points.length}（保留 ${HISTORY_KEEP_DAYS} 天）`
  );
  console.log(`可用报价合计：${countUsableQuotes(doc)} 条`);
}

main().catch((error) => {
  console.error(`[FAIL] 未捕获异常：${error?.stack || error}`);
  process.exitCode = 1;
});

/**
 * 美元 → 人民币汇率的抓取与降级（纯逻辑 + 可注入 fetch，不发真请求即可单测）。
 *
 * 为什么单独一个模块，而不是塞进 components-core.js：
 * 那个文件的契约是「无网络、无文件、无副作用」，加一个 fetch 进去会让整份纯函数层
 * 失去「只 import 就绝不会出网」的性质；这里的模块虽然会发请求，但 fetch 一律从参数注入，
 * 单测里传个 stub 就能把四层降级全部跑一遍，永远不会打真接口。
 *
 * 为什么要汇率：配件板块的主价是 PCPartPicker 的**美国零售最低价（USD）**，
 * 国内用户看不出 $2,699 的显卡大概要多少钱。折算只是给量级参考，
 * 所以它必须是「锦上添花」——汇率抓不到绝不能让整轮配件抓取失败。
 */

import { toNumber, toUtcDay } from './components-core.js';

/** 主源：open.er-api.com（免费、无 key、每天更新一次） */
export const FX_PRIMARY_URL = 'https://open.er-api.com/v6/latest/USD';
/** 备源：frankfurter.dev（免费、无 key、ECB 数据）。注意是 .dev —— .app 会 301 */
export const FX_BACKUP_URL = 'https://api.frankfurter.dev/v1/latest?base=USD&symbols=CNY';
/** 兜底常量：两个源都失败、连上一轮快照都没有时用它。6.67 是量级近似值，不是当日汇率 */
export const FALLBACK_USD_CNY = 6.67;
/** 单次请求超时（毫秒）：汇率是附加信息，绝不允许它把整轮抓取拖住 */
export const FX_TIMEOUT_MS = 5000;
/** 折算的币种对，写进快照后前端就不再猜 */
export const FX_FROM = 'USD';
export const FX_TO = 'CNY';

/** 允许写进快照的来源 id（顺序即可信度：越靠前越接近当日真实汇率） */
// 与 src/api/components.js:192 的 FX_SOURCE_IDS 保持同步：新增来源 id 时两处都要加，
// 否则前端会静默落到 'unknown'（文案退化成挂日期的正常档，看不出这是新来源）
export const FX_SOURCE_IDS = Object.freeze(['er-api', 'frankfurter', 'previous-snapshot', 'fallback']);

/**
 * 把任意时间值归一成 UTC 日期 `YYYY-MM-DD`。
 *
 * 不能用 components-core.js 的 toUtcDay 处理 `time_last_update_utc`：
 * 那个函数只认「以 YYYY-MM-DD 开头」的字符串（历史槽位需要严格校验），
 * 而主源给的是 `Mon, 07 Dec 2026 00:02:31 +0000` 这种 RFC 1123 串。
 *
 * @param {unknown} value RFC 1123 串 / 'YYYY-MM-DD' / Date / 毫秒数
 * @returns {string|null} 非法值返回 null（由调用方决定用当天日期兜底）
 */
export function toFxDay(value) {
  if (value === null || value === undefined || value === '') return null;
  const strict = toUtcDay(value);
  if (strict) return strict;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}

/**
 * 解析主源响应。
 *
 * 只认 `result === 'success'`：该接口在限流 / 维护时仍会返回 200 + 一个错误体，
 * 若不看这个字段就会拿不到 rates.CNY，然后在别处炸成 NaN。
 *
 * @param {unknown} payload open.er-api.com 的 JSON
 * @returns {{rate: number, asOf: string|null}|null}
 */
export function parseErApi(payload) {
  if (!payload || typeof payload !== 'object') return null;
  if (payload.result !== 'success') return null;
  const rate = toNumber(payload?.rates?.CNY);
  if (rate === null || rate <= 0) return null;
  return { rate, asOf: toFxDay(payload.time_last_update_utc) };
}

/**
 * 解析备源响应。
 * @param {unknown} payload frankfurter.dev 的 JSON
 * @returns {{rate: number, asOf: string|null}|null}
 */
export function parseFrankfurter(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const rate = toNumber(payload?.rates?.CNY);
  if (rate === null || rate <= 0) return null;
  return { rate, asOf: toFxDay(payload.date) };
}

/**
 * 带超时地取一个 JSON。
 *
 * 为什么用 Promise.race 而不是只靠 AbortController：
 * 超时之后 abort 只是「请求别等了」，Promise 本身要等对方真的断开才会落地；
 * 一旦上游是「连上了但不回包」的挂死状态，没有 race 就会一直挂到 CI 超时。
 *
 * @param {string} url
 * @param {Function} fetchImpl
 * @param {number} timeoutMs
 * @returns {Promise<unknown>} 解析后的 JSON
 */
async function requestJson(url, fetchImpl, timeoutMs) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const request = Promise.resolve(
    fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller ? controller.signal : undefined,
    })
  );
  // 超时后 request 可能还在飞，迟到的 rejection 必须被吞掉，否则 Node 会报 unhandled rejection
  request.catch(() => {});

  let timer = null;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      if (controller) controller.abort();
      reject(new Error(`请求超时（${timeoutMs}ms）`));
    }, timeoutMs);
  });

  try {
    const response = await Promise.race([request, timeout]);
    if (!response || response.ok === false) {
      throw new Error(`HTTP ${response?.status ?? '未知'}`);
    }
    if (typeof response.json === 'function') return await response.json();
    return JSON.parse(String(await response.text()));
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * 按四层降级拿汇率。
 *
 * 顺序固定，越靠前越可信：
 * 1. 主源 er-api 成功 → `source: 'er-api'`；
 * 2. 主源失败 / 超时 → 备源 frankfurter → `source: 'frankfurter'`；
 * 3. 两个都失败 → 沿用上一轮快照里的 `fx` → `source: 'previous-snapshot'`、`stale: true`；
 * 4. 连上一轮都没有 → 常量 `FALLBACK_USD_CNY` → `source: 'fallback'`、`stale: true`。
 *
 * 任何一步失败都**不抛错**：本函数永远返回一个可用的 fx，抓不到的只是「新鲜度」。
 * 这是本模块最重要的契约 —— 汇率抓不到绝不能让 1300 条配件的抓取整轮作废。
 *
 * @param {{
 *   fetchImpl?: Function|null,
 *   prevFx?: unknown,
 *   now?: string|number|Date,
 *   timeoutMs?: number,
 *   onWarn?: (message: string) => void,
 * }} [options]
 *   `prevFx`：上一轮 components.json 的 `fx`（可能是 null / 损坏）
 *   `onWarn`：降级时回调一行日志（抓取脚本在这里 `console.warn`）
 * @returns {Promise<{from: string, to: string, rate: number, asOf: string|null, source: string, stale: boolean}>}
 */
export async function resolveFx(options = {}) {
  // 显式传 null / 不传 是两种语义，必须区分：
  // - 不传 → 用运行时全局 fetch（脚本与 CI 的正常路径）；
  // - 传 null → 本进程不发任何请求（单测用来验证降级，绝不会真的去打接口）。
  const fetchImpl = 'fetchImpl' in options
    ? options.fetchImpl
    : typeof fetch === 'function'
      ? fetch
      : null;
  const requestedTimeout = Number(options.timeoutMs);
  const timeoutMs = Number.isFinite(requestedTimeout) && requestedTimeout > 0 ? requestedTimeout : FX_TIMEOUT_MS;
  const onWarn = typeof options.onWarn === 'function' ? options.onWarn : () => {};
  const now = options.now === undefined ? new Date() : new Date(options.now);
  const today = Number.isNaN(now.getTime()) ? new Date().toISOString().slice(0, 10) : now.toISOString().slice(0, 10);

  const attempt = async (url, parse, sourceId) => {
    if (!fetchImpl) return null;
    try {
      const payload = await requestJson(url, fetchImpl, timeoutMs);
      const parsed = parse(payload);
      if (!parsed) throw new Error('响应里没有可用的 rates.CNY');
      return { ...parsed, source: sourceId, stale: false };
    } catch (error) {
      onWarn(`  ! 汇率源 ${sourceId} 失败：${error?.message || error}`);
      return null;
    }
  };

  // 第 1、2 层：主源 → 备源
  const primary = await attempt(FX_PRIMARY_URL, parseErApi, 'er-api');
  if (primary) return { from: FX_FROM, to: FX_TO, ...primary };

  const backup = await attempt(FX_BACKUP_URL, parseFrankfurter, 'frankfurter');
  if (backup) return { from: FX_FROM, to: FX_TO, ...backup };

  // 第 3 层：沿用上一轮快照的汇率（明确写「上一轮汇率」，不假装是今天的）
  const prevFx = options.prevFx && typeof options.prevFx === 'object' ? options.prevFx : {};
  const prevRate = toNumber(prevFx.rate);
  if (prevRate !== null && prevRate > 0) {
    onWarn('  ! 两个汇率源都不可用，沿用上一轮快照里的汇率（stale）');
    return {
      from: FX_FROM,
      to: FX_TO,
      rate: prevRate,
      // 「沿用旧值」优先保留上一轮的真实日期；旧文件里没日期时退回当天，
      // 因为前端只在 stale 时写「上一轮汇率」，不会再把这个日期当成当日汇率展示
      asOf: toFxDay(prevFx.asOf) || today,
      source: 'previous-snapshot',
      stale: true,
    };
  }

  // 第 4 层：常量兜底
  onWarn(`  ! 无可用汇率，改用兜底常量 1 USD = ${FALLBACK_USD_CNY} CNY（stale）`);
  return {
    from: FX_FROM,
    to: FX_TO,
    rate: FALLBACK_USD_CNY,
    asOf: today,
    source: 'fallback',
    stale: true,
  };
}

/**
 * 把 fx 渲染成一行控制台文案（抓取脚本汇总用）。
 * @param {{rate: number, asOf: string|null, source: string, stale: boolean}} fx
 * @returns {string}
 */
export function describeFx(fx) {
  const rate = toNumber(fx?.rate);
  // rate 为 0 / 负数是「没有可用汇率」，不是「汇率为 0」——日志里写 0 会让排查的人以为抓到了坏数据
  if (rate === null || rate <= 0) return '汇率：不可用';
  const asOf = fx?.asOf ? ` ${fx.asOf}` : '';
  const stale = fx?.stale === true ? '（stale）' : '';
  return `汇率：1 USD = ${rate} CNY${asOf} · 来源 ${fx?.source || '未知'}${stale}`;
}

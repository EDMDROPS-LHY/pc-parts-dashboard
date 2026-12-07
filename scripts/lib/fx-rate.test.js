import { describe, expect, it } from 'vitest';
import {
  describeFx,
  FALLBACK_USD_CNY,
  FX_BACKUP_URL,
  FX_PRIMARY_URL,
  parseErApi,
  parseFrankfurter,
  resolveFx,
  toFxDay,
} from './fx-rate.js';

/**
 * 汇率抓取与四层降级的单测。
 *
 * 这里所有用例都**必须**注入 fetchImpl —— 一个 stub 都不漏，
 * 测试就永远不会打真接口，也不会因为对方限流而偶发红。
 *
 * 覆盖重点是「汇率失败绝不拖垮配件抓取」这条契约：
 * 每个失败分支都断言 resolveFx 正常返回一个可用的 fx（而不是抛错或返回 null）。
 */

/** 主源的真实响应形状（实测字段） */
const ER_API_OK = {
  result: 'success',
  rates: { CNY: 6.674023, USD: 1 },
  time_last_update_utc: 'Mon, 07 Dec 2026 00:02:31 +0000',
};

/** 备源的真实响应形状（实测字段） */
const FRANKFURTER_OK = { amount: 1.0, base: 'USD', date: '2026-12-04', rates: { CNY: 6.6706 } };

/**
 * 按 URL 分派的假 fetch。
 * @param {Record<string, object>} routes
 */
function makeFetch(routes) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    const pattern = Object.keys(routes).find((key) => String(url).includes(key));
    if (!pattern) return { ok: false, status: 404, json: async () => ({}) };
    const route = routes[pattern];
    if (route.throws) throw new Error(route.throws);
    if (route.hang) return new Promise(() => {});
    return {
      ok: route.ok !== false,
      status: route.status ?? (route.ok === false ? 500 : 200),
      json: async () => route.body,
      text: async () => (route.raw !== undefined ? route.raw : JSON.stringify(route.body)),
    };
  };
  return { fetchImpl, calls };
}

describe('toFxDay', () => {
  it('RFC 1123（主源的 time_last_update_utc）转 UTC 日期', () => {
    expect(toFxDay('Mon, 07 Dec 2026 00:02:31 +0000')).toBe('2026-12-07');
    // 跨零点：UTC 22:00 的更新时间仍属于当天（汇率日期按 UTC 记，与历史槽位同口径）
    expect(toFxDay('Tue, 08 Dec 2026 22:00:00 +0000')).toBe('2026-12-08');
  });

  it('严格日期串与 Date / 毫秒数也接受', () => {
    expect(toFxDay('2026-12-04')).toBe('2026-12-04');
    expect(toFxDay(new Date('2026-12-04T10:00:00Z'))).toBe('2026-12-04');
    expect(toFxDay(Date.parse('2026-12-04T10:00:00Z'))).toBe('2026-12-04');
  });

  it('非法值返回 null（提示行不会出现 half-baked 日期）', () => {
    [null, undefined, '', 'not-a-date'].forEach((value) => {
      expect(toFxDay(value)).toBeNull();
    });
  });
});

describe('parseErApi / parseFrankfurter', () => {
  it('主源：result 必须是 success，rate 与更新日期一起取出', () => {
    expect(parseErApi(ER_API_OK)).toEqual({ rate: 6.674023, asOf: '2026-12-07' });
  });

  it('主源：result 不为 success、rates 缺失、rate <= 0 一律返回 null', () => {
    expect(parseErApi({ ...ER_API_OK, result: 'error' })).toBeNull();
    expect(parseErApi({ rates: { CNY: 6.67 } })).toBeNull();
    expect(parseErApi({ result: 'success', rates: {} })).toBeNull();
    expect(parseErApi({ result: 'success', rates: { CNY: 0 } })).toBeNull();
    expect(parseErApi(null)).toBeNull();
    expect(parseErApi('oops')).toBeNull();
  });

  it('备源：取 rates.CNY 与 date', () => {
    expect(parseFrankfurter(FRANKFURTER_OK)).toEqual({ rate: 6.6706, asOf: '2026-12-04' });
    expect(parseFrankfurter({ base: 'USD', rates: {} })).toBeNull();
    expect(parseFrankfurter({ rates: { CNY: -1 } })).toBeNull();
    expect(parseFrankfurter(undefined)).toBeNull();
  });
});

describe('resolveFx：四层降级（顺序固定）', () => {
  it('第 1 层：主源成功 → er-api，asOf 用接口返回的更新日期', async () => {
    const { fetchImpl, calls } = makeFetch({ 'open.er-api.com': { body: ER_API_OK } });
    const fx = await resolveFx({ fetchImpl, now: '2026-12-07T03:00:00Z' });
    expect(fx).toEqual({
      from: 'USD',
      to: 'CNY',
      rate: 6.674023,
      asOf: '2026-12-07',
      source: 'er-api',
      stale: false,
    });
    // 主源成功就不再打备源：少一次请求、也少一处可能限流的依赖
    expect(calls).toHaveLength(1);
    expect(calls[0]).toBe(FX_PRIMARY_URL);
  });

  it('第 2 层：主源抛错 → 备源 frankfurter', async () => {
    const { fetchImpl, calls } = makeFetch({
      'open.er-api.com': { throws: 'ECONNRESET' },
      'api.frankfurter.dev': { body: FRANKFURTER_OK },
    });
    const fx = await resolveFx({ fetchImpl });
    expect(fx.rate).toBe(6.6706);
    expect(fx.asOf).toBe('2026-12-04');
    expect(fx.source).toBe('frankfurter');
    expect(fx.stale).toBe(false);
    expect(calls).toEqual([FX_PRIMARY_URL, FX_BACKUP_URL]);
  });

  it('第 2 层：主源 200 但返回错误体（result 不是 success）也降级到备源', async () => {
    const { fetchImpl } = makeFetch({
      'open.er-api.com': { body: { result: 'error', 'error-type': 'quota' } },
      'api.frankfurter.dev': { body: FRANKFURTER_OK },
    });
    const fx = await resolveFx({ fetchImpl });
    expect(fx.source).toBe('frankfurter');
  });

  it('第 3 层：两源都失败 → 沿用上一轮快照的汇率，标记 stale 并保留旧日期', async () => {
    const { fetchImpl } = makeFetch({
      'open.er-api.com': { ok: false, status: 503 },
      'api.frankfurter.dev': { throws: 'ENOTFOUND' },
    });
    const warnings = [];
    const fx = await resolveFx({
      fetchImpl,
      prevFx: { rate: 6.7, asOf: '2026-12-06', source: 'er-api', stale: false },
      onWarn: (message) => warnings.push(message),
    });
    expect(fx).toEqual({
      from: 'USD',
      to: 'CNY',
      rate: 6.7,
      asOf: '2026-12-06',
      source: 'previous-snapshot',
      stale: true,
    });
    expect(warnings.length).toBeGreaterThanOrEqual(3);
  });

  it('第 3 层：上一轮快照没有日期时退回当天 UTC 日期（前端只会写「上一轮汇率」）', async () => {
    const { fetchImpl } = makeFetch({});
    const fx = await resolveFx({
      fetchImpl,
      prevFx: { rate: 6.9 },
      now: '2026-12-07T15:30:00Z',
    });
    expect(fx.source).toBe('previous-snapshot');
    expect(fx.asOf).toBe('2026-12-07');
    expect(fx.rate).toBe(6.9);
  });

  it('第 4 层：连上一轮都没有 → 常量兜底 6.67，asOf 用当天', async () => {
    const { fetchImpl } = makeFetch({});
    const fx = await resolveFx({ fetchImpl, prevFx: null, now: '2026-12-07T15:30:00Z' });
    expect(fx).toEqual({
      from: 'USD',
      to: 'CNY',
      rate: FALLBACK_USD_CNY,
      asOf: '2026-12-07',
      source: 'fallback',
      stale: true,
    });
  });

  it('第 4 层：上一轮的 rate 是 0 / 脏值时不能拿来用（会乘出整列 ≈¥0）', async () => {
    const { fetchImpl } = makeFetch({});
    for (const rate of [0, -1, 'abc', null]) {
      const fx = await resolveFx({ fetchImpl, prevFx: { rate }, now: '2026-12-07T00:00:00Z' });
      expect(fx.source).toBe('fallback');
      expect(fx.rate).toBe(FALLBACK_USD_CNY);
    }
  });

  it('永远不抛错：所有请求都炸掉时照样返回可用的 fx', async () => {
    const boom = async () => {
      throw new Error('network down');
    };
    await expect(resolveFx({ fetchImpl: boom })).resolves.toMatchObject({ source: 'fallback', stale: true });
  });

  it('超时不会挂住整轮抓取：hang 住的源被 timeoutMs 掐断后走降级', async () => {
    const { fetchImpl } = makeFetch({
      'open.er-api.com': { hang: true },
      'api.frankfurter.dev': { body: FRANKFURTER_OK },
    });
    const startedAt = Date.now();
    const fx = await resolveFx({ fetchImpl, timeoutMs: 30 });
    expect(fx.source).toBe('frankfurter');
    expect(Date.now() - startedAt).toBeLessThan(1000);
  });

  it('环境里没有 fetch 也安全（显式传 null → 完全不发请求，直接走兜底）', async () => {
    const fx = await resolveFx({ fetchImpl: null, now: '2026-12-07T00:00:00Z' });
    expect(fx).toEqual({
      from: 'USD',
      to: 'CNY',
      rate: FALLBACK_USD_CNY,
      asOf: '2026-12-07',
      source: 'fallback',
      stale: true,
    });
  });

  it('未知响应体（HTML / 空串）也当成失败，不会被 JSON.parse 拖垮', async () => {
    const { fetchImpl } = makeFetch({
      'open.er-api.com': { raw: '<html>maintenance</html>' },
      'api.frankfurter.dev': { raw: '' },
    });
    const fx = await resolveFx({ fetchImpl });
    expect(fx.source).toBe('fallback');
  });
});

describe('describeFx（日志文案）', () => {
  it('正常汇率写出数值、日期与来源', () => {
    expect(
      describeFx({ rate: 6.674023, asOf: '2026-12-07', source: 'er-api', stale: false })
    ).toBe('汇率：1 USD = 6.674023 CNY 2026-12-07 · 来源 er-api');
  });

  it('stale 汇率显式标注（日志里一眼看出这轮没拿到新汇率）', () => {
    expect(describeFx({ rate: 6.67, asOf: null, source: 'fallback', stale: true })).toBe(
      '汇率：1 USD = 6.67 CNY · 来源 fallback（stale）'
    );
  });

  it('fx 缺失时不抛错', () => {
    expect(describeFx(null)).toBe('汇率：不可用');
    expect(describeFx({ rate: 0 })).toBe('汇率：不可用');
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HISTORY_PATH,
  MEMORY_TTL_MS,
  PRICES_PATH,
  SAMPLE_PATH,
  clearPriceCache,
  fetchJson,
  loadHistory,
  loadPrices,
  resolveDataUrl,
} from './prices.js';
import { countUsableQuotes, isValidSnapshot } from './validate.js';

/**
 * 数据层单元测试（src/api/prices.js）。
 * 这里不打网络：所有请求都用注入的 fetchImpl 模拟，重点验证
 * 「真实快照失败 → 回退示例数据 → 两边都失败」这条降级链，以及 isSample 标记的正确性。
 */

/** 一份最小可用快照 */
const VALID_DOC = {
  generatedAt: '2025-01-10T06:00:00.000Z',
  index: { value: 116.6, base: 100, devices: 42, change24h: 0.031 },
  items: [
    {
      id: 'rtx-5070',
      name: 'GeForce RTX 5070',
      type: 'device',
      memory_gb: 12,
      quotes: [
        { market: 'ebay', status: 'ok', currency: 'USD', median: 600, change_24h: 0.03 },
        { market: 'xianyu', status: 'ok', currency: 'CNY', median: 3999, change_24h: -0.02 },
      ],
    },
  ],
};

/**
 * 造一个按 URL 分派的假 fetch。
 * @param {Record<string, {ok?: boolean, status?: number, body?: any, raw?: string}>} routes
 * @returns {{fetchImpl: Function, calls: string[]}}
 */
function makeFetch(routes) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    const key = Object.keys(routes).find((pattern) => String(url).includes(pattern));
    if (!key) {
      return { ok: false, status: 404, text: async () => 'not found' };
    }
    const route = routes[key];
    if (route.throws) throw new Error(route.throws);
    return {
      ok: route.ok !== false,
      status: route.status ?? (route.ok === false ? 500 : 200),
      text: async () => (route.raw !== undefined ? route.raw : JSON.stringify(route.body)),
    };
  };
  return { fetchImpl, calls };
}

beforeEach(() => {
  clearPriceCache();
});

describe('resolveDataUrl：必须带上 /pc/ base', () => {
  it('拼出以 / 开头、以 data/ 结尾的相对路径（base 由 vite 注入）', () => {
    const url = resolveDataUrl(PRICES_PATH);
    expect(url.startsWith('/')).toBe(true);
    expect(url.endsWith('data/prices.json')).toBe(true);
  });

  it('容忍传入带前导斜杠的路径，不产生双斜杠', () => {
    expect(resolveDataUrl('/data/x.json')).not.toContain('//');
    expect(resolveDataUrl('data/x.json')).not.toContain('//');
  });
});

describe('fetchJson', () => {
  it('正常返回解析后的 JSON', async () => {
    const { fetchImpl } = makeFetch({ 'prices.json': { body: VALID_DOC } });
    await expect(fetchJson('/data/prices.json', { fetchImpl })).resolves.toEqual(VALID_DOC);
  });

  it('HTTP 非 2xx 抛错并带状态码', async () => {
    const { fetchImpl } = makeFetch({ 'x.json': { ok: false, status: 503, raw: '' } });
    await expect(fetchJson('/data/x.json', { fetchImpl })).rejects.toThrow('HTTP 503');
  });

  it('返回 HTML（nginx SPA 回退）时给出人话错误，而不是 JSON 解析异常', async () => {
    const { fetchImpl } = makeFetch({ 'x.json': { raw: '<!doctype html><html></html>' } });
    await expect(fetchJson('/data/x.json', { fetchImpl })).rejects.toThrow('不是 JSON');
  });

  it('网络异常向上抛，由调用方决定降级', async () => {
    const { fetchImpl } = makeFetch({ 'x.json': { throws: '网络断了' } });
    await expect(fetchJson('/data/x.json', { fetchImpl })).rejects.toThrow('网络断了');
  });

  it('请求带上 no-store，避免拿到旧价', async () => {
    const spy = vi.fn(async () => ({ ok: true, status: 200, text: async () => '{}' }));
    await fetchJson('/data/x.json', { fetchImpl: spy });
    expect(spy.mock.calls[0][1].cache).toBe('no-store');
    expect(spy.mock.calls[0][1].headers.Accept).toBe('application/json');
  });
});

describe('isValidSnapshot 结构校验', () => {
  it('合法快照通过', () => {
    expect(isValidSnapshot(VALID_DOC)).toBe(true);
  });

  it('缺 items / 空 items / items 里没有 quotes 一律判为不可用', () => {
    expect(isValidSnapshot(null)).toBe(false);
    expect(isValidSnapshot({})).toBe(false);
    expect(isValidSnapshot({ items: [] })).toBe(false);
    expect(isValidSnapshot({ items: [{ id: 'a' }] })).toBe(false);
    expect(isValidSnapshot('<html>')).toBe(false);
  });
});

describe('loadPrices 降级链', () => {
  it('真实快照可用时 isSample=false、error 为 null', async () => {
    const { fetchImpl } = makeFetch({ 'prices.json': { body: VALID_DOC } });
    const result = await loadPrices({ fetchImpl });
    expect(result.isSample).toBe(false);
    expect(result.error).toBeNull();
    expect(result.data.items).toHaveLength(1);
  });

  it('真实快照失败时回退示例数据，并把失败原因透传给 UI', async () => {
    const { fetchImpl } = makeFetch({
      'sample-prices.json': { body: { ...VALID_DOC, _note: '示例数据，非真实行情' } },
    });
    const result = await loadPrices({ fetchImpl });
    expect(result.isSample).toBe(true);
    expect(result.data).not.toBeNull();
    expect(result.error).toBeTruthy();
  });

  it('真实快照结构异常（items 为空）也回退示例数据', async () => {
    const { fetchImpl } = makeFetch({
      'prices.json': { body: { items: [] } },
      'sample-prices.json': { body: VALID_DOC },
    });
    const result = await loadPrices({ fetchImpl });
    expect(result.isSample).toBe(true);
    expect(result.error).toContain('结构异常');
  });

  it('两边都失败时 data 为 null，isSample 仍为 true（页面走硬错误提示）', async () => {
    const { fetchImpl } = makeFetch({});
    const result = await loadPrices({ fetchImpl });
    expect(result.data).toBeNull();
    expect(result.isSample).toBe(true);
    expect(result.error).toContain('示例数据也不可用');
  });

  it('5 分钟内重复调用命中内存缓存，不重复请求', async () => {
    const { fetchImpl, calls } = makeFetch({ 'prices.json': { body: VALID_DOC } });
    await loadPrices({ fetchImpl });
    const afterFirst = calls.length;
    await loadPrices({ fetchImpl });
    expect(calls.length).toBe(afterFirst);
  });

  it('force=true 绕过缓存重新请求', async () => {
    const { fetchImpl, calls } = makeFetch({ 'prices.json': { body: VALID_DOC } });
    await loadPrices({ fetchImpl });
    const afterFirst = calls.length;
    await loadPrices({ fetchImpl, force: true });
    expect(calls.length).toBeGreaterThan(afterFirst);
  });

  it('缓存 TTL 常量符合「静态文件 6 小时才变一次」的假设', () => {
    expect(MEMORY_TTL_MS).toBeGreaterThan(0);
    expect(MEMORY_TTL_MS).toBeLessThanOrEqual(10 * 60 * 1000);
    expect(SAMPLE_PATH).toBe('data/sample-prices.json');
    expect(HISTORY_PATH).toBe('data/history.json');
  });
});

describe('loadHistory 降级链', () => {
  const HISTORY = {
    version: 1,
    updatedAt: '2025-01-10T00:00:00.000Z',
    indexPoints: [{ date: '2025-01-10', value: 116.6 }],
    points: [{ date: '2025-01-10', market: 'ebay', id: 'rtx-5070', median: 600, currency: 'USD', perGb: 50 }],
  };

  it('真实历史可用时 isSample=false', async () => {
    const { fetchImpl } = makeFetch({ 'data/history.json': { body: HISTORY } });
    const result = await loadHistory({ fetchImpl });
    expect(result.isSample).toBe(false);
    expect(result.error).toBeNull();
    expect(result.history.points).toHaveLength(1);
  });

  it('真实历史缺失时回退示例历史，趋势图不会全空（且不再弹错误条）', async () => {
    const { fetchImpl } = makeFetch({ 'sample-history.json': { body: HISTORY } });
    const result = await loadHistory({ fetchImpl });
    expect(result.isSample).toBe(true);
    expect(result.history).not.toBeNull();
    // 回退成功 = 数据已可用，不该再报「历史不可用」
    expect(result.error).toBeNull();
  });

  it('allowSample=false 时只用真实历史（避免「真实价格 + 演示趋势」混搭）', async () => {
    const { fetchImpl } = makeFetch({ 'sample-history.json': { body: HISTORY } });
    const result = await loadHistory({ fetchImpl, allowSample: false });
    expect(result.history).toBeNull();
    expect(result.isSample).toBe(false);
    expect(result.error).toBeTruthy();
  });

  it('两边都没有时 history 为 null，但错误可展示', async () => {
    const { fetchImpl } = makeFetch({});
    const result = await loadHistory({ fetchImpl });
    expect(result.history).toBeNull();
    expect(result.error).toContain('示例历史也不可用');
  });
});

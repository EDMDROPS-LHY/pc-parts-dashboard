import { afterEach, describe, expect, it } from 'vitest';
import { readMarket, readSelectedId, writeMarket, writeSelectedId } from './prefs.js';
import { DEFAULT_MARKET } from './normalize.js';

/**
 * 偏好持久化单元测试（src/api/prefs.js）。
 * Node 环境没有 localStorage，这里注入一个可控的假实现，
 * 覆盖「隐私模式抛异常」「存了非法值」这两类线上真会遇到的场景。
 */

/**
 * 安装假 localStorage。
 * @param {{throwOnGet?: boolean, throwOnSet?: boolean}} [options]
 * @returns {Map<string, string>} 底层存储
 */
function installFakeStorage({ throwOnGet = false, throwOnSet = false } = {}) {
  const store = new Map();
  globalThis.window = {
    localStorage: {
      getItem(key) {
        if (throwOnGet) throw new DOMException('denied', 'SecurityError');
        return store.has(key) ? store.get(key) : null;
      },
      setItem(key, value) {
        if (throwOnSet) throw new DOMException('quota', 'QuotaExceededError');
        store.set(key, String(value));
      },
    },
  };
  return store;
}

afterEach(() => {
  delete globalThis.window;
});

describe('市场记忆', () => {
  it('写入后能读回同一个市场', () => {
    installFakeStorage();
    expect(readMarket()).toBe(DEFAULT_MARKET);
    writeMarket('ebay');
    expect(readMarket()).toBe('ebay');
    writeMarket('amazon_jp');
    expect(readMarket()).toBe('amazon_jp');
  });

  it('存了非法市场 id 时回退默认值，不会把页面切到不存在的市场', () => {
    const store = installFakeStorage();
    store.set('pcparts:market:v1', 'taobao');
    expect(readMarket()).toBe('xianyu');
  });

  it('无 window（SSR）时读返回 default、写不抛异常', () => {
    delete globalThis.window;
    expect(readMarket()).toBe(DEFAULT_MARKET);
    expect(readMarket('ebay')).toBe('ebay');
    expect(() => writeMarket('ebay')).not.toThrow();
  });

  it('隐私模式读写异常都静默降级', () => {
    installFakeStorage({ throwOnGet: true, throwOnSet: true });
    expect(readMarket()).toBe(DEFAULT_MARKET);
    expect(() => writeMarket('ebay')).not.toThrow();
  });

  it('写入非法市场 id 被忽略（不污染存储）', () => {
    const store = installFakeStorage();
    writeMarket('taobao');
    expect(store.has('pcparts:market:v1')).toBe(false);
  });
});

describe('选中型号记忆', () => {
  it('写入后能读回', () => {
    installFakeStorage();
    expect(readSelectedId()).toBe('');
    writeSelectedId('rtx-5070');
    expect(readSelectedId()).toBe('rtx-5070');
  });

  it('空值与非法入参不写入', () => {
    const store = installFakeStorage();
    writeSelectedId('');
    writeSelectedId(null);
    expect(store.has('pcparts:selected:v1')).toBe(false);
  });

  it('读取异常时返回 fallback', () => {
    installFakeStorage({ throwOnGet: true });
    expect(readSelectedId('fallback-id')).toBe('fallback-id');
  });
});

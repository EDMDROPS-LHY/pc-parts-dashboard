import { describe, expect, it, vi } from 'vitest';
import {
  buildCategoryBlock,
  buildComponentsDoc,
  buildHistoryBaseline,
  carryOverBlock,
  buildPrevPriceIndex,
  buildProductsUrl,
  collectProductPages,
  computeChange,
  diffUtcDays,
  historyKey,
  HISTORY_RETENTION_DAYS,
  inferBrand,
  isValidComponentsDoc,
  mapSpecs,
  normalizeChangeBasis,
  normalizeHistory,
  normalizeFxSnapshot,
  normalizeProduct,
  parseScriptArgs,
  rebuildCarriedOver,
  runWithConcurrency,
  selectBasisDate,
  shiftUtcDay,
  sortComponentItems,
  splitHistoryKey,
  SUSPECT_CHANGE_THRESHOLD,
  toUtcDay,
  upsertHistorySample,
} from './components-core.js';
import {
  CATEGORY_KEYS,
  COMPONENT_CATEGORIES,
  getCategory,
  selectCategories,
  validateCategoryConfig,
} from '../component-categories.js';

/**
 * 抓取脚本纯函数层测试。
 *
 * 这里**不碰网络、不碰文件**：测的全部是「真实数据一进来就会踩到」的边界 ——
 * 首次运行没有基准价、上游少了 specs 键、价格是 null、并发窗口算错。
 * 这些逻辑放在 scripts/lib/ 里，正是为了让它们可以被这样直接断言。
 */

describe('collectProductPages', () => {
  const load = (products, total, credits_used = 1) => ({ payload: { products, total, credits_used }, requests: 1 });

  it('合并两页，按 ID 去重并保留先出现的报价', async () => {
    const loadPage = vi.fn()
      .mockResolvedValueOnce(load([{ id: 'a', name: 'A', price: 10 }], 3))
      .mockResolvedValueOnce(load([{ id: 'a', name: 'A', price: 20 }, { id: 'b', name: 'B', price: 30 }], 3));
    const result = await collectProductPages(loadPage, 2);
    const block = buildCategoryBlock({ category: getCategory('cpu'), payload: result.payload });
    expect(loadPage.mock.calls).toEqual([[1], [2]]);
    expect(result).toMatchObject({ requests: 2, credits: 2 });
    expect(block).toMatchObject({ total: 3, count: 2 });
    expect(block.items.find(({ id }) => id === 'a').price).toBe(10);
  });

  it('首页已覆盖目录时不再请求，并将第二页失败交给快照回退流程', async () => {
    const complete = vi.fn().mockResolvedValue(load([{ id: 'a' }], 1));
    await collectProductPages(complete, 2);
    expect(complete).toHaveBeenCalledTimes(1);
    const failing = vi.fn()
      .mockResolvedValueOnce(load([{ id: 'a' }], 5))
      .mockRejectedValueOnce(Object.assign(new Error('请求失败'), { attempts: 3 }));
    expect(await collectProductPages(failing, 2)).toEqual({ error: '第 2 页：请求失败', requests: 4, credits: 1 });
  });
});

describe('computeChange', () => {
  it('有基准时算出相对涨跌（小数，保留 4 位）', () => {
    expect(computeChange(444, 450)).toEqual({ prevPrice: 450, change: -0.0133 });
    expect(computeChange(219, 209)).toEqual({ prevPrice: 209, change: 0.0478 });
  });

  it('首次运行没有基准：prevPrice / change 都是 null', () => {
    expect(computeChange(444, null)).toEqual({ prevPrice: null, change: null });
    expect(computeChange(444, undefined)).toEqual({ prevPrice: null, change: null });
  });

  it('本次无报价：change 为 null，但保留上次价格供展示', () => {
    expect(computeChange(null, 450)).toEqual({ prevPrice: 450, change: null });
  });

  it('上次价格是 0（脏数据）不做除法，避免 Infinity', () => {
    expect(computeChange(100, 0)).toEqual({ prevPrice: 0, change: null });
  });

  it('价格持平得到 0 而不是 null（页面显示 0.0%，不是「—」）', () => {
    expect(computeChange(139, 139)).toEqual({ prevPrice: 139, change: 0 });
  });
});

describe('mapSpecs', () => {
  const FIELDS = [
    { label: '核心数', keys: ['Core Count', 'Cores'] },
    { label: '基础频率', keys: ['Performance Core Clock', 'Base Clock'] },
    { label: 'TDP', keys: ['TDP'] },
  ];

  it('按映射表把英文键换成中文表头，原值保持不变', () => {
    const specs = mapSpecs(
      { 'Core Count': '8', 'Performance Core Clock': '4.7 GHz', TDP: '120 W' },
      FIELDS
    );
    expect(specs).toEqual({ 核心数: '8', 基础频率: '4.7 GHz', TDP: '120 W' });
  });

  it('候选键按顺序命中第一个（上游改键名也能取到）', () => {
    expect(mapSpecs({ Cores: '16' }, FIELDS)).toEqual({ 核心数: '16' });
    expect(mapSpecs({ 'Base Clock': '3.5 GHz' }, FIELDS)).toEqual({ 基础频率: '3.5 GHz' });
  });

  it('缺键只跳过该字段，绝不抛错（上游每个分类的 specs 都不一样）', () => {
    expect(() => mapSpecs({ 'Core Count': '8' }, FIELDS)).not.toThrow();
    expect(mapSpecs({ 'Core Count': '8' }, FIELDS)).toEqual({ 核心数: '8' });
  });

  it('specs 整个缺失 / 不是对象时返回空对象', () => {
    [null, undefined, 'oops', 42, []].forEach((input) => {
      expect(mapSpecs(input, FIELDS)).toEqual({});
    });
  });

  it('空字符串与对象值视为缺失（有人会返回 { value: "8" }）', () => {
    expect(mapSpecs({ 'Core Count': '   ', TDP: { value: '120 W' } }, FIELDS)).toEqual({});
  });

  it('数字值转成字符串展示', () => {
    expect(mapSpecs({ TDP: 120 }, FIELDS)).toEqual({ TDP: '120' });
  });

  it('映射表为空 / 非法时不抛错', () => {
    expect(mapSpecs({ 'Core Count': '8' }, null)).toEqual({});
    expect(mapSpecs({ 'Core Count': '8' }, [null, { label: '' }])).toEqual({});
  });
});

describe('inferBrand', () => {
  it('常见配件品牌能识别', () => {
    expect(inferBrand('AMD Ryzen 7 9800X3D')).toBe('AMD');
    expect(inferBrand('Intel Core i5-14600K')).toBe('Intel');
    expect(inferBrand('ASUS ROG Strix B650E-F Gaming WiFi')).toBe('ASUS');
    expect(inferBrand('MSI MAG B650 Tomahawk WiFi')).toBe('MSI');
    expect(inferBrand('Gigabyte B650 AORUS Elite AX')).toBe('Gigabyte');
    expect(inferBrand('ASRock B650M Pro RS')).toBe('ASRock');
    expect(inferBrand('Samsung 990 Pro 2TB')).toBe('Samsung');
    expect(inferBrand('WD Black SN850X 2TB')).toBe('WD');
    expect(inferBrand('Crucial P3 Plus 1TB')).toBe('Crucial');
    expect(inferBrand('Kingston NV3 1TB')).toBe('Kingston');
    expect(inferBrand('Corsair RM850x')).toBe('Corsair');
    expect(inferBrand('Seasonic Focus GX-850')).toBe('Seasonic');
    expect(inferBrand('Noctua NH-D15')).toBe('Noctua');
    expect(inferBrand('NZXT H5 Flow')).toBe('NZXT');
    expect(inferBrand('Lian Li O11 Dynamic EVO')).toBe('Lian Li');
    expect(inferBrand('Dell Alienware AW3423DWF')).toBe('Dell');
    expect(inferBrand('LG 27GP850-B')).toBe('LG');
    expect(inferBrand('Logitech G Pro X Superlight 2')).toBe('Logitech');
    expect(inferBrand('Razer Viper V3 Pro')).toBe('Razer');
    expect(inferBrand('SteelSeries Arctis Nova Pro Wireless')).toBe('SteelSeries');
  });

  it('识别不出时返回「其他」，不返回 undefined', () => {
    expect(inferBrand('Some NoName Cooler')).toBe('其他');
    expect(inferBrand('')).toBe('其他');
    expect(inferBrand(null)).toBe('其他');
  });

  it('型号名里出现两个品牌词时取优先级更高的那个（ASUS ROG 归 ASUS）', () => {
    expect(inferBrand('ASUS ROG Loki SFX-L 1000W')).toBe('ASUS');
  });
});

describe('buildPrevPriceIndex', () => {
  it('从上次快照里建 id → 价格索引', () => {
    const index = buildPrevPriceIndex({
      categories: [{ key: 'cpu', items: [{ id: 'a', price: 100 }, { id: 'b', price: null }] }],
    });
    expect(index.get('a')).toBe(100);
    expect(index.has('b')).toBe(false);
  });

  it('上次快照缺失 / 结构损坏时返回空索引，不抛错', () => {
    [null, undefined, {}, { categories: 'oops' }, { categories: [null, { items: null }] }].forEach((input) => {
      expect(buildPrevPriceIndex(input).size).toBe(0);
    });
  });
});

describe('normalizeProduct', () => {
  const FIELDS = [{ label: '核心数', keys: ['Core Count'] }];

  it('完整字段归一化，涨跌来自 prevIndex', () => {
    const item = normalizeProduct(
      {
        id: 'abc123',
        name: 'AMD Ryzen 7 9800X3D',
        url: 'https://pcpartpicker.com/product/abc123/x',
        image: 'https://cdn/x.jpg',
        price: 444,
        rating: 4.5,
        rating_count: 475,
        specs: { 'Core Count': '8' },
      },
      FIELDS,
      new Map([['abc123', 450]])
    );
    expect(item).toMatchObject({
      id: 'abc123',
      name: 'AMD Ryzen 7 9800X3D',
      price: 444,
      prevPrice: 450,
      change: -0.0133,
      rating: 4.5,
      ratingCount: 475,
      brand: 'AMD',
    });
    expect(item.specs).toEqual({ 核心数: '8' });
  });

  it('首次运行（无 prevIndex）时 prevPrice / change 均为 null', () => {
    const item = normalizeProduct({ id: 'x', name: 'Intel Core i5-14600K', price: 219 }, FIELDS);
    expect(item.prevPrice).toBeNull();
    expect(item.change).toBeNull();
  });

  it('没有 id 返回 null（无法去重 / 无法做基准）', () => {
    expect(normalizeProduct({ name: 'x' }, FIELDS)).toBeNull();
    expect(normalizeProduct(null, FIELDS)).toBeNull();
  });

  it('缺 name 时退化用 id，不会输出空字符串', () => {
    expect(normalizeProduct({ id: 'x' }, FIELDS).name).toBe('x');
  });

  it('rating 缺失时是 null 而不是 0', () => {
    expect(normalizeProduct({ id: 'x', name: 'Foo' }, FIELDS).rating).toBeNull();
  });
});

describe('sortComponentItems', () => {
  it('无报价的商品沉到末尾，其余按评价数降序', () => {
    const items = sortComponentItems([
      { id: 'c', name: 'C', price: null, ratingCount: 9999 },
      { id: 'a', name: 'A', price: 100, ratingCount: 10 },
      { id: 'b', name: 'B', price: 200, ratingCount: 50 },
    ]);
    expect(items.map((item) => item.id)).toEqual(['b', 'a', 'c']);
  });
});

describe('buildCategoryBlock', () => {
  const category = getCategory('cpu');

  it('产出快照里的分类块：带 specLabels、total、count', () => {
    const specs = { 'Core Count': '8', 'Performance Core Clock': '4.7 GHz', 'Performance Core Boost Clock': '5.2 GHz', TDP: '120 W' };
    const block = buildCategoryBlock({
      category,
      payload: { total: 1441, products: [{ id: 'p1', name: 'AMD Ryzen 7 9800X3D', price: 444, specs }] },
      prevIndex: new Map(),
      fetchedAt: '2025-01-10T05:00:00.000Z',
    });
    expect(block).toMatchObject({ key: 'cpu', name: 'CPU', group: 'core', total: 1441, count: 1 });
    expect(block.specLabels).toEqual(['核心数', '基础频率', '加速频率', 'TDP']);
    expect(block.fetchedAt).toBe('2025-01-10T05:00:00.000Z');
  });

  it('整列都没有值的规格被剔除（上游不再返回该字段时不出现死列）', () => {
    const products = Array.from({ length: 20 }, (_, index) => ({
      id: `p${index}`,
      name: `AMD Ryzen ${index}`,
      price: 100 + index,
      // 只有 TDP 有值，其余三列上游没给
      specs: { TDP: '65 W' },
    }));
    const block = buildCategoryBlock({ category, payload: { total: 20, products } });
    expect(block.specLabels).toEqual(['TDP']);
  });

  it('偶发一两条才有的规格不算一列（<5% 视为噪声）', () => {
    const products = Array.from({ length: 40 }, (_, index) => ({
      id: `p${index}`,
      name: `AMD Ryzen ${index}`,
      price: 100 + index,
      specs: {
        'Core Count': '8',
        'Performance Core Clock': index === 0 ? '4.7 GHz' : '',
      },
    }));
    const block = buildCategoryBlock({ category, payload: { total: 40, products } });
    expect(block.specLabels).toEqual(['核心数']);
  });

  it('products 缺失时得到空 items（由主流程决定是否跳过/沿用旧数据）', () => {
    const block = buildCategoryBlock({ category, payload: null });
    expect(block.items).toEqual([]);
    expect(block.count).toBe(0);
    expect(block.total).toBeNull();
  });

  it('非法入参返回 null', () => {
    expect(buildCategoryBlock({ category: null })).toBeNull();
    expect(buildCategoryBlock()).toBeNull();
  });
});

describe('buildComponentsDoc', () => {
  const block = { key: 'cpu', name: 'CPU', group: 'core', specLabels: [], total: 1, count: 1, items: [{ id: 'a' }] };

  it('写入固定的来源与口径说明', () => {
    const doc = buildComponentsDoc([block], { now: '2025-01-10T06:00:00.000Z', requests: 10, creditsUsed: 10 });
    expect(doc.source).toEqual({
      name: 'PCPartPicker',
      via: 'api.sh',
      url: 'https://pcpartpicker.com',
      region: 'us',
      currency: 'USD',
    });
    expect(doc.note).toContain('美国零售价');
    expect(doc.generatedAt).toBe('2025-01-10T06:00:00.000Z');
    expect(doc.usage).toEqual({ requests: 10, creditsUsed: 10 });
    expect(doc.failedCategories).toEqual([]);
  });

  it('过滤掉 null 块；非法时间退回当前时间（不产出 "Invalid Date"）', () => {
    const doc = buildComponentsDoc([block, null], { now: 'not-a-date' });
    expect(doc.categories).toHaveLength(1);
    expect(Number.isNaN(new Date(doc.generatedAt).getTime())).toBe(false);
  });

  it('记录失败分类，便于 workflow 汇总里一眼看出哪一类没更新', () => {
    const doc = buildComponentsDoc([block], { failed: ['case'] });
    expect(doc.failedCategories).toEqual(['case']);
  });

  it('空输入产出 categories: []（由调用方判定失败，不写盘）', () => {
    expect(buildComponentsDoc(null).categories).toEqual([]);
  });

  it('写入折算汇率块（fx）：rate 保留原始精度，asOf 归一成 UTC 日期', () => {
    const doc = buildComponentsDoc([block], {
      now: '2026-12-07T13:07:32.442Z',
      fx: {
        from: 'USD',
        to: 'CNY',
        rate: 6.674023,
        asOf: '2026-12-07',
        source: 'er-api',
        stale: false,
      },
    });
    expect(doc.fx).toEqual({
      from: 'USD',
      to: 'CNY',
      rate: 6.674023,
      asOf: '2026-12-07',
      source: 'er-api',
      stale: false,
    });
    // 不提前 round：前端算的时候才取整，数据层做不可逆截断会让排查无法复现
    expect(doc.fx.rate).toBe(6.674023);
  });

  it('没有 fx 时整个字段不出现（老快照 / 示例数据天然是「无折算」形态）', () => {
    expect('fx' in buildComponentsDoc([block])).toBe(false);
  });

  it('fx 非法（rate 为 0 / NaN / 缺失）时宁可整块不写，也不把错乘数落盘', () => {
    [0, -1, Number.NaN, null, 'oops'].forEach((rate) => {
      expect(normalizeFxSnapshot({ rate })).toBeNull();
    });
    expect('fx' in buildComponentsDoc([block], { fx: { rate: 0 } })).toBe(false);
  });

  it('fx 的 source 缺省时按兜底处理，stale 只认真正的 true', () => {
    expect(normalizeFxSnapshot({ rate: 6.67 })).toMatchObject({ source: 'fallback', stale: false });
    expect(normalizeFxSnapshot({ rate: 6.67, stale: 'true' }).stale).toBe(false);
    expect(normalizeFxSnapshot({ rate: 6.67, asOf: '2026/12/07' }).asOf).toBeNull();
  });
});

describe('isValidComponentsDoc', () => {
  it('至少一个分类有商品才算有效', () => {
    expect(isValidComponentsDoc({ categories: [{ key: 'cpu', items: [{ id: 'a' }] }] })).toBe(true);
    expect(isValidComponentsDoc({ categories: [{ key: 'cpu', items: [] }] })).toBe(false);
    expect(isValidComponentsDoc({ categories: [] })).toBe(false);
    expect(isValidComponentsDoc(null)).toBe(false);
  });
});

describe('buildProductsUrl', () => {
  it('拼出带 category 与 page 的地址', () => {
    expect(buildProductsUrl('cpu')).toBe(
      'https://api.api.sh/pcpartpicker/v1/products?category=cpu&page=1'
    );
    expect(buildProductsUrl('internal-hard-drive', 3)).toContain('category=internal-hard-drive&page=3');
  });

  it('page 非法时退回 1（绝不发出 page=NaN）', () => {
    expect(buildProductsUrl('case', 0)).toContain('page=1');
    expect(buildProductsUrl('case', 'abc')).toContain('page=1');
  });

  it('可覆盖基址（本地自测打 mock 服务，线上不传）', () => {
    expect(buildProductsUrl('cpu', 1, 'http://127.0.0.1:18777/')).toBe(
      'http://127.0.0.1:18777/products?category=cpu&page=1'
    );
    expect(buildProductsUrl('cpu', 1, '')).toContain('https://api.api.sh/pcpartpicker/v1/products');
  });
});

describe('parseScriptArgs', () => {
  it('默认不 dry-run、并发 3', () => {
    expect(parseScriptArgs([])).toEqual({ dryRun: false, only: null, concurrency: 3 });
  });

  it('识别 --dry-run / -n / --only / --concurrency', () => {
    expect(parseScriptArgs(['--dry-run']).dryRun).toBe(true);
    expect(parseScriptArgs(['-n']).dryRun).toBe(true);
    expect(parseScriptArgs(['--only=cpu,case']).only).toBe('cpu,case');
    expect(parseScriptArgs(['--only=']).only).toBeNull();
    expect(parseScriptArgs(['--concurrency=2']).concurrency).toBe(2);
  });

  it('并发数上限压到 5（避免自己把自己打成限流）', () => {
    expect(parseScriptArgs(['--concurrency=99']).concurrency).toBe(5);
    expect(parseScriptArgs(['--concurrency=0']).concurrency).toBe(3);
  });

  it('忽略无法识别的参数', () => {
    expect(parseScriptArgs(['--whatever', 'x'])).toEqual({ dryRun: false, only: null, concurrency: 3 });
  });
});

describe('runWithConcurrency', () => {
  it('保持结果顺序与任务顺序一致', async () => {
    const tasks = [3, 1, 2].map((ms) => async () => {
      await new Promise((resolve) => setTimeout(resolve, ms));
      return ms;
    });
    await expect(runWithConcurrency(tasks, 3)).resolves.toEqual([3, 1, 2]);
  });

  it('实际并发不超过上限', async () => {
    let active = 0;
    let peak = 0;
    const tasks = Array.from({ length: 6 }, () => async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return true;
    });
    await runWithConcurrency(tasks, 2);
    expect(peak).toBeLessThanOrEqual(2);
  });

  it('空任务列表返回空数组；limit 非法时退化为串行', async () => {
    await expect(runWithConcurrency([], 3)).resolves.toEqual([]);
    const order = [];
    await runWithConcurrency([async () => order.push(1), async () => order.push(2)], 0);
    expect(order).toEqual([1, 2]);
  });

  it('任务抛错会向上冒泡（由调用方决定是否吞掉）', async () => {
    const spy = vi.fn(async () => {
      throw new Error('boom');
    });
    await expect(runWithConcurrency([spy], 1)).rejects.toThrow('boom');
  });
});

describe('分类配置', () => {
  it('覆盖任务要求的 10 个接口分类', () => {
    expect(CATEGORY_KEYS).toEqual([
      'cpu',
      'motherboard',
      'internal-hard-drive',
      'power-supply',
      'case',
      'cpu-cooler',
      'monitor',
      'keyboard',
      'mouse',
      'headphones',
    ]);
  });

  it('分组：显示器属于外设，主机内配件属于核心配件', () => {
    // 显示器是外接设备，不该和 CPU / 主板 / 电源这些主机内配件混在一组。
    // 这条断言防的是「改分组时只改了一处、另一处又改回去」。
    const byGroup = (group) => COMPONENT_CATEGORIES.filter((c) => c.group === group).map((c) => c.key);
    expect(byGroup('core')).toEqual([
      'cpu',
      'motherboard',
      'internal-hard-drive',
      'power-supply',
      'case',
      'cpu-cooler',
    ]);
    expect(byGroup('peripheral')).toEqual(['monitor', 'keyboard', 'mouse', 'headphones']);
  });

  it('配置自检通过：key 唯一、分组合法、每类 3–4 个规格字段且都有中文表头', () => {
    expect(validateCategoryConfig()).toEqual([]);
    COMPONENT_CATEGORIES.forEach((category) => {
      expect(category.specFields.length).toBeGreaterThanOrEqual(3);
      expect(category.specFields.length).toBeLessThanOrEqual(4);
      category.specFields.forEach((field) => {
        expect(typeof field.label).toBe('string');
        expect(field.keys.length).toBeGreaterThan(0);
      });
    });
  });

  it('配置写错时能报出具体问题（不是静默通过）', () => {
    const problems = validateCategoryConfig([
      { key: 'cpu', name: 'CPU', group: 'core', sortHint: 'popular', specFields: [] },
      { key: 'cpu', name: '', group: 'nope', sortHint: 'weird', specFields: [{ label: 'x', keys: [] }] },
    ]);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join('|')).toContain('specFields');
    expect(problems.join('|')).toContain('重复');
  });

  it('getCategory 按 key 取配置，未知 key 返回 null', () => {
    expect(getCategory('monitor').name).toBe('显示器');
    expect(getCategory('gpu')).toBeNull();
    expect(getCategory('')).toBeNull();
  });

  it('selectCategories：空值取全部；逗号列表取子集；未知 key 单独返回', () => {
    expect(selectCategories(undefined).categories).toHaveLength(10);
    expect(selectCategories('cpu,case').categories.map((category) => category.key)).toEqual(['cpu', 'case']);
    const selection = selectCategories('cpu,gpu ,  ');
    expect(selection.categories.map((category) => category.key)).toEqual(['cpu']);
    expect(selection.unknown).toEqual(['gpu']);
    expect(selectCategories('cpu,gpu').unknown).toEqual(['gpu']);
  });
});

/* ------------------------------------------------------------------------ *
 * 历史价格基线（data/component-history.json）
 *
 * 这组测试盯的是「涨跌列全是 0」这一整类事故：
 * 基准太近（上一轮）、同日多轮互相覆盖、缺价被当成 0、新商品凭空算出涨跌。
 * ------------------------------------------------------------------------ */

/** 造一个历史库（不传 prices 时按 ids 生成全 null 行） */
function makeHistory(dates, ids, prices) {
  return {
    version: 1,
    updatedAt: null,
    retentionDays: 30,
    dates: dates.slice(),
    ids: ids.slice(),
    prices: prices ? prices.map((row) => row.slice()) : ids.map(() => dates.map(() => null)),
  };
}

describe('日期工具', () => {
  it('toUtcDay 归一 ISO 串 / 纯日期；非法值返回 null', () => {
    expect(toUtcDay('2026-12-06T05:45:17.074Z')).toBe('2026-12-06');
    expect(toUtcDay('2026-12-06')).toBe('2026-12-06');
    expect(toUtcDay(new Date('2026-12-06T23:30:00Z'))).toBe('2026-12-06');
    expect(toUtcDay('2026-02-31')).toBeNull(); // Date 会把 2/31 顺延成 3/3，必须拒绝
    expect(toUtcDay('not-a-date')).toBeNull();
    expect(toUtcDay(null)).toBeNull();
  });

  it('shiftUtcDay / diffUtcDays 跨月也正确（UTC，不受本机时区影响）', () => {
    expect(shiftUtcDay('2026-12-06', -7)).toBe('2026-11-29');
    expect(shiftUtcDay('2026-12-31', 1)).toBe('2027-01-01');
    expect(diffUtcDays('2026-12-03', '2026-12-07')).toBe(4);
    expect(diffUtcDays('2026-12-07', '2026-12-03')).toBe(-4);
    expect(diffUtcDays('bad', '2026-12-07')).toBeNull();
  });

  it('historyKey 带分类前缀，splitHistoryKey 能还原', () => {
    expect(historyKey('cpu', 'g94BD3')).toBe('cpu:g94BD3');
    expect(historyKey('', 'g94BD3')).toBe('g94BD3');
    expect(historyKey('cpu', '')).toBe('');
    expect(splitHistoryKey('internal-hard-drive:abc')).toEqual({ categoryKey: 'internal-hard-drive', id: 'abc' });
    expect(splitHistoryKey('abc')).toEqual({ categoryKey: '', id: 'abc' });
  });
});

describe('normalizeHistory', () => {
  it('非法 / 重复日期会被清洗，dates 升序且 prices 的列跟着重排', () => {
    const doc = normalizeHistory({
      dates: ['2026-12-05', '2026-12-03', '2026-12-05', 'bad'],
      ids: ['cpu:a'],
      // 列顺序对应上面原始 dates 的顺序：05→100、03→90、05(重复)→999、bad→888
      prices: [[100, 90, 999, 888]],
    });
    expect(doc.dates).toEqual(['2026-12-03', '2026-12-05']);
    expect(doc.prices[0]).toEqual([90, 100]);
  });

  it('每行长度强制等于 dates 长度（缺列补 null，多列截断）', () => {
    const doc = normalizeHistory({ dates: ['2026-12-05', '2026-12-06'], ids: ['a', 'b'], prices: [[1], [1, 2, 3]] });
    expect(doc.prices).toEqual([[1, null], [1, 2]]);
  });

  it('null / undefined / 损坏结构一律当空库，不抛错', () => {
    [null, undefined, {}, { dates: 'oops' }, { dates: ['2026-12-05'], ids: null, prices: null }].forEach((input) => {
      const doc = normalizeHistory(input);
      expect(Array.isArray(doc.dates)).toBe(true);
      expect(doc.ids).toEqual([]);
      expect(doc.prices).toEqual([]);
    });
    expect(normalizeHistory(null).retentionDays).toBe(HISTORY_RETENTION_DAYS);
  });
});

describe('upsertHistorySample', () => {
  const base = () => makeHistory(['2026-12-05'], ['cpu:a'], [[100]]);

  it('跨日追加：新日期追加到末尾，新商品补一整行 null', () => {
    const next = upsertHistorySample(base(), '2026-12-06', new Map([['cpu:a', 90], ['cpu:new', 55]]), 30);
    expect(next.dates).toEqual(['2026-12-05', '2026-12-06']);
    expect(next.ids).toEqual(['cpu:a', 'cpu:new']);
    expect(next.prices).toEqual([
      [100, 90],
      [null, 55],
    ]);
  });

  it('同日再抓一轮只覆盖同一列：日期不会膨胀，基线也不会变成「几分钟前」', () => {
    const once = upsertHistorySample(base(), '2026-12-06', new Map([['cpu:a', 90]]), 30);
    const twice = upsertHistorySample(once, '2026-12-06', new Map([['cpu:a', 88]]), 30);
    expect(twice.dates).toEqual(['2026-12-05', '2026-12-06']);
    expect(twice.prices[0]).toEqual([100, 88]);
  });

  it('null / 非法价格不写入：缺货留空槽，绝不记成 0 元', () => {
    const next = upsertHistorySample(base(), '2026-12-06', new Map([['cpu:a', null], ['cpu:b', 'N/A']]), 30);
    expect(next.dates).toEqual(['2026-12-05', '2026-12-06']);
    expect(next.prices[0]).toEqual([100, null]);
    expect(next.ids).toEqual(['cpu:a']); // 只有 null 价的商品不该占一行
  });

  it('超过保留天数时 dates 与每一行同步裁剪', () => {
    const start = '2026-11-01';
    const dates = Array.from({ length: 30 }, (_, index) => shiftUtcDay(start, index));
    const history = makeHistory(dates, ['cpu:a'], [dates.map((_, index) => 100 + index)]);
    const next = upsertHistorySample(history, '2026-12-01', new Map([['cpu:a', 50]]), 30);
    expect(next.dates).toHaveLength(30);
    expect(next.dates[0]).toBe('2026-11-02');
    expect(next.dates[29]).toBe('2026-12-01');
    expect(next.prices[0]).toHaveLength(30);
    expect(next.prices[0][0]).toBe(101);
    expect(next.prices[0][29]).toBe(50);
  });

  it('整行都被裁空（长期下架）的商品会被清掉，历史库不会只增不减', () => {
    // 30 天窗口里 b 只有第 1 天有价，新一天写入后它整行变 null → 应被删除
    const start = '2026-11-01';
    const dates = Array.from({ length: 30 }, (_, index) => shiftUtcDay(start, index));
    const history = makeHistory(dates, ['a', 'b'], [dates.map(() => 100), [null, ...dates.slice(1).map(() => null)].slice(0, 30)]);
    history.prices[1][0] = 55;
    const next = upsertHistorySample(history, shiftUtcDay('2026-11-01', 30), new Map([['a', 101]]), 30);
    expect(next.ids).toEqual(['a']);
    expect(next.prices).toHaveLength(1);
  });

  it('补跑更早的日期时按升序插入，其它列不会被挤歪', () => {
    const history = makeHistory(['2026-12-04', '2026-12-06'], ['cpu:a'], [[100, 120]]);
    const next = upsertHistorySample(history, '2026-12-05', new Map([['cpu:a', 110]]), 30);
    expect(next.dates).toEqual(['2026-12-04', '2026-12-05', '2026-12-06']);
    expect(next.prices[0]).toEqual([100, 110, 120]);
  });

  it('是纯函数：原历史库不被修改', () => {
    const history = base();
    upsertHistorySample(history, '2026-12-06', new Map([['cpu:a', 90]]), 30);
    expect(history.dates).toEqual(['2026-12-05']);
    expect(history.prices).toEqual([[100]]);
  });

  it('历史库损坏 / 日期非法时不抛错（宁可丢样本，也不能中断抓取）', () => {
    expect(() => upsertHistorySample(null, '2026-12-06', new Map([['cpu:a', 90]]))).not.toThrow();
    const next = upsertHistorySample({ dates: 'oops' }, '2026-12-06', new Map([['cpu:a', 90]]), 30);
    expect(next.dates).toEqual(['2026-12-06']);
    expect(upsertHistorySample(base(), 'bad-date', new Map([['cpu:a', 90]])).dates).toEqual(['2026-12-05']);
  });
});

describe('selectBasisDate', () => {
  it('正好有 7 天前的样本时直接用（方法记为 history）', () => {
    const history = makeHistory(['2026-11-29', '2026-12-01', '2026-12-06'], ['cpu:a']);
    expect(selectBasisDate(history, '2026-12-06')).toEqual({ date: '2026-11-29', days: 7, method: 'history' });
  });

  it('历史不足 7 天时退到最早的一天（不是退上一轮）', () => {
    const history = makeHistory(['2026-12-03', '2026-12-04', '2026-12-05'], ['cpu:a']);
    expect(selectBasisDate(history, '2026-12-06')).toEqual({ date: '2026-12-03', days: 3, method: 'history' });
  });

  it('没有正好 7 天的样本时取最接近的；平局取更早的一天', () => {
    // today 12-07，目标 11-30：11-28 差 2 天，12-02 差 2 天 → 平局取更早
    const tie = makeHistory(['2026-11-28', '2026-12-02'], ['cpu:a']);
    expect(selectBasisDate(tie, '2026-12-07').date).toBe('2026-11-28');
    // 11-27 差 3 天、12-01 差 1 天 → 取更近的 12-01
    const nearer = makeHistory(['2026-11-27', '2026-12-01'], ['cpu:a']);
    expect(selectBasisDate(nearer, '2026-12-07')).toEqual({ date: '2026-12-01', days: 6, method: 'history' });
  });

  it('今天的样本不能当基准（否则 change 恒为 0）', () => {
    const onlyToday = makeHistory(['2026-12-06'], ['cpu:a']);
    expect(selectBasisDate(onlyToday, '2026-12-06')).toEqual({
      date: null,
      days: 0.5,
      method: 'previous-snapshot',
    });
    // 未来日期（时钟漂移 / 手工写错）同样排除
    const future = makeHistory(['2026-12-06', '2026-12-09'], ['cpu:a']);
    expect(selectBasisDate(future, '2026-12-06').method).toBe('previous-snapshot');
  });

  it('空历史 / 非法 today 退化为上一轮快照（0.5 天）', () => {
    expect(selectBasisDate(null, '2026-12-06')).toEqual({ date: null, days: 0.5, method: 'previous-snapshot' });
    expect(selectBasisDate(makeHistory([], []), '2026-12-06').method).toBe('previous-snapshot');
    expect(selectBasisDate(makeHistory(['2026-12-03'], ['cpu:a']), 'bad').method).toBe('previous-snapshot');
  });

  it('窗口天数可覆盖（30 天窗口时找 30 天前）', () => {
    const history = makeHistory(['2026-11-01', '2026-11-07'], ['cpu:a']);
    expect(selectBasisDate(history, '2026-12-07', { windowDays: 30 })).toEqual({
      date: '2026-11-07',
      days: 30,
      method: 'history',
    });
  });
});

describe('buildHistoryBaseline', () => {
  const HISTORY = makeHistory(
    ['2026-11-29', '2026-11-30', '2026-12-05'],
    ['cpu:a', 'cpu:b', 'cpu:e'],
    [
      [90, 92, 95], // a：每天都有价
      [null, null, 95], // b：基准日缺价，且更早也没价
      [111, null, null], // e：基准日缺价，但前一天有价
    ]
  );
  const IDS = [
    { categoryKey: 'cpu', id: 'a' },
    { categoryKey: 'cpu', id: 'b' },
    { categoryKey: 'cpu', id: 'e' },
    'cpu:unknown',
    { categoryKey: 'cpu', id: 'newcomer' },
    { categoryKey: 'cpu', id: 'nothing' },
  ];
  const baseline = buildHistoryBaseline(
    HISTORY,
    IDS,
    '2026-11-30',
    new Map([['b', 80], ['newcomer', 70]]),
    { today: '2026-12-07' }
  );

  it('基准日当天的价格 + 距今多少天', () => {
    expect(baseline.get('a')).toEqual({ price: 92, date: '2026-11-30', days: 7 });
  });

  it('基准日缺价时向更早的日期找该商品最近的有价样本', () => {
    expect(baseline.get('e')).toEqual({ price: 111, date: '2026-11-29', days: 8 });
  });

  it('历史里完全没有 → 退回上一轮快照价（date 为 null、0.5 天）', () => {
    expect(baseline.get('b')).toEqual({ price: 80, date: null, days: 0.5 });
    expect(baseline.get('newcomer')).toEqual({ price: 70, date: null, days: 0.5 });
    expect(baseline.get('unknown')).toEqual({ price: null, date: null, days: null });
  });

  it('上一轮也没有 → price 为 null（前端显示「—」，不会算出 0%）', () => {
    const item = normalizeProduct({ id: 'nothing', name: 'Foo', price: 100 }, [], baseline);
    expect(item.prevPrice).toBeNull();
    expect(item.change).toBeNull();
    expect(item.prevDate).toBeNull();
  });

  it('历史键缺失 / 空列表时返回空 Map，不抛错', () => {
    expect(buildHistoryBaseline(null, [], '2026-11-30', new Map()).size).toBe(0);
    expect(buildHistoryBaseline(HISTORY, null, null, new Map()).size).toBe(0);
  });

  it('basisDate 为 null（历史不足）时整批走上一轮快照', () => {
    const fallback = buildHistoryBaseline(HISTORY, IDS, null, new Map([['a', 90]]), { today: '2026-12-07' });
    expect(fallback.get('a')).toEqual({ price: 90, date: null, days: 0.5 });
  });

  it('今天的样本不能当基准：只有今天有价 → 退回上一轮', () => {
    const today = makeHistory(['2026-12-07'], ['cpu:a'], [[100]]);
    const fallback = buildHistoryBaseline(today, ['cpu:a'], '2026-12-07', new Map([['a', 99]]), { today: '2026-12-07' });
    expect(fallback.get('a')).toEqual({ price: 99, date: null, days: 0.5 });
  });
});

describe('buildCategoryBlock 使用历史基线', () => {
  const category = getCategory('cpu');
  const payload = {
    total: 2,
    products: [
      { id: 'p1', name: 'AMD Ryzen 5 9600X', price: 174 },
      { id: 'p2', name: 'AMD Ryzen 7 9800X3D', price: 444 },
    ],
  };

  it('把 prevDate / changeBasisDays 写进条目，change 对着历史价算', () => {
    const basisById = new Map([
      ['p1', { price: 169, date: '2026-12-03', days: 4 }],
      ['p2', { price: null, date: null, days: null }],
    ]);
    const block = buildCategoryBlock({ category, payload, basisById, fetchedAt: '2026-12-07T06:00:00.000Z' });
    const first = block.items.find((item) => item.id === 'p1');
    const second = block.items.find((item) => item.id === 'p2');
    expect(first).toMatchObject({ prevPrice: 169, change: 0.0296, prevDate: '2026-12-03', changeBasisDays: 4 });
    expect(second).toMatchObject({ prevPrice: null, change: null, prevDate: null, changeBasisDays: null });
  });

  it('只给 prevIndex（上一轮快照）时 prevDate 为 null、changeBasisDays 为 0.5', () => {
    const block = buildCategoryBlock({ category, payload, prevIndex: new Map([['p1', 168]]) });
    const first = block.items.find((item) => item.id === 'p1');
    expect(first).toMatchObject({ prevPrice: 168, prevDate: null, changeBasisDays: 0.5 });
  });
});

describe('changeBasis 口径字段', () => {
  const block = { key: 'cpu', name: 'CPU', group: 'core', specLabels: [], total: 1, count: 1, items: [] };

  it('doc 里带上「对比哪天」的完整口径', () => {
    const doc = buildComponentsDoc([block], {
      now: '2026-12-07T06:00:00.000Z',
      changeBasis: { windowDays: 7, usedDate: '2026-12-03', usedDays: 3, method: 'history' },
    });
    expect(doc.changeBasis).toEqual({ windowDays: 7, usedDate: '2026-12-03', usedDays: 3, method: 'history' });
  });

  it('缺字段时降级为 none / 上一轮（旧快照与示例数据都走这里）', () => {
    const doc = buildComponentsDoc([block]);
    expect(doc.changeBasis).toEqual({ windowDays: 7, usedDate: null, usedDays: 0.5, method: 'none' });
    expect(normalizeChangeBasis({ method: 'previous-snapshot', usedDate: 'bad' })).toEqual({
      windowDays: 7,
      usedDate: null,
      usedDays: 0.5,
      method: 'previous-snapshot',
    });
  });
});

describe('异常波动标记（suspect）', () => {
  /** 用「上次 100」造出指定涨跌幅的条目，方便对边界取值 */
  const makeItem = (price, prevPrice = 100) =>
    normalizeProduct({ id: 'x', name: 'Foo', price }, [], prevPrice === null ? new Map() : new Map([['x', prevPrice]]));

  it('阈值常量就是 0.5（50%），前后端文案靠它对齐', () => {
    expect(SUSPECT_CHANGE_THRESHOLD).toBe(0.5);
  });

  it('边界：0.4999 不标、0.5 标、0.5001 标、-0.5 与 -0.6 都标', () => {
    expect(makeItem(14999, 10000).change).toBe(0.4999);
    expect(makeItem(14999, 10000).suspect).toBe(false);
    expect(makeItem(150, 100).change).toBe(0.5);
    expect(makeItem(150, 100).suspect).toBe(true);
    expect(makeItem(15001, 10000).change).toBe(0.5001);
    expect(makeItem(15001, 10000).suspect).toBe(true);
    expect(makeItem(50, 100).suspect).toBe(true);
    expect(makeItem(40, 100).suspect).toBe(true);
  });

  it('change 为 null 时必须是 false（不能让 null 混成「异常」）', () => {
    expect(makeItem(null, 100).change).toBeNull();
    expect(makeItem(null, 100).suspect).toBe(false);
    expect(makeItem(100, null).suspect).toBe(false); // 首次运行没有基准
    expect(makeItem(100, 0).suspect).toBe(false); // 上次是 0（脏数据）不做除法
  });

  it('只打标记：price / prevPrice / change 一个都不改', () => {
    const item = makeItem(2699, 906.99);
    expect(item).toMatchObject({ price: 2699, prevPrice: 906.99, change: 1.9758, suspect: true });
  });

  it('suspect 不参与排序：命中异常标记的商品不会被挪位置', () => {
    const base = [
      { id: 'a', name: 'A', price: 100, ratingCount: 10 },
      { id: 'b', name: 'B', price: 200, ratingCount: 50 },
      { id: 'c', name: 'C', price: 300, ratingCount: 90 },
    ];
    const flagged = base.map((item, index) => ({ ...item, suspect: index !== 1 }));
    expect(sortComponentItems(flagged).map((item) => item.id)).toEqual(sortComponentItems(base).map((item) => item.id));
    expect(sortComponentItems(flagged).map((item) => item.id)).toEqual(['c', 'b', 'a']);
  });
});

describe('rebuildCarriedOver：沿用块的涨跌必须按它自己的快照日期重算', () => {
  /** 12-04 那轮失败、沿用旧 block 的真实形状：涨跌字段全是上一轮的旧值 */
  const makeBlock = (overrides = {}) => ({
    key: 'case',
    name: '机箱',
    group: 'core',
    specLabels: [],
    total: 10,
    count: 4,
    fetchedAt: '2026-12-04T07:10:00.000Z',
    items: [
      { id: 'a', name: 'A', price: 100, prevPrice: 100, change: 0, prevDate: null, changeBasisDays: 0.5, suspect: false },
      { id: 'b', name: 'B', price: 330, prevPrice: 300, change: 0.1, prevDate: '2026-12-03', changeBasisDays: 1, suspect: false },
      { id: 'c', name: 'C', price: 50, prevPrice: 50, change: 0, prevDate: null, changeBasisDays: 0.5, suspect: false },
      { id: 'fresh', name: 'D', price: 77, prevPrice: 77, change: 0, prevDate: null, changeBasisDays: 0.5, suspect: false },
    ],
    ...overrides,
  });

  // 历史库只到 12-03；block 自己是 12-04 的快照 → 基准应选 12-03 之前最接近 11-27 的那天（11-28）
  const HISTORY = makeHistory(
    ['2026-11-28', '2026-12-01', '2026-12-02', '2026-12-03'],
    ['case:a', 'case:b', 'case:c'],
    [
      [90, 91, null, 92], // a：11-28 有价
      [300, 300, 300, 300], // b：11-28 也有价（且与旧 prevPrice 同为 300，用来验证「不是照抄旧值」）
      [null, null, null, null], // c：一直没价
    ]
  );

  it('基准相对 fetchedAt 选取（不是今天的 7 天前），旧值被覆盖', () => {
    const rebuilt = rebuildCarriedOver(makeBlock(), { history: HISTORY });
    const a = rebuilt.items.find((item) => item.id === 'a');
    // 11-28 的 90 → (100-90)/90；若误用「上一轮的 100」会得到 0
    expect(a).toMatchObject({ prevPrice: 90, change: 0.1111, prevDate: '2026-11-28', changeBasisDays: 6 });
    expect(rebuilt.items.find((item) => item.id === 'b')).toMatchObject({
      prevPrice: 300,
      change: 0.1,
      prevDate: '2026-11-28',
      changeBasisDays: 6,
    });
  });

  it('取不到基准时全部置 null，绝不回填 0', () => {
    const rebuilt = rebuildCarriedOver(makeBlock(), { history: HISTORY });
    ['c', 'fresh'].forEach((id) => {
      expect(rebuilt.items.find((item) => item.id === id)).toMatchObject({
        prevPrice: null,
        change: null,
        prevDate: null,
        changeBasisDays: null,
        suspect: false,
      });
    });
  });

  it('绝不把「当前快照价格索引」当基准：函数只认历史库，入参里没有 prevIndex', () => {
    // 即使历史库是空的，也不能退化成「用 item 自带的 prevPrice / change」
    const rebuilt = rebuildCarriedOver(makeBlock(), { history: null });
    expect(rebuilt.items.map((item) => item.change)).toEqual([null, null, null, null]);
    expect(rebuilt.items.map((item) => item.prevPrice)).toEqual([null, null, null, null]);
  });

  it('没有 fetchedAt（老快照）时彻底不给涨跌', () => {
    const rebuilt = rebuildCarriedOver(makeBlock({ fetchedAt: undefined }), { history: HISTORY });
    expect(rebuilt.items.every((item) => item.change === null && item.prevDate === null)).toBe(true);
  });

  it('suspect 按新算出的 change 重新判定，不沿用旧值', () => {
    const block = makeBlock({
      items: [
        { id: 'a', name: 'A', price: 200, prevPrice: 100, change: 1, prevDate: '2026-12-01', changeBasisDays: 3, suspect: true },
        { id: 'b', name: 'B', price: 303, prevPrice: 300, change: 0.01, prevDate: '2026-12-01', changeBasisDays: 3, suspect: true },
      ],
    });
    const rebuilt = rebuildCarriedOver(block, { history: HISTORY });
    // a：(200-90)/90 = 1.2222 → 超过阈值，标
    expect(rebuilt.items[0]).toMatchObject({ change: 1.2222, suspect: true });
    // b：(303-300)/300 = 0.01 → 旧标记必须被清掉
    expect(rebuilt.items[1]).toMatchObject({ change: 0.01, suspect: false });
  });

  it('纯粹替换涨跌字段：carriedOver / fetchedAt / 其它字段都不动，且不修改入参', () => {
    const block = { ...makeBlock(), carriedOver: true };
    const rebuilt = rebuildCarriedOver(block, { history: HISTORY });
    expect(rebuilt).toMatchObject({ key: 'case', carriedOver: true, fetchedAt: '2026-12-04T07:10:00.000Z', total: 10 });
    expect(rebuilt.items[0].name).toBe('A');
    expect(block.items[0]).toMatchObject({ change: 0, prevPrice: 100 }); // 入参未被改
  });

  it('非法输入返回 null / 空 items，不抛错', () => {
    expect(rebuildCarriedOver(null)).toBeNull();
    expect(rebuildCarriedOver('oops')).toBeNull();
    expect(rebuildCarriedOver({ key: 'case', items: null }).items).toEqual([]);
  });
});

describe('carryOverBlock：--only / 失败分类沿用时必须重算并标记', () => {
  const HISTORY = makeHistory(
    ['2026-11-28', '2026-12-01', '2026-12-03'],
    ['monitor:a', 'monitor:b'],
    [[300, 301, 302], [null, null, null]]
  );
  /** 12-04 那一轮的 block；涨跌是「修复前」的形状：0 且没有 prevDate */
  const previous = () => ({
    key: 'monitor',
    name: '显示器',
    group: 'peripheral',
    specLabels: [],
    total: 820,
    count: 2,
    fetchedAt: '2026-12-04T07:10:00.000Z',
    items: [
      { id: 'a', name: 'LG 27GP850-B', price: 330, prevPrice: 330, change: 0 },
      { id: 'b', name: 'AOC 24G2', price: 149, prevPrice: 149, change: 0 },
    ],
  });

  it('未请求 / 失败分类被标记 carriedOver: true，涨跌按自身快照日期重算', () => {
    const block = carryOverBlock(previous(), { history: HISTORY });
    expect(block.carriedOver).toBe(true);
    expect(block.fetchedAt).toBe('2026-12-04T07:10:00.000Z');
    expect(block.items[0]).toMatchObject({
      prevPrice: 300,
      change: 0.1,
      prevDate: '2026-11-28',
      changeBasisDays: 6,
      suspect: false,
    });
  });

  it('prevDate 不再是 undefined；无基准时为 null 而不是 0', () => {
    const block = carryOverBlock(previous(), { history: HISTORY });
    block.items.forEach((item) => {
      expect(item.prevDate).not.toBeUndefined();
    });
    expect(block.items[1]).toMatchObject({ prevPrice: null, change: null, prevDate: null, changeBasisDays: null });
    // 修复前的「0 且无日期」形状一条都不能留下
    expect(block.items.filter((item) => item.change === 0 && item.prevDate === null)).toHaveLength(0);
  });

  it('历史库不可用 / 入参非法时返回 null，由调用方保留旧 block 兜底', () => {
    expect(carryOverBlock(null, { history: HISTORY })).toBeNull();
    const noHistory = carryOverBlock(previous(), { history: null });
    // 没有历史库 → 所有涨跌置 null（绝不退化成读旧值），并仍然打上 carriedOver
    expect(noHistory.carriedOver).toBe(true);
    expect(noHistory.items.map((item) => item.change)).toEqual([null, null]);
  });

  it('不修改入参（旧 block 原样可继续用于日志/兜底）', () => {
    const input = previous();
    carryOverBlock(input, { history: HISTORY });
    expect(input.items[0]).toMatchObject({ change: 0, prevPrice: 330 });
    expect(input.carriedOver).toBeUndefined();
  });
});

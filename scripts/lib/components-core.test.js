import { describe, expect, it, vi } from 'vitest';
import {
  buildCategoryBlock,
  buildComponentsDoc,
  buildPrevPriceIndex,
  buildProductsUrl,
  collectProductPages,
  computeChange,
  inferBrand,
  isValidComponentsDoc,
  mapSpecs,
  normalizeProduct,
  parseScriptArgs,
  runWithConcurrency,
  sortComponentItems,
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

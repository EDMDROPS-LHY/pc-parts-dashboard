import { beforeEach, describe, expect, it } from 'vitest';
import {
  COMPONENTS_PATH,
  SAMPLE_COMPONENTS_PATH,
  SORT_MODES,
  buildComponentView,
  clearComponentsCache,
  filterComponentRows,
  formatBasisLabel,
  isValidComponentsDoc,
  loadComponents,
  normalizeChangeBasis,
  normalizeComponentCategory,
  normalizeComponentItem,
  normalizeFx,
  sortComponentRows,
} from './components.js';
import { formatCny } from '../utils/money.js';

/**
 * 全品类配件数据层测试（src/api/components.js）。
 *
 * 重点不是「渲染得好不好看」，而是三条容易在真实数据上翻车的规则：
 * 1. 无报价（price 为 null）的行必须永远排最后 —— 把 null 当 0 会让 0 美元机箱排到最便宜；
 * 2. 切分类后品牌筛选不能把整张表清空（品牌是动态集合，旧品牌在新分类里不存在）；
 * 3. 字段缺失只能降级为占位符，绝不抛错、绝不出现 NaN。
 */

/** 与真实快照结构一致的测试文档 */
const DOC = {
  generatedAt: '2025-01-10T06:00:00.000Z',
  source: { name: 'PCPartPicker', via: 'api.sh', url: 'https://pcpartpicker.com', region: 'us', currency: 'USD' },
  note: '美国零售价（最低价），非中国行情，不含运费税费',
  categories: [
    {
      key: 'cpu',
      name: 'CPU',
      group: 'core',
      sortHint: 'popular',
      specLabels: ['核心数', 'TDP'],
      total: 1441,
      count: 3,
      fetchedAt: '2025-01-10T05:00:00.000Z',
      items: [
        {
          id: 'cpu-9800x3d',
          name: 'AMD Ryzen 7 9800X3D',
          url: 'https://pcpartpicker.com/product/cpu-9800x3d/',
          image: '',
          price: 444,
          prevPrice: 450,
          change: -0.0133,
          rating: 4.9,
          ratingCount: 512,
          brand: 'AMD',
          specs: { 核心数: '8', TDP: '120 W' },
        },
        {
          id: 'cpu-14600k',
          name: 'Intel Core i5-14600K',
          url: '',
          price: 219,
          prevPrice: 219,
          change: 0,
          rating: 4.7,
          ratingCount: 1200,
          brand: 'Intel',
          specs: { 核心数: '14', TDP: '125 W' },
        },
        {
          id: 'cpu-12400f',
          name: 'Intel Core i5-12400F',
          url: '',
          price: null,
          prevPrice: 109,
          change: null,
          rating: 4.6,
          ratingCount: 1500,
          brand: 'Intel',
          specs: { 核心数: '6' },
        },
      ],
    },
    {
      key: 'monitor',
      name: '显示器',
      group: 'core',
      sortHint: 'price-asc',
      specLabels: ['尺寸', '分辨率'],
      total: 820,
      count: 2,
      items: [
        { id: 'mon-a', name: 'LG 27GP850-B', price: 296, prevPrice: 309, change: -0.0421, rating: 4.6, ratingCount: 980, brand: 'LG', specs: { 尺寸: '27"', 分辨率: '2560 x 1440' } },
        { id: 'mon-b', name: 'AOC 24G2', price: 149, prevPrice: 159, change: -0.0629, rating: 4.6, ratingCount: 1100, brand: 'AOC', specs: { 尺寸: '24"', 分辨率: '1920 x 1080' } },
      ],
    },
    {
      key: 'keyboard',
      name: '键盘',
      group: 'peripheral',
      sortHint: 'rating',
      specLabels: ['类型', '连接方式'],
      total: 640,
      count: 1,
      items: [
        { id: 'kb-a', name: 'Keychron Q1 Pro', price: 199, prevPrice: 199, change: 0, rating: 4.7, ratingCount: 420, brand: 'Keychron', specs: { 类型: 'Mechanical', 连接方式: 'Wireless' } },
      ],
    },
  ],
};

describe('normalizeComponentItem / normalizeComponentCategory', () => {
  it('完整字段原样保留', () => {
    const item = normalizeComponentItem(DOC.categories[0].items[0]);
    expect(item).toMatchObject({
      id: 'cpu-9800x3d',
      name: 'AMD Ryzen 7 9800X3D',
      price: 444,
      prevPrice: 450,
      change: -0.0133,
      rating: 4.9,
      ratingCount: 512,
      brand: 'AMD',
    });
    expect(item.specs).toEqual({ 核心数: '8', TDP: '120 W' });
  });

  it('字段缺失 / 脏值一律降级，不抛错不产生 NaN', () => {
    const item = normalizeComponentItem({ id: 'x', name: '', price: 'N/A', change: undefined, specs: null });
    expect(item.name).toBe('x');
    expect(item.price).toBeNull();
    expect(item.change).toBeNull();
    expect(item.brand).toBe('其他');
    expect(item.specs).toEqual({});
    expect(Number.isNaN(item.price)).toBe(false);
  });

  it('没有 id 的条目直接丢弃（无法去重，也无法做涨跌基准）', () => {
    expect(normalizeComponentItem({ name: 'x' })).toBeNull();
    expect(normalizeComponentItem(null)).toBeNull();
  });

  it('透传涨跌基准日期与距今天数（tooltip 靠它们写「4 天前 …（日期）」）', () => {
    const item = normalizeComponentItem({
      id: 'x',
      price: 174,
      prevPrice: 169,
      change: 0.0296,
      prevDate: '2026-12-03',
      changeBasisDays: 4,
    });
    expect(item.prevDate).toBe('2026-12-03');
    expect(item.changeBasisDays).toBe(4);
  });

  it('基准字段缺失 / 脏值时降级为 null，不产出 NaN 或乱日期', () => {
    const item = normalizeComponentItem({ id: 'x', prevDate: '2026/12/03', changeBasisDays: 'N/A' });
    expect(item.prevDate).toBeNull();
    expect(item.changeBasisDays).toBeNull();
  });

  it('快照没给 specLabels 时从商品规格键推导，表头不会整列消失', () => {
    const category = normalizeComponentCategory({
      key: 'case',
      name: '机箱',
      group: 'peripheral',
      items: [{ id: 'c1', specs: { 类型: 'ATX' } }],
    });
    expect(category.specLabels).toEqual(['类型']);
    expect(category.groupLabel).toBe('外设');
    expect(category.sortHint).toBe('popular');
  });

  it('分类缺 key 时返回 null（不生成无名 Tab）', () => {
    expect(normalizeComponentCategory({ name: '空分类' })).toBeNull();
  });
});

describe('filterComponentRows', () => {
  const rows = DOC.categories[0].items.map(normalizeComponentItem);

  it('品牌为 all 时不过滤', () => {
    expect(filterComponentRows(rows, { brand: 'all' })).toHaveLength(3);
    expect(filterComponentRows(rows, {})).toHaveLength(3);
  });

  it('按品牌过滤', () => {
    const intel = filterComponentRows(rows, { brand: 'Intel' });
    expect(intel.map((row) => row.id)).toEqual(['cpu-14600k', 'cpu-12400f']);
  });

  it('搜索忽略大小写与首尾空格', () => {
    expect(filterComponentRows(rows, { query: '  9800X3D  ' }).map((row) => row.id)).toEqual(['cpu-9800x3d']);
    expect(filterComponentRows(rows, { query: 'intel' }).map((row) => row.id)).toEqual(['cpu-14600k', 'cpu-12400f']);
  });

  it('搜索能匹配规格值（用户会搜 AM5 / DDR5 / 165 Hz 这类词）', () => {
    expect(filterComponentRows(rows, { query: '120 w' }).map((row) => row.id)).toEqual(['cpu-9800x3d']);
  });

  it('兼容全角字符、连字符和跨字段的多关键词', () => {
    expect(filterComponentRows(rows, { query: 'ｉ５ １４６００Ｋ' }).map((row) => row.id)).toEqual(['cpu-14600k']);
    expect(filterComponentRows(rows, { query: '120W AMD 9800-X3D' }).map((row) => row.id)).toEqual(['cpu-9800x3d']);
    expect(filterComponentRows(rows, { query: '120W Intel' })).toEqual([]);
  });

  it('品牌与搜索同时生效（交集）', () => {
    expect(filterComponentRows(rows, { brand: 'Intel', query: '14600' }).map((row) => row.id)).toEqual(['cpu-14600k']);
  });

  it('无匹配时返回空数组而不是原数组', () => {
    expect(filterComponentRows(rows, { query: 'zzz' })).toEqual([]);
  });
});

describe('sortComponentRows', () => {
  const rows = DOC.categories[0].items.map(normalizeComponentItem);
  const ids = (list) => list.map((row) => row.id);

  it('价格升序：无报价的永远排最后（不能当 0 混进最便宜）', () => {
    expect(ids(sortComponentRows(rows, 'price-asc'))).toEqual(['cpu-14600k', 'cpu-9800x3d', 'cpu-12400f']);
  });

  it('价格降序：无报价的依然排最后', () => {
    expect(ids(sortComponentRows(rows, 'price-desc'))).toEqual(['cpu-9800x3d', 'cpu-14600k', 'cpu-12400f']);
  });

  it('评分降序：评分高的在前，无报价的仍沉底', () => {
    expect(ids(sortComponentRows(rows, 'rating'))).toEqual(['cpu-9800x3d', 'cpu-14600k', 'cpu-12400f']);
  });

  it('热度排序按评价数降序，无报价的沉底', () => {
    expect(ids(sortComponentRows(rows, 'popular'))).toEqual(['cpu-14600k', 'cpu-9800x3d', 'cpu-12400f']);
  });

  it('非法排序模式退回热度，不抛错', () => {
    expect(ids(sortComponentRows(rows, 'whatever'))).toEqual(ids(sortComponentRows(rows, 'popular')));
  });

  it('不修改入参数组（纯函数）', () => {
    const input = rows.slice();
    sortComponentRows(input, 'price-asc');
    expect(ids(input)).toEqual(['cpu-9800x3d', 'cpu-14600k', 'cpu-12400f']);
  });
});

describe('buildComponentView', () => {
  it('默认取第一个分类，并透传来源与口径说明', () => {
    const view = buildComponentView(DOC, {});
    expect(view.activeCategory.key).toBe('cpu');
    expect(view.rows).toHaveLength(3);
    expect(view.currency).toBe('USD');
    expect(view.note).toContain('美国零售价');
    expect(view.source.name).toBe('PCPartPicker');
    expect(view.generatedAt).toBe('2025-01-10T06:00:00.000Z');
  });

  it('分类 Tab 数据带分组与条数，顺序与快照一致', () => {
    const view = buildComponentView(DOC, {});
    expect(view.categories.map((category) => category.key)).toEqual(['cpu', 'monitor', 'keyboard']);
    expect(view.categories[0]).toMatchObject({ name: 'CPU', group: 'core', groupLabel: '核心配件', count: 3 });
    expect(view.categories[2].groupLabel).toBe('外设');
  });

  it('指定分类生效；未知分类退回第一个（不留空白板块）', () => {
    expect(buildComponentView(DOC, { categoryKey: 'monitor' }).activeCategory.key).toBe('monitor');
    expect(buildComponentView(DOC, { categoryKey: 'gpu' }).activeCategory.key).toBe('cpu');
  });

  it('分类的 sortHint 作为默认排序（显示器是 price-asc）', () => {
    const view = buildComponentView(DOC, { categoryKey: 'monitor' });
    expect(view.sort).toBe('price-asc');
    expect(view.rows.map((row) => row.id)).toEqual(['mon-b', 'mon-a']);
  });

  it('显式 sort 覆盖 sortHint', () => {
    const view = buildComponentView(DOC, { categoryKey: 'monitor', sort: 'price-desc' });
    expect(view.rows.map((row) => row.id)).toEqual(['mon-a', 'mon-b']);
  });

  it('品牌下拉是当前分类的品牌动态集合', () => {
    expect(buildComponentView(DOC, {}).brands).toEqual(['AMD', 'Intel']);
    expect(buildComponentView(DOC, { categoryKey: 'monitor' }).brands).toEqual(['AOC', 'LG']);
  });

  it('切分类后旧品牌不存在时静默退回「全部」，不显示空表', () => {
    const view = buildComponentView(DOC, { categoryKey: 'cpu', brand: 'LG' });
    expect(view.brand).toBe('all');
    expect(view.rows).toHaveLength(3);
  });

  it('搜索无结果时 filteredEmpty 为 true，但 hasItems 说明该分类本身有数据', () => {
    const view = buildComponentView(DOC, { query: 'zzz' });
    expect(view.rows).toEqual([]);
    expect(view.filteredEmpty).toBe(true);
    expect(view.hasItems).toBe(true);
    expect(view.totalRows).toBe(3);
  });

  it('统计有报价条数（null 价格不计入）', () => {
    expect(buildComponentView(DOC, {}).quotedCount).toBe(2);
  });

  it('空数据 / null 输入返回空视图而不抛错', () => {
    [null, undefined, {}, { categories: [] }].forEach((input) => {
      const view = buildComponentView(input, {});
      expect(view.categories).toEqual([]);
      expect(view.activeCategory).toBeNull();
      expect(view.rows).toEqual([]);
      expect(view.specLabels).toEqual([]);
      expect(view.hasItems).toBe(false);
      expect(view.currency).toBe('USD');
    });
  });

  it('规格列直接用快照里的 specLabels 顺序', () => {
    expect(buildComponentView(DOC, {}).specLabels).toEqual(['核心数', 'TDP']);
    expect(buildComponentView(DOC, { categoryKey: 'monitor' }).specLabels).toEqual(['尺寸', '分辨率']);
  });

  it('透传涨跌基准口径；旧快照 / 示例数据缺字段时降级为 none + 7 天窗口', () => {
    expect(buildComponentView(DOC, {}).changeBasis).toEqual({
      windowDays: 7,
      usedDate: null,
      usedDays: 0.5,
      method: 'none',
    });
    const withBasis = buildComponentView(
      { ...DOC, changeBasis: { windowDays: 7, usedDate: '2026-12-03', usedDays: 4, method: 'history' } },
      {}
    );
    expect(withBasis.changeBasis).toEqual({
      windowDays: 7,
      usedDate: '2026-12-03',
      usedDays: 4,
      method: 'history',
    });
    expect(normalizeChangeBasis({ method: 'weird', windowDays: 'x' }).method).toBe('none');
  });

  it('透传折算汇率；快照没有 fx 时返回 null（页面因此不显示折算，也不报错）', () => {
    expect(buildComponentView(DOC, {}).fx).toBeNull();
    const withFx = buildComponentView(
      {
        ...DOC,
        fx: { from: 'USD', to: 'CNY', rate: 6.674023, asOf: '2026-12-07', source: 'er-api', stale: false },
      },
      {}
    );
    expect(withFx.fx.rate).toBe(6.67);
    expect(withFx.fx.label).toBe('折算按 1 USD = 6.67 CNY（2026-12-07）');
    // fx 坏掉（rate 为 0）时整块为 null：折算消失，其余视图字段照常
    expect(buildComponentView({ ...DOC, fx: { rate: 0 } }, {}).fx).toBeNull();
    expect(buildComponentView({ ...DOC, fx: { rate: 0 } }, {}).rows).toHaveLength(3);
  });

  it('加不加汇率都不影响排序 / 筛选 / 计数（同一汇率下按美元排 = 按人民币排）', () => {
    const base = buildComponentView(DOC, { categoryKey: 'monitor', sort: 'price-asc' });
    const withFx = buildComponentView(
      { ...DOC, fx: { rate: 6.674023, asOf: '2026-12-07', source: 'er-api' } },
      { categoryKey: 'monitor', sort: 'price-asc' }
    );
    expect(withFx.rows.map((row) => row.id)).toEqual(base.rows.map((row) => row.id));
    expect(withFx.quotedCount).toBe(base.quotedCount);
    expect(withFx.totalRows).toBe(base.totalRows);
  });
});

describe('normalizeFx（美元 → 人民币折算口径）', () => {
  const RAW_FX = { from: 'USD', to: 'CNY', rate: 6.674023, asOf: '2026-12-07', source: 'er-api', stale: false };

  it('合法值透传，并把 rate 收敛到提示行写的那两位小数', () => {
    const fx = normalizeFx(RAW_FX);
    expect(fx).toEqual({
      // 6.674023 → 6.67：口径写的汇率必须就是参与乘法的汇率，否则用户手算对不上
      rate: 6.67,
      asOf: '2026-12-07',
      source: 'er-api',
      stale: false,
      label: '折算按 1 USD = 6.67 CNY（2026-12-07）',
    });
    // 收敛到两位小数后，提示行与 rate 完全同源（不再是「文案 6.67 / 计算 6.674023」）
    expect(String(fx.rate)).toBe('6.67');
    expect(fx.label).toContain(`= ${fx.rate} CNY`);
  });

  it('口径同源：拿提示行里的汇率手算，与页面显示的折算值一致', () => {
    const fx = normalizeFx(RAW_FX);
    // 2699 × 6.67 = 18002.33 → ≈¥18,002（若仍用 6.674023 会显示 18,013，手算差 11 块）
    expect(formatCny(2699, fx.rate)).toBe('≈¥18,002');
    expect(fx.label).toContain('6.67');
  });

  it('汇率为 0 / 负数 / 非法值 → 整块 null（宁可完全不显示，也不拿 0 去乘）', () => {
    [0, -6.67].forEach((rate) => {
      expect(normalizeFx({ ...RAW_FX, rate })).toBeNull();
    });
    [null, undefined, 'abc', Number.NaN, Number.POSITIVE_INFINITY].forEach((rate) => {
      expect(normalizeFx({ ...RAW_FX, rate })).toBeNull();
    });
  });

  it('收敛到两位小数后为 0 的汇率同样视为不可用（0.004 → "0.00" → null）', () => {
    // 原始值是合法正数，但取整成 0.00 后再拿去乘，整列会变成 ≈¥0
    expect(normalizeFx({ ...RAW_FX, rate: 0.004 })).toBeNull();
    expect(normalizeFx({ ...RAW_FX, rate: 0.005 }).rate).toBe(0.01);
  });

  it('数字字符串也接受（手工编辑过的 JSON 偶尔会写成 "6.67"）', () => {
    expect(normalizeFx({ ...RAW_FX, rate: '6.67' }).rate).toBe(6.67);
    // 空串不是数字：不能悄悄变成 0
    expect(normalizeFx({ ...RAW_FX, rate: '' })).toBeNull();
  });

  it('fx 缺失 / 结构损坏 → null，不抛错', () => {
    [null, undefined, {}, 'oops', []].forEach((input) => {
      expect(normalizeFx(input)).toBeNull();
    });
  });

  it('stale 透传：上一轮汇率写成「上一轮汇率」，不挂一个旧日期假装是当天汇率', () => {
    const stale = normalizeFx({ ...RAW_FX, source: 'previous-snapshot', stale: true });
    expect(stale.stale).toBe(true);
    expect(stale.label).toBe('折算按 1 USD = 6.67 CNY（上一轮汇率）');
    expect(stale.label).not.toContain('2026-12-07');
  });

  it('兜底值用「≈」并写明兜底，绝不写得像当日汇率', () => {
    const fallback = normalizeFx({ rate: 6.67, asOf: '2026-12-08', source: 'fallback', stale: true });
    expect(fallback.label).toBe('折算按 1 USD ≈ 6.67 CNY（兜底值）');
    // 兜底来源天然不可信：即使快照里漏写 stale，也必须按 stale 处理
    expect(normalizeFx({ rate: 6.67, source: 'fallback' }).stale).toBe(true);
  });

  it('日期缺失时提示行不出现「null」或空括号', () => {
    const noDate = normalizeFx({ rate: 6.674023, source: 'frankfurter' });
    expect(noDate.asOf).toBeNull();
    expect(noDate.label).toBe('折算按 1 USD = 6.67 CNY（汇率日期未知）');
    // 脏日期（2026/12/07）同样降级为 null，不让半截日期进提示行
    expect(normalizeFx({ ...RAW_FX, asOf: '2026/12/07' }).asOf).toBeNull();
  });

  it('label 不带前导「 · 」与首尾空格（nowrap 只锁短语，分隔符由展示层负责）', () => {
    const fx = normalizeFx(RAW_FX);
    expect(fx.label).toBe(fx.label.trim());
    expect(fx.label.startsWith('·')).toBe(false);
  });
});

describe('isValidComponentsDoc', () => {
  it('接受至少一个分类且有商品的快照', () => {
    expect(isValidComponentsDoc(DOC)).toBe(true);
  });

  it('拒绝空壳快照', () => {
    expect(isValidComponentsDoc(null)).toBe(false);
    expect(isValidComponentsDoc({})).toBe(false);
    expect(isValidComponentsDoc({ categories: [] })).toBe(false);
    expect(isValidComponentsDoc({ categories: [{ key: 'cpu', items: [] }] })).toBe(false);
  });
});

describe('loadComponents 降级链', () => {
  beforeEach(() => {
    clearComponentsCache();
  });

  /**
   * 造一个按 URL 分派的假 fetch。
   * @param {Record<string, {ok?: boolean, status?: number, body?: any, raw?: string}>} routes
   */
  function makeFetch(routes) {
    const calls = [];
    const fetchImpl = async (url) => {
      calls.push(String(url));
      const pattern = Object.keys(routes).find((key) => String(url).includes(key));
      if (!pattern) return { ok: false, status: 404, text: async () => 'not found' };
      const route = routes[pattern];
      if (route.throws) throw new Error(route.throws);
      return {
        ok: route.ok !== false,
        status: route.status ?? (route.ok === false ? 500 : 200),
        text: async () => (route.raw !== undefined ? route.raw : JSON.stringify(route.body)),
      };
    };
    return { fetchImpl, calls };
  }

  it('真实快照可用时不回退示例数据', async () => {
    const { fetchImpl, calls } = makeFetch({ [COMPONENTS_PATH]: { body: DOC } });
    const result = await loadComponents({ fetchImpl });
    expect(result.isSample).toBe(false);
    expect(result.error).toBeNull();
    expect(result.data.categories).toHaveLength(3);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain(COMPONENTS_PATH);
  });

  it('真实快照 404 时回退示例数据，并保留失败原因', async () => {
    const { fetchImpl } = makeFetch({ [SAMPLE_COMPONENTS_PATH]: { body: { ...DOC, _note: '示例数据' } } });
    const result = await loadComponents({ fetchImpl });
    expect(result.isSample).toBe(true);
    expect(result.data._note).toBe('示例数据');
    expect(result.error).toContain('404');
  });

  it('真实快照结构异常（空壳）也走回退', async () => {
    const { fetchImpl } = makeFetch({
      [COMPONENTS_PATH]: { body: { categories: [] } },
      [SAMPLE_COMPONENTS_PATH]: { body: DOC },
    });
    const result = await loadComponents({ fetchImpl });
    expect(result.isSample).toBe(true);
    expect(result.error).toContain('结构异常');
  });

  it('两个文件都不可用时返回 data: null 与合并后的错误说明', async () => {
    const { fetchImpl } = makeFetch({ [COMPONENTS_PATH]: { raw: '<html>SPA 回退</html>' } });
    const result = await loadComponents({ fetchImpl });
    expect(result.data).toBeNull();
    expect(result.isSample).toBe(true);
    expect(result.error).toContain('示例数据也不可用');
  });

  it('命中内存缓存后不再发请求，force 时强制重新请求', async () => {
    const { fetchImpl, calls } = makeFetch({ [COMPONENTS_PATH]: { body: DOC } });
    await loadComponents({ fetchImpl });
    await loadComponents({ fetchImpl });
    expect(calls).toHaveLength(1);
    await loadComponents({ fetchImpl, force: true });
    expect(calls).toHaveLength(2);
  });
});

describe('排序选项常量', () => {
  it('暴露四种排序且 id 与实现一致', () => {
    expect(SORT_MODES.map((option) => option.id)).toEqual(['popular', 'price-asc', 'price-desc', 'rating']);
  });
});

describe('formatBasisLabel（面板提示 / 表头 tooltip 的口径文案）', () => {
  it('满 7 天：两边都简化成「7 天前」，不挂日期', () => {
    expect(formatBasisLabel({ windowDays: 7, usedDate: '2026-11-30', usedDays: 7, method: 'history' })).toEqual({
      hint: ' · 涨跌对比 7 天前',
      phrase: '涨跌对比 7 天前',
      headerTitle: '对比 7 天前的最低报价',
    });
  });

  it('不足 7 天：跟着实际天数走，并挂上基准日期（和行内 tooltip 对齐）', () => {
    expect(formatBasisLabel({ windowDays: 7, usedDate: '2026-12-03', usedDays: 4, method: 'history' })).toEqual({
      hint: ' · 涨跌对比 4 天前（基准 2026-12-03）',
      phrase: '涨跌对比 4 天前（基准 2026-12-03）',
      headerTitle: '对比 4 天前的最低报价（基准 2026-12-03）',
    });
  });

  it('退化为上一轮快照：不谎称 7 天', () => {
    expect(formatBasisLabel({ windowDays: 7, usedDate: null, usedDays: 0.5, method: 'previous-snapshot' })).toEqual({
      hint: ' · 涨跌暂对比上一轮',
      phrase: '涨跌暂对比上一轮',
      headerTitle: '对比上一轮快照的最低报价（历史不足 7 天）',
    });
  });

  it('changeBasis 缺失 / 老版本数据：两段都为空，绝不显示 7 天', () => {
    [undefined, null, {}, { method: 'none' }, 'oops'].forEach((input) => {
      expect(formatBasisLabel(input)).toEqual({ hint: '', phrase: '', headerTitle: '' });
    });
  });

  it('usedDays 缺失但有基准日期 → 退回窗口天数；只有 usedDays 无日期 → 不挂日期', () => {
    expect(
      formatBasisLabel({ windowDays: 7, usedDate: '2026-11-30', usedDays: null, method: 'history' })
    ).toEqual({ hint: ' · 涨跌对比 7 天前', phrase: '涨跌对比 7 天前', headerTitle: '对比 7 天前的最低报价' });
    expect(
      formatBasisLabel({ windowDays: 7, usedDate: null, usedDays: 3, method: 'history' })
    ).toEqual({ hint: ' · 涨跌对比 3 天前', phrase: '涨跌对比 3 天前', headerTitle: '对比 3 天前的最低报价' });
    // 非整数天数（脏数据）四舍五入，绝不渲染 3.5 天前
    expect(
      formatBasisLabel({ windowDays: 7, usedDate: '2026-12-04', usedDays: 3.5, method: 'history' }).hint
    ).toBe(' · 涨跌对比 4 天前（基准 2026-12-04）');
  });

  it('phrase 是不带前导「 · 」的纯短语（nowrap 只锁短语，分隔符留给空格断点）', () => {
    const inputs = [
      { windowDays: 7, usedDate: '2026-11-30', usedDays: 7, method: 'history' },
      { windowDays: 7, usedDate: '2026-12-03', usedDays: 4, method: 'history' },
      { windowDays: 7, usedDate: null, usedDays: 0.5, method: 'previous-snapshot' },
      { method: 'none' },
    ];
    inputs.forEach((input) => {
      const { hint, phrase } = formatBasisLabel(input);
      // 两者永远同源：hint = ' · ' + phrase，绝不各写一份文案（否则迟早改一处漏一处）
      expect(hint).toBe(phrase ? ` · ${phrase}` : '');
      // phrase 内部不许再带前导空格/分隔符 —— 否则 whitespace-nowrap 会把断点一起吞掉
      expect(phrase).toBe(phrase.trim());
      expect(phrase.startsWith('·')).toBe(false);
    });
    expect(formatBasisLabel({ windowDays: 7, usedDate: '2026-12-03', usedDays: 4, method: 'history' }).phrase).toBe(
      '涨跌对比 4 天前（基准 2026-12-03）',
    );
  });
});

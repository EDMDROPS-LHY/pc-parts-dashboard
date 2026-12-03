import { describe, expect, it } from 'vitest';
import {
  HISTORY_KEEP_DAYS,
  HISTORY_VERSION,
  collectSnapshotPoints,
  createEmptyHistory,
  dateKeyToMs,
  mergeHistory,
  mergeHistoryWithPoints,
  normalizeHistory,
  selectIndexSeries,
  selectItemSeries,
  utcDateKey,
} from './history.js';

/**
 * 历史累积层单元测试（src/lib/history.js）。
 *
 * 这层是趋势图唯一的数据来源，一旦写坏（重复点 / 越攒越乱 / 裁剪把整段清空），
 * 页面上表现为「折线突然断掉」或「一条直线」，非常难查。所以这里把
 * 同日去重、180 天裁剪、乱序输入三类场景都钉死。
 */

/**
 * 造一条报价。
 * @param {string} market
 * @param {string} status
 * @param {number|null} median
 * @returns {object}
 */
const quote = (market, status, median) => ({ market, status, currency: market === 'ebay' ? 'USD' : 'CNY', median });

/**
 * 造一份最小快照。
 * @param {string} generatedAt
 * @param {object[]} items
 * @param {{value?: number}} [index]
 * @returns {object}
 */
const snapshot = (generatedAt, items, index = { value: 116.6 }) => ({ generatedAt, index, items });

describe('日期键', () => {
  it('ISO 串按 UTC 取日期（CI 是 UTC，浏览器在东八区，必须同一套日历）', () => {
    expect(utcDateKey('2025-01-10T23:00:00.000Z')).toBe('2025-01-10');
    expect(utcDateKey('2025-01-10T00:30:00.000Z')).toBe('2025-01-10');
    expect(utcDateKey('2025-01-10')).toBe('2025-01-10');
  });

  it('毫秒数与 Date 都能接受，非法值返回空串', () => {
    const ms = Date.parse('2025-01-10T12:00:00.000Z');
    expect(utcDateKey(ms)).toBe('2025-01-10');
    expect(utcDateKey(new Date(ms))).toBe('2025-01-10');
    expect(utcDateKey('nope')).toBe('');
    expect(utcDateKey(null)).toBe('');
    expect(utcDateKey(undefined)).toBe('');
  });

  it('dateKeyToMs 只接受 YYYY-MM-DD', () => {
    expect(dateKeyToMs('2025-01-10')).toBe(Date.parse('2025-01-10T00:00:00.000Z'));
    expect(Number.isNaN(dateKeyToMs('2025-1-1'))).toBe(true);
    expect(Number.isNaN(dateKeyToMs(''))).toBe(true);
  });
});

describe('normalizeHistory 脏数据兜底', () => {
  it('空值 / 非对象返回空历史', () => {
    expect(normalizeHistory(null)).toEqual(createEmptyHistory());
    expect(normalizeHistory('x')).toEqual(createEmptyHistory());
    expect(normalizeHistory({})).toEqual({ version: HISTORY_VERSION, updatedAt: '', indexPoints: [], points: [] });
  });

  it('丢弃结构不完整的点（缺 date / market / id / median）', () => {
    const clean = normalizeHistory({
      updatedAt: '2025-01-10T00:00:00.000Z',
      points: [
        { date: '2025-01-10', market: 'ebay', id: 'rtx-5070', median: 600 },
        { date: '', market: 'ebay', id: 'rtx-5070', median: 600 },
        { date: '2025-01-10', market: '', id: 'rtx-5070', median: 600 },
        { date: '2025-01-10', market: 'ebay', id: '', median: 600 },
        { date: '2025-01-10', market: 'ebay', id: 'rtx-5070', median: null },
        'garbage',
      ],
      indexPoints: [{ date: '2025-01-10', value: 116.6 }, { date: 'bad', value: 1 }, { date: '2025-01-11', value: null }],
    });
    expect(clean.points).toHaveLength(1);
    expect(clean.indexPoints).toHaveLength(1);
  });
});

describe('collectSnapshotPoints 从快照抽历史点', () => {
  const doc = snapshot('2025-01-10T06:00:00.000Z', [
    {
      id: 'rtx-5070',
      memoryGb: 12,
      quotes: [quote('ebay', 'ok', 600), quote('xianyu', 'ok', 3999), quote('amazon_jp', 'no_quote', null)],
    },
    { id: 'rx-9070', memoryGb: 16, quotes: [quote('ebay', 'not_collected', null)] },
  ]);

  it('只收 status=ok 且有中位价的报价', () => {
    const result = collectSnapshotPoints(doc);
    expect(result.date).toBe('2025-01-10');
    expect(result.points).toHaveLength(2);
    expect(result.points.map((point) => point.market)).toEqual(['ebay', 'xianyu']);
  });

  it('每 GB 单价按容量算，容量缺失时为 null', () => {
    const result = collectSnapshotPoints(doc);
    const ebay = result.points.find((point) => point.market === 'ebay');
    expect(ebay.perGb).toBe(50);
    expect(ebay.currency).toBe('USD');

    const noSize = collectSnapshotPoints(
      snapshot('2025-01-10T00:00:00.000Z', [{ id: 'x', quotes: [quote('ebay', 'ok', 100)] }])
    );
    expect(noSize.points[0].perGb).toBeNull();
  });

  it('兼容 memory_gb 写法与对象形式的 quotes', () => {
    const result = collectSnapshotPoints({
      generatedAt: '2025-01-10T00:00:00.000Z',
      items: [{ id: 'ddr5', memory_gb: 32, quotes: { ebay: { market: 'ebay', status: 'ok', median: 105 } } }],
    });
    expect(result.points).toHaveLength(1);
    expect(result.points[0].perGb).toBe(3.2813);
  });

  it('缺 generatedAt 时返回空结果（不写脏日期）', () => {
    expect(collectSnapshotPoints({ items: [] })).toEqual({
      date: '',
      points: [],
      indexPoint: null,
      indexPoints: [],
    });
    expect(collectSnapshotPoints(null).points).toEqual([]);
  });

  it('指数点单独抽取', () => {
    const result = collectSnapshotPoints(snapshot('2025-01-10T00:00:00.000Z', [], { value: 116.6 }));
    expect(result.indexPoint).toEqual({ date: '2025-01-10', value: 116.6 });
    expect(result.indexPoints).toEqual([{ date: '2025-01-10', value: 116.6 }]);
  });

  it('分市场指数按市场各抽一条，indexPoint 优先闲鱼', () => {
    const result = collectSnapshotPoints({
      generatedAt: '2025-01-10T00:00:00.000Z',
      items: [],
      index: {
        byMarket: {
          xianyu: { value: 104.82 },
          ebay: { value: 116.64 },
          amazon_jp: { value: 114.23 },
        },
      },
    });
    expect(result.indexPoints).toEqual([
      { date: '2025-01-10', market: 'xianyu', value: 104.82 },
      { date: '2025-01-10', market: 'ebay', value: 116.64 },
      { date: '2025-01-10', market: 'amazon_jp', value: 114.23 },
    ]);
    expect(result.indexPoint).toEqual({ date: '2025-01-10', market: 'xianyu', value: 104.82 });
  });

  it('分市场指数全部为空时退回扁平 index.value', () => {
    const result = collectSnapshotPoints({
      generatedAt: '2025-01-10T00:00:00.000Z',
      items: [],
      index: { byMarket: { xianyu: { value: null } }, value: 110 },
    });
    expect(result.indexPoints).toEqual([{ date: '2025-01-10', value: 110 }]);
  });
});

describe('mergeHistory 合并与幂等', () => {
  it('首次合并（无已有历史）直接落库', () => {
    const doc = snapshot('2025-01-10T00:00:00.000Z', [
      { id: 'rtx-5070', memoryGb: 12, quotes: [quote('ebay', 'ok', 600)] },
    ]);
    const history = mergeHistory(null, doc);
    expect(history.version).toBe(HISTORY_VERSION);
    expect(history.points).toHaveLength(1);
    expect(history.indexPoints).toHaveLength(1);
    expect(history.updatedAt).toBe('2025-01-10T00:00:00.000Z');
  });

  it('同一天重跑不会产生重复点（同日去重 + 新值覆盖旧值）', () => {
    const first = snapshot('2025-01-10T00:00:00.000Z', [
      { id: 'rtx-5070', memoryGb: 12, quotes: [quote('ebay', 'ok', 600)] },
    ]);
    const second = snapshot('2025-01-10T18:00:00.000Z', [
      { id: 'rtx-5070', memoryGb: 12, quotes: [quote('ebay', 'ok', 615)] },
    ]);

    const afterFirst = mergeHistory(null, first);
    const afterSecond = mergeHistory(afterFirst, second);

    expect(afterSecond.points).toHaveLength(1);
    expect(afterSecond.points[0].median).toBe(615);
    expect(afterSecond.indexPoints).toHaveLength(1);
  });

  it('不同市场、不同型号互不覆盖', () => {
    const day1 = snapshot('2025-01-10T00:00:00.000Z', [
      {
        id: 'rtx-5070',
        memoryGb: 12,
        quotes: [quote('ebay', 'ok', 600), quote('xianyu', 'ok', 3999)],
      },
      { id: 'rx-9070', memoryGb: 16, quotes: [quote('ebay', 'ok', 620)] },
    ]);
    const history = mergeHistory(null, day1);
    expect(history.points).toHaveLength(3);
    expect(new Set(history.points.map((point) => `${point.market}|${point.id}`)).size).toBe(3);
  });

  it('乱序输入也输出稳定顺序（日期 → 市场 → 型号）', () => {
    const existing = {
      version: 1,
      updatedAt: '',
      indexPoints: [],
      points: [
        { date: '2025-01-09', market: 'xianyu', id: 'rx-9070', median: 4000, currency: 'CNY', perGb: 250 },
        { date: '2025-01-08', market: 'ebay', id: 'rtx-5070', median: 590, currency: 'USD', perGb: 49.17 },
        { date: '2025-01-09', market: 'ebay', id: 'rtx-5070', median: 600, currency: 'USD', perGb: 50 },
        { date: '2025-01-08', market: 'xianyu', id: 'rtx-5070', median: 3900, currency: 'CNY', perGb: 325 },
      ],
    };
    const doc = snapshot('2025-01-10T00:00:00.000Z', [
      { id: 'rtx-5070', memoryGb: 12, quotes: [quote('ebay', 'ok', 610)] },
    ]);
    const history = mergeHistory(existing, doc);
    expect(history.points.map((point) => `${point.date}|${point.market}|${point.id}`)).toEqual([
      '2025-01-08|ebay|rtx-5070',
      '2025-01-08|xianyu|rtx-5070',
      '2025-01-09|ebay|rtx-5070',
      '2025-01-09|xianyu|rx-9070',
      '2025-01-10|ebay|rtx-5070',
    ]);
  });

  it('超过 180 天的点被裁掉，边界那一天保留', () => {
    const existing = {
      version: 1,
      updatedAt: '',
      indexPoints: [{ date: '2025-01-01', value: 100 }],
      points: [
        { date: '2025-01-01', market: 'ebay', id: 'old', median: 1, currency: 'USD', perGb: null },
        { date: '2025-01-02', market: 'ebay', id: 'edge', median: 2, currency: 'USD', perGb: null },
      ],
    };
    // 锚点是 2025-06-30 → 界限 = 2025-01-02
    const doc = snapshot('2025-06-30T00:00:00.000Z', [
      { id: 'new', memoryGb: 8, quotes: [quote('ebay', 'ok', 300)] },
    ]);
    const history = mergeHistory(existing, doc);

    expect(HISTORY_KEEP_DAYS).toBe(180);
    expect(history.points.map((point) => point.id)).toEqual(['edge', 'new']);
    // indexPoints 用同一套裁剪规则
    expect(history.indexPoints.map((point) => point.date)).toEqual(['2025-06-30']);
  });

  it('数据长期未更新时不会把历史裁空（锚点取数据自身最新日期）', () => {
    const existing = {
      version: 1,
      updatedAt: '',
      indexPoints: [],
      points: [
        { date: '2024-01-01', market: 'ebay', id: 'a', median: 1, currency: 'USD', perGb: null },
        { date: '2024-01-02', market: 'ebay', id: 'b', median: 2, currency: 'USD', perGb: null },
      ],
    };
    // 快照日期本身也是 2024 年（Actions 停了半年），历史应原样保留
    const doc = snapshot('2024-01-03T00:00:00.000Z', [
      { id: 'c', memoryGb: 8, quotes: [quote('ebay', 'ok', 300)] },
    ]);
    const history = mergeHistory(existing, doc);
    expect(history.points).toHaveLength(3);
  });

  it('同一天指数点去重', () => {
    const first = snapshot('2025-01-10T00:00:00Z', [], { value: 110 });
    const second = snapshot('2025-01-10T12:00:00Z', [], { value: 116.6 });
    const history = mergeHistory(mergeHistory(null, first), second);
    expect(history.indexPoints).toEqual([{ date: '2025-01-10', value: 116.6 }]);
  });

  it('同一天三个市场的指数互不覆盖', () => {
    const day = (values) => ({
      generatedAt: '2025-01-10T00:00:00Z',
      items: [],
      index: { byMarket: Object.fromEntries(Object.entries(values).map(([market, value]) => [market, { value }])) },
    });
    const first = mergeHistory(null, day({ xianyu: 104.82, ebay: 116.64, amazon_jp: 114.23 }));
    expect(first.indexPoints).toHaveLength(3);
    // 同日重跑只更新数值，不新增行；市场顺序按字母稳定排序
    const second = mergeHistory(first, day({ xianyu: 105.1, ebay: 117.2, amazon_jp: 114.9 }));
    expect(second.indexPoints).toEqual([
      { date: '2025-01-10', market: 'amazon_jp', value: 114.9 },
      { date: '2025-01-10', market: 'ebay', value: 117.2 },
      { date: '2025-01-10', market: 'xianyu', value: 105.1 },
    ]);
  });
});

describe('mergeHistoryWithPoints 补抓 API 历史', () => {
  it('追加旧日期点位，并与已有快照点合并去重', () => {
    const existing = mergeHistory(
      null,
      snapshot('2025-01-10T00:00:00.000Z', [
        { id: 'rtx-5070', memoryGb: 12, quotes: [quote('ebay', 'ok', 600)] },
      ])
    );
    const apiPoints = [
      { date: '2025-01-08', market: 'ebay', id: 'rtx-5070', median: 580, currency: 'USD', perGb: 48.33 },
      { date: '2025-01-09', market: 'ebay', id: 'rtx-5070', median: 590, currency: 'USD', perGb: 49.17 },
      // 与已有快照同一天：快照值应被 API 值覆盖（后写优先，便于手动校准）
      { date: '2025-01-10', market: 'ebay', id: 'rtx-5070', median: 605, currency: 'USD', perGb: 50.42 },
    ];
    const history = mergeHistoryWithPoints(existing, apiPoints, [], { updatedAt: '2025-01-10T12:00:00Z' });

    expect(history.points).toHaveLength(3);
    expect(history.points[2].median).toBe(605);
    expect(history.updatedAt).toBe('2025-01-10T12:00:00Z');
  });

  it('非法点位被忽略，不污染历史', () => {
    const existing = createEmptyHistory();
    const history = mergeHistoryWithPoints(existing, [
      { date: 'bad', market: 'ebay', id: 'x', median: 1 },
      { date: '2025-01-10', market: '', id: 'x', median: 1 },
      { date: '2025-01-10', market: 'ebay', id: 'x', median: null },
      { date: '2025-01-10', market: 'ebay', id: 'x', median: 100 },
    ]);
    expect(history.points).toHaveLength(1);
  });
});

describe('selectItemSeries 趋势序列', () => {
  /** 造 10 天连续点位（01-01 ~ 01-10） */
  const buildHistory = () =>
    mergeHistoryWithPoints(
      createEmptyHistory(),
      Array.from({ length: 10 }, (_, index) => {
        const day = String(index + 1).padStart(2, '0');
        return {
          date: `2025-01-${day}`,
          market: 'ebay',
          id: 'rtx-5070',
          median: 500 + index * 10,
          currency: 'USD',
          perGb: 40 + index,
        };
      })
    );

  it('默认 90 天窗口包含全部点，并算出区间涨跌与最高最低', () => {
    const series = selectItemSeries(buildHistory(), { id: 'rtx-5070', market: 'ebay' });
    expect(series.points).toHaveLength(10);
    expect(series.first).toBe(500);
    expect(series.last).toBe(590);
    expect(series.change).toBe(0.18);
    expect(series.high).toEqual({ value: 590, date: '2025-01-10' });
    expect(series.low).toEqual({ value: 500, date: '2025-01-01' });
  });

  it('days 窗口以最新一天为锚点（不是今天）', () => {
    const series = selectItemSeries(buildHistory(), { id: 'rtx-5070', market: 'ebay', days: 5 });
    expect(series.points.map((point) => point.date)).toEqual([
      '2025-01-06',
      '2025-01-07',
      '2025-01-08',
      '2025-01-09',
      '2025-01-10',
    ]);
    expect(series.first).toBe(550);
    expect(series.last).toBe(590);
  });

  it('型号或市场不存在时返回空序列（组件据此显示空态）', () => {
    const empty = selectItemSeries(buildHistory(), { id: 'nope', market: 'ebay' });
    expect(empty.points).toEqual([]);
    expect(empty.first).toBeNull();
    expect(empty.change).toBeNull();
    expect(empty.high).toBeNull();
  });

  it('历史为 null 时不抛异常', () => {
    expect(() => selectItemSeries(null, { id: 'x', market: 'ebay' })).not.toThrow();
    expect(selectItemSeries(null, { id: 'x', market: 'ebay' }).points).toEqual([]);
  });
});

describe('selectIndexSeries 指数迷你图', () => {
  const history = {
    version: 1,
    updatedAt: '',
    indexPoints: Array.from({ length: 40 }, (_, index) => {
      const date = new Date(Date.parse('2025-01-01T00:00:00Z') + index * 86400000);
      return { date: date.toISOString().slice(0, 10), value: 100 + index };
    }),
    points: [],
  };

  it('默认取最近 30 天，升序返回', () => {
    const series = selectIndexSeries(history);
    expect(series).toHaveLength(30);
    expect(series[series.length - 1].value).toBe(139);
    expect(series[0].value).toBe(110);
  });

  it('空历史返回空数组', () => {
    expect(selectIndexSeries(null)).toEqual([]);
    expect(selectIndexSeries({ indexPoints: [] })).toEqual([]);
  });

  it('按市场取序列，互不串味', () => {
    const multi = {
      indexPoints: [
        { date: '2025-01-01', market: 'xianyu', value: 104 },
        { date: '2025-01-01', market: 'ebay', value: 116 },
        { date: '2025-01-02', market: 'xianyu', value: 105 },
        { date: '2025-01-02', market: 'ebay', value: 117 },
      ],
      points: [],
    };
    expect(selectIndexSeries(multi, 30, 'xianyu')).toEqual([
      { date: '2025-01-01', value: 104 },
      { date: '2025-01-02', value: 105 },
    ]);
    expect(selectIndexSeries(multi, 30, 'ebay').map((point) => point.value)).toEqual([116, 117]);
  });

  it('该市场还没累积点时退回扁平点（兼容示例数据）', () => {
    const mixed = {
      indexPoints: [
        { date: '2025-01-01', value: 100 },
        { date: '2025-01-02', value: 101 },
      ],
      points: [],
    };
    expect(selectIndexSeries(mixed, 30, 'amazon_jp')).toHaveLength(2);
  });
});

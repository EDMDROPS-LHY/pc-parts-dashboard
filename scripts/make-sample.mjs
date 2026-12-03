#!/usr/bin/env node
/**
 * 示例数据生成器（`npm run sample`）。
 *
 * 为什么用脚本生成而不是手写 JSON：
 * - 手写 33 个型号 × 3 个市场 × 30 天的数据不现实，改一次数字要动几百行；
 * - 用固定种子的伪随机数生成，保证每次生成结果完全一致（diff 干净、测试可复现）。
 *
 * 产出两个文件：
 *   public/data/sample-prices.json    与 prices.json 结构完全一致（无 key 时的兜底）
 *   public/data/sample-history.json   30 天历史点，供趋势图在示例模式下也能画出线
 *
 * 数值只要求「量级合理」，不是真实行情 —— 页面会显式标注示例数据。
 */

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { ALL_IDS, GPU_IDS, ID_HINTS, MEMORY_IDS } from './hardware-ids.js';

const PROJECT_ROOT = process.cwd();
const PRICES_FILE = path.join(PROJECT_ROOT, 'public', 'data', 'sample-prices.json');
const HISTORY_FILE = path.join(PROJECT_ROOT, 'public', 'data', 'sample-history.json');

/** 固定种子：换种子会生成另一套示例数据，但同一份代码永远是同一套 */
const SEED = 20240718;

/**
 * mulberry32：32 位定种子伪随机数，够用且实现只有几行。
 * @param {number} seed
 * @returns {() => number} 返回 [0,1) 的随机数
 */
function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const random = mulberry32(SEED);

/** 区间随机数 */
const between = (min, max) => min + random() * (max - min);
/** 保留 n 位小数 */
const round = (value, digits = 2) => Number(value.toFixed(digits));

/** 各型号的美元基准价（量级参考了 2025 年中的二手/全新行情，仅用于演示） */
const BASE_USD = {
  'rtx-5090': 2900,
  'rtx-5090-d-v1': 2750,
  'rtx-5080': 1350,
  'rtx-5070-ti': 890,
  'rtx-5070': 620,
  'rtx-5060-ti-16gb': 480,
  'rtx-5060-ti-8gb': 400,
  'rtx-5060': 330,
  'rtx-4090': 1900,
  'rtx-4080': 1050,
  'rtx-4070-ti-super': 800,
  'rtx-4070': 540,
  'rtx-4060-ti-16gb': 440,
  'rtx-4060': 300,
  'rtx-3090': 850,
  'rtx-3080-10gb': 480,
  'rtx-3060-12gb': 250,
  'rx-9070-xt': 720,
  'rx-9070': 620,
  'rx-9060-xt-16gb': 420,
  'rx-7900-xtx': 900,
  'rx-7900-xt': 700,
  'rx-7800-xt': 480,
  'arc-pro-b60': 500,
  'arc-pro-b70': 620,
  'ddr5-6000-16gb': 55,
  'ddr5-6000-32gb': 105,
  'ddr5-5600-32gb-server': 160,
  'ddr5-5600-64gb-server': 310,
  'ddr4-3200-16gb': 35,
  'ddr4-3200-32gb': 68,
  'ddr4-2666-16gb-server': 60,
  'ddr4-2666-32gb-server': 115,
};

/** 各市场的换算与溢价（不是真实汇率，只要量级像样） */
const MARKET_CONFIG = [
  { id: 'xianyu', label: '闲鱼', currency: 'CNY', rate: 7.15, spread: [0.88, 1.12], digits: 0 },
  { id: 'ebay', label: 'eBay', currency: 'USD', rate: 1, spread: [0.94, 1.1], digits: 2 },
  { id: 'amazon_jp', label: '日亚', currency: 'JPY', rate: 152, spread: [1.02, 1.26], digits: 0 },
];

/** 故意留几个「无报价」的格子，用来验证页面的空态与 status 过滤逻辑 */
const NO_QUOTE = {
  'rtx-5090-d-v1': { xianyu: 'no_quote' },
  'arc-pro-b70': { amazon_jp: 'not_collected', xianyu: 'no_quote' },
  'rx-9060-xt-16gb': { xianyu: 'no_quote' },
  'ddr5-5600-64gb-server': { xianyu: 'market_disabled' },
};

/**
 * 生成单个市场的一条报价。
 * @param {string} id
 * @param {{id: string, currency: string, rate: number, spread: number[], digits: number}} market
 * @param {number} baseUsd
 * @returns {object}
 */
function buildQuote(id, market, baseUsd) {
  const forcedStatus = NO_QUOTE[id]?.[market.id];
  const status = forcedStatus || 'ok';
  const memoryGb = ID_HINTS[id]?.memoryGb ?? 1;

  if (status !== 'ok') {
    return {
      market: market.id,
      status,
      currency: null,
      median: null,
      q1: null,
      q3: null,
      median_usd: null,
      per_gb_usd: null,
      sample_count: 0,
      change_24h: null,
      published_at: null,
      stale: false,
      buy_url: null,
    };
  }

  const medianUsd = round(baseUsd * between(market.spread[0], market.spread[1]), 2);
  const median = round(medianUsd * market.rate, market.digits);
  const q1 = round(median * between(0.9, 0.97), market.digits);
  const q3 = round(median * between(1.03, 1.16), market.digits);
  const publishedAt = new Date(Date.now() - Math.round(between(0.2, 5)) * 3600 * 1000).toISOString();

  return {
    market: market.id,
    status: 'ok',
    currency: market.currency,
    median,
    q1,
    q3,
    median_usd: medianUsd,
    per_gb_usd: round(medianUsd / memoryGb, 2),
    sample_count: Math.round(between(8, 96)),
    change_24h: round(between(-0.055, 0.062), 4),
    published_at: publishedAt,
    stale: random() < 0.05,
    buy_url: `https://vramglass.com/${market.id}/${id}`,
  };
}

/**
 * 生成单个型号条目（与 prices.json 的 item 结构一致）。
 * @param {string} id
 * @returns {object}
 */
function buildItem(id) {
  const hint = ID_HINTS[id] || {};
  const baseUsd = BASE_USD[id] ?? 500;
  const isMemory = MEMORY_IDS.includes(id);

  return {
    id,
    name: hint.name || id,
    type: isMemory ? 'memory_kit' : 'device',
    brand: hint.brand || '其他',
    memory_gb: hint.memoryGb ?? null,
    memory_type: hint.memoryType ?? null,
    bandwidth_gbs: hint.bandwidthGbs ?? null,
    speed_mhz: hint.speedMhz ?? null,
    form_factor: hint.formFactor || 'desktop',
    page_url: `https://vramglass.com/hardware/${id}`,
    quotes: MARKET_CONFIG.map((market) => buildQuote(id, market, baseUsd)),
  };
}

/**
 * 生成 30 天历史：以当前中位价为终点做随机游走，越早的价格围绕基准波动。
 * @param {object[]} items
 * @returns {{points: object[], indexPoints: object[]}}
 */
function buildHistory(items) {
  const days = 30;
  const today = Date.now();
  const points = [];

  items.forEach((item) => {
    item.quotes.forEach((quote) => {
      if (quote.status !== 'ok' || quote.median === null) return;
      const memoryGb = item.memory_gb || 1;
      // 从「当前价」往回走：每天 ±1.8% 波动，整体带一点趋势，图形才有起伏
      let price = quote.median;
      const trend = between(-0.0025, 0.0025);
      const walk = [];
      for (let offset = 0; offset < days; offset += 1) {
        walk.push(price);
        price = price * (1 - trend + between(-0.018, 0.018));
      }
      walk.reverse(); // 变成「从旧到新」

      walk.forEach((value, index) => {
        const date = new Date(today - (days - 1 - index) * 24 * 3600 * 1000);
        const median = round(value, quote.currency === 'USD' ? 2 : 0);
        points.push({
          date: date.toISOString().slice(0, 10),
          market: quote.market,
          id: item.id,
          median,
          currency: quote.currency,
          perGb: round(median / memoryGb, 4),
        });
      });
    });
  });

  // 指数：从 100 附近缓涨到 116 左右，和「当前指数 116.6」对上
  const indexPoints = [];
  let indexValue = 100;
  for (let offset = 0; offset < days; offset += 1) {
    const date = new Date(today - (days - 1 - offset) * 24 * 3600 * 1000);
    indexValue = indexValue * (1 + between(-0.004, 0.012));
    indexPoints.push({ date: date.toISOString().slice(0, 10), value: round(indexValue, 1) });
  }
  // 校准最后一天为 116.6，保证大卡数字与迷你图终点一致
  const scale = 116.6 / indexPoints[indexPoints.length - 1].value;
  indexPoints.forEach((point, index) => {
    indexPoints[index] = { date: point.date, value: round(point.value * scale, 1) };
  });

  points.sort((left, right) => {
    if (left.date !== right.date) return left.date < right.date ? -1 : 1;
    if (left.market !== right.market) return left.market < right.market ? -1 : 1;
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
  });

  return { points, indexPoints };
}

async function main() {
  const items = ALL_IDS.map(buildItem);
  const { points, indexPoints } = buildHistory(items);

  const doc = {
    _note: '示例数据，非真实行情 —— 用于在未接入 VRAMGlass API key 时演示页面。',
    generatedAt: new Date().toISOString(),
    source: {
      name: 'VRAMGlass（示例）',
      url: 'https://vramglass.com',
      api: 'https://api.vramglass.com/v1',
      note: '在售要价的中位数（非成交价），数据为脚本生成的演示数值',
    },
    index: {
      value: 116.6,
      base: 100,
      devices: GPU_IDS.length,
      change24h: 0.031,
      change7d: -0.012,
      change30d: 0.085,
      asOf: new Date().toISOString(),
    },
    markets: MARKET_CONFIG.map((market) => ({
      id: market.id,
      label: market.label,
      currency: market.currency,
      enabled: true,
    })),
    items,
    usage: { used: 0, limit: 50, remaining: 50 },
    stale: false,
    notes: ['示例数据：数值由 scripts/make-sample.mjs 用固定种子生成，仅用于演示'],
  };

  const history = {
    version: 1,
    updatedAt: doc.generatedAt,
    indexPoints,
    points,
  };

  await mkdir(path.dirname(PRICES_FILE), { recursive: true });
  await writeFile(PRICES_FILE, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
  await writeFile(HISTORY_FILE, `${JSON.stringify(history, null, 2)}\n`, 'utf8');

  console.log(`[ OK ] ${path.relative(PROJECT_ROOT, PRICES_FILE)}：${items.length} 个型号`);
  console.log(`[ OK ] ${path.relative(PROJECT_ROOT, HISTORY_FILE)}：${points.length} 个历史点`);
}

main().catch((error) => {
  console.error(`[FAIL] ${error?.stack || error}`);
  process.exitCode = 1;
});

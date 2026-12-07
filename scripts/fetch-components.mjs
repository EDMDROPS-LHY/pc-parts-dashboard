#!/usr/bin/env node
/**
 * PCPartPicker（经 api.sh）→ 静态快照抓取脚本：CPU / 主板 / 固态 / 电源 / 机箱 / 散热 / 显示器 / 键鼠 / 耳机。
 *
 * 与 fetch-prices.mjs 的分工（务必不要合并）：
 * - VRAMGlass 覆盖显卡与内存条，带闲鱼人民币与 eBay / 日亚美元日元，是「三市场行情」；
 * - api.sh 的 PCPartPicker 只有**美国零售最低价（USD）**，是「单市场参考价」。
 * 两者口径不可混用：把美元零售价塞进闲鱼 Tab 会直接误导用户，所以本脚本产出独立文件
 * public/data/components.json，前端也走独立的展示板块（ComponentsSection）。
 *
 * 用法：
 *   APISH_KEY=xxx node scripts/fetch-components.mjs
 *   node scripts/fetch-components.mjs --dry-run              # 只打印将要请求的 URL，不发请求
 *   APISH_KEY=xxx node scripts/fetch-components.mjs --only=cpu,case
 *   APISH_KEY=xxx node scripts/fetch-components.mjs --concurrency=2
 *
 * 额度预算：10 个分类的首页 + 3 个重点分类的第二页，最多 13 次/轮（不含重试）；
 * 每 12 小时一轮，30 天最多 780 次。
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { CATEGORY_KEYS, getCategoryPageLimit, selectCategories, validateCategoryConfig } from './component-categories.js';
import {
  API_BASE,
  buildCategoryBlock,
  buildComponentsDoc,
  buildPrevPriceIndex,
  buildProductsUrl,
  collectProductPages,
  isValidComponentsDoc,
  parseScriptArgs,
  runWithConcurrency,
  toNumber,
} from './lib/components-core.js';

const PROJECT_ROOT = process.cwd();
const COMPONENTS_FILE = path.join(PROJECT_ROOT, 'public', 'data', 'components.json');

// 允许本地用 mock 服务替换（仅用于自测脚本，线上不设置这个变量）
const API_BASE_URL = process.env.APISH_API_BASE || API_BASE;

const args = parseScriptArgs(process.argv.slice(2));

/** 睡眠（重试退避用） */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

/** 带状态码的接口错误，便于上层按 401 / 403 / 5xx 分别处理 */
class ApiError extends Error {
  constructor(message, status, body) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

/**
 * 请求指定分类的一页。
 *
 * 重试策略（对方无速率限制，但偶发 5xx 很常见）：
 * - 网络错误 / 5xx：退避重试 2 次（总共 3 次尝试）；
 * - 429：等 5 秒后重试一次 —— 本任务额度极其宽松，遇到限流几乎只可能是瞬时抖动；
 * - 401 / 403 / 400：直接抛，重试没有任何意义（key 错或参数错，重试只会浪费日志行）。
 *
 * @param {string} categoryKey
 * @param {{key: string, page?: number}} options
 * @returns {Promise<{payload: object, requests: number}>}
 */
async function callProducts(categoryKey, options) {
  const page = Number.isFinite(options.page) && options.page > 0 ? Math.floor(options.page) : 1;
  const url = buildProductsUrl(categoryKey, page, API_BASE_URL);
  const maxAttempts = 3;
  let attempts = 0;
  let lastError = null;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    attempts += 1;
    let response;
    try {
      response = await fetch(url, {
        method: 'GET',
        headers: {
          // 认证头是 x-api-key（不是 Authorization: Bearer），写错会一直 401
          'x-api-key': options.key,
          Accept: 'application/json',
        },
      });
    } catch (networkError) {
      lastError = new ApiError(`网络错误：${networkError?.message || networkError}`, 0, '');
      if (attempt < maxAttempts - 1) {
        await sleep(1000 * (attempt + 1));
        continue;
      }
      break;
    }

    if (response.ok) {
      try {
        const payload = await response.json();
        if (payload?.success === false) {
          throw new ApiError(`接口返回失败：${payload.error || '未知原因'}`, response.status, '');
        }
        return { payload, requests: attempts };
      } catch (error) {
        const failure = new ApiError(error?.message || '接口响应不是有效 JSON', response.status, '');
        failure.attempts = attempts;
        throw failure;
      }
    }

    const bodyText = await response.text().catch(() => '');
    const status = response.status;

    if (status === 429) {
      lastError = new ApiError('限流（429）', status, bodyText);
      if (attempt < maxAttempts - 1) {
        console.warn(`  ! ${categoryKey} 触发限流，等待 5s 后重试…`);
        await sleep(5000);
        continue;
      }
      break;
    }

    if (status >= 500) {
      lastError = new ApiError(`服务端错误（${status}）`, status, bodyText);
      if (attempt < maxAttempts - 1) {
        console.warn(`  ! ${categoryKey} ${lastError.message}，退避重试…`);
        await sleep(1200 * (attempt + 1));
        continue;
      }
      break;
    }

    const hint =
      status === 401
        ? 'API key 无效（401），请检查 secrets.APISH_KEY'
        : status === 403
          ? '无权访问（403），请确认套餐额度'
          : status === 400 || status === 422
            ? '参数错误（category 取值不在白名单内？）'
            : `请求失败（${status}）`;
    const fatal = new ApiError(`${hint}：${String(bodyText).slice(0, 160)}`, status, bodyText);
    fatal.attempts = attempts;
    throw fatal;
  }

  const failure = lastError || new ApiError('请求失败（未知原因）', 0, '');
  // 把实际尝试次数带出去，主流程汇总的「HTTP 请求」才是真实消耗（含重试）
  failure.attempts = attempts;
  throw failure;
}

/**
 * 抓一个分类，成功返回 block，失败返回 { error }（**不抛**，由主流程决定跳过还是整体失败）。
 * @param {object} category
 * @param {{key: string, prevIndex: Map<string, number>}} options
 * @returns {Promise<{block?: object, error?: string, requests: number, credits: number}>}
 */
async function fetchCategory(category, options) {
  const result = await collectProductPages(
    (page) => callProducts(category.key, { key: options.key, page }),
    getCategoryPageLimit(category.key)
  );
  if (result.error) return result;

  const block = buildCategoryBlock({ category, payload: result.payload, prevIndex: options.prevIndex });
  if (!block?.items.length && result.payload.total !== 0) {
    return { ...result, error: '未收到有效商品' };
  }
  return { block, requests: result.requests, credits: result.credits };
}

/**
 * dry-run：只打印计划，不消耗任何额度。
 * @param {object[]} categories
 * @returns {void}
 */
function printPlan(categories) {
  console.log('[dry-run] 未发出任何请求，以下是将要请求的内容：');
  let planned = 0;
  for (const category of categories) {
    for (let page = 1; page <= getCategoryPageLimit(category.key); page += 1) {
      planned += 1;
      console.log(`  ${planned}. GET ${buildProductsUrl(category.key, page, API_BASE_URL)}  （1 credit · ${category.name}）`);
    }
  }
  console.log('');
  console.log(`  分类数：${categories.length}（全部 ${CATEGORY_KEYS.length} 个）；最多 ${planned} credits（不含重试）`);
  console.log('  认证头：x-api-key（来自环境变量 APISH_KEY）');
  console.log('  说明：CPU、主板、固态 / 硬盘最多两页，其余一页；目录已读完时停止。');
}

/**
 * 缺 key 时的指引：必须写得足够具体，否则用户只会看到「退出码 1」。
 * @returns {void}
 */
function printMissingKeyHint() {
  console.error('');
  console.error('[FAIL] 缺少环境变量 APISH_KEY，本次未写入任何文件。');
  console.error('');
  console.error('  修复方式（三步）：');
  console.error('  1. 到 https://api.sh 注册并拿到 API key（免费 1000 credits/月，1 credit/次请求）；');
  console.error('  2. 本地：export APISH_KEY=xxx（Windows Git Bash 同；PowerShell 用 $env:APISH_KEY="xxx"）');
  console.error('     GitHub：仓库 Settings → Secrets and variables → Actions → New repository secret，名称 APISH_KEY；');
  console.error('  3. 重新运行本脚本，或到 Actions 页面手动 Run 一次 fetch-components workflow。');
  console.error('');
  console.error('  提示：没有 key 时前端会显示仓库内置的示例数据（public/data/sample-components.json），');
  console.error('        板块内会有一条「示例数据」小提示。');
}

/**
 * 主流程。
 * @returns {Promise<void>}
 */
async function main() {
  console.log('=== PCPartPicker 全品类配件抓取（美国零售价 · USD）===');

  const configProblems = validateCategoryConfig();
  if (configProblems.length > 0) {
    console.error('[FAIL] scripts/component-categories.js 配置有误，未写入任何文件：');
    configProblems.forEach((problem) => console.error(`  - ${problem}`));
    process.exitCode = 1;
    return;
  }

  const { categories, unknown } = selectCategories(args.only);
  if (unknown.length > 0) {
    console.warn(`  ! 忽略未知分类：${unknown.join(', ')}（合法值：${CATEGORY_KEYS.join(', ')}）`);
  }
  if (categories.length === 0) {
    console.error('[FAIL] --only 没有匹配到任何合法分类，未写入任何文件。');
    console.error(`       合法值：${CATEGORY_KEYS.join(', ')}`);
    process.exitCode = 1;
    return;
  }

  if (args.dryRun) {
    printPlan(categories);
    return;
  }

  const key = process.env.APISH_KEY;
  if (!key || !String(key).trim()) {
    printMissingKeyHint();
    process.exitCode = 1;
    return;
  }

  const startedAt = Date.now();
  const prevDoc = await readJson(COMPONENTS_FILE);
  const prevIndex = buildPrevPriceIndex(prevDoc);
  const prevBlocks = new Map(
    (Array.isArray(prevDoc?.categories) ? prevDoc.categories : [])
      .filter((category) => category && typeof category.key === 'string')
      .map((category) => [category.key, category])
  );
  console.log(
    prevIndex.size > 0
      ? `对比基准：上一次快照里有 ${prevIndex.size} 个商品价格`
      : '对比基准：无（首次运行，本次所有商品的 prevPrice / change 均为 null）'
  );

  console.log(`抓取 ${categories.length} 个分类（并发 ${args.concurrency}）…`);
  const tasks = categories.map((category) => () =>
    fetchCategory(category, { key, prevIndex })
  );
  const results = await runWithConcurrency(tasks, args.concurrency);

  const blocks = [];
  const failed = [];
  const carried = [];
  let requests = 0;
  let creditsUsed = 0;

  categories.forEach((category, index) => {
    const result = results[index] || { error: '未返回结果', requests: 0, credits: 0 };
    requests += toNumber(result.requests) ?? 0;
    creditsUsed += toNumber(result.credits) ?? 0;

    if (result.block) {
      const items = result.block.items || [];
      const quoted = items.filter((item) => item.price !== null).length;
      console.log(
        `  ✓ ${category.key.padEnd(20)} ${String(items.length).padStart(3)} 条（有报价 ${quoted}）· total ${result.block.total ?? '—'}`
      );
      blocks.push(result.block);
      return;
    }

    failed.push(category.key);
    console.warn(`  ! 跳过 ${category.key}：${result.error}`);
    // 失败时沿用上次的该分类数据：单分类抖动不该让页面上整块 Tab 消失，
    // 旧的 fetchedAt 会如实保留，前端「更新时间」能看出它没有刷新
    const previous = prevBlocks.get(category.key);
    if (previous && Array.isArray(previous.items) && previous.items.length > 0) {
      blocks.push({ ...previous, carriedOver: true });
      carried.push(category.key);
      console.warn(`    → 沿用上一次快照（${previous.items.length} 条，fetchedAt ${previous.fetchedAt || '未知'}）`);
    }
  });

  if (failed.length === categories.length) {
    console.error('[FAIL] 本轮没有分类成功更新，未写入任何文件，原快照保持不变。');
    process.exitCode = 1;
    return;
  }

  // 手动只刷新部分分类时，保留没有请求的分类，避免调试运行缩小搜索覆盖。
  const requested = new Set(categories.map((category) => category.key));
  for (const [categoryKey, previous] of prevBlocks) {
    if (!requested.has(categoryKey) && CATEGORY_KEYS.includes(categoryKey)) blocks.push(previous);
  }

  // 保持分类顺序稳定（= Tab 顺序），避免并发完成顺序不同导致 diff 抖动
  const orderOf = new Map(CATEGORY_KEYS.map((key2, index) => [key2, index]));
  const ordered = blocks.slice().sort((left, right) => (orderOf.get(left.key) ?? 99) - (orderOf.get(right.key) ?? 99));

  const doc = buildComponentsDoc(ordered, {
    now: Date.now(),
    requests,
    creditsUsed,
    failed,
  });

  if (!isValidComponentsDoc(doc)) {
    console.error('[FAIL] 生成的快照未通过结构校验（categories 为空或无商品），未写入文件。');
    process.exitCode = 1;
    return;
  }

  await writeJson(COMPONENTS_FILE, doc);

  const totalItems = doc.categories.reduce((sum, category) => sum + category.items.length, 0);
  const quotedItems = doc.categories.reduce(
    (sum, category) => sum + category.items.filter((item) => item.price !== null).length,
    0
  );
  console.log('');
  console.log(
    `[ OK ] 写入 ${path.relative(PROJECT_ROOT, COMPONENTS_FILE)}：${doc.categories.length} 个分类 / ${totalItems} 个商品（有报价 ${quotedItems}）`
  );
  console.log(`       快照时间 ${doc.generatedAt}，HTTP 请求 ${requests} 次，消耗 ${creditsUsed} credits`);
  console.log(`       耗时 ${Math.round((Date.now() - startedAt) / 1000)}s`);
  if (carried.length > 0) console.log(`       沿用上次数据：${carried.join(', ')}`);
  if (failed.length > 0) console.log(`       本次失败分类：${failed.join(', ')}（其余分类照常更新）`);
}

main().catch((error) => {
  console.error(`[FAIL] 未捕获异常：${error?.stack || error}`);
  process.exitCode = 1;
});

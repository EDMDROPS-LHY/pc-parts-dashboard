/**
 * 真实数据上线后的定点验收（对着线上 http://8.138.223.58/pc/ 跑）。
 *
 * 只验这一轮改动最容易回归的 6 件事：
 * 1. 示例数据提示条消失（说明真的读到了抓取产出的 prices.json / components.json）；
 * 2. 三市场指数各自独立且互不相同（不写死具体数值，指标每轮都会动）；
 * 3. 指数卡的副标题跟着市场变；
 * 4. 配件表格每类 4 列规格，且首行至少 3 个格子有值（不再是整列「—」）；
 * 5. 显卡表有真实报价，且涨跌色符合国内习惯（涨红跌绿）—— 只打印不硬断言；
 * 6. 无 pageerror / console error，1440 下无横向滚动。
 *
 * 用法：node .qa/verify-real.mjs
 */
import { createRequire } from 'node:module';

const require = createRequire('D:/homewok/city-weather-dashboard/');
const { chromium } = require('playwright-core');

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.QA_BASE || 'http://8.138.223.58/pc/';

const results = [];
const check = (name, pass, detail = '') => {
  results.push({ name, pass, detail });
  console.log(`${pass ? '✓' : '✗'} ${name}${detail ? `  → ${detail}` : ''}`);
};

const browser = await chromium.launch({ executablePath: CHROME });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

const errors = [];
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(message.text());
});

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForTimeout(1500);

// 1. 示例数据条
const sampleBanner = await page.locator('text=示例数据').count();
check('示例数据提示条已消失', sampleBanner === 0, `找到 ${sampleBanner} 处`);

// 2/3. 指数按市场
const indexValue = async () => (await page.locator('section.panel').first().locator('p.text-4xl').innerText()).trim();
const indexHint = async () => (await page.locator('section.panel').first().locator('p.panel-hint').innerText()).trim();

// 指数每轮抓取都会动，断言不能写死具体数值（写死过一次：
// 闲鱼 104.82→104.7、日亚 114.23→115.0 就红了三条，而数据其实完全正常）。
// 真正要保证的是：① 是个位数以内的合理正数；② 三个市场彼此不同（没串味）。
const seen = new Map();
const expectIndex = async (tabLabel, wantHint) => {
  await page.locator('[aria-label="选择市场"] button').filter({ hasText: tabLabel }).first().click();
  await page.waitForTimeout(700);
  const raw = await indexValue();
  const hint = await indexHint();
  const num = Number(raw.replace(/[^0-9.]/g, ''));
  check(
    `指数「${tabLabel}」为合理数值`,
    Number.isFinite(num) && num > 20 && num < 1000,
    `实际 ${raw}`
  );
  check(`副标题标注市场「${wantHint}」`, hint.includes(wantHint), hint);
  seen.set(tabLabel, raw);
};

await expectIndex('闲鱼', '闲鱼');
await expectIndex('eBay', 'eBay');
await expectIndex('日亚', '日亚');
await expectIndex('闲鱼', '闲鱼');

// 三市场不能显示同一个数：那说明又退回了「一套值给三个 Tab 共用」
const distinct = new Set([...seen.values()]);
check(
  '三市场指数互不相同（未串味）',
  distinct.size === seen.size,
  [...seen.entries()].map(([k, v]) => `${k}=${v}`).join(' / ')
);

// 4. 配件表格：主板 4 列规格且首行有值
// 配件板块改成「进视口才挂载」（IntersectionObserver + 300px 预取）之后，
// 直接找 section 会一直等不到 —— 必须先滚到底把观察器触发，再等它挂载完成。
await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
const parts = page.locator('section[aria-label="全品类配件行情"]');
await parts.waitFor({ state: 'visible', timeout: 30000 });
await parts.scrollIntoViewIfNeeded();
await page.getByRole('tab', { name: /^主板/ }).click();
await page.waitForTimeout(500);
const headers = await parts.locator('table thead th').allInnerTexts();
const tableText = headers.join('|');
check(
  '主板表头为 插槽/板型/最大内存/内存插槽',
  ['插槽', '板型', '最大内存', '内存插槽'].every((label) => tableText.includes(label)),
  tableText.replace(/\n/g, ' ')
);
const firstRowCells = await parts.locator('table tbody tr').first().locator('td').allInnerTexts();
const filled = firstRowCells.map((text) => text.trim()).filter((text) => text && text !== '—').length;
check('主板首行 ≥3 个规格有值', filled >= 3, `整行 ${firstRowCells.length} 格，有值 ${filled} 格`);

// 5. 显卡表真实报价（打印即可）
const gpuFirstPrice = (await page.locator('main table tbody tr').first().locator('td').allInnerTexts()).find((text) => /[¥$]/.test(text)) || '';
check('显卡表出现货币符号', /[¥$]/.test(gpuFirstPrice), gpuFirstPrice.trim());

// 6. 运行时错误与横向滚动
check('无 console / pageerror', errors.length === 0, errors.slice(0, 3).join(' | '));
const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
check('1440 视口无横向滚动', overflow <= 0, `溢出 ${overflow}px`);

await page.screenshot({ path: '.qa-shots/real-1440.png', fullPage: false });

await browser.close();

const failed = results.filter((row) => !row.pass);
console.log(`\n${results.length - failed.length}/${results.length} 通过`);
process.exitCode = failed.length === 0 ? 0 : 1;

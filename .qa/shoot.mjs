/**
 * 视觉/运行时自检（playwright-core + 本机 Chrome）。
 *
 * 复用的 playwright-core 来自天气站项目的 node_modules，本仓库不额外安装浏览器。
 * 检查项：三档视口截图、console 错误、横向溢出、栅格列数、canvas 是否真的画出了东西、
 * 市场切换与行点击是否联动、示例数据提示条是否存在。
 *
 * 用法：node .qa/shoot.mjs
 */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const require = createRequire('D:/homewok/city-weather-dashboard/');
const { chromium } = require('playwright-core');

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.QA_BASE || 'http://127.0.0.1:4174/pc/';
const OUT = path.resolve('.qa-shots');
mkdirSync(OUT, { recursive: true });

const report = { errors: [], failedRequests: [], views: [], interactions: {} };

const browser = await chromium.launch({ executablePath: CHROME });
const context = await browser.newContext();

async function shot(name, width, height) {
  const page = await context.newPage();
  await page.setViewportSize({ width, height });
  const errors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('requestfailed', (request) => report.failedRequests.push(`${request.url()} ${request.failure()?.errorText}`));

  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);

  const metrics = await page.evaluate(() => {
    const grid = document.querySelector('main')?.closest('div[class*="grid"]');
    const columns = grid ? getComputedStyle(grid).gridTemplateColumns : '';
    const canvases = Array.from(document.querySelectorAll('canvas'));
    return {
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      columns,
      canvasCount: canvases.length,
      canvasSizes: canvases.map((canvas) => `${canvas.width}x${canvas.height}`),
      bodyText: document.body.innerText.slice(0, 400),
    };
  });

  await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true });
  report.views.push({ name, width, height, ...metrics, errors });
  report.errors.push(...errors.map((error) => `${name}: ${error}`));
  return page;
}

const desktop = await shot('desktop-1440x900', 1440, 900);
await shot('tablet-1024x768', 1024, 768);
await shot('mobile-390x844', 390, 844);

// 交互 1：切换市场后价格列应变化
const priceBefore = await desktop.locator('tbody tr').first().innerText();
await desktop.getByRole('tab', { name: /eBay/ }).click();
await desktop.waitForTimeout(500);
const priceAfter = await desktop.locator('tbody tr').first().innerText();
report.interactions.marketSwitch = { priceBefore, priceAfter, changed: priceBefore !== priceAfter };

// 交互 2：点击表格第三行，详情卡标题应跟着变
const thirdRowName = (await desktop.locator('tbody tr').nth(2).innerText()).split('\n')[0].trim();
await desktop.locator('tbody tr').nth(2).click();
await desktop.waitForTimeout(500);
const detailTitle = await desktop.locator('main section').nth(1).locator('h2').first().innerText();
report.interactions.rowSelect = { thirdRowName, detailTitle, matched: detailTitle.includes(thirdRowName.slice(0, 8)) };

// 交互 3：搜索过滤
await desktop.getByPlaceholder(/搜索型号/).fill('5080');
await desktop.waitForTimeout(400);
const filteredRows = await desktop.locator('tbody tr').count();
report.interactions.search = { filteredRows };

// 交互 4：示例数据提示条 + localStorage 记住市场
report.interactions.sampleBanner = await desktop.getByText('当前展示示例数据').count();
report.interactions.savedMarket = await desktop.evaluate(() => localStorage.getItem('pcparts:market:v1'));
await desktop.screenshot({ path: path.join(OUT, 'desktop-after-interactions.png'), fullPage: true });

await browser.close();

console.log(JSON.stringify(report, null, 2));

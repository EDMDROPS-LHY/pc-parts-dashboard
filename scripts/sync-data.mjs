#!/usr/bin/env node
/**
 * 把累积历史搬进 public/，让 Vite 在构建时把它打进 dist。
 *
 * 为什么需要这一步：
 * - 历史是**累积**数据，必须进版本库并在多次 Actions 之间保留 → 放 data/history.json；
 * - 前端只能请求 public/ 下的静态文件（dist/data/history.json）→ 必须复制一份过去。
 * 两份文件的唯一真相是 data/history.json，public/data/history.json 是纯构建产物（已 gitignore）。
 */

import { copyFile, mkdir, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const PROJECT_ROOT = process.cwd();
const SOURCE = path.join(PROJECT_ROOT, 'data', 'history.json');
const TARGET_DIR = path.join(PROJECT_ROOT, 'public', 'data');
const TARGET = path.join(TARGET_DIR, 'history.json');

/** 文件是否存在 */
async function exists(filePath) {
  try {
    await stat(filePath);
    return true;
  } catch (error) {
    return false;
  }
}

async function main() {
  await mkdir(TARGET_DIR, { recursive: true });

  if (!(await exists(SOURCE))) {
    // 没有累积历史就先不生成，前端会自动回退到 sample-history.json
    await rm(TARGET, { force: true });
    console.log('[sync-data] 没有 data/history.json，跳过（前端将回退示例历史）');
    return;
  }

  const raw = await readFile(SOURCE, 'utf8');
  const doc = JSON.parse(raw);
  const count = Array.isArray(doc?.points) ? doc.points.length : 0;

  if (count === 0) {
    // 空历史：删掉可能残留的旧文件，避免「有文件但没数据」让前端误判为真实历史可用
    await rm(TARGET, { force: true });
    console.log('[sync-data] data/history.json 还没有历史点，跳过（前端将回退示例历史）');
    return;
  }

  await copyFile(SOURCE, TARGET);
  console.log(`[sync-data] 已复制 data/history.json（${count} 个历史点）→ public/data/history.json`);
}

main().catch((error) => {
  console.error(`[sync-data] 失败：${error?.message || error}`);
  process.exitCode = 1;
});

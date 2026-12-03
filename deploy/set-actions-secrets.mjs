#!/usr/bin/env node
/**
 * 用 GitHub API 写仓库的 Actions Secrets（省去在网页上一个一个人工填）。
 *
 * 用法：
 *   GITHUB_TOKEN=ghp_xxx node deploy/set-actions-secrets.mjs <owner/repo> VRAMGLASS_KEY=vgk_xxx APISH_KEY=ash_xxx
 *
 * 为什么需要这个脚本而不是直接 PUT：
 *   GitHub 要求 secret 用仓库公钥做 libsodium sealed box 加密后再传，
 *   明文 PUT 会被拒（422）。sealed box 不是普通 RSA 公钥加密，
 *   必须用 crypto_box_seal，所以依赖 libsodium-wrappers。
 *
 * 安全性：
 *   - token 与 secret 都只从命令行/env 读取，不落盘、不写日志；
 *   - 输出一律脱敏，只显示前后 4 位，方便确认「填的是哪个 key」；
 *   - 加密是本地做的，网络上传输的是密文。
 *
 * 注意：libsodium-wrappers 是 --no-save 安装的开发期依赖，不进 package.json
 *      （运行时用不到它，只有这个一次性脚本用）。换机器先 npm i --no-save libsodium-wrappers。
 */

const API = 'https://api.github.com';

/** 只显示前 4 位 + 后 4 位，中间打码 */
function mask(value) {
  if (!value) return '(empty)';
  if (value.length <= 12) return `${value.slice(0, 2)}***`;
  return `${value.slice(0, 4)}…${value.slice(-4)} (${value.length} chars)`;
}

async function gh(path, options = {}) {
  const token = process.env.GITHUB_TOKEN;
  const response = await fetch(`${API}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
  });
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { ok: response.ok, status: response.status, body };
}

async function main() {
  const [repoArg, ...pairs] = process.argv.slice(2);
  if (!repoArg || !repoArg.includes('/')) {
    console.error('用法：GITHUB_TOKEN=xxx node deploy/set-actions-secrets.mjs <owner/repo> KEY=VALUE [KEY=VALUE ...]');
    process.exit(1);
  }
  if (!process.env.GITHUB_TOKEN) {
    console.error('缺少 GITHUB_TOKEN 环境变量');
    process.exit(1);
  }

  const secrets = pairs.map((pair) => {
    const index = pair.indexOf('=');
    if (index <= 0) {
      console.error(`参数格式不对（应为 KEY=VALUE）：${pair}`);
      process.exit(1);
    }
    return { name: pair.slice(0, index), value: pair.slice(index + 1) };
  });
  if (secrets.length === 0) {
    console.error('没有要写入的 secret');
    process.exit(1);
  }

  // libsodium 是 ESM，动态 import 兼容两种包格式
  const mod = await import('libsodium-wrappers');
  const sodium = mod.default ?? mod;
  await sodium.ready;

  console.log(`[1/2] 读取 ${repoArg} 的 Actions 公钥…`);
  const keyRes = await gh(`/repos/${repoArg}/actions/secrets/public-key`);
  if (!keyRes.ok) {
    console.error(`读取公钥失败（HTTP ${keyRes.status}）：${JSON.stringify(keyRes.body).slice(0, 300)}`);
    console.error('常见原因：token 缺 repo 权限，或仓库没启用 Actions。');
    process.exit(1);
  }
  const { key, key_id: keyId } = keyRes.body;
  console.log(`       key_id=${keyId}`);

  console.log('[2/2] 本地加密并写入…');
  let failed = 0;
  for (const secret of secrets) {
    const sealed = sodium.crypto_box_seal(
      sodium.from_string(secret.value),
      sodium.from_base64(key, sodium.base64_variants.ORIGINAL)
    );
    const encrypted = sodium.to_base64(sealed, sodium.base64_variants.ORIGINAL);

    const res = await gh(`/repos/${repoArg}/actions/secrets/${secret.name}`, {
      method: 'PUT',
      body: JSON.stringify({ encrypted_value: encrypted, key_id: keyId }),
    });
    if (res.ok) {
      console.log(`  [ OK ] ${secret.name.padEnd(16)} ${mask(secret.value)}`);
    } else {
      failed += 1;
      console.log(`  [FAIL] ${secret.name.padEnd(16)} HTTP ${res.status}：${JSON.stringify(res.body).slice(0, 200)}`);
    }
  }

  if (failed > 0) process.exit(1);
  console.log('');
  console.log(`完成。查看：https://github.com/${repoArg}/settings/secrets/actions`);
  console.log('Secret 写入后无法读回明文，只能覆盖或删除 —— 这是 GitHub 的设计，不是脚本限制。');
}

main().catch((error) => {
  console.error('未捕获异常：', error?.message || error);
  process.exit(1);
});

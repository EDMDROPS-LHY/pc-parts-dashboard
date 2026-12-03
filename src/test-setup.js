import { afterEach } from 'vitest';

/**
 * 全局测试清理。
 *
 * 为什么需要它：@testing-library/react 的自动 cleanup 只在 globals 模式下注册，
 * 本项目没开 globals（避免污染全局命名空间）。没有 cleanup 时，同一个文件里
 * 多个 render 的 DOM 会累积，导致 getByText 命中多个元素而误报失败。
 */
afterEach(async () => {
  if (typeof document === 'undefined') return;
  const { cleanup } = await import('@testing-library/react');
  cleanup();
});

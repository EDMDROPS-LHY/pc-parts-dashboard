import { useEffect, useState } from 'react';
import { formatDateTime, formatRelativeTime } from '../utils/money.js';

/**
 * 顶部 Header：站名、副标题、数据更新时间、手动刷新、全屏。
 *
 * @param {{
 *   updatedAt: string|null,
 *   refreshing: boolean,
 *   onRefresh: () => void,
 *   stale?: boolean,
 *   isSample?: boolean,
 * }} props
 */
export default function Header({ updatedAt, refreshing, onRefresh, stale = false, isSample = false }) {
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const handleChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', handleChange);
    return () => document.removeEventListener('fullscreenchange', handleChange);
  }, []);

  const toggleFullscreen = () => {
    const action = document.fullscreenElement
      ? document.exitFullscreen?.()
      : document.documentElement.requestFullscreen?.();
    // 部分浏览器（或非用户手势触发时）会 reject，吞掉即可
    if (action && typeof action.catch === 'function') action.catch(() => {});
  };

  return (
    <header className="panel relative overflow-hidden p-4 sm:p-5">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-brand-400/60 to-transparent" />
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-brand-400/30 bg-brand-500/10 text-xl shadow-glow">
            <span role="img" aria-label="电脑配件">
              🖥️
            </span>
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-white sm:text-xl">
              电脑配件价格看板
            </h1>
            <p className="mt-0.5 text-[11px] text-slate-400 sm:text-xs">
              显卡 / 内存 · 三市场行情（闲鱼 · eBay · 日亚）· 全品类配件（USD）
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
          <div className="rounded-xl border border-white/10 bg-slate-950/50 px-3 py-1.5">
            <p className="stat-label">数据更新时间</p>
            <p className="text-xs font-semibold text-brand-300 tnum">
              {updatedAt ? formatDateTime(updatedAt) : '—'}
              {updatedAt ? (
                <span className="ml-1 font-normal text-slate-500">（{formatRelativeTime(updatedAt)}）</span>
              ) : null}
            </p>
          </div>

          {stale ? (
            <span className="chip border-amber-400/40 bg-amber-500/10 text-amber-200" title="上游数据超过更新周期">
              快照可能过期
            </span>
          ) : null}
          {isSample ? (
            <span className="chip border-amber-400/40 bg-amber-500/10 text-amber-200">示例数据</span>
          ) : null}

          <button
            type="button"
            className="btn-primary"
            onClick={onRefresh}
            disabled={refreshing}
            aria-label="刷新数据"
          >
            <svg
              className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M21 12a9 9 0 1 1-3.2-6.9" />
              <path d="M21 3v6h-6" />
            </svg>
            {refreshing ? '刷新中' : '刷新'}
          </button>

          <button
            type="button"
            className="btn-ghost"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? '退出全屏' : '进入全屏'}
          >
            <svg
              className="h-3.5 w-3.5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M4 9V4h5" />
              <path d="M20 15v5h-5" />
              <path d="M15 4h5v5" />
              <path d="M9 20H4v-5" />
            </svg>
            {isFullscreen ? '退出全屏' : '全屏'}
          </button>
        </div>
      </div>
    </header>
  );
}

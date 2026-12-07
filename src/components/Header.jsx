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
          <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-brand-400/30 bg-brand-500/10 shadow-glow">
            {/* 站标：三根上行的价格柱。与 favicon 同一套图形，
                比 emoji 更可控（不同系统字体下 emoji 的观感差异很大） */}
            <svg viewBox="0 0 32 32" className="h-6 w-6" aria-hidden="true">
              <rect x="5" y="18" width="5" height="9" rx="1.6" fill="#0ea5e9" />
              <rect x="13.5" y="12" width="5" height="15" rx="1.6" fill="#38bdf8" />
              <rect x="22" y="6" width="5" height="21" rx="1.6" fill="#7dd3fc" />
            </svg>
          </div>
          <div>
            {/* 站名：品牌 + 品类。保持单一文本节点（不拆 span）——
                拆开做双色会让 `<h1>` 的文本不再连续，SSR 断言、页面内查找、
                复制粘贴都拿到 "Conlor的电脑..." 还是断的，视觉收益不值这个代价。
                字号随屏分级：390px 下「Conlor的电脑装机行情」约 198px，
                可用宽度 302px，text-lg 单行放得下。 */}
            <h1 className="text-lg font-semibold tracking-tight text-white sm:text-2xl">
              Conlor的电脑装机行情
            </h1>
            {/* text-balance：窄屏下这行会折成两行，不加平衡会把「配件」拆到两行去
                （「全品类配 / 件（USD）」），单看很别扭。
                括号里的市场列表整体 nowrap：否则断成「（闲鱼 ·」/「eBay · 日亚）」，
                括号悬在行尾，比断在标点处更难读。
                注意这一行不要换行断在中文与 <span> 之间 —— JSX 会把换行变成空格，
                结果变成「三市场比价 （闲鱼…」。 */}
            <p className="mt-0.5 text-balance text-[11px] text-slate-400 sm:text-xs">
              显卡 / 内存 · 三市场比价<span className="whitespace-nowrap">（闲鱼 · eBay · 日亚）</span>· 全品类配件（USD）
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
            // 这个标记来自「任意一条报价被上游标为过期」（doc.stale），
            // 不是整份快照过期 —— 实测 96 条报价里通常只有 3~5 条。
            // 原来写「快照可能过期」，在快照本身只有 1 小时的情况下会让人以为整站数据停了。
            <span
              className="chip border-amber-400/40 bg-amber-500/10 text-amber-200"
              title="部分型号的报价更新时间早于预期，表格中带标记的行即为这些型号"
            >
              部分报价延迟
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
            aria-label="重新加载行情"
            title="重新读取本站已发布的显卡、内存和配件行情，不触发数据抓取"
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
            {refreshing ? '加载中…' : '重新加载行情'}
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

/**
 * 错误提示条。
 *
 * 分两种情况，文案必须区分，否则用户分不清「页面坏了」还是「数据降级了」：
 * - 硬错误（连示例数据都没加载出来）：红色 + 重试按钮；
 * - 历史数据缺失（趋势图没数据，但价格正常）：琥珀色降级提示，不打断主流程。
 *
 * @param {{
 *   error: string|null,
 *   historyError: string|null,
 *   onRetry: () => void,
 *   refreshing: boolean,
 *   hasData?: boolean,
 * }} props
 */
export default function ErrorBar({ error, historyError, onRetry, refreshing, hasData = false, hasHistory = false, isSample = false }) {
  const showHardError = Boolean(error) && !hasData;
  const showSnapshotError = Boolean(error) && hasData && !isSample;
  const showHistoryError = Boolean(historyError) && hasData;

  if (!showHardError && !showSnapshotError && !showHistoryError) return null;

  return (
    <div className="flex flex-col gap-2">
      {showHardError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200"
        >
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-rose-500/25 text-[11px] font-bold">
            !
          </span>
          <span className="min-w-0 flex-1">
            价格数据加载失败：{error}
            <span className="ml-1 text-rose-300/70">（暂无可用数据，请稍后重试）</span>
          </span>
          <button type="button" className="btn-ghost" onClick={onRetry} disabled={refreshing}>
            {refreshing ? '重试中…' : '重试'}
          </button>
        </div>
      ) : null}

      {showSnapshotError ? (
        <div role="status" className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">
          显卡／内存行情重新加载失败，仍显示上次成功加载的报价（{error}）。
        </div>
      ) : null}
      {showHistoryError ? (
        <div
          role="status"
          className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2 text-xs text-amber-200"
        >
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-500/25 text-[11px] font-bold">
            i
          </span>
          <span className="min-w-0 flex-1">
            历史趋势数据暂不可用（{historyError}），{hasHistory ? '仍显示上次的历史趋势' : '暂无可用历史趋势'}，价格与涨跌榜不受影响。
          </span>
          <button type="button" className="btn-ghost" onClick={onRetry} disabled={refreshing}>
            {refreshing ? '重试中…' : '重新拉取'}
          </button>
        </div>
      ) : null}
    </div>
  );
}

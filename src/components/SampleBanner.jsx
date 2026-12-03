/**
 * 示例数据提示条（琥珀色）。
 *
 * 触发条件只有一个：数据层实际加载的是 sample-prices.json。
 * 这条提示不能省 —— 看板展示的是价格，用户拿示例数字去砍价是真的会亏钱的，
 * 所以必须显式说明「这不是真实行情」，同时给出接入真实数据的入口说明。
 *
 * @param {{isSample: boolean, error?: string|null}} props
 */
export default function SampleBanner({ isSample, error = null }) {
  if (!isSample) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200"
    >
      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-500/25 text-[11px] font-bold">
        i
      </span>
      <span className="min-w-0 flex-1">
        当前展示示例数据，接入真实数据源后自动更新。
        <span className="ml-1 text-amber-300/70">（示例数值仅用于演示图表，不是真实行情，请勿据此议价）</span>
        {error ? <span className="ml-1 block text-amber-300/60">真实快照加载失败原因：{error}</span> : null}
      </span>
      <a
        className="btn-ghost"
        href="https://github.com/settings/tokens"
        target="_blank"
        rel="noreferrer noopener"
      >
        如何接入
      </a>
    </div>
  );
}

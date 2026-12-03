/**
 * 首屏骨架屏：数据未到位时占位，避免布局跳动。
 * 骨架的尺寸刻意贴近真实卡片（标题条 + 数值条 + 图表块），
 * 这样数据回来时不会出现明显的「重排」。
 */

/**
 * 图表骨架
 * @param {{height?: number, title?: string}} props
 */
export function ChartSkeleton({ height = 264, title = true }) {
  return (
    <section className="panel p-4">
      {title ? (
        <div className="mb-2 flex items-center justify-between">
          <div className="h-3.5 w-28 animate-pulse rounded bg-slate-800" />
          <div className="h-3 w-16 animate-pulse rounded bg-slate-800" />
        </div>
      ) : null}
      <div
        className="w-full animate-pulse rounded-xl bg-gradient-to-b from-slate-800/90 to-slate-900/40"
        style={{ height }}
      />
    </section>
  );
}

/**
 * 型号价格表骨架（6 行）
 */
export function TableSkeleton({ rows = 6 }) {
  const items = Array.from({ length: rows }, (_, index) => index);
  return (
    <section className="panel p-4">
      <div className="mb-3 h-3.5 w-32 animate-pulse rounded bg-slate-800" />
      <div className="mb-3 h-8 w-full animate-pulse rounded-xl bg-slate-800/70" />
      <div className="flex flex-col gap-2">
        {items.map((key) => (
          <div key={key} className="h-9 w-full animate-pulse rounded-lg bg-slate-800/60" />
        ))}
      </div>
    </section>
  );
}

/**
 * 大卡骨架（价格指数）
 */
export function IndexSkeleton() {
  return (
    <section className="panel p-5">
      <div className="mb-3 h-3.5 w-24 animate-pulse rounded bg-slate-800" />
      <div className="mb-2 h-10 w-32 animate-pulse rounded bg-slate-800" />
      <div className="h-16 w-full animate-pulse rounded-xl bg-slate-800/70" />
    </section>
  );
}

export default ChartSkeleton;

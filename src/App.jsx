import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildMemoryBubbles, buildView, DEFAULT_MARKET, MARKETS } from './api/normalize.js';
import { readMarket, readSelectedId, writeMarket, writeSelectedId } from './api/prefs.js';
import ComponentsSection from './components/ComponentsSection.jsx';
import DetailPanel from './components/DetailPanel.jsx';
import ErrorBar from './components/ErrorBar.jsx';
import Footer from './components/Footer.jsx';
import Header from './components/Header.jsx';
import IndexCard from './components/IndexCard.jsx';
import MarketTabs from './components/MarketTabs.jsx';
import MemorySection from './components/MemorySection.jsx';
import MoversBoard from './components/MoversBoard.jsx';
import PartsTable from './components/PartsTable.jsx';
import SampleBanner from './components/SampleBanner.jsx';
import { ChartSkeleton, IndexSkeleton, TableSkeleton } from './components/Skeleton.jsx';
import useComponents from './hooks/useComponents.js';
import usePrices from './hooks/usePrices.js';
import { selectIndexSeries, selectItemSeries } from './lib/history.js';

/** 趋势图默认窗口 */
const DEFAULT_TREND_DAYS = 30;

/**
 * 应用根组件：负责「市场 + 选中型号 + 趋势窗口」三个状态与整体布局。
 * 桌面三栏（指数/涨跌榜 · 价格表/详情 · 内存专区）、平板两栏、手机单列。
 *
 * 数据流刻意是单向的：
 *   prices.json + history.json → buildView(市场) → 各卡片只吃「已经按市场切好」的行
 * 选中行额外保留同型号的各市场报价，供详情比价使用。
 */
export default function App() {
  const { data, history, isSample, error, historyError, historyLoading, status, refreshing, refresh } = usePrices();
  // 第二数据源（全品类配件，美国零售价 USD）：状态完全独立，
  // 它失败不该影响显卡 / 内存的三市场视图，所以不共用上面的 error / 错误条
  const [componentsEnabled, setComponentsEnabled] = useState(false);
  const componentsRef = useRef(null);
  const components = useComponents(componentsEnabled);
  const refreshComponents = components.refresh;
  const reloading = refreshing || components.refreshing;

  useEffect(() => {
    if (componentsEnabled) return undefined;
    if (typeof IntersectionObserver !== 'function') {
      setComponentsEnabled(true);
      return undefined;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setComponentsEnabled(true);
        observer.disconnect();
      }
    }, { rootMargin: '300px 0px' });
    observer.observe(componentsRef.current);
    return () => observer.disconnect();
  }, [componentsEnabled]);

  const [market, setMarket] = useState(() => readMarket(DEFAULT_MARKET));
  const detailRef = useRef(null);
  const [selectedId, setSelectedId] = useState(() => readSelectedId(''));
  const [trendDays, setTrendDays] = useState(DEFAULT_TREND_DAYS);

  const view = useMemo(() => (data ? buildView(data, market) : null), [data, market]);

  // 选中行：优先用户点过的那一行；否则退化为「第一款有报价的显卡」，
  // 这样首屏详情卡不会是空的（空卡会让人以为功能没做完）
  const selectedRow = useMemo(() => {
    if (!view) return null;
    const all = [...view.devices, ...view.memoryKits];
    const picked = all.find((row) => row.id === selectedId);
    if (picked) return picked;
    return view.devices.find((row) => row.hasQuote) || view.devices[0] || all[0] || null;
  }, [view, selectedId]);

  // 指数是分市场的，迷你趋势也必须跟着市场走（否则切到闲鱼还在画 eBay 的曲线）
  const indexSeries = useMemo(
    () => selectIndexSeries(history, 30, view?.activeMarket || ''),
    [history, view?.activeMarket]
  );
  const itemSeries = useMemo(
    () =>
      selectItemSeries(history, {
        id: selectedRow?.id || '',
        market,
        days: trendDays,
      }),
    [history, selectedRow?.id, market, trendDays]
  );

  const memoryBubbles = useMemo(
    () => buildMemoryBubbles(view?.memoryKits || []),
    [view?.memoryKits]
  );

  const handleMarketChange = useCallback((nextMarket) => {
    setMarket(nextMarket);
    writeMarket(nextMarket);
  }, []);

  const handleSelect = useCallback((id) => {
    setSelectedId(id);
    writeSelectedId(id);
  }, []);

  const handleMemoryCompare = useCallback((id) => {
    handleSelect(id);
    detailRef.current?.focus({ preventScroll: true });
    detailRef.current?.scrollIntoView?.({ block: 'start' });
  }, [handleSelect]);

  const handleRefresh = useCallback(() => {
    refresh();
    refreshComponents();
    setComponentsEnabled(true);
  }, [refresh, refreshComponents]);

  const devices = view ? view.devices : [];
  const showSkeleton = !view && (status === 'loading' || refreshing);
  // 该市场一条报价都没有：不是错误，但必须明说，否则整页「—」看起来像坏了
  const marketEmpty = Boolean(view) && !view.hasQuote;

  return (
    <div className="min-h-full px-3 py-3 sm:px-5 sm:py-5">
      <div className="mx-auto flex w-full max-w-[1680px] flex-col gap-3 sm:gap-4">
        <Header
          updatedAt={view?.generatedAt || null}
          refreshing={reloading}
          onRefresh={handleRefresh}
          stale={Boolean(view?.stale)}
          isSample={isSample}
        />

        <SampleBanner isSample={isSample} error={error} />

        <ErrorBar
          error={error}
          historyError={historyError}
          onRetry={refresh}
          refreshing={refreshing}
          hasData={Boolean(view)}
          hasHistory={Boolean(history)}
          isSample={isSample}
        />

        <MarketTabs markets={view?.markets || MARKETS} active={market} onChange={handleMarketChange} />

        {marketEmpty ? (
          <div
            role="status"
            className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-200"
          >
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-500/25 text-[11px] font-bold">
              i
            </span>
            <span>
              该市场暂无报价（{view?.market?.label || '当前市场'}），请切换到其他市场查看；历史趋势仍会正常展示。
            </span>
          </div>
        ) : null}

        {showSkeleton ? (
          <div className="grid grid-cols-1 gap-3 sm:gap-4 lg:grid-cols-2 xl:grid-cols-[336px_minmax(0,1fr)_336px]">
            <IndexSkeleton />
            <TableSkeleton rows={7} />
            <ChartSkeleton height={260} />
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:gap-4 lg:grid-cols-2 xl:grid-cols-[336px_minmax(0,1fr)_336px]">
            {/* 左：指数大卡 + 涨跌榜 */}
            <div className="flex min-w-0 flex-col gap-3 sm:gap-4">
              <IndexCard index={view?.index} series={indexSeries} marketLabel={view?.market?.label || ''} historyLoading={historyLoading} />
              <MoversBoard
                movers={view?.movers}
                selectedId={selectedRow?.id || ''}
                onSelect={handleSelect}
                marketLabel={view?.market?.label || ''}
              />
            </div>

            {/* 中：型号价格表 + 选中型号详情 */}
            <main className="flex min-w-0 flex-col gap-3 sm:gap-4">
              <PartsTable
                rows={devices}
                marketLabel={view?.market?.label || ''}
                selectedId={selectedRow?.id || ''}
                onSelect={handleSelect}
              />
              <DetailPanel
                row={selectedRow}
                marketLabel={view?.market?.label || ''}
                series={itemSeries}
                days={trendDays}
                onDaysChange={setTrendDays}
                historyLoading={historyLoading}
                detailRef={detailRef}
              />
            </main>

            {/* 右：内存专区（分组卡片 + 气泡图） */}
            <aside className="flex min-w-0 flex-col gap-3 sm:gap-4">
              <MemorySection
                groups={view?.memoryGroups}
                bubbles={memoryBubbles}
                currency={view?.market?.currency || 'CNY'}
                marketLabel={view?.market?.label || ''}
                onSelect={handleMemoryCompare}
                selectedId={selectedRow?.id || ''}
              />
            </aside>
          </div>
        )}

        {/* 全品类配件行情（第二数据源：PCPartPicker · 美国零售价 USD）
            放在三栏 grid 之后、Footer 之前：它是全宽表，塞进任何一栏都会挤成两列短表 */}
        <div ref={componentsRef}>
          <ComponentsSection
            data={components.data}
            isSample={components.isSample}
            error={components.error}
            status={components.status}
            refreshing={components.refreshing}
            onRetry={refreshComponents}
          />
        </div>

        <Footer
          generatedAt={view?.generatedAt || null}
          isSample={isSample}
          sourceUrl={view?.source?.url || 'https://vramglass.com'}
        />
      </div>
    </div>
  );
}

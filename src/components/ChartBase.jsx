import { useEffect, useMemo, useRef, useState } from 'react';

let enginePromise;
function loadEngine() {
  enginePromise ||= Promise.all([
    import('echarts/core').then(({ use, init }) => ({ use, init })),
    import('echarts/charts').then(({ LineChart, ScatterChart }) => [LineChart, ScatterChart]),
    import('echarts/components').then(({ GridComponent, TooltipComponent, LegendComponent, MarkLineComponent }) => (
      [GridComponent, TooltipComponent, LegendComponent, MarkLineComponent]
    )),
    import('echarts/renderers').then(({ CanvasRenderer }) => CanvasRenderer),
  ]).then(([engine, charts, components, renderer]) => {
    engine.use([...charts, ...components, renderer]);
    return engine;
  }).catch((error) => {
    enginePromise = undefined;
    throw error;
  });
  return enginePromise;
}

/**
 * ECharts 通用封装。
 * - 组件内 init / dispose，避免内存泄漏
 * - ResizeObserver 跟随容器尺寸变化（比只监听 window.resize 更准）
 * - option 变化时默认以 notMerge=true 全量刷新，避免残留旧 series
 * - onEvents 把 ECharts 事件（如 click）透传给调用方，回调里拿到的仍是原始 params
 *
 * @param {{
 *   option: object|null,
 *   height?: number,
 *   fill?: boolean,
 *   className?: string,
 *   empty?: boolean,
 *   emptyText?: string,
 *   onEvents?: Record<string, (params: object) => void>,
 *   notMerge?: boolean,
 * }} props
 */
export default function ChartBase({
  option,
  height = 300,
  fill = false,
  className = '',
  empty = false,
  emptyText = '暂无数据',
  onEvents,
  notMerge = true,
}) {
  const holderRef = useRef(null);
  const chartRef = useRef(null);
  const [engine, setEngine] = useState(null);
  const [failed, setFailed] = useState(false);
  const needsChart = Boolean(option) && !empty;

  useEffect(() => {
    if (!needsChart) return undefined;
    let active = true;
    setFailed(false);
    loadEngine().then((value) => {
      if (active) setEngine(value);
    }).catch(() => {
      if (active) setFailed(true);
    });
    return () => { active = false; };
  }, [needsChart]);
  // 事件回调每次渲染都可能变（依赖闭包里的 selectedId 等），用 ref 存最新值，
  // 避免因为回调换引用就整体解绑重绑
  const eventsRef = useRef(onEvents);
  useEffect(() => {
    eventsRef.current = onEvents;
  }, [onEvents]);

  useEffect(() => {
    const holder = holderRef.current;
    if (!holder || !engine || !needsChart) return undefined;
    // Canvas 2D 不可用的环境（jsdom 测试、极老浏览器、被策略禁用 canvas）里
    // echarts.init 会拿到 null context 并在 setOption 时炸掉整个组件树。
    // 这里先探一次，不可用就只保留空容器 —— 图表缺失是降级，白屏是事故。
    let hasCanvas = false;
    try {
      hasCanvas = Boolean(document.createElement('canvas').getContext('2d'));
    } catch (error) {
      hasCanvas = false;
    }
    if (!hasCanvas) {
      setFailed(true);
      return undefined;
    }

    const chart = engine.init(holder, null, { renderer: 'canvas' });
    chartRef.current = chart;

    let frameId = 0;
    const resize = () => {
      window.cancelAnimationFrame(frameId);
      frameId = window.requestAnimationFrame(() => {
        // 容器被隐藏时宽高为 0，resize 会抛错，这里做保护
        if (holder.clientWidth > 0 && holder.clientHeight > 0) chart.resize();
      });
    };

    const hasObserver = typeof ResizeObserver === 'function';
    const observer = hasObserver ? new ResizeObserver(resize) : null;
    if (observer) observer.observe(holder);
    window.addEventListener('resize', resize);

    return () => {
      window.cancelAnimationFrame(frameId);
      window.removeEventListener('resize', resize);
      if (observer) observer.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, [engine, needsChart]);

  // 只关心「绑了哪些事件名」：同名事件不重复绑定，具体回调走 ref 取最新
  const eventKey = useMemo(() => Object.keys(onEvents || {}).sort().join(','), [onEvents]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return undefined;

    const proxies = eventKey
      ? eventKey.split(',').map((name) => {
          const proxy = (params) => {
            const handler = eventsRef.current?.[name];
            if (typeof handler === 'function') handler(params);
          };
          chart.on(name, proxy);
          return [name, proxy];
        })
      : [];

    return () => {
      // React 的清理按 effect 声明顺序执行：上面 init 的清理会先 dispose 实例。
      // 已销毁的实例再调 off 会被 ECharts 打一行 "has been disposed" 警告，这里直接跳过。
      if (typeof chart.isDisposed === 'function' && chart.isDisposed()) return;
      proxies.forEach(([name, proxy]) => chart.off(name, proxy));
    };
  }, [eventKey, engine, needsChart]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    if (empty || !option) {
      chart.clear();
      return;
    }
    chart.setOption(option, notMerge);
  }, [option, empty, notMerge, engine, needsChart]);

  const statusText = empty ? emptyText : needsChart && failed ? '图表暂不可用' : needsChart && !engine ? '正在加载图表…' : '';

  return (
    <div
      className={`relative w-full ${
        fill ? 'h-[260px] lg:h-auto lg:min-h-[240px] lg:flex-1' : ''
      } ${className}`}
      style={fill ? undefined : { height }}
    >
      <div ref={holderRef} className="h-full w-full" />
      {statusText ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-slate-500">
          {statusText}
        </div>
      ) : null}
    </div>
  );
}

/** 图表通用的 tooltip 深色主题配置 */
export const TOOLTIP_STYLE = {
  backgroundColor: 'rgba(15,23,42,0.95)',
  borderColor: 'rgba(56,189,248,0.35)',
  borderWidth: 1,
  padding: [8, 12],
  textStyle: { color: '#e2e8f0', fontSize: 12 },
  extraCssText: 'border-radius:10px;box-shadow:0 12px 32px -18px rgba(2,6,23,0.95);',
};

/** 图表通用的坐标轴文字样式 */
export const AXIS_LABEL_STYLE = { color: '#94a3b8', fontSize: 11 };

/** 图表通用的分隔线样式 */
export const SPLIT_LINE_STYLE = { lineStyle: { color: 'rgba(148,163,184,0.14)' } };

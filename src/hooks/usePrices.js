import { useCallback, useEffect, useRef, useState } from 'react';
import { loadHistory, loadPrices } from '../api/prices.js';

/**
 * 价格快照 + 历史的加载状态机。
 *
 * 为什么自己写而不是上 react-query：
 * 全站只有两个静态 JSON，且都需要「失败也要有东西可展示」的兜底逻辑，
 * 一个 40 行的 hook 比引入一个缓存库更可控。关键点只有三个：
 * 1. 首屏 pending 只在「确实没有数据」时为 true（骨架屏不能永久转圈）；
 * 2. 卸载后不再 setState（快速切页 / StrictMode 双调用时避免警告）；
 * 3. 手动刷新强制绕过内存缓存，且与进行中的请求互斥。
 *
 * @returns {{
 *   data: object|null,
 *   history: object|null,
 *   isSample: boolean,
 *   error: string|null,
 *   historyError: string|null,
 *   status: 'loading'|'ready'|'error',
 *   refreshing: boolean,
 *   refresh: () => void,
 * }}
 */
export default function usePrices() {
  const [state, setState] = useState({
    data: null,
    history: null,
    isSample: false,
    error: null,
    historyError: null,
    status: 'loading',
    refreshing: false,
  });

  // 组件是否还挂载着：异步回调回来时用它兜底
  const aliveRef = useRef(true);
  // 进行中的请求标记，防止连点刷新并发打同一份文件
  const inFlightRef = useRef(false);

  const run = useCallback(async (force) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;

    setState((prev) => ({ ...prev, refreshing: true }));

    try {
      // 先取价格快照，再取历史：历史要不要回退到示例数据，取决于价格快照本身是不是示例。
      // 两个文件都不大（本地静态 JSON），串行的额外延迟可以接受，
      // 换来的是「绝不出现真实价格配演示趋势」这种会误导用户的混合视图。
      const priceResult = await loadPrices({ force });
      const historyResult = await loadHistory({ force, allowSample: priceResult.isSample });

      if (!aliveRef.current) return;

      setState({
        data: priceResult.data,
        history: historyResult.history,
        isSample: priceResult.isSample,
        error: priceResult.error,
        historyError: historyResult.error,
        status: priceResult.data ? 'ready' : 'error',
        refreshing: false,
      });
    } catch (fatal) {
      if (!aliveRef.current) return;
      setState((prev) => ({
        ...prev,
        error: fatal instanceof Error ? fatal.message : String(fatal),
        status: 'error',
        refreshing: false,
      }));
    } finally {
      inFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    run(false);
    return () => {
      aliveRef.current = false;
    };
  }, [run]);

  const refresh = useCallback(() => {
    run(true);
  }, [run]);

  return { ...state, refresh };
}

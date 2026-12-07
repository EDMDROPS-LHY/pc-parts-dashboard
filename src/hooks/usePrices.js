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
 *   historyLoading: boolean,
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
    historyLoading: true,
  });

  const hasRealSnapshot = useRef(false);

  // 组件是否还挂载着：异步回调回来时用它兜底
  const aliveRef = useRef(true);
  // 进行中的请求标记，防止连点刷新并发打同一份文件
  const inFlightRef = useRef(false);

  const run = useCallback(async (force) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;

    setState((prev) => ({ ...prev, refreshing: true }));

    try {
      const priceResult = await loadPrices({ force, allowSample: !hasRealSnapshot.current });
      if (!aliveRef.current) return;
      if (!priceResult.data) {
        setState((prev) => ({
          ...prev,
          error: priceResult.error,
          status: prev.data ? 'ready' : 'error',
          refreshing: false,
          historyLoading: false,
        }));
        return;
      }

      hasRealSnapshot.current = !priceResult.isSample;
      // 先显示报价；切换真实/示例来源时，立即清掉上一种来源的趋势。
      setState((prev) => ({
        ...prev,
        data: priceResult.data,
        isSample: priceResult.isSample,
        error: priceResult.error,
        history: prev.isSample === priceResult.isSample ? prev.history : null,
        historyError: null,
        historyLoading: true,
        status: 'ready',
      }));

      const historyResult = await loadHistory({ force, allowSample: priceResult.isSample });
      if (!aliveRef.current) return;
      setState((prev) => ({
        ...prev,
        history: historyResult.history ?? prev.history,
        historyError: historyResult.error,
        historyLoading: false,
        refreshing: false,
      }));
    } catch (fatal) {
      if (!aliveRef.current) return;
      setState((prev) => ({
        ...prev,
        error: fatal instanceof Error ? fatal.message : String(fatal),
        status: prev.data ? 'ready' : 'error',
        historyLoading: false,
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

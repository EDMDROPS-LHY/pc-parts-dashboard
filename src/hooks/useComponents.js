import { useCallback, useEffect, useRef, useState } from 'react';
import { loadComponents } from '../api/components.js';

/**
 * 全品类配件快照的加载状态机。
 *
 * 与 usePrices 同构但**独立**：两个数据源互相不依赖，
 * 配件板块失败不该影响显卡 / 内存的展示（反之亦然），
 * 所以状态、错误、刷新都各自持有，不共用全局 ErrorBar。
 *
 * @returns {{
 *   data: object|null,
 *   isSample: boolean,
 *   error: string|null,
 *   status: 'loading'|'ready'|'error',
 *   refreshing: boolean,
 *   refresh: () => void,
 * }}
 */
export default function useComponents() {
  const [state, setState] = useState({
    data: null,
    isSample: false,
    error: null,
    status: 'loading',
    refreshing: false,
  });

  // 组件是否还挂载着：异步回调回来时用它兜底（快速切页 / StrictMode 双调用）
  const aliveRef = useRef(true);
  // 进行中的请求标记，防止连点刷新并发打同一份文件
  const inFlightRef = useRef(false);

  const run = useCallback(async (force) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;

    setState((prev) => ({ ...prev, refreshing: true }));

    try {
      const result = await loadComponents({ force });
      if (!aliveRef.current) return;
      setState({
        data: result.data,
        isSample: result.isSample,
        error: result.error,
        status: result.data ? 'ready' : 'error',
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

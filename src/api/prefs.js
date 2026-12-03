import { DEFAULT_MARKET, isKnownMarket } from './normalize.js';

/**
 * 用户偏好的持久化（localStorage）。
 * 所有读写都做异常兜底：隐私模式、磁盘满、被写入非法值都不能让页面白屏，
 * 最差也只是「记不住上次选的啥」，功能本身不受影响。
 */

const MARKET_KEY = 'pcparts:market:v1';
const SELECTED_KEY = 'pcparts:selected:v1';

/**
 * 读取上次选择的市场；非法值或读取失败时回退默认市场。
 * @param {string} [fallback]
 * @returns {string}
 */
export function readMarket(fallback = DEFAULT_MARKET) {
  if (typeof window === 'undefined' || !window.localStorage) return fallback;
  try {
    const value = window.localStorage.getItem(MARKET_KEY);
    return value && isKnownMarket(value) ? value : fallback;
  } catch (error) {
    return fallback;
  }
}

/**
 * 记住当前市场。
 * @param {string} market
 * @returns {void}
 */
export function writeMarket(market) {
  if (typeof window === 'undefined' || !window.localStorage) return;
  if (!isKnownMarket(market)) return;
  try {
    window.localStorage.setItem(MARKET_KEY, market);
  } catch (error) {
    /* 忽略写入失败 */
  }
}

/**
 * 读取上次选中的型号 id。
 * @param {string} [fallback]
 * @returns {string}
 */
export function readSelectedId(fallback = '') {
  if (typeof window === 'undefined' || !window.localStorage) return fallback;
  try {
    const value = window.localStorage.getItem(SELECTED_KEY);
    return value || fallback;
  } catch (error) {
    return fallback;
  }
}

/**
 * 记住选中的型号。
 * @param {string} id
 * @returns {void}
 */
export function writeSelectedId(id) {
  if (typeof window === 'undefined' || !window.localStorage) return;
  if (typeof id !== 'string' || !id) return;
  try {
    window.localStorage.setItem(SELECTED_KEY, id);
  } catch (error) {
    /* 忽略写入失败 */
  }
}

/**
 * 价格与涨跌的格式化工具（纯函数，可单测）。
 *
 * 三个市场的货币口径不同，特意把「小数位」做成按币种固定，而不是按数值大小自适应：
 * 自适应会让同一列里的价格位数忽长忽短，扫读成本变高，也不利于断言测试。
 * - CNY（闲鱼）：0 位小数，人民币报价本身很少带角分
 * - USD（eBay）：2 位小数，成交/要价普遍带美分
 * - JPY（日亚）：0 位小数，日元没有辅币习惯
 */

/** 货币元信息：符号、小数位、显示名 */
export const CURRENCY_META = {
  CNY: { code: 'CNY', symbol: '¥', decimals: 0, label: '人民币' },
  USD: { code: 'USD', symbol: '$', decimals: 2, label: '美元' },
  JPY: { code: 'JPY', symbol: '¥', decimals: 0, label: '日元' },
};

/** 缺值时的统一占位符 */
export const PLACEHOLDER = '—';

/**
 * 安全地把任意值转成数字；非法值返回 null。
 * 全站所有数值入口都过一遍这个函数，避免 undefined / '' / 'N/A' 变成 NaN 渲染到页面上。
 * @param {unknown} value
 * @returns {number|null}
 */
export function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

/**
 * 数字加千分位（不含正负号，符号由调用方决定）。
 * @param {number} value 传入时请先取绝对值
 * @param {number} decimals
 * @returns {string}
 */
function withThousands(value, decimals) {
  const fixed = Math.abs(value).toFixed(decimals);
  const [intPart, decimalPart] = fixed.split('.');
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return decimalPart ? `${grouped}.${decimalPart}` : grouped;
}

/**
 * 货币格式化。
 * @param {unknown} value 金额
 * @param {string} [currency] 'CNY' | 'USD' | 'JPY'
 * @param {{decimals?: number}} [options] 可覆盖默认小数位
 * @returns {string} 例如 ¥5,499 / $549.00 / ¥12800
 */
export function formatMoney(value, currency = 'CNY', options = {}) {
  const num = toNumber(value);
  if (num === null) return PLACEHOLDER;
  const meta = CURRENCY_META[currency] || CURRENCY_META.CNY;
  const decimals = Number.isFinite(options.decimals) ? Number(options.decimals) : meta.decimals;
  return `${num < 0 ? '-' : ''}${meta.symbol}${withThousands(num, decimals)}`;
}

/**
 * 美元金额（全品类配件板块专用）。
 *
 * 为什么单独开一个单币种函数而不是每个调用处都写 formatMoney(x, 'USD')：
 * 那个板块是**单一美元口径**（没有市场切换），散落的 'USD' 字面量一旦漏写一处，
 * 就会出现「¥444.00 配美国零售价」的错币种展示 —— 集中在这里就不可能写错。
 *
 * @param {unknown} value
 * @returns {string} 例如 $444.00 / —
 */
export function formatUsd(value) {
  return formatMoney(value, 'USD');
}

/**
 * 紧凑金额（图表坐标轴用）：过万用 k 表示。
 * @param {unknown} value
 * @param {string} [currency]
 * @returns {string}
 */
export function formatMoneyCompact(value, currency = 'CNY') {
  const num = toNumber(value);
  if (num === null) return PLACEHOLDER;
  const meta = CURRENCY_META[currency] || CURRENCY_META.CNY;
  const abs = Math.abs(num);
  if (abs >= 10000) return `${num < 0 ? '-' : ''}${meta.symbol}${(abs / 1000).toFixed(1)}k`;
  if (abs >= 1000) return `${num < 0 ? '-' : ''}${meta.symbol}${(abs / 1000).toFixed(2)}k`;
  return `${num < 0 ? '-' : ''}${meta.symbol}${abs.toFixed(0)}`;
}

/**
 * 每 GB 单价格式化（金额本身很小，固定 2 位小数）。
 * @param {unknown} value
 * @param {string} [currency]
 * @returns {string}
 */
export function formatPerGb(value, currency = 'CNY') {
  return formatMoney(value, currency, { decimals: 2 });
}

/**
 * 把涨跌小数按**显示精度**四舍五入成百分比数值，并把 -0 归一成 0。
 *
 * 为什么单独抽一个内部函数：格式化与方向判定必须用**同一套**四舍五入，
 * 否则会出现「显示 -0.1%、颜色却是灰色无箭头」的自相矛盾展示
 * （旧代码里 formatPercent 用 toFixed、changeTone 用 Math.round，
 * 在 -0.0005 这类正好落在半格上的值上两边结论不同）。
 *
 * @param {unknown} value 涨跌小数
 * @param {number} digits 百分比小数位
 * @returns {number|null} 四舍五入后的百分比数值（0 表示持平），非法值返回 null
 */
function roundPercent(value, digits) {
  const num = toNumber(value);
  if (num === null) return null;
  const percent = num * 100;
  const rounded = Number(percent.toFixed(digits));
  // 归一化负零：String(-0) 在某些路径上会渲染成 "-0.0"，看起来像「跌了一点点」
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * 涨跌幅格式化：输入是小数（0.031 表示 +3.1%）。
 * 四舍五入结果为 0 时输出 `0.0%`（不带正负号），绝不输出 `-0.0%`。
 * @param {unknown} value
 * @param {number} [digits]
 * @returns {string} 例如 +3.1% / -0.4% / 0.0%
 */
export function formatPercent(value, digits = 1) {
  const safeDigits = Number.isFinite(digits) ? Math.max(0, Math.min(3, digits)) : 1;
  const rounded = roundPercent(value, safeDigits);
  if (rounded === null) return PLACEHOLDER;
  const sign = rounded > 0 ? '+' : rounded < 0 ? '-' : '';
  return `${sign}${Math.abs(rounded).toFixed(safeDigits)}%`;
}

/**
 * 是否「按显示精度看就是持平」。
 *
 * 判定口径必须与 formatPercent 完全一致：页面上写 0.0% 的行不能配箭头、不能染色。
 * 这也是修「涨跌列全是 0」的展示层收尾 —— 数据里 0.0003 这种微小变化本来就该显示成 0.0%。
 *
 * @param {unknown} value
 * @param {number} [digits]
 * @returns {boolean} 缺值同样视为持平（由调用方决定显示占位符）
 */
export function isFlatChange(value, digits = 1) {
  const safeDigits = Number.isFinite(digits) ? Math.max(0, Math.min(3, digits)) : 1;
  const rounded = roundPercent(value, safeDigits);
  return rounded === null || rounded === 0;
}

/**
 * 涨跌方向：'up' 上涨 / 'down' 下跌 / 'flat' 持平或缺失。
 * @param {unknown} value
 * @param {number} [digits] 与 formatPercent 对齐的显示精度
 * @returns {'up'|'down'|'flat'}
 */
export function changeTone(value, digits = 1) {
  const safeDigits = Number.isFinite(digits) ? Math.max(0, Math.min(3, digits)) : 1;
  const rounded = roundPercent(value, safeDigits);
  if (rounded === null || rounded === 0) return 'flat';
  return rounded > 0 ? 'up' : 'down';
}

/**
 * 涨跌方向 → Tailwind 类名。
 * 涨红跌绿：国内行情软件的习惯，和欧美「红跌绿涨」相反，这里统一用国内口径。
 * @param {unknown} value
 * @returns {string}
 */
export function changeClass(value) {
  const tone = changeTone(value);
  if (tone === 'up') return 'text-up';
  if (tone === 'down') return 'text-down';
  return 'text-slate-400';
}

/** 涨跌方向 → 十六进制颜色（ECharts 用） */
export const CHANGE_COLORS = { up: '#f43f5e', down: '#22c55e', flat: '#94a3b8' };

/**
 * @param {unknown} value
 * @returns {string}
 */
export function changeColor(value) {
  return CHANGE_COLORS[changeTone(value)];
}

/** 涨跌箭头 */
export function changeArrow(value) {
  const tone = changeTone(value);
  if (tone === 'up') return '▲';
  if (tone === 'down') return '▼';
  return '—';
}

/** 北京时间固定偏移（毫秒）。数据是 UTC ISO 串，国内看板统一按 UTC+8 展示 */
const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;

/**
 * 把任意时间值解析成 Date；失败返回 null。
 * @param {unknown} value ISO 串 / 毫秒数 / Date
 * @returns {Date|null}
 */
export function toDate(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'number' && Number.isFinite(value)) {
    const fromNumber = new Date(value);
    return Number.isNaN(fromNumber.getTime()) ? null : fromNumber;
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

/**
 * 统一按 UTC+8 输出 'YYYY-MM-DD HH:mm'。
 * 不依赖运行环境的本地时区：CI 机器是 UTC，用户浏览器在东八区，两边必须得到同一串。
 * @param {unknown} value
 * @returns {string}
 */
export function formatDateTime(value) {
  const date = toDate(value);
  if (!date) return PLACEHOLDER;
  const shifted = new Date(date.getTime() + SHANGHAI_OFFSET_MS);
  const pad = (num) => String(num).padStart(2, '0');
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())} ${pad(
    shifted.getUTCHours()
  )}:${pad(shifted.getUTCMinutes())}`;
}

/**
 * 按 UTC+8 输出 'MM-DD'（图表横轴用，省空间）。
 * @param {unknown} value
 * @returns {string}
 */
export function formatMonthDay(value) {
  const date = toDate(value);
  if (!date) return PLACEHOLDER;
  const shifted = new Date(date.getTime() + SHANGHAI_OFFSET_MS);
  const pad = (num) => String(num).padStart(2, '0');
  return `${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
}

/**
 * 相对时间描述（「3 小时前」）。
 * @param {unknown} value
 * @param {number} [now] 当前时间戳（便于测试注入）
 * @returns {string}
 */
export function formatRelativeTime(value, now = Date.now()) {
  const date = toDate(value);
  if (!date) return PLACEHOLDER;
  const diff = now - date.getTime();
  if (!Number.isFinite(diff)) return PLACEHOLDER;
  if (diff < 0) return '刚刚';
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diff < minute) return '刚刚';
  if (diff < hour) return `${Math.floor(diff / minute)} 分钟前`;
  if (diff < day) return `${Math.floor(diff / hour)} 小时前`;
  if (diff < 30 * day) return `${Math.floor(diff / day)} 天前`;
  return formatDateTime(value).slice(0, 10);
}

/**
 * 显存容量展示：'16 GB'。
 * @param {unknown} gb
 * @returns {string}
 */
export function formatMemorySize(gb) {
  const num = toNumber(gb);
  if (num === null) return PLACEHOLDER;
  return `${Math.round(num)} GB`;
}

/**
 * 带宽展示：'672 GB/s'。
 * @param {unknown} gbs
 * @returns {string}
 */
export function formatBandwidth(gbs) {
  const num = toNumber(gbs);
  if (num === null) return PLACEHOLDER;
  return `${Math.round(num)} GB/s`;
}

/**
 * 整数计数展示（在售条数等）。
 * @param {unknown} value
 * @returns {string}
 */
export function formatCount(value) {
  const num = toNumber(value);
  if (num === null) return PLACEHOLDER;
  return String(Math.round(num));
}

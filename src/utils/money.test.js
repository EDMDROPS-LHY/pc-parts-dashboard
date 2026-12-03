import { describe, expect, it } from 'vitest';
import {
  CHANGE_COLORS,
  CURRENCY_META,
  changeArrow,
  changeClass,
  changeColor,
  changeTone,
  formatBandwidth,
  formatCount,
  formatDateTime,
  formatMemorySize,
  formatMoney,
  formatMoneyCompact,
  formatMonthDay,
  formatPerGb,
  formatPercent,
  formatRelativeTime,
  formatUsd,
  toNumber,
} from './money.js';

/**
 * 格式化层单元测试。
 * 重点覆盖「三货币的小数位与符号」和「涨红跌绿」映射 ——
 * 这两处一旦错，价格页会直接给出误导性的数字/颜色，比排版问题严重得多。
 */

describe('toNumber 兜底', () => {
  it('数字与数字字符串正常转换', () => {
    expect(toNumber(12)).toBe(12);
    expect(toNumber('12.5')).toBe(12.5);
    expect(toNumber(0)).toBe(0);
  });

  it('null / undefined / 空串 / 非数字统一返回 null', () => {
    expect(toNumber(null)).toBeNull();
    expect(toNumber(undefined)).toBeNull();
    expect(toNumber('')).toBeNull();
    expect(toNumber('N/A')).toBeNull();
    expect(toNumber(Number.NaN)).toBeNull();
    expect(toNumber(Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe('三货币格式化（符号 + 小数位）', () => {
  it('CNY 用 ¥ 且不带小数、带千分位', () => {
    expect(formatMoney(5499, 'CNY')).toBe('¥5,499');
    expect(formatMoney(89, 'CNY')).toBe('¥89');
    expect(formatMoney(1234567, 'CNY')).toBe('¥1,234,567');
  });

  it('USD 用 $ 且固定两位小数', () => {
    expect(formatMoney(549, 'USD')).toBe('$549.00');
    expect(formatMoney(45.756, 'USD')).toBe('$45.76');
    expect(formatMoney(1299.5, 'USD')).toBe('$1,299.50');
  });

  it('JPY 用 ¥ 且不带小数', () => {
    expect(formatMoney(12800, 'JPY')).toBe('¥12,800');
    expect(formatMoney(98000.4, 'JPY')).toBe('¥98,000');
  });

  it('负数把符号放在货币符号前，金额本身不加负号', () => {
    expect(formatMoney(-12, 'USD')).toBe('-$12.00');
    expect(formatMoney(-1200, 'CNY')).toBe('-¥1,200');
  });

  it('缺值统一显示占位符「—」，绝不出现 NaN / undefined', () => {
    expect(formatMoney(null)).toBe('—');
    expect(formatMoney(undefined, 'USD')).toBe('—');
    expect(formatMoney('abc', 'JPY')).toBe('—');
  });

  it('可显式覆盖小数位（每 GB 单价用两位）', () => {
    expect(formatMoney(34.5, 'CNY', { decimals: 2 })).toBe('¥34.50');
    expect(formatPerGb(45.756, 'USD')).toBe('$45.76');
    expect(formatPerGb(34.5, 'CNY')).toBe('¥34.50');
  });

  it('未知货币回退 CNY 口径而不是抛错', () => {
    expect(formatMoney(100, 'GBP')).toBe('¥100');
    expect(CURRENCY_META.USD.decimals).toBe(2);
  });

  it('紧凑金额：过千带 k，过万保留一位', () => {
    expect(formatMoneyCompact(549, 'USD')).toBe('$549');
    expect(formatMoneyCompact(5499, 'CNY')).toBe('¥5.50k');
    expect(formatMoneyCompact(12500, 'CNY')).toBe('¥12.5k');
    expect(formatMoneyCompact(null, 'CNY')).toBe('—');
  });
});

describe('涨跌幅与涨红跌绿', () => {
  it('小数转百分比并带正负号', () => {
    expect(formatPercent(0.031)).toBe('+3.1%');
    expect(formatPercent(-0.004)).toBe('-0.4%');
    expect(formatPercent(0)).toBe('0.0%');
    expect(formatPercent(0.1234, 2)).toBe('+12.34%');
    expect(formatPercent(null)).toBe('—');
  });

  it('方向判定：上涨 up / 下跌 down / 持平或缺失 flat', () => {
    expect(changeTone(0.01)).toBe('up');
    expect(changeTone(-0.01)).toBe('down');
    expect(changeTone(0)).toBe('flat');
    expect(changeTone(null)).toBe('flat');
    expect(changeTone('nope')).toBe('flat');
  });

  it('涨用红色、跌用绿色（国内习惯，与欧美相反）', () => {
    expect(changeClass(0.02)).toBe('text-up');
    expect(changeClass(-0.02)).toBe('text-down');
    expect(changeClass(0)).toBe('text-slate-400');
    expect(changeColor(0.02)).toBe(CHANGE_COLORS.up);
    expect(changeColor(-0.02)).toBe(CHANGE_COLORS.down);
    // 颜色值本身也校验，防止有人把 up/down 的色值写反
    expect(CHANGE_COLORS.up).toBe('#f43f5e');
    expect(CHANGE_COLORS.down).toBe('#22c55e');
  });

  it('箭头与方向一致', () => {
    expect(changeArrow(0.02)).toBe('▲');
    expect(changeArrow(-0.02)).toBe('▼');
    expect(changeArrow(0)).toBe('—');
    expect(changeArrow(null)).toBe('—');
  });
});

describe('时间格式化（固定 UTC+8，不受运行环境时区影响）', () => {
  it('ISO UTC 串转北京时间', () => {
    expect(formatDateTime('2024-12-01T08:00:00.000Z')).toBe('2024-12-01 16:00');
    // 跨日：UTC 20:30 = 北京次日 04:30
    expect(formatDateTime('2024-12-01T20:30:00.000Z')).toBe('2024-12-02 04:30');
  });

  it('毫秒数与 Date 也接受', () => {
    const ms = Date.parse('2024-12-01T00:00:00.000Z');
    expect(formatDateTime(ms)).toBe('2024-12-01 08:00');
    expect(formatDateTime(new Date(ms))).toBe('2024-12-01 08:00');
  });

  it('非法时间返回占位符', () => {
    expect(formatDateTime('not-a-date')).toBe('—');
    expect(formatDateTime(null)).toBe('—');
    expect(formatDateTime('')).toBe('—');
  });

  it('MM-DD 用于图表横轴', () => {
    expect(formatMonthDay('2024-12-01')).toBe('12-01');
    expect(formatMonthDay('2024-12-01T20:00:00Z')).toBe('12-02');
    expect(formatMonthDay('bad')).toBe('—');
  });

  it('相对时间分档：分钟 / 小时 / 天', () => {
    const now = Date.parse('2024-12-01T12:00:00.000Z');
    expect(formatRelativeTime(now - 20 * 1000, now)).toBe('刚刚');
    expect(formatRelativeTime(now - 5 * 60 * 1000, now)).toBe('5 分钟前');
    expect(formatRelativeTime(now - 90 * 60 * 1000, now)).toBe('1 小时前');
    expect(formatRelativeTime(now - 3 * 24 * 3600 * 1000, now)).toBe('3 天前');
    // 未来时间（时钟漂移）降级为「刚刚」，不显示负号
    expect(formatRelativeTime(now + 60 * 1000, now)).toBe('刚刚');
    expect(formatRelativeTime(null, now)).toBe('—');
  });
});

describe('美元单币种格式化（全品类配件板块专用）', () => {
  it('固定 2 位小数与 $ 符号', () => {
    expect(formatUsd(444)).toBe('$444.00');
    expect(formatUsd(1499.5)).toBe('$1,499.50');
  });

  it('缺值 / 非法值返回占位符（页面不能出现 $NaN）', () => {
    expect(formatUsd(null)).toBe('—');
    expect(formatUsd(undefined)).toBe('—');
    expect(formatUsd('N/A')).toBe('—');
  });
});

describe('规格格式化', () => {
  it('显存 / 带宽 / 计数', () => {
    expect(formatMemorySize(16)).toBe('16 GB');
    expect(formatMemorySize(null)).toBe('—');
    expect(formatBandwidth(672)).toBe('672 GB/s');
    expect(formatBandwidth(undefined)).toBe('—');
    expect(formatCount(42.4)).toBe('42');
    expect(formatCount(null)).toBe('—');
  });
});

/**
 * 快照结构校验（前端与抓取脚本共用）。
 *
 * 为什么需要它：nginx 的 SPA 回退会把「文件不存在」变成「返回 index.html 且 200」，
 * 前端拿到一坨 HTML 时如果直接当数据用，页面会以各种奇怪的方式空掉。
 * 这里只做「够不够画页面」的最低限校验，不做字段级 schema 校验 ——
 * 字段缺失由 normalize 层兜底，宁可少几个数字也不要整页白屏。
 */

/**
 * 是否是可用快照：items 是非空数组，且至少一项带 quotes 数组。
 * @param {unknown} doc
 * @returns {boolean}
 */
export function isValidSnapshot(doc) {
  if (!doc || typeof doc !== 'object') return false;
  if (!Array.isArray(doc.items) || doc.items.length === 0) return false;
  // 至少有一项带 quotes 字段，避免把「只有栏目没有内容」的空壳当真数据
  return doc.items.some((item) => item && typeof item === 'object' && Array.isArray(item.quotes));
}

/**
 * 快照里有多少条可用报价（脚本用它决定「这次抓取算成功还是失败」）。
 * @param {unknown} doc
 * @returns {number}
 */
export function countUsableQuotes(doc) {
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.items)) return 0;
  return doc.items.reduce((total, item) => {
    const quotes = Array.isArray(item?.quotes) ? item.quotes : [];
    return total + quotes.filter((quote) => quote?.status === 'ok' && Number.isFinite(Number(quote?.median))).length;
  }, 0);
}

export default isValidSnapshot;

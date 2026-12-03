/**
 * 型号 id 清单（可维护）。
 *
 * 为什么单独放一个文件：VRAMGlass 的 id 是人工可读的 slug，接口一旦有增删，
 * 只需要改这里，抓取脚本与示例数据生成脚本都会跟着变。
 * 脚本对 404 的 id 会跳过并记录，所以这里多留几个候选 id 是安全的。
 *
 * hints 里的字段是「接口没返回时的兜底值」：名字、显存、位宽带宽都用它补齐，
 * 保证即使某个 id 在 /v1/prices 里字段缺失，页面也不会出现空列。
 */

/** 显卡 id（NVIDIA / AMD / Intel） */
export const GPU_IDS = [
  'rtx-5090',
  'rtx-5090-d-v1',
  'rtx-5080',
  'rtx-5070-ti',
  'rtx-5070',
  'rtx-5060-ti-16gb',
  'rtx-5060-ti-8gb',
  'rtx-5060',
  'rtx-4090',
  'rtx-4080',
  'rtx-4070-ti-super',
  'rtx-4070',
  'rtx-4060-ti-16gb',
  'rtx-4060',
  'rtx-3090',
  'rtx-3080-10gb',
  'rtx-3060-12gb',
  'rx-9070-xt',
  'rx-9060-xt-16gb',
  'rx-7900-xtx',
  'rx-7900-xt',
  'rx-7800-xt',
  'arc-pro-b60',
  'arc-pro-b70',
];

/** 内存条 id（桌面 DDR4/DDR5 + 服务器 ECC） */
export const MEMORY_IDS = [
  'ddr5-6000-16gb',
  'ddr5-6000-32gb',
  'ddr5-5600-32gb-server',
  'ddr5-5600-64gb-server',
  'ddr4-3200-16gb',
  'ddr4-3200-32gb',
  'ddr4-2666-16gb-server',
  'ddr4-2666-32gb-server',
];

/** 全部 id（顺序即抓取顺序） */
export const ALL_IDS = [...GPU_IDS, ...MEMORY_IDS];

/**
 * 每个 id 的兜底元信息。
 * - name：接口 name 缺失时用于展示
 * - brand：品牌筛选依赖它（接口不提供 brand 字段）
 * - memoryGb / memoryType / bandwidthGbs：显卡显存参数
 * - speedMhz / formFactor：内存条的频率与形态（桌面 or 服务器）
 */
export const ID_HINTS = {
  'rtx-5090': { name: 'GeForce RTX 5090', brand: 'NVIDIA', memoryGb: 32, memoryType: 'GDDR7', bandwidthGbs: 1792 },
  'rtx-5090-d-v1': { name: 'GeForce RTX 5090 D v1', brand: 'NVIDIA', memoryGb: 32, memoryType: 'GDDR7', bandwidthGbs: 1792 },
  'rtx-5080': { name: 'GeForce RTX 5080', brand: 'NVIDIA', memoryGb: 16, memoryType: 'GDDR7', bandwidthGbs: 960 },
  'rtx-5070-ti': { name: 'GeForce RTX 5070 Ti', brand: 'NVIDIA', memoryGb: 16, memoryType: 'GDDR7', bandwidthGbs: 896 },
  'rtx-5070': { name: 'GeForce RTX 5070', brand: 'NVIDIA', memoryGb: 12, memoryType: 'GDDR7', bandwidthGbs: 672 },
  'rtx-5060-ti-16gb': { name: 'GeForce RTX 5060 Ti 16GB', brand: 'NVIDIA', memoryGb: 16, memoryType: 'GDDR7', bandwidthGbs: 448 },
  'rtx-5060-ti-8gb': { name: 'GeForce RTX 5060 Ti 8GB', brand: 'NVIDIA', memoryGb: 8, memoryType: 'GDDR7', bandwidthGbs: 448 },
  'rtx-5060': { name: 'GeForce RTX 5060', brand: 'NVIDIA', memoryGb: 8, memoryType: 'GDDR7', bandwidthGbs: 448 },
  'rtx-4090': { name: 'GeForce RTX 4090', brand: 'NVIDIA', memoryGb: 24, memoryType: 'GDDR6X', bandwidthGbs: 1008 },
  'rtx-4080': { name: 'GeForce RTX 4080', brand: 'NVIDIA', memoryGb: 16, memoryType: 'GDDR6X', bandwidthGbs: 717 },
  'rtx-4070-ti-super': { name: 'GeForce RTX 4070 Ti SUPER', brand: 'NVIDIA', memoryGb: 16, memoryType: 'GDDR6X', bandwidthGbs: 672 },
  'rtx-4070': { name: 'GeForce RTX 4070', brand: 'NVIDIA', memoryGb: 12, memoryType: 'GDDR6X', bandwidthGbs: 504 },
  'rtx-4060-ti-16gb': { name: 'GeForce RTX 4060 Ti 16GB', brand: 'NVIDIA', memoryGb: 16, memoryType: 'GDDR6', bandwidthGbs: 288 },
  'rtx-4060': { name: 'GeForce RTX 4060', brand: 'NVIDIA', memoryGb: 8, memoryType: 'GDDR6', bandwidthGbs: 272 },
  'rtx-3090': { name: 'GeForce RTX 3090', brand: 'NVIDIA', memoryGb: 24, memoryType: 'GDDR6X', bandwidthGbs: 936 },
  'rtx-3080-10gb': { name: 'GeForce RTX 3080 10GB', brand: 'NVIDIA', memoryGb: 10, memoryType: 'GDDR6X', bandwidthGbs: 760 },
  'rtx-3060-12gb': { name: 'GeForce RTX 3060 12GB', brand: 'NVIDIA', memoryGb: 12, memoryType: 'GDDR6', bandwidthGbs: 360 },
  'rx-9070-xt': { name: 'Radeon RX 9070 XT', brand: 'AMD', memoryGb: 16, memoryType: 'GDDR6', bandwidthGbs: 645 },
  // 注意：VRAMGlass 只跟踪 RX 9070 XT，非 XT 的 rx-9070 不存在（/v1/hardware?q=9070 仅返回 XT），
  // 写进来会让整批 10 个 id 一起 404，再靠二分拆批补回来 —— 白烧 5 次额度。
  'rx-9060-xt-16gb': { name: 'Radeon RX 9060 XT 16GB', brand: 'AMD', memoryGb: 16, memoryType: 'GDDR6', bandwidthGbs: 322 },
  'rx-7900-xtx': { name: 'Radeon RX 7900 XTX', brand: 'AMD', memoryGb: 24, memoryType: 'GDDR6', bandwidthGbs: 960 },
  'rx-7900-xt': { name: 'Radeon RX 7900 XT', brand: 'AMD', memoryGb: 20, memoryType: 'GDDR6', bandwidthGbs: 800 },
  'rx-7800-xt': { name: 'Radeon RX 7800 XT', brand: 'AMD', memoryGb: 16, memoryType: 'GDDR6', bandwidthGbs: 624 },
  'arc-pro-b60': { name: 'Arc Pro B60', brand: 'Intel', memoryGb: 24, memoryType: 'GDDR6', bandwidthGbs: 456 },
  'arc-pro-b70': { name: 'Arc Pro B70', brand: 'Intel', memoryGb: 24, memoryType: 'GDDR6', bandwidthGbs: 456 },

  'ddr5-6000-16gb': { name: 'DDR5 6000 16GB 套条', brand: '内存', memoryGb: 16, memoryType: 'DDR5', speedMhz: 6000, formFactor: 'desktop' },
  'ddr5-6000-32gb': { name: 'DDR5 6000 32GB 套条', brand: '内存', memoryGb: 32, memoryType: 'DDR5', speedMhz: 6000, formFactor: 'desktop' },
  'ddr5-5600-32gb-server': { name: 'DDR5 5600 32GB 服务器 RDIMM', brand: '内存', memoryGb: 32, memoryType: 'DDR5', speedMhz: 5600, formFactor: 'server' },
  'ddr5-5600-64gb-server': { name: 'DDR5 5600 64GB 服务器 RDIMM', brand: '内存', memoryGb: 64, memoryType: 'DDR5', speedMhz: 5600, formFactor: 'server' },
  'ddr4-3200-16gb': { name: 'DDR4 3200 16GB 套条', brand: '内存', memoryGb: 16, memoryType: 'DDR4', speedMhz: 3200, formFactor: 'desktop' },
  'ddr4-3200-32gb': { name: 'DDR4 3200 32GB 套条', brand: '内存', memoryGb: 32, memoryType: 'DDR4', speedMhz: 3200, formFactor: 'desktop' },
  'ddr4-2666-16gb-server': { name: 'DDR4 2666 16GB 服务器 RDIMM', brand: '内存', memoryGb: 16, memoryType: 'DDR4', speedMhz: 2666, formFactor: 'server' },
  'ddr4-2666-32gb-server': { name: 'DDR4 2666 32GB 服务器 RDIMM', brand: '内存', memoryGb: 32, memoryType: 'DDR4', speedMhz: 2666, formFactor: 'server' },
};

/** 三个市场的元信息，抓取时用于拼 market 参数 */
export const MARKET_IDS = ['xianyu', 'ebay', 'amazon_jp'];

/** 单次 /v1/prices 批量查询的 id 上限（接口硬限制） */
export const BATCH_SIZE = 10;

/**
 * 把 id 列表按批切分（接口一次最多 10 个 id）。
 * @param {string[]} ids
 * @param {number} [size]
 * @returns {string[][]}
 */
export function chunkIds(ids, size = BATCH_SIZE) {
  const list = Array.isArray(ids) ? ids.filter((id) => typeof id === 'string' && id) : [];
  const step = Number.isFinite(size) && size > 0 ? Math.floor(size) : BATCH_SIZE;
  const batches = [];
  for (let index = 0; index < list.length; index += step) {
    batches.push(list.slice(index, index + step));
  }
  return batches;
}

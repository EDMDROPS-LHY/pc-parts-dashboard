/**
 * 全品类配件分类清单 + 规格字段映射（**唯一维护点**）。
 *
 * 为什么单独抽一个文件：
 * 1. 抓取脚本（scripts/fetch-components.mjs）、示例数据生成器（scripts/make-sample-components.mjs）、
 *    前端表头（通过 components.json 里的 specLabels）三处都依赖同一份定义，
 *    分散写会立刻出现「脚本抓了 A 字段、页面表头写着 B」的错位；
 * 2. PCPartPicker 的 specs 键名每个分类都不一样（CPU 是 "Core Count"，主板是 "Chipset"），
 *    而且键名本身并不稳定 —— 这里给每个中文表头配一组候选英文键（按顺序取第一个命中），
 *    以后上游改键名只改这一行，不会让脚本报错、也不会让表格整列消失。
 *
 * 字段说明：
 * - key      接口的 category 取值（必填，写错接口直接 400）
 * - name     页面上的中文名（Tab 文案）
 * - group    'core' 核心配件 / 'peripheral' 外设（Tab 分组用）
 * - sortHint 前端进入该分类时的默认排序：'popular' | 'price-asc' | 'price-desc' | 'rating'
 * - specFields 有序数组：{ label: 中文表头, keys: [英文键候选…] }
 *   取不到任何一个候选键就**跳过该列**（绝不抛错，也不写 'undefined' 到页面）
 */

/** 分组 → 中文标题（Tab 上的分组小标题） */
export const GROUP_LABELS = {
  core: '核心配件',
  peripheral: '外设',
};

/** 分组顺序（渲染 Tab 时按这个顺序，不依赖分类数组顺序） */
export const GROUP_ORDER = ['core', 'peripheral'];

/** 全部分类（顺序即 Tab 顺序：先核心配件，后外设） */
export const COMPONENT_CATEGORIES = [
  {
    key: 'cpu',
    name: 'CPU',
    group: 'core',
    sortHint: 'popular',
    specFields: [
      { label: '核心数', keys: ['Core Count', 'Cores', 'Core Count Total'] },
      {
        label: '基础频率',
        keys: ['Performance Core Clock', 'Base Clock', 'Clock Speed', 'Performance Core Base Clock'],
      },
      {
        label: '加速频率',
        keys: ['Performance Core Boost Clock', 'Boost Clock', 'Turbo Clock', 'Performance Core Max Boost Clock'],
      },
      { label: 'TDP', keys: ['TDP', 'Thermal Design Power', 'Max TDP'] },
    ],
  },
  {
    key: 'motherboard',
    name: '主板',
    group: 'core',
    sortHint: 'popular',
    specFields: [
      { label: '插槽', keys: ['Socket / CPU', 'Socket', 'CPU Socket', 'Socket Type'] },
      { label: '板型', keys: ['Form Factor', 'Form Factor Type', 'Motherboard Form Factor'] },
      { label: '最大内存', keys: ['Memory Max', 'Max Memory', 'Memory'] },
      { label: '内存插槽', keys: ['Memory Slots', 'Memory Slot Count', 'Slots'] },
    ],
  },
  {
    key: 'internal-hard-drive',
    name: '固态 / 硬盘',
    group: 'core',
    sortHint: 'popular',
    specFields: [
      { label: '容量', keys: ['Capacity', 'Storage Capacity'] },
      { label: '类型', keys: ['Type', 'Drive Type'] },
      { label: '接口', keys: ['Interface', 'Interface Type'] },
      { label: '规格', keys: ['Form Factor', 'Drive Form Factor', 'Sequential Read'] },
    ],
  },
  {
    key: 'power-supply',
    name: '电源',
    group: 'core',
    sortHint: 'popular',
    specFields: [
      { label: '瓦数', keys: ['Wattage', 'Power Output', 'Watts'] },
      { label: '效率认证', keys: ['Efficiency Rating', 'Efficiency'] },
      { label: '模组化', keys: ['Modular', 'Modular Type'] },
      { label: '类型', keys: ['Type', 'PSU Form Factor', 'Form Factor'] },
    ],
  },
  {
    key: 'case',
    name: '机箱',
    group: 'core',
    sortHint: 'popular',
    specFields: [
      { label: '类型', keys: ['Type', 'Case Type'] },
      { label: '侧透', keys: ['Side Panel', 'Side Panel Type', 'Window'] },
      { label: '体积', keys: ['External Volume', 'Volume', 'Case Volume'] },
      { label: '3.5 寸位', keys: ['Internal 3.5" Bays', 'Internal 35 Bays', '3.5 Bays'] },
    ],
  },
  {
    key: 'cpu-cooler',
    name: '散热',
    group: 'core',
    sortHint: 'popular',
    specFields: [
      { label: '风扇转速', keys: ['Fan RPM', 'Fan Speed', 'RPM'] },
      { label: '噪音', keys: ['Noise Level', 'Noise', 'Sound Level'] },
      { label: '冷排尺寸', keys: ['Radiator Size', 'Radiator'] },
      { label: '颜色', keys: ['Color'] },
    ],
  },
  {
    key: 'monitor',
    name: '显示器',
    // 显示器是外接设备，不属于主机内的核心配件；放进「外设」组，
    // 与键盘 / 鼠标 / 耳机同组（Tab 分组界面上更符合直觉）
    group: 'peripheral',
    sortHint: 'popular',
    specFields: [
      { label: '尺寸', keys: ['Screen Size', 'Size', 'Display Size'] },
      { label: '分辨率', keys: ['Resolution', 'Native Resolution'] },
      { label: '刷新率', keys: ['Refresh Rate', 'Max Refresh Rate', 'Response Time'] },
      { label: '面板', keys: ['Panel Type', 'Panel', 'Display Type'] },
    ],
  },
  {
    key: 'keyboard',
    name: '键盘',
    group: 'peripheral',
    sortHint: 'popular',
    specFields: [
      { label: '类型', keys: ['Style', 'Type', 'Keyboard Type'] },
      { label: '连接方式', keys: ['Connection Type', 'Connection', 'Connectivity'] },
      { label: '轴体', keys: ['Switch Type', 'Key Switch', 'Switch'] },
      { label: '背光', keys: ['Backlit', 'Backlight', 'Backlighting'] },
    ],
  },
  {
    key: 'mouse',
    name: '鼠标',
    group: 'peripheral',
    sortHint: 'popular',
    specFields: [
      { label: '连接方式', keys: ['Connection Type', 'Connection', 'Connectivity'] },
      { label: '追踪方式', keys: ['Tracking Method', 'Sensor', 'Sensor Type'] },
      { label: 'DPI', keys: ['Maximum DPI', 'Max DPI', 'DPI'] },
      { label: '手型', keys: ['Hand Orientation', 'Orientation'] },
    ],
  },
  {
    key: 'headphones',
    name: '耳机',
    group: 'peripheral',
    sortHint: 'popular',
    specFields: [
      { label: '类型', keys: ['Type', 'Headphone Type', 'Form Factor'] },
      { label: '封闭结构', keys: ['Enclosure Type', 'Enclosure', 'Closed Back'] },
      { label: '麦克风', keys: ['Microphone', 'Microphone Type', 'Mic'] },
      { label: '频响', keys: ['Frequency Response', 'Frequency Response Range'] },
    ],
  },
];

/** 全部合法分类 key（顺序与 Tab 一致） */
export const CATEGORY_KEYS = COMPONENT_CATEGORIES.map((category) => category.key);

// 其他分类仍抓第 1 页；重点分类多抓一页，给重试和手动运行保留额度。
const EXPANDED_SEARCH_CATEGORIES = new Set(['cpu', 'motherboard', 'internal-hard-drive']);

export function getCategoryPageLimit(key) {
  return EXPANDED_SEARCH_CATEGORIES.has(key) ? 2 : 1;
}

/**
 * 按 key 取分类配置。
 * @param {string} key
 * @returns {object|null}
 */
export function getCategory(key) {
  const target = typeof key === 'string' ? key.trim() : '';
  if (!target) return null;
  return COMPONENT_CATEGORIES.find((category) => category.key === target) || null;
}

/**
 * 解析 `--only=cpu,case` 的取值。
 *
 * 刻意容错：未知 key 不抛错（否则一个手滑就整轮抓取失败），
 * 而是单独返回给调用方打印告警；完全匹配不到任何分类时返回空数组，
 * 由脚本决定「什么都没得抓 → 退出码 1」。
 *
 * @param {string|undefined|null} value
 * @returns {{categories: object[], unknown: string[]}}
 */
export function selectCategories(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return { categories: COMPONENT_CATEGORIES.slice(), unknown: [] };

  const requested = text
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  const categories = COMPONENT_CATEGORIES.filter((category) => requested.includes(category.key));
  const unknown = requested.filter((key) => !CATEGORY_KEYS.includes(key));
  return { categories, unknown };
}

/**
 * 分类配置自检：key 唯一、必填项齐全、specFields 是 3–4 个带候选键的中文表头。
 * 抓取脚本启动时跑一遍 —— 配置写错就立刻报错，而不是等到线上表格空了一列才发现。
 *
 * @param {object[]} [categories]
 * @returns {string[]} 问题清单（空数组表示通过）
 */
export function validateCategoryConfig(categories = COMPONENT_CATEGORIES) {
  const problems = [];
  const list = Array.isArray(categories) ? categories : [];
  const seen = new Set();

  if (list.length === 0) problems.push('分类清单为空');

  list.forEach((category, index) => {
    const at = `第 ${index + 1} 个分类`;
    if (!category || typeof category !== 'object') {
      problems.push(`${at}不是对象`);
      return;
    }
    if (typeof category.key !== 'string' || !category.key.trim()) problems.push(`${at}缺少 key`);
    else if (seen.has(category.key)) problems.push(`分类 key 重复：${category.key}`);
    else seen.add(category.key);

    if (typeof category.name !== 'string' || !category.name.trim()) problems.push(`${at}缺少中文 name`);
    if (category.group !== 'core' && category.group !== 'peripheral') {
      problems.push(`${at}的 group 必须是 core / peripheral（实际：${category.group}）`);
    }
    if (!['popular', 'price-asc', 'price-desc', 'rating'].includes(category.sortHint)) {
      problems.push(`${at}的 sortHint 非法（实际：${category.sortHint}）`);
    }

    const fields = Array.isArray(category.specFields) ? category.specFields : [];
    if (fields.length < 3 || fields.length > 4) {
      problems.push(`${at}的 specFields 应为 3–4 个（实际 ${fields.length} 个）`);
    }
    fields.forEach((field, fieldIndex) => {
      if (!field || typeof field.label !== 'string' || !field.label.trim()) {
        problems.push(`${at} 第 ${fieldIndex + 1} 个规格缺少中文表头`);
        return;
      }
      const keys = Array.isArray(field.keys) ? field.keys : [];
      if (keys.length === 0 || keys.some((key) => typeof key !== 'string' || !key.trim())) {
        problems.push(`${at} 的规格「${field.label}」缺少候选英文键`);
      }
    });
  });

  return problems;
}

export default COMPONENT_CATEGORIES;

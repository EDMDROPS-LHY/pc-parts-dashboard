#!/usr/bin/env node
/**
 * 全品类配件示例数据生成器（`npm run sample:components`）。
 *
 * 为什么用脚本生成而不是手写 JSON：
 * - 10 个分类 × 12–13 个商品，手写 JSON 里体积最大的部分（url / image / change / specs 键）
 *   全是机械重复，改一次价格要同步改三处数字；
 * - 生成器会把「英文 specs 键 → 中文表头」的映射真实跑一遍，
 *   所以示例数据与抓取脚本走的是同一条代码路径 —— 映射写错在这里就会暴露，
 *   而不是等到没配 key 的用户打开页面才发现表格少了一列。
 *
 * 数据只要求「型号真实、价格量级合理」，**不是真实行情**，快照里带 `_note` 标注，
 * 前端在板块内也会显示示例数据提示。
 *
 * 产出：public/data/sample-components.json（结构与 components.json 完全一致）
 */

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { COMPONENT_CATEGORIES } from './component-categories.js';
import { buildCategoryBlock, buildComponentsDoc } from './lib/components-core.js';

const PROJECT_ROOT = process.cwd();
const SAMPLE_FILE = path.join(PROJECT_ROOT, 'public', 'data', 'sample-components.json');

/**
 * 固定快照时间：让生成结果完全可复现（同一份代码永远产出同一份文件，diff 干净）。
 */
const SAMPLE_GENERATED_AT = '2025-01-10T06:00:00.000Z';

/**
 * 示例商品表。
 * 每行：[id, 型号名, 现价 USD, 上次价格 USD, 评分, 评价数, specs(英文键)]
 * - 价格写 null 表示「当前无报价」（页面显示「—」，且沉到列表末尾）；
 * - 上次价格写 null 表示「首次快照，无基准」（change 也是 null）；
 * - specs 只写该分类真实会返回的键，缺字段是有意的：用来覆盖「缺列不报错」这条路径。
 */
const SAMPLE_TABLE = {
  cpu: [
    ['ryzen-7-9800x3d', 'AMD Ryzen 7 9800X3D', 444, 479, 4.9, 512, { 'Core Count': '8', 'Performance Core Clock': '4.7 GHz', 'Performance Core Boost Clock': '5.2 GHz', TDP: '120 W' }],
    ['ryzen-9-9950x3d', 'AMD Ryzen 9 9950X3D', 699, 729, 4.8, 214, { 'Core Count': '16', 'Performance Core Clock': '4.3 GHz', 'Performance Core Boost Clock': '5.7 GHz', TDP: '170 W' }],
    ['ryzen-5-9600x', 'AMD Ryzen 5 9600X', 279, 249, 4.7, 386, { 'Core Count': '6', 'Performance Core Clock': '3.9 GHz', 'Performance Core Boost Clock': '5.4 GHz', TDP: '65 W' }],
    ['ryzen-7-7800x3d', 'AMD Ryzen 7 7800X3D', 349, 399, 4.8, 1420, { 'Core Count': '8', 'Performance Core Clock': '4.2 GHz', 'Performance Core Boost Clock': '5.0 GHz', TDP: '120 W' }],
    ['ryzen-5-7600', 'AMD Ryzen 5 7600', 189, 199, 4.6, 720, { 'Core Count': '6', 'Performance Core Clock': '3.8 GHz', 'Performance Core Boost Clock': '5.1 GHz', TDP: '65 W' }],
    ['ryzen-9-7950x', 'AMD Ryzen 9 7950X', 499, 515, 4.8, 610, { 'Core Count': '16', 'Performance Core Clock': '4.5 GHz', 'Performance Core Boost Clock': '5.7 GHz', TDP: '170 W' }],
    ['ryzen-5-5500', 'AMD Ryzen 5 5500', 89, 92, 4.5, 240, { 'Core Count': '6', 'Performance Core Clock': '3.6 GHz', 'Performance Core Boost Clock': '4.2 GHz', TDP: '65 W' }],
    ['core-i5-14600k', 'Intel Core i5-14600K', 219, 209, 4.7, 1200, { 'Core Count': '14', 'Performance Core Clock': '3.5 GHz', 'Performance Core Boost Clock': '5.3 GHz', TDP: '125 W' }],
    ['core-i7-14700k', 'Intel Core i7-14700K', 359, 379, 4.7, 980, { 'Core Count': '20', 'Performance Core Clock': '3.4 GHz', 'Performance Core Boost Clock': '5.6 GHz', TDP: '125 W' }],
    ['core-i9-14900k', 'Intel Core i9-14900K', 549, 529, 4.6, 870, { 'Core Count': '24', 'Performance Core Clock': '3.2 GHz', 'Performance Core Boost Clock': '6.0 GHz', TDP: '125 W' }],
    ['core-ultra-7-265k', 'Intel Core Ultra 7 265K', 289, 299, 4.6, 240, { 'Core Count': '20', 'Performance Core Clock': '3.9 GHz', 'Performance Core Boost Clock': '5.5 GHz', TDP: '125 W' }],
    ['core-ultra-9-285k', 'Intel Core Ultra 9 285K', 589, 599, 4.7, 160, { 'Core Count': '24', 'Performance Core Clock': '3.7 GHz', 'Performance Core Boost Clock': '5.7 GHz', TDP: '125 W' }],
    ['core-i5-12400f', 'Intel Core i5-12400F', null, 109, 4.6, 1500, { 'Core Count': '6', 'Performance Core Clock': '2.5 GHz', 'Performance Core Boost Clock': '4.4 GHz', TDP: '65 W' }],
  ],
  motherboard: [
    ['rog-strix-b650e-f', 'ASUS ROG Strix B650E-F Gaming WiFi', 259, 269, 4.6, 420, { Chipset: 'B650E', 'Socket / CPU': 'AM5', 'Form Factor': 'ATX', 'Memory Type': 'DDR5' }],
    ['mag-b650-tomahawk', 'MSI MAG B650 Tomahawk WiFi', 189, 189, 4.7, 860, { Chipset: 'B650', 'Socket / CPU': 'AM5', 'Form Factor': 'ATX', 'Memory Type': 'DDR5' }],
    ['b650-aorus-elite-ax', 'Gigabyte B650 AORUS Elite AX', 179, 185, 4.5, 510, { Chipset: 'B650', 'Socket / CPU': 'AM5', 'Form Factor': 'ATX', 'Memory Type': 'DDR5' }],
    ['b650m-pro-rs', 'ASRock B650M Pro RS', 129, 135, 4.4, 300, { Chipset: 'B650', 'Socket / CPU': 'AM5', 'Form Factor': 'Micro ATX', 'Memory Type': 'DDR5' }],
    ['tuf-x870-plus', 'ASUS TUF Gaming X870-PLUS WiFi', 279, 289, 4.5, 120, { Chipset: 'X870', 'Socket / CPU': 'AM5', 'Form Factor': 'ATX', 'Memory Type': 'DDR5' }],
    ['mpg-x870e-carbon', 'MSI MPG X870E Carbon WiFi', 449, 479, 4.6, 90, { Chipset: 'X870E', 'Socket / CPU': 'AM5', 'Form Factor': 'ATX', 'Memory Type': 'DDR5' }],
    ['rog-strix-z790-e', 'ASUS ROG Strix Z790-E Gaming WiFi', 389, 399, 4.6, 210, { Chipset: 'Z790', 'Socket / CPU': 'LGA 1700', 'Form Factor': 'ATX', 'Memory Type': 'DDR5' }],
    ['pro-z790-a', 'MSI PRO Z790-A WiFi', 189, 199, 4.4, 340, { Chipset: 'Z790', 'Socket / CPU': 'LGA 1700', 'Form Factor': 'ATX', 'Memory Type': 'DDR5' }],
    ['z790-aorus-elite-ax', 'Gigabyte Z790 AORUS Elite AX', 229, 239, 4.5, 260, { Chipset: 'Z790', 'Socket / CPU': 'LGA 1700', 'Form Factor': 'ATX', 'Memory Type': 'DDR5' }],
    ['b760m-pro-rs', 'ASRock B760M Pro RS', 109, 115, 4.3, 190, { Chipset: 'B760', 'Socket / CPU': 'LGA 1700', 'Form Factor': 'Micro ATX', 'Memory Type': 'DDR5' }],
    ['prime-b760m-a', 'ASUS PRIME B760M-A AX', 139, 145, 4.2, 150, { Chipset: 'B760', 'Socket / CPU': 'LGA 1700', 'Form Factor': 'Micro ATX', 'Memory Type': 'DDR5' }],
    ['n7-b650e', 'NZXT N7 B650E', 289, 299, 4.4, 80, { Chipset: 'B650E', 'Socket / CPU': 'AM5', 'Form Factor': 'ATX', 'Memory Type': 'DDR5' }],
    ['tuf-b550-plus', 'ASUS TUF Gaming B550-PLUS', 119, null, 4.5, 700, { Chipset: 'B550', 'Socket / CPU': 'AM4', 'Form Factor': 'ATX', 'Memory Type': 'DDR4' }],
  ],
  'internal-hard-drive': [
    ['990-pro-2tb', 'Samsung 990 Pro 2TB', 169, 179, 4.8, 2100, { Capacity: '2 TB', Type: 'SSD', Interface: 'M.2 NVMe', 'Sequential Read': '7,450 MB/s' }],
    ['990-pro-1tb', 'Samsung 990 Pro 1TB', 99, 109, 4.8, 1500, { Capacity: '1 TB', Type: 'SSD', Interface: 'M.2 NVMe', 'Sequential Read': '7,450 MB/s' }],
    ['sn850x-2tb', 'WD Black SN850X 2TB', 149, 159, 4.8, 1800, { Capacity: '2 TB', Type: 'SSD', Interface: 'M.2 NVMe', 'Sequential Read': '7,300 MB/s' }],
    ['sn850x-4tb', 'WD Black SN850X 4TB', 299, 289, 4.7, 540, { Capacity: '4 TB', Type: 'SSD', Interface: 'M.2 NVMe', 'Sequential Read': '7,300 MB/s' }],
    ['crucial-t705-2tb', 'Crucial T705 2TB', 259, 269, 4.7, 180, { Capacity: '2 TB', Type: 'SSD', Interface: 'M.2 NVMe', 'Sequential Read': '14,500 MB/s' }],
    ['p3-plus-1tb', 'Crucial P3 Plus 1TB', 68, 72, 4.6, 2600, { Capacity: '1 TB', Type: 'SSD', Interface: 'M.2 NVMe', 'Sequential Read': '5,000 MB/s' }],
    ['kingston-nv3-1tb', 'Kingston NV3 1TB', 59, 64, 4.5, 420, { Capacity: '1 TB', Type: 'SSD', Interface: 'M.2 NVMe', 'Sequential Read': '6,000 MB/s' }],
    ['barracuda-4tb', 'Seagate Barracuda 4TB', 79, 84, 4.6, 3100, { Capacity: '4 TB', Type: 'HDD', Interface: 'SATA 6.0 Gb/s', 'Sequential Read': '190 MB/s' }],
    ['ironwolf-8tb', 'Seagate IronWolf 8TB', 179, 189, 4.7, 620, { Capacity: '8 TB', Type: 'HDD', Interface: 'SATA 6.0 Gb/s', 'Sequential Read': '210 MB/s' }],
    ['sa510-1tb', 'WD Blue SA510 1TB', 64, 69, 4.5, 980, { Capacity: '1 TB', Type: 'SSD', Interface: 'SATA 6.0 Gb/s', 'Sequential Read': '560 MB/s' }],
    ['870-evo-1tb', 'Samsung 870 EVO 1TB', 79, 85, 4.7, 1400, { Capacity: '1 TB', Type: 'SSD', Interface: 'SATA 6.0 Gb/s', 'Sequential Read': '560 MB/s' }],
    ['platinum-p41-2tb', 'SK Hynix Platinum P41 2TB', 149, 155, 4.8, 260, { Capacity: '2 TB', Type: 'SSD', Interface: 'M.2 NVMe', 'Sequential Read': '7,000 MB/s' }],
    ['bx500-480gb', 'Crucial BX500 480GB', null, 34, 4.4, 1100, { Capacity: '480 GB', Type: 'SSD', Interface: 'SATA 6.0 Gb/s' }],
  ],
  'power-supply': [
    ['corsair-rm850x', 'Corsair RM850x', 139, 139, 4.8, 2400, { Wattage: '850 W', 'Efficiency Rating': '80+ Gold', Modular: 'Full', 'Form Factor': 'ATX' }],
    ['corsair-rm750e', 'Corsair RM750e', 99, 104, 4.7, 1300, { Wattage: '750 W', 'Efficiency Rating': '80+ Gold', Modular: 'Full', 'Form Factor': 'ATX' }],
    ['seasonic-focus-gx-850', 'Seasonic Focus GX-850', 129, 135, 4.7, 860, { Wattage: '850 W', 'Efficiency Rating': '80+ Gold', Modular: 'Full', 'Form Factor': 'ATX' }],
    ['seasonic-prime-tx-1000', 'Seasonic Prime TX-1000', 249, 259, 4.8, 180, { Wattage: '1000 W', 'Efficiency Rating': '80+ Titanium', Modular: 'Full', 'Form Factor': 'ATX' }],
    ['evga-supernova-850-g6', 'EVGA SuperNOVA 850 G6', 129, 139, 4.6, 420, { Wattage: '850 W', 'Efficiency Rating': '80+ Gold', Modular: 'Full', 'Form Factor': 'ATX' }],
    ['msi-mpg-a850g', 'MSI MPG A850G PCIE5', 129, 134, 4.6, 300, { Wattage: '850 W', 'Efficiency Rating': '80+ Gold', Modular: 'Full', 'Form Factor': 'ATX' }],
    ['nzxt-c850-gold', 'NZXT C850 Gold', 129, 129, 4.5, 220, { Wattage: '850 W', 'Efficiency Rating': '80+ Gold', Modular: 'Full', 'Form Factor': 'ATX' }],
    ['be-quiet-straight-power-12', 'be quiet! Straight Power 12 1000W', 199, 209, 4.7, 140, { Wattage: '1000 W', 'Efficiency Rating': '80+ Platinum', Modular: 'Full', 'Form Factor': 'ATX' }],
    ['toughpower-gf3-1000w', 'Thermaltake Toughpower GF3 1000W', 169, 175, 4.5, 260, { Wattage: '1000 W', 'Efficiency Rating': '80+ Gold', Modular: 'Full', 'Form Factor': 'ATX' }],
    ['super-flower-leadex-iii-850', 'Super Flower Leadex III 850W', 119, 125, 4.7, 320, { Wattage: '850 W', 'Efficiency Rating': '80+ Gold', Modular: 'Full', 'Form Factor': 'ATX' }],
    ['rog-loki-1000', 'ASUS ROG Loki SFX-L 1000W', 219, 229, 4.6, 60, { Wattage: '1000 W', 'Efficiency Rating': '80+ Platinum', Modular: 'Full', 'Form Factor': 'SFX-L' }],
    ['corsair-sf750', 'Corsair SF750', 179, 179, 4.8, 900, { Wattage: '750 W', 'Efficiency Rating': '80+ Platinum', Modular: 'Full', 'Form Factor': 'SFX' }],
    ['seasonic-s12iii-650', 'Seasonic S12III 650W', 59, null, 4.3, 180, { Wattage: '650 W', 'Efficiency Rating': '80+ Bronze', Modular: 'None', 'Form Factor': 'ATX' }],
  ],
  case: [
    ['nzxt-h5-flow', 'NZXT H5 Flow', 94, 99, 4.6, 620, { Type: 'ATX Mid Tower', 'Motherboard Form Factor': 'ATX / Micro ATX / Mini ITX', 'Side Panel': 'Tempered Glass', Volume: '44 L' }],
    ['nzxt-h7-flow', 'NZXT H7 Flow', 129, 129, 4.7, 430, { Type: 'ATX Mid Tower', 'Motherboard Form Factor': 'ATX / Micro ATX / Mini ITX', 'Side Panel': 'Tempered Glass', Volume: '57 L' }],
    ['o11-dynamic-evo', 'Lian Li O11 Dynamic EVO', 149, 159, 4.8, 880, { Type: 'ATX Mid Tower', 'Motherboard Form Factor': 'ATX / Micro ATX / Mini ITX', 'Side Panel': 'Tempered Glass', Volume: '61 L' }],
    ['lancool-216', 'Lian Li Lancool 216', 99, 104, 4.7, 510, { Type: 'ATX Mid Tower', 'Motherboard Form Factor': 'ATX / Micro ATX / Mini ITX', 'Side Panel': 'Tempered Glass', Volume: '52 L' }],
    ['fractal-north', 'Fractal Design North', 149, 149, 4.7, 390, { Type: 'ATX Mid Tower', 'Motherboard Form Factor': 'ATX / Micro ATX / Mini ITX', 'Side Panel': 'Mesh', Volume: '45 L' }],
    ['fractal-pop-air', 'Fractal Design Pop Air', 89, 94, 4.5, 300, { Type: 'ATX Mid Tower', 'Motherboard Form Factor': 'ATX / Micro ATX / Mini ITX', 'Side Panel': 'Tempered Glass', Volume: '46 L' }],
    ['corsair-4000d-airflow', 'Corsair 4000D Airflow', 89, 89, 4.7, 1700, { Type: 'ATX Mid Tower', 'Motherboard Form Factor': 'ATX / Micro ATX / Mini ITX', 'Side Panel': 'Tempered Glass', Volume: '48 L' }],
    ['corsair-5000d-airflow', 'Corsair 5000D Airflow', 139, 145, 4.7, 620, { Type: 'ATX Mid Tower', 'Motherboard Form Factor': 'ATX / Micro ATX / Mini ITX', 'Side Panel': 'Tempered Glass', Volume: '64 L' }],
    ['cooler-master-nr200p', 'Cooler Master NR200P', null, 79, 4.7, 540, { Type: 'Mini ITX Tower', 'Motherboard Form Factor': 'Mini ITX', 'Side Panel': 'Tempered Glass', Volume: '18 L' }],
    ['thermaltake-tower-100', 'Thermaltake Tower 100', 89, 99, 4.4, 180, { Type: 'Mini ITX Tower', 'Motherboard Form Factor': 'Mini ITX', 'Side Panel': 'Tempered Glass', Volume: '21 L' }],
    ['phanteks-eclipse-g360a', 'Phanteks Eclipse G360A', 89, 94, 4.5, 160, { Type: 'ATX Mid Tower', 'Motherboard Form Factor': 'ATX / Micro ATX / Mini ITX', 'Side Panel': 'Tempered Glass', Volume: '50 L' }],
    ['montech-air-903-max', 'Montech AIR 903 MAX', 69, 74, 4.6, 220, { Type: 'ATX Mid Tower', 'Motherboard Form Factor': 'ATX / Micro ATX / Mini ITX', 'Side Panel': 'Tempered Glass', Volume: '48 L' }],
  ],
  'cpu-cooler': [
    ['peerless-assassin-120-se', 'Thermalright Peerless Assassin 120 SE', 35, 38, 4.8, 1900, { Type: 'Dual Tower Air', TDP: '265 W', 'Fan RPM': '1,500 RPM', Height: '155 mm' }],
    ['phantom-spirit-120-se', 'Thermalright Phantom Spirit 120 SE', 37, 39, 4.8, 760, { Type: 'Dual Tower Air', TDP: '280 W', 'Fan RPM': '1,500 RPM', Height: '154 mm' }],
    ['noctua-nh-d15', 'Noctua NH-D15', 109, 109, 4.9, 2100, { Type: 'Dual Tower Air', TDP: '250 W', 'Fan RPM': '1,500 RPM', Height: '165 mm' }],
    ['noctua-nh-u12s-redux', 'Noctua NH-U12S Redux', 49, 54, 4.7, 520, { Type: 'Single Tower Air', TDP: '180 W', 'Fan RPM': '1,700 RPM', Height: '158 mm' }],
    ['deepcool-ak620', 'DeepCool AK620', 64, 69, 4.7, 1400, { Type: 'Dual Tower Air', TDP: '260 W', 'Fan RPM': '1,850 RPM', Height: '160 mm' }],
    ['be-quiet-dark-rock-pro-5', 'be quiet! Dark Rock Pro 5', 99, 99, 4.8, 240, { Type: 'Dual Tower Air', TDP: '270 W', 'Fan RPM': '1,500 RPM', Height: '168 mm' }],
    ['arctic-liquid-freezer-iii-360', 'Arctic Liquid Freezer III 360', 89, 94, 4.8, 610, { Type: 'AIO Liquid', TDP: '350 W', 'Fan RPM': '2,000 RPM', Height: '63 mm' }],
    ['nzxt-kraken-240', 'NZXT Kraken 240', 139, 149, 4.6, 300, { Type: 'AIO Liquid', TDP: '280 W', 'Fan RPM': '2,000 RPM', Height: '55 mm' }],
    ['corsair-h150i-elite', 'Corsair iCUE H150i Elite', 189, 199, 4.6, 220, { Type: 'AIO Liquid', TDP: '300 W', 'Fan RPM': '2,100 RPM', Height: '60 mm' }],
    ['lian-li-galahad-ii-360', 'Lian Li Galahad II Trinity 360', 129, 139, 4.5, 180, { Type: 'AIO Liquid', TDP: '300 W', 'Fan RPM': '2,100 RPM', Height: '58 mm' }],
    ['cooler-master-hyper-212', 'Cooler Master Hyper 212', 29, 34, 4.6, 3200, { Type: 'Single Tower Air', TDP: '150 W', 'Fan RPM': '2,000 RPM', Height: '159 mm' }],
    ['scythe-fuma-3', 'Scythe Fuma 3', 49, null, 4.7, 190, { Type: 'Dual Tower Air', TDP: '250 W', 'Fan RPM': '1,500 RPM' }],
  ],
  monitor: [
    ['lg-27gp850-b', 'LG 27GP850-B', 296, 309, 4.6, 980, { 'Screen Size': '27"', Resolution: '2560 x 1440', 'Refresh Rate': '165 Hz', 'Panel Type': 'IPS' }],
    ['lg-27gr93u-b', 'LG 27GR93U-B', 399, 429, 4.5, 260, { 'Screen Size': '27"', Resolution: '3840 x 2160', 'Refresh Rate': '144 Hz', 'Panel Type': 'IPS' }],
    ['dell-s2722qc', 'Dell S2722QC', 299, 299, 4.5, 540, { 'Screen Size': '27"', Resolution: '3840 x 2160', 'Refresh Rate': '60 Hz', 'Panel Type': 'IPS' }],
    ['dell-alienware-aw3423dwf', 'Dell Alienware AW3423DWF', 899, 999, 4.7, 410, { 'Screen Size': '34"', Resolution: '3440 x 1440', 'Refresh Rate': '165 Hz', 'Panel Type': 'QD-OLED' }],
    ['samsung-odyssey-g7-28', 'Samsung Odyssey G7 28"', 499, 549, 4.4, 320, { 'Screen Size': '28"', Resolution: '3840 x 2160', 'Refresh Rate': '144 Hz', 'Panel Type': 'IPS' }],
    ['samsung-odyssey-oled-g9', 'Samsung Odyssey OLED G9', 1099, 1299, 4.5, 180, { 'Screen Size': '49"', Resolution: '5120 x 1440', 'Refresh Rate': '240 Hz', 'Panel Type': 'QD-OLED' }],
    ['rog-swift-pg279qm', 'ASUS ROG Swift PG279QM', 599, 649, 4.6, 150, { 'Screen Size': '27"', Resolution: '2560 x 1440', 'Refresh Rate': '240 Hz', 'Panel Type': 'IPS' }],
    ['tuf-vg27aq', 'ASUS TUF Gaming VG27AQ', null, 279, 4.7, 820, { 'Screen Size': '27"', Resolution: '2560 x 1440', 'Refresh Rate': '165 Hz', 'Panel Type': 'IPS' }],
    ['msi-mag-274qrf', 'MSI MAG 274QRF QD E2', 259, 269, 4.5, 240, { 'Screen Size': '27"', Resolution: '2560 x 1440', 'Refresh Rate': '180 Hz', 'Panel Type': 'QD-IPS' }],
    ['gigabyte-m27q', 'Gigabyte M27Q', 259, 279, 4.6, 600, { 'Screen Size': '27"', Resolution: '2560 x 1440', 'Refresh Rate': '170 Hz', 'Panel Type': 'IPS' }],
    ['aoc-24g2', 'AOC 24G2', 149, 159, 4.6, 1100, { 'Screen Size': '24"', Resolution: '1920 x 1080', 'Refresh Rate': '144 Hz', 'Panel Type': 'IPS' }],
    ['benq-ex2710q', 'BenQ MOBIUZ EX2710Q', 299, 329, 4.5, 320, { 'Screen Size': '27"', Resolution: '2560 x 1440', 'Refresh Rate': '165 Hz', 'Panel Type': 'IPS' }],
  ],
  keyboard: [
    ['keychron-q1-pro', 'Keychron Q1 Pro', 199, 199, 4.7, 420, { Type: 'Mechanical', Connection: 'Wireless', 'Key Switch': 'Gateron Jupiter Brown', Backlight: 'RGB' }],
    ['keychron-k8-pro', 'Keychron K8 Pro', 109, 119, 4.6, 310, { Type: 'Mechanical', Connection: 'Wireless', 'Key Switch': 'Gateron Brown', Backlight: 'White' }],
    ['logitech-mx-keys-s', 'Logitech MX Keys S', 109, 109, 4.7, 860, { Type: 'Membrane', Connection: 'Wireless', 'Key Switch': 'Scissor', Backlight: 'White' }],
    ['logitech-g-pro-x-tkl', 'Logitech G Pro X TKL', 179, 179, 4.5, 240, { Type: 'Mechanical', Connection: 'Wireless', 'Key Switch': 'GX Brown', Backlight: 'RGB' }],
    ['razer-blackwidow-v4-pro', 'Razer BlackWidow V4 Pro', 229, 229, 4.6, 380, { Type: 'Mechanical', Connection: 'Wired', 'Key Switch': 'Razer Green', Backlight: 'RGB' }],
    ['razer-huntsman-v3-pro', 'Razer Huntsman V3 Pro', 249, 249, 4.6, 190, { Type: 'Mechanical', Connection: 'Wired', 'Key Switch': 'Razer Analog Optical', Backlight: 'RGB' }],
    ['steelseries-apex-pro-tkl', 'SteelSeries Apex Pro TKL', 189, 199, 4.7, 510, { Type: 'Mechanical', Connection: 'Wired', 'Key Switch': 'OmniPoint 2.0', Backlight: 'RGB' }],
    ['corsair-k70-rgb-pro', 'Corsair K70 RGB Pro', 139, 149, 4.6, 600, { Type: 'Mechanical', Connection: 'Wired', 'Key Switch': 'Cherry MX Red', Backlight: 'RGB' }],
    ['ducky-one-3-tkl', 'Ducky One 3 TKL', null, 119, 4.6, 220, { Type: 'Mechanical', Connection: 'Wired', 'Key Switch': 'Cherry MX Brown', Backlight: 'RGB' }],
    ['royal-kludge-rk84', 'Royal Kludge RK84', 69, 74, 4.4, 930, { Type: 'Mechanical', Connection: 'Wireless', 'Key Switch': 'RK Brown', Backlight: 'White' }],
    ['wooting-60he-plus', 'Wooting 60HE+', 175, 175, 4.8, 320, { Type: 'Mechanical', Connection: 'Wired', 'Key Switch': 'Lekker Hall Effect', Backlight: 'RGB' }],
    ['rog-azoth', 'ASUS ROG Azoth', 249, 269, 4.7, 200, { Type: 'Mechanical', Connection: 'Wireless', 'Key Switch': 'ROG NX Snow', Backlight: 'OLED + RGB' }],
  ],
  mouse: [
    ['g-pro-x-superlight-2', 'Logitech G Pro X Superlight 2', 159, 159, 4.8, 1100, { Connection: 'Wireless', Sensor: 'HERO 2', DPI: '32,000', Weight: '60 g' }],
    ['g502-x-plus', 'Logitech G502 X Plus', 159, 149, 4.6, 700, { Connection: 'Wireless', Sensor: 'HERO 25K', DPI: '25,600', Weight: '106 g' }],
    ['razer-viper-v3-pro', 'Razer Viper V3 Pro', 159, 159, 4.8, 420, { Connection: 'Wireless', Sensor: 'Focus Pro 35K', DPI: '35,000', Weight: '54 g' }],
    ['razer-deathadder-v3', 'Razer DeathAdder V3', 99, 99, 4.7, 380, { Connection: 'Wired', Sensor: 'Focus Pro 30K', DPI: '30,000', Weight: '59 g' }],
    ['steelseries-aerox-3-wireless', 'SteelSeries Aerox 3 Wireless', 79, 89, 4.3, 260, { Connection: 'Wireless', Sensor: 'TrueMove Air', DPI: '18,000', Weight: '66 g' }],
    ['steelseries-rival-3', 'SteelSeries Rival 3', 29, 34, 4.5, 1300, { Connection: 'Wired', Sensor: 'TrueMove Core', DPI: '8,500', Weight: '77 g' }],
    ['zowie-ec2-cw', 'Zowie EC2-CW', 149, 159, 4.5, 120, { Connection: 'Wireless', Sensor: 'PixArt 3370', DPI: '3,200', Weight: '80 g' }],
    ['pulsar-x2v2', 'Pulsar X2V2', 94, 99, 4.6, 180, { Connection: 'Wireless', Sensor: 'PixArt 3395', DPI: '26,000', Weight: '54 g' }],
    ['corsair-katar-elite', 'Corsair Katar Elite Wireless', null, 69, 4.4, 240, { Connection: 'Wireless', Sensor: 'MARKSMAN S', DPI: '26,000', Weight: '69 g' }],
    ['logitech-mx-master-3s', 'Logitech MX Master 3S', 99, 109, 4.8, 2300, { Connection: 'Wireless', Sensor: 'Darkfield', DPI: '8,000', Weight: '141 g' }],
    ['pwnage-symm-2', 'Pwnage Symm 2', 89, 99, 4.4, 150, { Connection: 'Wireless', Sensor: 'PixArt 3370', DPI: '20,000', Weight: '76 g' }],
    ['finalmouse-starlight-12', 'Finalmouse Starlight-12', 189, 209, 4.3, 90, { Connection: 'Wireless', Sensor: 'PixArt 3370', DPI: '20,000', Weight: '47 g' }],
  ],
  headphones: [
    ['arctis-nova-pro-wireless', 'SteelSeries Arctis Nova Pro Wireless', 329, 349, 4.7, 610, { Type: 'Over-Ear', Connection: 'Wireless', Impedance: '32 Ohms', Microphone: 'Yes' }],
    ['arctis-nova-7', 'SteelSeries Arctis Nova 7', 179, 179, 4.6, 540, { Type: 'Over-Ear', Connection: 'Wireless', Impedance: '36 Ohms', Microphone: 'Yes' }],
    ['g-pro-x-2-lightspeed', 'Logitech G Pro X 2 Lightspeed', 249, 249, 4.6, 320, { Type: 'Over-Ear', Connection: 'Wireless', Impedance: '38 Ohms', Microphone: 'Yes' }],
    ['razer-blackshark-v2-pro', 'Razer BlackShark V2 Pro', 179, 199, 4.5, 470, { Type: 'Over-Ear', Connection: 'Wireless', Impedance: '32 Ohms', Microphone: 'Yes' }],
    ['hyperx-cloud-iii', 'HyperX Cloud III', null, 99, 4.7, 960, { Type: 'Over-Ear', Connection: 'Wired', Impedance: '64 Ohms', Microphone: 'Yes' }],
    ['ath-m50x', 'Audio-Technica ATH-M50x', 149, 169, 4.7, 2100, { Type: 'Over-Ear', Connection: 'Wired', Impedance: '38 Ohms', Microphone: 'No' }],
    ['beyerdynamic-dt-990-pro', 'Beyerdynamic DT 990 Pro', 179, 179, 4.7, 880, { Type: 'Over-Ear', Connection: 'Wired', Impedance: '250 Ohms', Microphone: 'No' }],
    ['sennheiser-hd-560s', 'Sennheiser HD 560S', 199, 219, 4.8, 640, { Type: 'Over-Ear', Connection: 'Wired', Impedance: '120 Ohms', Microphone: 'No' }],
    ['corsair-virtuoso-max', 'Corsair Virtuoso Max', 329, 329, 4.4, 120, { Type: 'Over-Ear', Connection: 'Wireless', Impedance: '32 Ohms', Microphone: 'Yes' }],
    ['sony-wh-1000xm5', 'Sony WH-1000XM5', 329, 349, 4.8, 2600, { Type: 'Over-Ear', Connection: 'Wireless', Impedance: '32 Ohms', Microphone: 'Yes' }],
    ['epos-h6pro', 'EPOS H6PRO', 179, 179, 4.5, 210, { Type: 'Over-Ear', Connection: 'Wired', Impedance: '32 Ohms', Microphone: 'Yes' }],
    ['apple-airpods-max', 'Apple AirPods Max', 499, 549, 4.6, 1400, { Type: 'Over-Ear', Connection: 'Wireless', Impedance: '—', Microphone: 'Yes' }],
  ],
};

/**
 * 示例表的一行 → 上游 products[] 的形状。
 * @param {[string, string, number|null, number|null, number, number, object]} row
 * @returns {object}
 */
function toProduct(row) {
  const [id, name, price, rating, ratingCount, specs] = [row[0], row[1], row[2], row[4], row[5], row[6]];
  return {
    id,
    name,
    url: `https://pcpartpicker.com/product/${id}/`,
    image: '',
    price: price === undefined ? null : price,
    rating,
    rating_count: ratingCount,
    specs,
  };
}

/**
 * 主流程。
 * @returns {Promise<void>}
 */
async function main() {
  // 价格基准：把上一版的 price 当 prevPrice 传给 computeChange，走的是与线上抓取完全相同的路径
  const prevIndex = new Map();
  Object.values(SAMPLE_TABLE).forEach((rows) => {
    rows.forEach((row) => {
      const [id, , , prevPrice] = row;
      if (typeof prevPrice === 'number' && Number.isFinite(prevPrice)) prevIndex.set(id, prevPrice);
    });
  });

  const blocks = COMPONENT_CATEGORIES.map((category) => {
    const rows = SAMPLE_TABLE[category.key] || [];
    return buildCategoryBlock({
      category,
      payload: { total: rows.length, products: rows.map(toProduct) },
      prevIndex,
      fetchedAt: SAMPLE_GENERATED_AT,
    });
  });

  const doc = buildComponentsDoc(blocks, {
    now: SAMPLE_GENERATED_AT,
    requests: COMPONENT_CATEGORIES.length,
    creditsUsed: COMPONENT_CATEGORIES.length,
    failed: [],
  });

  const withNote = { _note: '示例数据，非真实行情', ...doc };

  await mkdir(path.dirname(SAMPLE_FILE), { recursive: true });
  await writeFile(SAMPLE_FILE, `${JSON.stringify(withNote, null, 2)}\n`, 'utf8');

  const total = doc.categories.reduce((sum, category) => sum + category.items.length, 0);
  const bytes = Buffer.byteLength(JSON.stringify(withNote, null, 2), 'utf8');
  console.log(
    `[ OK ] 写入 ${path.relative(PROJECT_ROOT, SAMPLE_FILE)}：${doc.categories.length} 个分类 / ${total} 个商品 / ${(
      bytes / 1024
    ).toFixed(1)} KB`
  );
}

main().catch((error) => {
  console.error(`[FAIL] 生成示例数据失败：${error?.stack || error}`);
  process.exitCode = 1;
});

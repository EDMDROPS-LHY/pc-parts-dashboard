# 电脑配件价格看板

显卡与内存条的三市场行情看板：**闲鱼（¥ CNY） / eBay（$ USD） / 日本亚马逊（¥ JPY）**。
数据来自 [VRAMGlass](https://vramglass.com) 的公开价格指数 API，由 GitHub Actions 每 6 小时抓取一次，
生成静态 JSON 供前端读取（前端**不直连**第三方接口）。

线上路径：`http://<服务器IP>/pc/` —— 与同机的「中国城市气象数据看板」（占用 `/`）并存，互不影响。

---

## 一、功能

| 模块 | 说明 |
| --- | --- |
| GPU 价格指数大卡 | 指数值、24h / 7d / 30d 涨跌、基准说明（base 100 · N 款显卡）、30 天迷你趋势 |
| 市场切换 | 闲鱼 / eBay / 日亚 三个 Tab；切换后**全站**价格、货币符号、涨跌、涨跌榜、内存专区同步变化；选择记在 localStorage |
| 24 小时涨跌榜 | 涨幅 Top 5 / 跌幅 Top 5 双列，**涨红跌绿**（国内习惯） |
| 型号价格表 | 型号搜索 + 品牌筛选（NVIDIA / AMD / Intel）+ 排序（价格 / 24h 涨跌 / 显存），展示中位价、24h 变化、在售条数；点击行选中 |
| 选中型号详情 | 30 / 90 天价格趋势图（ECharts）+ 显存 / 带宽 / 每 GB 单价 / q1–q3 价格区间 + 「去 VRAMGlass 查看」外链 |
| 内存专区 | DDR4 / DDR5 分组卡片（容量 / 频率 / 桌面 or 服务器 / 每 GB 单价）+ 气泡图（X=容量，Y=每 GB 单价，气泡大小=总价，颜色按代际） |
| 状态处理 | 骨架屏、错误条 + 重试、示例数据琥珀提示条、某市场无报价时的「该市场暂无报价」空态 |

响应式：桌面三栏（≳1280px）→ 平板两栏（≳1024px）→ 手机单列。

## 二、技术栈

- Vite 5 + React 18（纯 JavaScript，无 TypeScript）
- Tailwind CSS 3（深色科技风：`bg-slate-950`、`panel` 卡片、`brand` 青蓝强调色、`tnum` 等宽数字）
- ECharts 5（按需引入 + 单独分包）
- Vitest 2（单元测试 + SSR 冒烟 + jsdom 交互）
- 数据管道：Node 22 脚本 + GitHub Actions

## 三、本地运行

```bash
npm install
npm run dev
# 打开 http://localhost:5174/pc/     ← 注意 base 是 /pc/，直接访问 / 会 404（预期）
```

其他命令：

```bash
npm test              # 跑全部测试（当前 138 例）
npm run build         # 产物输出到 dist/，资源前缀 /pc/
npm run preview       # 预览构建产物：http://localhost:4174/pc/
npm run sample        # 重新生成示例数据（固定种子，结果可复现）
npm run fetch:prices:dry   # 只打印将要请求的 URL 与额度消耗，不发请求
```

## 四、数据接入三步

> 没有 API key 也能把站点跑起来 —— 会自动使用仓库内置的示例数据
> （`public/data/sample-prices.json`），页面顶部显示「当前展示示例数据」琥珀条。

**① 拿 key**

到 <https://vramglass.com> 注册免费账号，在控制台创建 API key。
免费额度：**50 次/天、20 次/分钟**，UTC 0 点重置。

**② 把 key 放进 GitHub Secrets**

仓库 → `Settings` → `Secrets and variables` → `Actions` → `New repository secret`：

- Name：`VRAMGLASS_KEY`
- Secret：粘贴上一步的 key

> key 只能存在于服务端 / CI。前端代码里出现 key 等于公开泄露，而且官方明确禁止浏览器跨域调用 ——
> 所以本站通过 Actions 抓取 + 静态 JSON 的方式获取数据。

**③ 手动跑一次（并初始化历史）**

仓库 → `Actions` → 左侧选 `fetch-prices` → `Run workflow`：

- `history_limit` 填 **10**（初始化：额外补抓 10 个热门型号的 90 天历史，多花 10 次额度）
- 之后每 6 小时会自动跑，日常 `history_limit` 留 0

跑完会看到 Actions 自动提交 `public/data/prices.json` 与 `data/history.json`。

**本地抓取（可选）**

```bash
export VRAMGLASS_KEY=你的key          # Windows Git Bash：export；PowerShell：$env:VRAMGLASS_KEY="..."
node scripts/fetch-prices.mjs --history-limit=10
```

---

## 五、数据管道

```
GitHub Actions（每 6 小时，cron: 0 */6 * * *）
        │  VRAMGLASS_KEY（Secrets）
        ▼
scripts/fetch-prices.mjs
        │  ① GET /v1/usage          → 查额度（0 次消耗）
        │  ② GET /v1/price-index    → 指数（1 次）
        │  ③ GET /v1/prices?ids=…   → 批量报价（每批 10 个 id，33 个 id ≈ 4 次）
        │  ④ GET /v1/prices/{id}/history → 仅 --history-limit=N 时（默认 0 次）
        ▼
public/data/prices.json   最新快照（前端优先读）
data/history.json         累积历史（唯一真相源，保留 180 天）
        │
        ▼
npm run build → scripts/sync-data.mjs 把 data/history.json 复制进 public/data/ → dist/
```

额度预算：每轮约 5 次（usage 0 + index 1 + 批量 4），一天 4 轮 ≈ 20 次，安全落在 50 次/天以内。

**为什么不天天调 `/history` 端点**：那个端点「一个型号 × 一个市场」各扣一次额度，30 个型号 × 3 市场 =
90 次/轮，一轮就把额度打光。所以趋势图靠**本地累积快照**（每天一个点），API 的历史只在初始化时补一次底。

**容错设计**

- 无 `VRAMGLASS_KEY` → 打印三步修复指引，退出码 1，**不写任何文件**（线上快照保持原样）
- 429 → 读 `Retry-After` 等待后重试
- 5xx → 指数退避重试 2 次
- 批量请求命中 404（未知 id）→ 二分拆批，把坏 id 隔离出来，其余型号照常入库
- 单个 id 抓不到 → 记录后跳过，不中断整体

## 六、部署到 `/pc/` 子路径

前提：服务器上已经跑着天气站（`/var/www/city-weather-dashboard`，占用 `location /`）。

部署由**两个脚本**组成，缺一不可：

| 步骤 | 脚本 | 作用 | 频率 |
| --- | --- | --- | --- |
| ① 发版 | `deploy/upload.sh` | 构建产物原子部署到 `/var/www/pc-parts` | 每次改前端 |
| ② 数据 | `deploy/sync-data.sh` | 装「服务器 cron 每 6 小时从 GitHub 拉行情」 | 一次性安装 |

```bash
chmod +x deploy/upload.sh deploy/sync-data.sh
./deploy/upload.sh 8.138.223.58 root ~/.ssh/id_rsa          # ① 发版
bash deploy/sync-data.sh 8.138.223.58 <owner>/<repo>        # ② 装数据同步（详见下一节）
```

脚本做的事：路径护栏 → 本地构建 → 打包 → 上传 → **原子切换**（`pc-parts` → `pc-parts.bak`，新版解压到
`pc-parts.new` 再 `mv` 就位）→ 自检 `/pc/` 与 `/` 的 HTTP 状态码。

**nginx 需要手动合并一次**（脚本不会自动改 nginx，因为覆盖天气站的 server 块是事故级操作）：
把 `deploy/nginx.conf` 里 `## BEGIN pc-parts ##` 到 `## END pc-parts ##` 之间的 location 块
粘进现有 server 块，然后：

```bash
sudo nginx -t && sudo systemctl reload nginx
curl -I http://127.0.0.1/pc/    # 期望 200
curl -I http://127.0.0.1/       # 天气站仍是 200
```

`deploy/nginx.conf` 里已经写清了三个坑的规避方式（文件头有详细注释）：

1. `add_header` 是替换而非继承 → 每个 location 重复声明安全头
2. `expires` 会自动追加 `Cache-Control`，与手写的重复 → 只用 `add_header`
3. **`alias` + `try_files` 会拼错路径** → alias 的 location 一律不用 `try_files`，
   未知路径改用 `error_page 404 = /pc/index.html` 内部重定向；`^~` 前缀匹配防止
   正则 location 把 `/pc/assets/*.js` 抢走

缓存策略：`/pc/assets/*`（带哈希）30 天强缓存；`/pc/data/*`（行情 JSON）5 分钟；
`/pc/index.html` 不缓存。

### 数据同步（仓库 → 服务器，**必须做**）

`upload.sh` 只把**构建产物**推上去；`prices.json` / `history.json` 是 Actions 每 6 小时更新并
commit 回仓库的，**服务器不会自己变** —— 不装这一层，线上会一直显示示例数据，管道就是断的。

```bash
# 服务器 cron 每 6 小时从 GitHub raw 拉一次（推荐；机器上不存任何 GitHub 凭据）
bash deploy/sync-data.sh 8.138.223.58 <owner>/<repo> [branch] [用户名] [SSH密钥路径]
#   branch 默认 main，用户名默认 root，密钥也可用环境变量 SSH_KEY
```

脚本做的事：

1. 把同步脚本装到 `/usr/local/bin/pc-parts-sync-data.sh`（`755 root:root`）
2. 装 `/etc/cron.d/pc-parts-sync`：`17 */6 * * *`（**错开整点**，避开 Actions 的执行窗口；重装整文件覆盖，天然幂等）
3. **立刻手动跑一次**并打印结果（拉到多少字节、JSON 是否合法）
4. 只写 `/var/www/pc-parts/data/` 与上述两个文件 —— 不碰天气站、不改 nginx、不重启服务

服务器上的同步逻辑（无人值守，所以处处保守）：

- `curl -fsS --max-time 30` 拉 `https://raw.githubusercontent.com/<owner>/<repo>/<branch>/public/data/prices.json`
- 先写同目录的 `.prices.json.tmp`，**校验是合法 JSON**（优先 `python3 -c 'import json'`，无 python3 时退化为「首字符 `{`、末字符 `}`」）后
  才 `mv` 原子替换；校验失败就删临时文件并以非 0 退出，**绝不覆盖现有文件**
- `history.json` 404 视为「历史尚未生成」→ 跳过，不算失败（趋势图会自己空态降级）
- 日志 `/var/log/pc-parts-sync.log`，自动只留最近 500 行

**前提**：仓库必须是 **public** —— `raw.githubusercontent.com` 只对公开仓库匿名可读。

手动执行 / 排查：

```bash
ssh root@<IP> "sudo /usr/local/bin/pc-parts-sync-data.sh"      # 手动同步一次
ssh root@<IP> "sudo tail -n 50 /var/log/pc-parts-sync.log"     # 看日志
ssh root@<IP> "cat /etc/cron.d/pc-parts-sync"                  # 看定时任务
ssh root@<IP> "sudo rm -f /etc/cron.d/pc-parts-sync /usr/local/bin/pc-parts-sync-data.sh"  # 卸载
curl -I https://raw.githubusercontent.com/<owner>/<repo>/main/public/data/prices.json       # 确认 raw 可匿名读
```

> 若仓库必须私有，改用「GitHub Actions + SSH 部署」方案（需在仓库 Secrets 里配 SSH 私钥，
> 由 Actions 直接 scp 到服务器）。本仓库默认走 public + pull，权限面更小。

## 七、数据口径与来源声明

- 来源：[VRAMGlass](https://vramglass.com)（`https://api.vramglass.com/v1`），数据取自 **eBay 美国 / 闲鱼 / 日本亚马逊**
- 口径：展示的是**在售要价的中位数**，**不是成交价**；区间为四分位 `q1–q3`；`sample_count` 为该市场的在售条数
- 频率：上游每 6 小时更新一次，本站同步节奏一致
- 货币：三个市场各自本币计价，**不做汇率换算**；跨市场比较请用「每 GB 美元单价」（`per_gb_usd`）
- 涨跌：`change_24h` 为小数（`0.03` = `+3%`），页面按**涨红跌绿**着色
- 引用：每个型号的详情卡都有「去 VRAMGlass 查看」链接，回链到上游型号页 / 购买页
- 本站只呈现聚合价格统计，不展示卖家个人信息，也不提供代购或交易功能

## 八、目录结构

```
pc-parts-dashboard/
├── .github/workflows/fetch-prices.yml   # 每 6 小时抓取 + 自动提交数据
├── data/
│   └── history.json                     # 累积历史（唯一真相源，保留 180 天）
├── public/data/
│   ├── sample-prices.json               # 示例快照（无 key 时的兜底）
│   └── sample-history.json              # 示例 30 天历史
├── scripts/
│   ├── hardware-ids.js                  # 型号 id 清单 + 兜底元信息（唯一维护点）
│   ├── fetch-prices.mjs                 # 抓取脚本（额度预算 / 重试 / 404 隔离 / 历史合并）
│   ├── make-sample.mjs                  # 示例数据生成器（固定种子）
│   └── sync-data.mjs                    # 构建前把 data/history.json 复制进 public/data/
├── src/
│   ├── App.jsx                          # 状态编排 + 三栏布局
│   ├── api/
│   │   ├── prices.js                    # 读静态 JSON + 内存缓存 + 示例数据回退
│   │   ├── normalize.js                 # prices.json → 页面模型（按市场切行、涨跌榜、分组）
│   │   ├── validate.js                  # 快照结构校验（前端与脚本共用）
│   │   └── prefs.js                     # localStorage：市场 / 选中型号
│   ├── lib/history.js                   # 历史累积 / 同日去重 / 180 天裁剪 / 取趋势序列
│   ├── hooks/usePrices.js               # 加载状态机
│   ├── components/                      # Header / MarketTabs / IndexCard / MoversBoard /
│   │                                    # PartsTable / DetailPanel / TrendChart /
│   │                                    # MemorySection / MemoryBubbleChart / ChartBase /
│   │                                    # ErrorBar / SampleBanner / Skeleton / Footer
│   ├── utils/money.js                   # 三货币格式化 / 涨红跌绿 / 时间格式化
│   └── index.css                        # Tailwind + 深色主题组件类
├── deploy/
│   ├── nginx.conf                       # /pc/ 子路径片段（含 alias 等三个坑的规避说明）
│   ├── upload.sh                        # 原子部署脚本（不改 nginx、不碰天气站）
│   └── sync-data.sh                     # 安装「服务器 cron 从 GitHub raw 同步行情」这一层
└── vite.config.js                       # base: '/pc/' + 分包 + vitest 配置
```

## 九、测试

```bash
npm test
```

覆盖点：

- 数据归一化：多市场取值、`status !== 'ok'` 过滤、字段缺失兜底、每 GB 单价
- 涨跌榜排序与**涨红跌绿**映射（含「0.0% 不该配红箭头」的精度对齐）
- 三货币格式化（CNY 0 位 / USD 2 位 / JPY 0 位 + 符号 + 千分位）
- 历史合并：同日去重、180 天裁剪、乱序输入排序、长期停更不裁空
- 市场切换后价格取值正确（同一型号在三个市场分别取各自的值）
- 组件 SSR 冒烟（含示例数据结构）+ jsdom 交互（切市场 / 搜索 / 品牌筛选 / 选中 / 30·90 天切换）

## 十、已知限制

- **没有 key 时只能看到示例数据**：数值由脚本生成，页面会用琥珀条明确标注「不是真实行情」
- **历史从零开始累积**：日常趋势靠本地快照，刚部署的头 1–2 天趋势图会显示「历史累积中」；
  想要立刻有曲线，请在 Actions 首次运行时把 `history_limit` 设为 10
- **不做汇率换算**：三市场各自本币，跨市场只看每 GB 美元单价
- **型号清单是静态的**：增删型号要改 `scripts/hardware-ids.js`；接口对未知 id 返回 404 时脚本会跳过，不会中断
- **免费额度 50 次/天**：手动频繁重跑 Actions 会挤占定时任务的额度；`concurrency` 已防止并发重复消耗

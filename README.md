# Conlor的电脑装机行情

**两个数据源、两套口径**的电脑装机行情站：

| 板块 | 覆盖 | 数据源 | 口径 |
| --- | --- | --- | --- |
| 显卡 / 内存条 | GPU、内存条 | [VRAMGlass](https://vramglass.com) | 三市场（闲鱼 ¥ CNY / eBay $ USD / 日亚 ¥ JPY）**在售要价中位数**，每 6 小时 |
| 全品类配件行情 | CPU、主板、固态、电源、机箱、散热、显示器、键盘、鼠标、耳机 | [PCPartPicker](https://pcpartpicker.com)（经 [api.sh](https://api.sh)） | **美国零售最低价（USD）**，每 12 小时 |

两个源的分工与口径差异见「[七、数据口径与来源声明](#七数据口径与来源声明)」——**不可混用**。
抓取都在 GitHub Actions 里完成，前端只读构建进 `dist` 的静态 JSON（前端**不直连**任何第三方接口）。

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
| 同型号三市场比价 | 选显卡或点击内存型号旁的「比价」，详情并排展示闲鱼 / eBay / 日亚各自的原币中位要价、在售样本数与北京时间；标记当前市场和滞后报价，缺报价时不拿其他市场补位。各币种不换算、不排名。 |
| 内存专区 | DDR4 / DDR5 分组卡片（容量 / 频率 / 桌面 or 服务器 / 每 GB 单价）+ 气泡图（X=容量，Y=每 GB 单价，气泡大小=总价，颜色按代际） |
| 全品类配件行情 | 全宽板块：10 个分类 Tab（核心配件 / 外设两组，横向可滚动）+ 型号搜索（型号名 / 品牌 / 规格值）+ 品牌下拉（按分类动态生成）+ 4 种排序（热度 / 价格↑ / 价格↓ / 评分）+ 3–4 列动态规格 + 美元价格 + 涨跌（涨红跌绿）+ 星级评分 + PCPartPicker 外链；手机改成卡片列表 |
| 刷新与首屏 | 「重新加载行情」同时读取本站已发布的两路数据，不触发上游抓取；已有真实快照时，重新加载失败继续显示上次成功加载的数据。显卡报价先于历史趋势展示；配件板块接近视口时才请求，图表引擎按需加载。 |
| 状态处理 | 骨架屏、错误条 + 重试、示例数据琥珀提示条、某市场无报价时的「该市场暂无报价」空态、某配件分类无数据时的「该分类暂无数据」空态 |

> 「全品类配件行情」刻意**独立成块**而不是塞进三栏：它的口径是「美国零售价 USD」，
> 与上方「三市场在售要价中位数」不同，混排会让人误以为都是国内价。
> 板块标题与页脚都明确标注口径，且该板块**不参与**市场切换、不进涨跌榜、不做汇率换算。

响应式：桌面三栏（≳1280px）→ 平板两栏（≳1024px）→ 手机单列；配件板块桌面用表格、手机用卡片。

## 二、技术栈

- Vite 5 + React 18（纯 JavaScript，无 TypeScript）
- Tailwind CSS 3（深色科技风：`bg-slate-950`、`panel` 卡片、`brand` 青蓝强调色、`tnum` 等宽数字）
- ECharts 5（按需引入 + 单独分包）
- Vitest 2（单元测试 + SSR 冒烟 + jsdom 交互）
- 数据管道：Node 22 脚本 + GitHub Actions（两个 workflow、两个数据源，互不依赖）

## 三、本地运行

```bash
npm install
npm run dev
# 打开 http://localhost:5174/pc/     ← 注意 base 是 /pc/，直接访问 / 会 404（预期）
```

其他命令：

```bash
npm test              # 跑全部测试（含 QA 独立 fixture 的回归文件，不跑网络、不耗额度）
npm run build         # 产物输出到 dist/，资源前缀 /pc/
npm run preview       # 预览构建产物：http://localhost:4174/pc/
npm run sample        # 重新生成示例数据（显卡/内存 + 全品类配件，固定种子，结果可复现）
npm run fetch:prices:dry       # 只打印将要请求的 URL 与额度消耗，不发请求
npm run fetch:components:dry   # 同上（10 个分类，最多 13 页）
```

## 四、数据接入（两个 key，互相独立）

> 两个 key 都**不是必需的**：没有 key 也能把站点跑起来 —— 会自动使用仓库内置的示例数据
> （`public/data/sample-prices.json`、`public/data/sample-components.json`），
> 页面顶部与配件板块内分别显示「示例数据」提示。
> 两个源互不依赖：只配 `VRAMGLASS_KEY` 时显卡/内存是真实数据、配件是示例数据，反之亦然。

### A. 显卡 / 内存：VRAMGlass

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

### B. 全品类配件：api.sh（PCPartPicker）

**① 拿 key**

到 <https://api.sh> 注册，创建 API key。免费额度：**1000 credits/月，1 credit / 次请求**。
本设计只用 `GET /pcpartpicker/v1/products`（认证头是 `x-api-key`，不是 `Authorization: Bearer`）。

**② 把 key 放进 GitHub Secrets，再手动跑一次**

- 仓库 → `Settings` → `Secrets and variables` → `Actions` → `New repository secret`，Name：`APISH_KEY`
- 仓库 → `Actions` → 左侧选 `fetch-components` → `Run workflow`（`only` 留空 = 全部 10 个分类，
  调试时可填 `cpu,case` 只跑两类）

跑完会看到 Actions 自动提交 `public/data/components.json` 与 `data/component-history.json`（涨跌基线，漏了它涨跌会退化成 12 小时口径）。

```bash
export APISH_KEY=你的key
node scripts/fetch-components.mjs                       # 全部 10 个分类
node scripts/fetch-components.mjs --only=cpu,case       # 只跑指定分类（调试）
node scripts/fetch-components.mjs --dry-run             # 只打印 URL，不发请求、不消耗额度
```

> 为什么 VRAMGlass 不能覆盖这些配件：它的型号库只有显卡、整机与内存条，其余配件压根没有数据。
> 所以新增第二个源，而不是硬扩第一个源。

---

## 五、数据管道

```
GitHub Actions（每 6 小时，cron: 0 */6 * * *）
        │  VRAMGLASS_KEY（Secrets）
        ▼
scripts/fetch-prices.mjs
        │  ① GET /v1/usage          → 查额度（0 次消耗，开跑前后各一次）
        │  ② GET /v1/price-index?market=… → 指数（3 次：闲鱼 / eBay / 日亚各一套值）
        │  ③ GET /v1/prices?ids=…   → 批量报价（每批 10 个 id，32 个 id = 4 次）
        │  ④ GET /v1/prices/{id}/history → 仅 --history-limit=N 时（默认 0 次）
        ▼
public/data/prices.json   最新快照（前端优先读）
data/history.json         累积历史（唯一真相源，保留 180 天）
        │
        ▼
npm run build → scripts/sync-data.mjs 把 data/history.json 复制进 public/data/ → dist/
```

额度预算：每轮 **7 次**（usage 0 + index 3 + 批量 4），一天 4 轮 = 28 次，落在 50 次/天以内（余 22 次给手动补抓）。

> 指数为什么是 3 次而不是 1 次：`/v1/price-index` 的指数**按市场分别计算**（同一天闲鱼 104.82 / eBay 116.64 /
> 日亚 114.23），只抓默认的 eBay 再给三个 Tab 共用，切到闲鱼就会显示 eBay 的指数 —— 数据串味比没有更糟。
> 三个市场的指数在 `prices.json` 里存成 `index.byMarket`，前端按当前市场取用，历史也按 `日期 + 市场` 分开累积。

### 第二条管道：全品类配件（每 12 小时）

```
GitHub Actions（每 12 小时，cron: 0 */12 * * *）
        │  APISH_KEY（Secrets）
        ▼
scripts/fetch-components.mjs
        │  GET https://api.api.sh/pcpartpicker/v1/products?category=<c>&page=<n>
        │  认证头 x-api-key；CPU、主板、固态 / 硬盘最多两页，其余一页
        ▼
data/component-history.json   历史价格库（涨跌基线的唯一真相源，每天一个槽位，保留 30 天）
        │  涨跌基准 = 7 天前（不足则退到 ≥1 天前的最早样本，再退到上一轮快照）
        ▼
public/data/components.json   最新快照（前端优先读，失败回退 sample-components.json）
```

> `data/component-history.json` 是**新增的第二份真源**，必须跟 `components.json` 一起提交
> （workflow 里 `git add public/data/components.json data/component-history.json`）。
> 漏提交它 = 每轮 CI 都从空库开始 → 涨跌退化回 12 小时基线，也就是当初「整列 0.0%」的病根。

**历史库结构**（紧凑单行 JSON，无缩进；1000 商品 × 30 天 ≈ 3 万数字，< 1MB）：

```json
{
  "version": 1,
  "updatedAt": "2026-12-07T06:08:19.789Z",
  "retentionDays": 30,
  "dates": ["2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"],
  "ids": ["cpu:g94BD3", "cpu:3hyH99"],
  "prices": [[127.27, 149.99, null, 128.0], [340, 340, 340, 340]]
}
```

| 字段 | 含义 |
| --- | --- |
| `dates` | 升序、唯一的 UTC 日期；**一天一个槽位**，同日多轮只保留最后一轮 |
| `ids` | 行键 `分类key:商品id`（带分类前缀，避免跨分类撞 id），顺序按分类顺序、分类内首次出现顺序 |
| `prices` | `prices[i][j]` = `ids[i]` 在 `dates[j]` 的价格；缺价写 `null`；每行长度必等于 `dates.length` |
| `retentionDays` | 30；超期裁剪时 `dates` 与每一行同步裁剪（整行都被裁空的商品会被删掉，避免只增不减） |

> 为什么用紧凑写盘：缩进 2 会让这份矩阵每行多出 30 个换行，文件从 200KB 涨到 1MB 以上，
> diff 里全是格式噪音 —— 真正的价格变化反而看不见了。

| 项 | 计算 | 数值 |
| --- | --- | --- |
| 单轮请求 | 10 类首页 + 3 类第二页 | 最多 13 credits |
| 每天 | 2 轮（每 12 小时） | 最多 26 次（不含重试） |
| 每月 | 按 31 天计 | 最多 806 credits（不含重试和手动运行） |
| 免费额度 | — | 1000 credits/月 |

配件搜索仅匹配当前分类已收录的商品。页面显示已收录量和来源目录总量（若已知），未覆盖完整目录时提供来源分类页入口。支持型号、品牌、规格组合搜索。

**涨跌怎么算**：不对比「上一次快照」，而是对比**历史价格库里的 7 天前**。

- 每次抓取把当轮价格按 **UTC 日期**写进 `data/component-history.json`（**一天一个槽位**，同日多轮只保留最后一轮），
  保留最近 30 天；涨跌基准日取 `今天 - 7 天`；
- 历史不足 7 天（或正好缺那一天）时，取**与「今天 − 7」天差最小的那一天**，平局取更早的一天
  （例：只有 12-03…12-06 时，12-07 这天会用 12-03；逐日累积时它等价于「距今 ≥ 1 天的最早样本」，
  但库里出现空档时以前者为准）；
- 连一天前的样本都没有（首次部署）时退到「上一轮快照」，此时 `prevDate: null`、`changeBasisDays: 0.5`；
- 任何一步都拿不到价 → `prevPrice / change` 为 null，页面显示「—」而不是 0%；
- 基准日缺价时向**更早**日期找该商品最近的有价样本（新品不会被凭空算出涨跌）；
- 快照里每条 item 带 `prevDate`（基准样本日期）与 `changeBasisDays`（基准距今多少天），
  doc 顶层带 `changeBasis: { windowDays, usedDate, usedDays, method }`，前端据此写
  「4 天前 $127.27（2026-12-03）」这种 tooltip，而不是含糊的「上次」。

> 为什么不能继续用「上一次快照」：两轮只隔 12 小时，PCPartPicker 的美国零售最低价在 12 小时内
> 绝大多数不动，算出来 90% 以上是 `0.0%`；CI 排队重跑（`concurrency: cancel-in-progress: false`）时，
> 第二轮读到的「上一轮」就是几分钟前刚提交的那一轮，基线直接等于当前价，整表全 0。

**异常波动只标记不改值**：`|change| >= 50%` 时 item 带 `suspect: true`，前端那格用琥珀色 + `⚠` 展示，
**数值一个都不改、不影响排序、也不删行**。理由：这是美国零售**最低价**，7 天内真实涨跌过半极少见，
越线更可能是上游给了残次价 / 变体价（容量·颜色）/ 组合价 —— 但我们无法判断哪个价才是错的，
替用户藏行等于替他做决定，所以只提示「这个基准可能有问题」。

**沿用块的涨跌会按它自己的快照日期重算**：某分类本轮失败、沿用上一次的 block 时，
`price` 是旧价，所以基准取的是**该 block 的 `fetchedAt` 日期**的 7 天前（而不是今天），
也不会把「当前这一轮的价格」当基准；拿不到基准的行一律 `prevPrice / change / prevDate` 全 null，
页面显示「—」（tooltip 写「本轮该分类未更新，且取不到 7 天前的基准价」）。
否则连续失败几天后，那个 Tab 会整列回到修复前的 `0.0%`。

**容错设计（配件管道）**

- 无 `APISH_KEY` → 打印注册 + 配 Secrets 的三步指引，退出码 1，**不写任何文件**
- 5xx / 网络错误 → 指数退避重试 2 次；429 → 等 5 秒重试一次
- 401 / 403 / 400 → 直接失败（key 错或参数错，重试没有意义）
- **单分类失败只记录并跳过**：有上一次数据时沿用旧块（保留原 `fetchedAt` + `carriedOver: true`），
  不让一次抖动把整块 Tab 从页面抹掉；沿用块里的涨跌会按**该 block 自己的 `fetchedAt` 日期**重算，
  取不到基准的行显示「—」而不是假的 `0.0%`（详见上节）
- 所有分类都失败 → 退出码 1，不写文件，线上快照保持原样
- 产物结构校验（至少一个分类有商品、`source.currency === 'USD'`）在写盘前与 workflow 里各做一次

**为什么不天天调 `/history` 端点**：那个端点「一个型号 × 一个市场」各扣一次额度，30 个型号 × 3 市场 =
90 次/轮，一轮就把额度打光。所以趋势图靠**本地累积快照**（每天一个点），API 的历史只在初始化时补一次底。

**容错设计（显卡 / 内存管道）**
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

`upload.sh` 只把**构建产物**推上去；`prices.json` / `history.json`（每 6 小时）与
`components.json`（每 12 小时）都是 Actions 更新并 commit 回仓库的，**服务器不会自己变** ——
不装这一层，线上会一直显示示例数据，管道就是断的。

```bash
# 服务器 cron 每 6 小时从 GitHub 拉一次（机器上不存任何 GitHub 凭据）
bash deploy/sync-data.sh 8.138.223.58 <owner>/<repo> [branch] [用户名] [SSH密钥路径]
#   branch 默认 main，用户名默认 root，密钥也可用环境变量 SSH_KEY
```

脚本做的事：

1. 把同步脚本装到 `/usr/local/bin/pc-parts-sync-data.sh`（`755 root:root`）
2. 装 `/etc/cron.d/pc-parts-sync`：`17 */6 * * *`（**错开整点**，避开 Actions 的执行窗口；重装整文件覆盖，天然幂等）
3. **立刻手动跑一次**并打印结果（拉到多少字节、JSON 是否合法）
4. 只写 `/var/www/pc-parts/data/` 与上述三个文件 —— 不碰天气站、不改 nginx、不重启服务

服务器上的同步逻辑（无人值守，所以处处保守）：

- 依次拉 `prices.json`、`components.json`、`history.json`，**每个文件三个源自动降级**：
  ① `api.github.com` Contents API（`Accept: application/vnd.github.raw`，主源）
  ② `raw.githubusercontent.com`（兜底）
  ③ `cdn.jsdelivr.net/gh/<owner>/<repo>@main/...`（末位兜底，可能有 12 小时缓存）
- 先写同目录的 `.<name>.tmp`，**校验是合法 JSON**（优先 `python3 -c 'import json'`，无 python3 时退化为「首字符 `{`、末字符 `}`」）后
  才 `mv` 原子替换；校验失败就删临时文件并以非 0 退出，**绝不覆盖现有文件**
- `history.json` / `components.json` 404 视为「尚未生成」→ SKIP 跳过，不算失败
  （前者是历史还没累积，后者是还没配 `APISH_KEY`，两种都属正常，前端会各自回退示例数据）
- 日志 `/var/log/pc-parts-sync.log`，自动只留最近 500 行

**前提**：仓库必须是 **public** —— 匿名读 Contents API / raw 都只对公开仓库生效。

> **为什么主源不是 raw**：国内阿里云到 `raw.githubusercontent.com` 实测被 TLS 重置
> （`curl: (35) Connection reset by peer`），而同一台机器访问 `api.github.com` 稳定 200 / 0.3s。
> 单源方案在这台机上会长期失败，而失败又被「允许 404 就跳过」吞掉 —— 日志只有一行 SKIP，
> 页面看着正常，实际数据永远停更。Contents API 匿名额度 60 次/小时，本脚本一天约 12 次，绰绰有余。

手动执行 / 排查：

```bash
ssh root@<IP> "sudo /usr/local/bin/pc-parts-sync-data.sh"      # 手动同步一次
ssh root@<IP> "sudo tail -n 50 /var/log/pc-parts-sync.log"     # 看日志
ssh root@<IP> "cat /etc/cron.d/pc-parts-sync"                  # 看定时任务
ssh root@<IP> "sudo rm -f /etc/cron.d/pc-parts-sync /usr/local/bin/pc-parts-sync-data.sh"  # 卸载
curl -sS -o /dev/null -w '%{http_code}\n' \
  -H 'Accept: application/vnd.github.raw' \
  https://api.github.com/repos/<owner>/<repo>/contents/public/data/prices.json?ref=main      # 确认可匿名读
```

> 若仓库必须私有，改用「GitHub Actions + SSH 部署」方案（需在仓库 Secrets 里配 SSH 私钥，
> 由 Actions 直接 scp 到服务器）。本仓库默认走 public + pull，权限面更小。

## 七、数据口径与来源声明

### 两个源的分工（**不可混用**）

| | VRAMGlass | PCPartPicker（via api.sh） |
| --- | --- | --- |
| 覆盖 | 显卡、内存条 | CPU、主板、固态、电源、机箱、散热、显示器、键盘、鼠标、耳机 |
| 市场 | 闲鱼 / eBay 美国 / 日本亚马逊 | **仅美国零售** |
| 口径 | 在售要价的**中位数**（非成交价），含 `q1–q3` 区间 | 美国零售**最低价**（单个数字，无区间、无样本量） |
| 货币 | CNY / USD / JPY，**不换算** | **USD 单一货币，不换算** |
| 更新 | 每 6 小时 | 每 12 小时 |
| 涨跌 | 上游给的 `change_24h` | 本站自己算：本次价 vs **7 天前**（历史价格库 `data/component-history.json`） |
| 前端位置 | 三栏主体（指数 / 价格表 / 内存专区） | 全宽「全品类配件行情」板块 |

**为什么不能合并成一张表**：两边货币不同、市场不同、统计口径也不同（中位数要价 vs 最低零售价）。
把它们放同一列比较，等于拿「闲鱼二手要价」和「美亚全新最低价」当同一个数，结论必然是错的。
所以后端输出两个文件、前端两个板块，各自标注口径。

### 显卡 / 内存（VRAMGlass）

- 来源：[VRAMGlass](https://vramglass.com)（`https://api.vramglass.com/v1`），数据取自 **eBay 美国 / 闲鱼 / 日本亚马逊**
- 口径：展示的是**在售要价的中位数**，**不是成交价**；区间为四分位 `q1–q3`；`sample_count` 为该市场的在售条数
- 频率：上游每 6 小时更新一次，本站同步节奏一致
- 货币：三个市场各自本币计价，**不做汇率换算**；跨市场比较请用「每 GB 美元单价」（`per_gb_usd`）
- 涨跌：`change_24h` 为小数（`0.03` = `+3%`），页面按**涨红跌绿**着色
- 引用：每个型号的详情卡都有「去 VRAMGlass 查看」链接，回链到上游型号页 / 购买页

### 全品类配件（PCPartPicker via api.sh）

- 来源：[PCPartPicker](https://pcpartpicker.com) 商品数据，经 [api.sh](https://api.sh) 转发（`https://api.api.sh/pcpartpicker/v1/products`）
- 口径：**美国零售最低价（USD）**，不含运费、税费、运费险；不做汇率换算、不与国内行情对标
- 规格：每个分类 4 列关键规格（CPU 核心数/频率/加速频率/TDP，主板插槽/板型/最大内存/内存插槽…），
  由 `scripts/component-categories.js` 的映射表把上游英文键转成中文表头，**缺字段只少一列、不报错**
- 字段名以**真实响应**为准：api.sh 每类只返回 4–6 个 spec 键，而且和 PCPartPicker 页面上的键名不完全一致
  （没有 `Chipset`，只有 `Socket / CPU`、`Memory Max`、`Memory Slots`；键盘是 `Backlit` 不是 `Backlight`）。
  第一版按猜测写的映射导致主板芯片组、SSD 读取速度、散热类型等 6 列**整列 0% 覆盖**，已按 10 类实测结果重写。
- 防御：`buildCategoryBlock` 会剔除本轮覆盖率 <5% 的规格列 —— 上游哪天悄悄删掉一个字段，页面只会少一列，
  不会出现一整列「—」的死列。
- 涨跌：**本站自算**（本次最低价 vs **7 天前**的最低价，保留 4 位小数，基准来自 `data/component-history.json`）；
  历史不足 7 天时退到「距今 ≥ 1 天的最早样本」，再退到上一轮快照（`changeBasisDays = 0.5`）；
  都没有则显示「—」。单次波动 ≥ 50% 的行只打 `suspect` 标记（琥珀色 + ⚠），不改数值、不影响排序
- 引用：每行右侧有外链图标，回链到 PCPartPicker 商品页
- 覆盖范围有限：**每个分类只取第 1 页（≤100 条，按热度排序）**，不是全库；这是额度与页面可用性的折中

- 本站只呈现聚合价格统计，不展示卖家个人信息，也不提供代购或交易功能

## 八、目录结构

```
pc-parts-dashboard/
├── .github/workflows/
│   ├── fetch-prices.yml                 # 每 6 小时抓 VRAMGlass（显卡 / 内存）+ 自动提交
│   └── fetch-components.yml             # 每 12 小时抓 PCPartPicker（全品类配件）+ 自动提交
├── data/
│   ├── history.json                     # 显卡/内存累积历史（唯一真相源，保留 180 天）
│   └── component-history.json           # 全品类配件历史价格库（涨跌基线，每天一个槽位，保留 30 天）
├── public/data/
│   ├── sample-prices.json               # 显卡/内存示例快照（无 key 时的兜底）
│   ├── sample-history.json              # 示例 30 天历史
│   ├── sample-components.json           # 全品类配件示例快照（10 分类 / 124 商品）
│   └── components.json                  # 配件真实快照（Actions 产出，前端优先读它）
├── scripts/
│   ├── hardware-ids.js                  # 显卡/内存型号 id 清单 + 兜底元信息（唯一维护点）
│   ├── component-categories.js          # 全品类配件分类 + 规格字段映射（唯一维护点）
│   ├── lib/components-core.js           # 抓取脚本纯函数层（涨跌 / specs 映射 / 品牌推断 / 并发池）
│   ├── fetch-prices.mjs                 # VRAMGlass 抓取（额度预算 / 重试 / 404 隔离 / 历史合并）
│   ├── fetch-components.mjs             # PCPartPicker 抓取（10 分类 / 重试 / 沿用旧块）
│   ├── make-sample.mjs                  # 显卡/内存示例数据生成器（固定种子）
│   ├── make-sample-components.mjs       # 配件示例数据生成器（走同一套 specs 映射）
│   └── sync-data.mjs                    # 构建前把 data/history.json 复制进 public/data/
├── src/
│   ├── App.jsx                          # 状态编排 + 三栏布局 + 配件板块挂载
│   ├── api/
│   │   ├── prices.js                    # 读静态 JSON + 内存缓存 + 示例数据回退
│   │   ├── components.js                # 配件快照加载 + buildComponentView（筛选/排序）
│   │   ├── normalize.js                 # prices.json → 页面模型（按市场切行、涨跌榜、分组）
│   │   ├── validate.js                  # 快照结构校验（前端与脚本共用）
│   │   └── prefs.js                     # localStorage：市场 / 选中型号
│   ├── lib/history.js                   # 历史累积 / 同日去重 / 180 天裁剪 / 取趋势序列
│   ├── hooks/
│   │   ├── usePrices.js                 # 显卡/内存加载状态机
│   │   └── useComponents.js             # 配件加载状态机（独立错误位）
│   ├── components/                      # Header / MarketTabs / IndexCard / MoversBoard /
│   │                                    # PartsTable / DetailPanel / TrendChart /
│   │                                    # MemorySection / MemoryBubbleChart / ChartBase /
│   │                                    # ComponentsSection / ErrorBar / SampleBanner /
│   │                                    # Skeleton / Footer
│   ├── utils/money.js                   # 三货币格式化 / formatUsd / 涨红跌绿 / 时间格式化
│   └── index.css                        # Tailwind + 深色主题组件类
├── deploy/
│   ├── nginx.conf                       # /pc/ 子路径片段（含 alias 等三个坑的规避说明）
│   ├── upload.sh                        # 原子部署脚本（不改 nginx、不碰天气站）
│   └── sync-data.sh                     # 安装「服务器 cron 从 GitHub 同步行情」这一层（三源降级）
└── vite.config.js                       # base: '/pc/' + 分包 + vitest 配置（含 scripts 单测）
```

## 九、测试

```bash
npm test
```

覆盖点：

- 数据归一化：多市场取值、`status !== 'ok'` 过滤、字段缺失兜底、每 GB 单价
- 涨跌榜排序与**涨红跌绿**映射（含「0.0% 不该配红箭头」的精度对齐）
- 三货币格式化（CNY 0 位 / USD 2 位 / JPY 0 位 + 符号 + 千分位）+ `formatUsd`
- 历史合并：同日去重、180 天裁剪、乱序输入排序、长期停更不裁空
- 市场切换后价格取值正确（同一型号在三个市场分别取各自的值）
- 组件 SSR 冒烟（含示例数据结构）+ jsdom 交互（切市场 / 搜索 / 品牌筛选 / 选中 / 30·90 天切换）
- **全品类配件视图**：`buildComponentView` 的分类切换 / 品牌（含「旧品牌在新分类不存在时静默退回全部」）/
  搜索（大小写、首尾空格、命中规格值）/ 四种排序（**无报价的行永远排最后**）/ 空数据 / 字段缺失兜底
- **抓取脚本纯函数**（`scripts/lib/components-core.js`）：涨跌计算（首次无基准、上次为 0、本次无报价、持平 0%）、
  **历史基线**（同日覆盖 / 跨日追加 / 30 天裁剪 / null 不写入 / 基准日选取含平局取更早 / 缺价向前找 /
  绝不接受「今天 vs 今天」）、**沿用块重算**（基准相对 `fetchedAt`、无基准全 null、suspect 重新判定）、
  specs 映射（缺键不抛错、候选键、空值跳过）、品牌推断、分类配置自检、并发池顺序与并发上限
- **配件板块组件**：SSR（有数据 / 空态 / 示例提示 / 骨架 / 错误重试 / 外链 `rel`）+ jsdom
  （切分类 Tab、按型号与规格搜索、品牌下拉、价格↑↓ / 热度 / 评分排序、分类 `sortHint` 生效）；
  涨跌列的历史口径（`4 天前 $127.27（2026-12-03）` tooltip、面板提示与表头 title **跟着实际基准天数**写
  「涨跌对比 4 天前（基准 2026-12-03）」/ 满 7 天时简化为「涨跌对比 7 天前」、
  持平行 `0.0%` 灰色无箭头、异常波动行 `⚠` + 琥珀色 + `aria-label`、沿用块的「本轮该分类未更新」提示）

用例总数不写死在这里（每加一个用例就会过期），以 `npm test` 的输出为准。

其中 `src/components/ComponentsSection.qa.test.js` 与 `src/components/CarriedOver.qa.test.js` 是 QA 用**独立 fixture**
写的回归断言 —— 刻意用与工程师不同的输入值（`-0.0003 / -0.0005 / 字符串 'false' / 只给 today 的假历史库`），
避免「同一份 fixture 两边都写错」的假通过。

## 十、已知限制

- **没有 key 时只能看到示例数据**：数值由脚本生成，页面会用琥珀条明确标注「不是真实行情」
  （配件板块的提示在板块内部，不与顶部大横幅重复）
- **历史从零开始累积**：日常趋势靠本地快照，刚部署的头 1–2 天趋势图会显示「历史累积中」；
  想要立刻有曲线，请在 Actions 首次运行时把 `history_limit` 设为 10
- **不做汇率换算**：三市场各自本币，跨市场只看每 GB 美元单价
- **型号清单是静态的**：增删型号要改 `scripts/hardware-ids.js`；接口对未知 id 返回 404 时脚本会跳过，不会中断
- **免费额度 50 次/天**：手动频繁重跑 Actions 会挤占定时任务的额度；`concurrency` 已防止并发重复消耗
- **配件只有美国零售价**：没有中国站数据，因此该板块不参与市场切换、不进涨跌榜、不做汇率换算；
  页面已明确标注「美国零售价 · USD」，实际购买还需自行考虑海淘运费与税费
- **配件每个分类只取第 1 页**（≤100 条，上游按热度排序）：不是全库，冷门型号可能查不到；
  需要更多就翻页 —— 但每页 1 credit，翻页前先算额度
- **配件涨跌对比的是「7 天前」**（历史库每天一个槽位），文案上写「涨跌」而不是「24h 涨跌」；
  历史不足 7 天时会先退到「距今 ≥ 1 天的最早样本」、再退到上一轮快照，并在面板提示里如实写出当前口径；
  全新部署的第一天所有商品都是「—」，要等历史库积累一天才有涨跌值
- **配件规格列由上游键名决定**：PCPartPicker 偶尔改键名，缺字段只会让某列显示「—」而不会报错；
  映射表在 `scripts/component-categories.js`，补一行候选键即可

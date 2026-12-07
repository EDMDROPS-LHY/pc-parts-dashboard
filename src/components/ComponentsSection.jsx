import { Fragment, useMemo, useState } from 'react';
import { buildComponentView, formatBasisLabel, SORT_MODES } from '../api/components.js';
import {
  changeClass,
  formatCny,
  formatDateTime,
  formatPercent,
  formatUsd,
  isFlatChange,
  PLACEHOLDER,
} from '../utils/money.js';
import { TableSkeleton } from './Skeleton.jsx';

/** 桌面表格最多展示的规格列数（再多就挤成一团，手机上更放不下） */
const MAX_SPEC_COLUMNS = 4;

/**
 * 规格列在不同断点下的可见性：第一列最重要（几乎总是「核心数 / 芯片组 / 容量」这类关键参数），
 * 所以最先出现；后面几列随宽度逐步展开。顺序错了就会出现「窄屏只看到第 3、4 列」的怪现象。
 *
 * 注意：第一项是**空字符串**（不加隐藏类）—— 取用时必须用 `??` 而不是 `||`。
 * `''` 是 falsy，写成 `SPEC_COLUMN_CLASS[index] || 'hidden 2xl:table-cell'` 会让第一列
 * 在所有 <1536px 的屏幕上被判成「隐藏」，正好把最关键的那一列藏掉（桌面只能看到后两列，
 * 手机上却能看到全部四列的卡片）。这是空值兜底（`??`）与假值兜底（`||`）的经典差别。
 */
const SPEC_COLUMN_CLASS = ['', 'hidden lg:table-cell', 'hidden xl:table-cell', 'hidden 2xl:table-cell'];

/**
 * 取某一列规格的响应式类名。
 * 用函数而不是内联 `||`：把「空字符串是合法值」这件事收在一个地方，避免以后再写错。
 * @param {number} index
 * @returns {string}
 */
function specColumnClass(index) {
  return SPEC_COLUMN_CLASS[index] ?? 'hidden 2xl:table-cell';
}

/**
 * 评分展示：'★ 4.5 · 475 评价'。
 * 评分缺失时只显示占位符，不编造 0 分。
 * @param {{rating: number|null, ratingCount: number|null}} props
 */
function Rating({ rating, ratingCount }) {
  if (rating === null) return <span className="text-slate-600">{PLACEHOLDER}</span>;
  return (
    <span className="inline-flex items-baseline gap-1" title={ratingCount === null ? '' : `${ratingCount} 条评价`}>
      <span aria-hidden="true" className="text-brand-400">
        ★
      </span>
      <span className="text-slate-200 tnum">{rating.toFixed(1)}</span>
      {ratingCount !== null ? <span className="text-[10px] text-slate-500 tnum">({ratingCount})</span> : null}
    </span>
  );
}

/**
 * 异常波动的判定阈值（百分比）。
 *
 * 与 scripts/lib/components-core.js 的 SUSPECT_CHANGE_THRESHOLD 保持一致：
 * 前端 bundle 不能 import scripts/（Node 侧脚本），所以这里再写一份常量。
 * 判定本身仍然只由抓取侧写进快照的 `suspect` 决定，这里只负责文案里的数字。
 */
const SUSPECT_THRESHOLD_PERCENT = 50;

/** 异常波动的强调色：琥珀。刻意不用红绿 —— 红绿表达的是「真的涨/跌」，这里表达的是「这个价可能是脏数据」 */
const SUSPECT_CLASS = 'text-amber-300';

/**
 * 涨跌基准的 tooltip 文案。
 *
 * 为什么必须写出「几天前 + 具体日期」：这一列现在对比的是 7 天前而不是上一轮，
 * 只写「上次 $127.27」会让用户以为是 12 小时前的价格，看到 0.0% 时也无法判断
 * 「是真的没动」还是「基准太近」。退化为上一轮快照时如实写「上一轮」，不含糊。
 *
 * @param {{prevPrice: number|null, prevDate: string|null, days: number|null, suspect?: boolean}} props
 * @returns {string} 空字符串表示没有基准（不显示 tooltip）
 */
function changedFromTitle({ prevPrice, prevDate, days, suspect = false }) {
  if (prevPrice === null) return '';
  const priceText = formatUsd(prevPrice);
  let basis = '';
  if (prevDate) {
    const dayText = Number.isFinite(days) ? `${Math.max(1, Math.round(days))} 天前` : '历史基准';
    basis = `${dayText} ${priceText}（${prevDate}）`;
  } else {
    // 0.5 天说明是「上一轮快照」；连天数都没有（示例数据 / 老版本快照）时只敢写「上次」
    basis = Number.isFinite(days) ? `上一轮 ${priceText}` : `上次 ${priceText}`;
  }
  // 异常行必须把「为什么标黄」说清楚：给出基准与阈值，用户自己能判断哪个价更可疑
  return suspect ? `基准价可能异常：${basis}，单次波动超过 ${SUSPECT_THRESHOLD_PERCENT}%` : basis;
}

/**
 * 涨跌单元格的读屏文本：只有标了「基准价可能异常」才给。
 *
 * 为什么要单独给 aria-label：`⚠` 是纯视觉提示，读屏用户听到「警告符号」毫无意义；
 * 给整格一句完整的话，才等价于视力用户看到的那一眼。
 *
 * @param {{change: number|null, prevDate: string|null, suspect: boolean}} row
 * @returns {string|undefined}
 */
function changeCellLabel(row) {
  if (row.suspect !== true) return undefined;
  const basis = row.prevDate ? `基准 ${row.prevDate}` : '基准上一轮快照';
  return `涨跌 ${formatPercent(row.change)}，基准价可能异常（${basis}，单次波动超过 ${SUSPECT_THRESHOLD_PERCENT}%）`;
}

/**
 * 涨跌展示：涨红跌绿，无基准时显示占位符。
 *
 * 不再画箭头的条件是「按显示精度四舍五入后为 0」——
 * 用 isFlatChange 与 formatPercent 共用同一套四舍五入，避免「0.0% 配绿色下箭头」。
 * 单次波动超过阈值的行改琥珀色并前置 `⚠`：数值一个都不改，只提示「这个基准可能有问题」。
 *
 * `carriedOver` 只影响**没有涨跌时**的占位说明：沿用 / 本轮未刷新的分类要写
 * 「本轮该分类未更新，且取不到 7 天前的基准价」，否则用户会把旧价格当成「首次快照」的新商品。
 *
 * @param {{
 *   change: number|null,
 *   prevPrice: number|null,
 *   prevDate: string|null,
 *   changeBasisDays: number|null,
 *   suspect?: boolean,
 *   carriedOver?: boolean,
 * }} props
 */
function Change({ change, prevPrice, prevDate, changeBasisDays, suspect = false, carriedOver = false }) {
  if (change === null) {
    // 沿用上一轮快照的分类：价格是旧的、基准可能也取不到，必须说清「本轮没更新」，
    // 不能再写「首次快照」——那会让用户以为是新商品
    const title =
      prevPrice !== null
        ? '该商品本次无报价'
        : carriedOver
          ? '本轮该分类未更新，且取不到 7 天前的基准价'
          : '首次快照，暂无对比基准';
    return (
      <span className="text-slate-600" title={title}>
        {PLACEHOLDER}
      </span>
    );
  }
  const flat = isFlatChange(change);
  const title = changedFromTitle({ prevPrice, prevDate, days: changeBasisDays, suspect });
  return (
    <span className={suspect ? SUSPECT_CLASS : changeClass(change)} title={title}>
      {suspect ? (
        <span aria-hidden="true" className="mr-0.5 opacity-80">
          ⚠
        </span>
      ) : null}
      {flat ? '' : `${change > 0 ? '▲' : '▼'} `}
      {formatPercent(change)}
    </span>
  );
}

/**
 * 人民币折算次行的样式（表格用）。
 *
 * text-[10px] + 灰：这行是**参考值**，视觉权重必须明显低于美元主价，
 * 否则国内用户会先看到 ≈¥ 那一行、把它当成本页的主口径。
 * whitespace-nowrap：`≈¥18,002` 一旦被拆成两行，价格列的纵向节奏就乱了。
 */
const CNY_HINT_CLASS = 'block text-[10px] font-normal text-slate-500 tnum whitespace-nowrap';

/**
 * 人民币折算次行（表格与手机卡片共用同一套数字与同一套合法性判断）。
 *
 * 为什么要单独一个组件：桌面表格和手机卡片是两条独立的渲染路径，
 * 折算逻辑写两遍迟早会出现「表格按汇率算了、卡片忘了算」的不一致；
 * 而口径（取整、千分位、≈ 前缀）必须两边一模一样。
 *
 * `aria-hidden`：读屏会把主价念一遍，再念一遍折算值纯属噪音 ——
 * 美元价才是这个板块的真实报价，人民币只是给国内用户的量级参考。
 *
 * `price === null` 时不渲染：那里主价已经是「—」，
 * 再补一个「≈¥—」等于告诉用户「这个价折算失败」，而事实是**这个商品没有报价**。
 *
 * `price < 0` 时同样整行不渲染：负价是脏数据，主价 `-$3.00` 本身已经是可疑信号，
 * 而 `formatCny` 对负值会返回 `—` —— 那样价格列下方就挂了一条孤零零的横杠，
 * 既不是数字也不像占位，等于在同一个格子里制造第二处疑问。
 * 与 `fx` 缺失时一致：不可信的东西干脆不显示，只留下那条真正有信息量的主价。
 *
 * @param {{price: number|null, rate: number|null}} props rate 为 null 表示快照没有可用汇率
 */
function CnyHint({ price, rate }) {
  if (price === null || price < 0 || rate === null) return null;
  return (
    <span aria-hidden="true" className={CNY_HINT_CLASS}>
      {formatCny(price, rate)}
    </span>
  );
}

/**
 * 外链图标（型号详情页）。
 * @param {{href: string, label: string}} props
 */
function ExternalLink({ href, label }) {
  if (!href) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={`在 PCPartPicker 查看 ${label}`}
      aria-label={`在 PCPartPicker 查看 ${label}（新窗口）`}
      className="inline-flex h-5 w-5 items-center justify-center rounded text-slate-500 transition hover:bg-brand-500/10 hover:text-brand-300"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="h-3 w-3"
        aria-hidden="true"
      >
        <path d="M14 4h6v6" />
        <path d="M20 4l-8 8" />
        <path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" />
      </svg>
    </a>
  );
}

/**
 * 全品类配件行情板块（美国零售价 · USD + 人民币折算参考值）。
 *
 * 为什么单独成一个全宽板块、而不是塞进上面三栏：
 * 上面三栏的口径是「三市场在售要价中位数」（含闲鱼人民币），本板块是「美国零售最低价（USD）」，
 * 两者混在同一张表里会让人误以为都是国内价。独立板块 + 标题里写明「美国零售价 · USD」，
 * 是让用户第一眼就知道口径不同的最低成本做法。
 *
 * 价格列的两行是有主次的：美元价是**真实报价**，`≈¥` 只是按当日汇率折算的参考值。
 * 所以次行一律更小更灰、且不参与排序筛选（同一个汇率下按美元排与按人民币排等价）。
 *
 * 组件内部自己管分类 / 搜索 / 品牌 / 排序四项状态，**不碰 App 的 market 状态** ——
 * 切闲鱼 / eBay 不应该影响这个板块，反之亦然。
 *
 * @param {{
 *   data?: object|null,
 *   isSample?: boolean,
 *   error?: string|null,
 *   status?: 'loading'|'ready'|'error',
 *   onRetry?: () => void,
 * }} props
 */
export default function ComponentsSection({
  data = null,
  isSample = false,
  error = null,
  status = 'ready',
  refreshing = false,
  onRetry,
}) {
  const [categoryKey, setCategoryKey] = useState('');
  const [query, setQuery] = useState('');
  const [brand, setBrand] = useState('all');
  const [sort, setSort] = useState('');

  const view = useMemo(
    () => buildComponentView(data, { categoryKey, brand, query, sort }),
    [data, categoryKey, brand, query, sort]
  );

  // 首次加载：用与表格同尺寸的骨架，避免数据回来时页面跳动
  if (status === 'loading' && !data) {
    return <TableSkeleton rows={6} />;
  }

  const activeKey = view.activeCategory?.key || '';
  const specLabels = view.specLabels.slice(0, MAX_SPEC_COLUMNS);
  const groups = [];
  view.categories.forEach((category) => {
    if (!groups.some((group) => group.id === category.group)) {
      groups.push({ id: category.group, label: category.groupLabel });
    }
  });

  const handleCategoryChange = (nextKey) => {
    setCategoryKey(nextKey);
    // 切分类时把品牌退回「全部」：品牌集合是按分类动态取的，
    // 留着上一个分类的品牌会让新分类直接显示成空表
    setBrand('all');
  };

  const emptyText = view.hasItems
    ? '当前分类的已收录配件中没有匹配结果。试试缩短关键词或清除筛选。'
    : '该分类暂无数据';
  const catalogTotal = view.activeCategory?.total;
  const catalogIncomplete = !isSample && (catalogTotal == null || catalogTotal > view.totalRows);
  const catalogUrl = activeKey ? `https://pcpartpicker.com/products/${encodeURIComponent(activeKey)}/` : '';

  // 涨跌口径提示：看板里「涨跌」到底是跟几天前比，必须写出来，而且必须和**行内 tooltip 同一个天数**。
  // 历史库不足 7 天时实际基准是 4 天前（12-03），若这里还写死 windowDays 就会出现
  // 「表头说 7 天、每行说 4 天」的自相矛盾 —— 所以统一交给 formatBasisLabel 产出。
  const basisLabel = formatBasisLabel(view.changeBasis);
  // 该分类本轮抓取失败、沿用上一次快照：用于把「取不到基准」的 tooltip 说清楚
  const carriedOver = view.activeCategory?.carriedOver === true;
  // 汇率整块不可用时一律为 null：页面既不显示次行、也不提折算（写「汇率不可用」会让用户以为页面坏了）
  const fx = view.fx;
  const fxRate = fx ? fx.rate : null;

  return (
    <section className="panel p-4" aria-label="全品类配件行情">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="panel-title">全品类配件行情</h2>
          {/*
            text-balance：390px 下这行会折成 2 行，浏览器默认折行会把「7 天前」拆成「7 天 / 前」
            （中文没有词间空格，任意两个汉字之间都是断点）。所以要把整句短语锁进 whitespace-nowrap。

            但**分隔符前面那个空格必须留在锁行元素外面**：如果连空格一起锁住，
            「更新」后面就没有合法断点了，浏览器会退回去把「更新」拆成「更 / 新」
            ——根据 U+00B7 前不允许断行的规则，390px 实测就是这么断的。
            现在的写法是「普通文本空格 + span 内以 · 开头的短语」，换行时「 · 涨跌对比 …」
            整体搬到下一行（与 Header.jsx 里「（闲鱼 · eBay · 日亚）」同一套思路）。
          */}
          <p className="panel-hint text-balance">
            美国零售价 · USD · PCPartPicker，每 12 小时更新
            {basisLabel.phrase ? (
              <>
                {' '}
                <span className="whitespace-nowrap">{`· ${basisLabel.phrase}`}</span>
              </>
            ) : null}
            {view.activeCategory ? (
              <>
                {' '}
                <span className="whitespace-nowrap">
                  {`· ${view.activeCategory.name} ${view.quotedCount}/${view.totalRows} 款有报价`}
                </span>
              </>
            ) : null}
            {/*
              折算口径短语：写法与上面两段**完全一致**（空格留在 span 外、`· ` 写在 span 内）。
              U+00B7 前面不允许断行，若把前导空格一起锁进 nowrap，短语前面就没有合法断点了，
              浏览器会退回去拆汉字（390px 会把「更新」拆成「更 / 新」）。
              fx 为 null 时整段不渲染 —— 不写「汇率不可用」，那会让用户以为页面坏了。
            */}
            {fx ? (
              <>
                {' '}
                <span className="whitespace-nowrap">{`· ${fx.label}`}</span>
              </>
            ) : null}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {/*
            可见文字保持「美国零售价 · USD」不变（窄屏 chip 挤不下更长的文案），
            但 tooltip 必须把人民币那一行的性质说清楚：折算参考值 ≠ 国内成交价。
          */}
          <span
            className="chip border-amber-400/30 bg-amber-500/10 text-amber-200"
            title="价格为 PCPartPicker 美国零售最低价；人民币为按当日汇率折算的参考值，非国内成交价"
          >
            美国零售价 · USD
          </span>
          {view.generatedAt ? (
            <span className="text-[10px] text-slate-500 tnum">{formatDateTime(view.generatedAt)}</span>
          ) : null}
        </div>
      </div>

      {isSample ? (
        <p
          role="status"
          className="mb-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-200"
        >
          当前为配件示例数据（非真实行情）
          {error ? `：${error}` : ''}。配置 APISH_KEY 后由 GitHub Actions 每 12 小时自动更新。
        </p>
      ) : null}

      {error && !isSample ? (
        <div
          role="alert"
          className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-[11px] text-rose-200"
        >
          <span>{data ? '配件行情重新加载失败，仍显示上次成功加载的报价' : '配件数据加载失败'}：{error}</span>
          {typeof onRetry === 'function' ? (
            <button type="button" onClick={onRetry} disabled={refreshing} className="btn-ghost px-2 py-1 text-[10px]">
              {refreshing ? '重试中…' : '重试'}
            </button>
          ) : null}
        </div>
      ) : null}

      {/* 分类 Tab：核心配件 / 外设两组，横向可滚动（分类多时不会撑破布局） */}
      <div
        role="tablist"
        aria-label="配件分类"
        className="scrollbar-thin mb-3 flex items-center gap-1 overflow-x-auto pb-1"
      >
        {groups.map((group) => (
          <Fragment key={group.id}>
            <span className="shrink-0 select-none pl-1 pr-1 text-[10px] uppercase tracking-wider text-slate-600">
              {group.label}
            </span>
            {view.categories
              .filter((category) => category.group === group.id)
              .map((category) => (
                <button
                  key={category.key}
                  type="button"
                  role="tab"
                  aria-selected={category.key === activeKey}
                  onClick={() => handleCategoryChange(category.key)}
                  className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                    category.key === activeKey
                      ? 'border-brand-400/40 bg-brand-500/15 text-brand-200'
                      : 'border-white/10 bg-white/5 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {category.name}
                  <span className="ml-1 text-[10px] text-slate-500 tnum">{category.count}</span>
                </button>
              ))}
          </Fragment>
        ))}
      </div>

      {view.activeCategory ? (
        <p id="component-search-scope" className="mb-2 text-xs text-slate-400" aria-live="polite">
          搜索仅限当前分类的{isSample ? '示例数据' : '本站已收录型号'}。{view.activeCategory.name}：
          {view.totalRows.toLocaleString('zh-CN')} 款{!isSample && catalogTotal != null ? ` / 来源目录 ${catalogTotal.toLocaleString('zh-CN')} 款` : ''}。
          {query.trim() || view.brand !== 'all' ? ` 当前匹配 ${view.rows.length} 款。` : ''}
          {catalogIncomplete && catalogUrl ? (
            <a href={catalogUrl} target="_blank" rel="noopener noreferrer" className="ml-1 text-brand-300 underline underline-offset-2">
              查看来源目录（新窗口）
            </a>
          ) : null}
        </p>
      ) : null}

      {/* 工具条：搜索 / 品牌 / 排序 */}
      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        <label className="relative flex-1">
          <span className="sr-only">搜索配件型号或规格</span>
          <input
            type="search"
            value={query}
            aria-describedby={view.activeCategory ? 'component-search-scope' : undefined}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索型号或规格，如 9800X3D / DDR5 / 165 Hz"
            className="w-full rounded-xl border border-white/10 bg-slate-950/60 px-3 py-1.5 text-xs text-slate-200 placeholder:text-slate-600 focus:border-brand-400/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400/40"
          />
        </label>

        <label className="flex items-center gap-1 text-[11px] text-slate-500">
          <span className="sr-only">品牌筛选</span>
          <select
            value={view.brand}
            onChange={(event) => setBrand(event.target.value)}
            className="rounded-xl border border-white/10 bg-slate-950/60 px-2 py-1.5 text-[11px] text-slate-200 focus:border-brand-400/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400/40"
          >
            <option value="all">全部品牌</option>
            {view.brands.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>

        <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-slate-950/60 p-0.5">
          {SORT_MODES.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => setSort(option.id)}
              aria-pressed={view.sort === option.id}
              className={`rounded-md px-2 py-1 text-[10px] font-medium transition ${
                view.sort === option.id ? 'bg-brand-500/20 text-brand-300' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      <div role="tabpanel" aria-label={view.activeCategory ? view.activeCategory.name : '配件列表'}>
        {view.rows.length === 0 ? (
          <p className="rounded-xl border border-white/5 bg-slate-950/40 px-3 py-10 text-center text-[11px] text-slate-500">
            {emptyText}
          </p>
        ) : (
          <>
          {/* 桌面 / 平板：表格 */}
          {/* 表格用 table-fixed：列宽由 thead 的百分比决定，内容再长也只会被 truncate 截断，
              不会把表撑宽 —— 这是「恢复第一列后 1440/1024 仍不出现横向滚动」的关键。
              auto layout 下 td 的 max-width 会被忽略，型号名会把列顶到 470px 宽。 */}
          <div className="hidden max-h-[460px] overflow-auto rounded-xl border border-white/5 md:block">
            <table className="w-full table-fixed border-collapse text-[11px]">
              <thead className="sticky top-0 z-10 bg-slate-900/95 backdrop-blur">
                <tr className="text-left text-[10px] uppercase tracking-wider text-slate-500">
                  {/* 列宽策略（table-fixed 下由这里决定，目的是「第一列常显 + 永不横向溢出」）：
                      型号 30%、规格列 120px、价格/涨跌/评分/外链固定 px，剩余空间由浏览器按列均摊。
                      这样窄屏（1024 只剩两列规格）不会把空白全堆到最后一个空列上（那样会出现
                      200px 的空外链列），宽屏也不会让「8」这种值独占 247px。 */}
                  <th scope="col" className="w-[30%] px-2 py-2 font-medium">
                    型号
                  </th>
                  {specLabels.map((label, index) => (
                    <th
                      key={label}
                      scope="col"
                      className={`w-[120px] px-2 py-2 font-medium ${specColumnClass(index)}`}
                    >
                      {label}
                    </th>
                  ))}
                  <th scope="col" className="w-[84px] px-2 py-2 text-right font-medium">
                    价格
                  </th>
                  <th scope="col" className="w-[76px] px-2 py-2 text-right font-medium" title={basisLabel.headerTitle}>
                    涨跌
                  </th>
                  <th scope="col" className="w-[86px] px-2 py-2 text-right font-medium">
                    评分
                  </th>
                  <th scope="col" className="w-[34px] px-2 py-2" />
                </tr>
              </thead>
              <tbody>
                {view.rows.map((row) => (
                  <tr key={row.id} className="border-t border-white/5 transition hover:bg-white/5">
                    <td className="px-2 py-1.5">
                      <span className="flex items-center gap-1.5">
                        <span
                          aria-hidden="true"
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                            row.price !== null ? 'bg-brand-400' : 'bg-slate-600'
                          }`}
                        />
                        {/* min-w-0 是 truncate 生效的前提：flex 子项默认 min-width:auto，
                            不加就不会被压缩，省略号永远不出现，列宽也就压不住 */}
                        <span className="min-w-0 truncate text-slate-200" title={row.name}>
                          {row.name}
                        </span>
                        <span className="shrink-0 rounded bg-white/5 px-1 text-[9px] text-slate-500">{row.brand}</span>
                      </span>
                    </td>
                    {specLabels.map((label, index) => (
                      <td
                        key={label}
                        className={`truncate px-2 py-1.5 text-slate-400 ${specColumnClass(index)}`}
                        title={row.specs[label] || ''}
                      >
                        {row.specs[label] || PLACEHOLDER}
                      </td>
                    ))}
                    {/*
                      价格列：美元主价（原样式不变）+ 人民币折算次行。
                      主价永远是第一眼看到的那一行 —— 这里没有币种切换，USD 才是真实报价。
                    */}
                    <td className="cell-num px-2 py-1.5 text-slate-100">
                      {formatUsd(row.price)}
                      <CnyHint price={row.price} rate={fxRate} />
                    </td>
                    <td className="cell-num px-2 py-1.5" aria-label={changeCellLabel(row)}>
                      <Change
                        change={row.change}
                        prevPrice={row.prevPrice}
                        prevDate={row.prevDate}
                        changeBasisDays={row.changeBasisDays}
                        suspect={row.suspect}
                        carriedOver={carriedOver}
                      />
                    </td>
                    <td className="cell-num px-2 py-1.5">
                      <Rating rating={row.rating} ratingCount={row.ratingCount} />
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      <ExternalLink href={row.url} label={row.name} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* 手机：卡片列表（4 列动态规格在窄屏用表格必然横向溢出，直接换成卡片） */}
          <ul className="flex flex-col gap-2 md:hidden">
            {view.rows.map((row) => (
              <li key={row.id} className="rounded-xl border border-white/5 bg-slate-950/40 p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-slate-200" title={row.name}>
                      {row.name}
                    </p>
                    <p className="mt-0.5 flex items-center gap-1 text-[10px] text-slate-500">
                      <span className="rounded bg-white/5 px-1">{row.brand}</span>
                      <Rating rating={row.rating} ratingCount={row.ratingCount} />
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="cell-num text-sm font-semibold text-slate-100">{formatUsd(row.price)}</p>
                    {/*
                      手机卡片的折算次行不加额外 margin：卡片里本来就挤，
                      靠 10px 行高自然叠在主价下面即可（多一行 margin 会把卡片撑高半屏）。
                    */}
                    <CnyHint price={row.price} rate={fxRate} />
                    <p className="cell-num text-[10px]" aria-label={changeCellLabel(row)}>
                      <Change
                        change={row.change}
                        prevPrice={row.prevPrice}
                        prevDate={row.prevDate}
                        changeBasisDays={row.changeBasisDays}
                        suspect={row.suspect}
                        carriedOver={carriedOver}
                      />
                    </p>
                  </div>
                </div>

                {specLabels.some((label) => row.specs[label]) ? (
                  <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[10px]">
                    {specLabels.map((label) =>
                      row.specs[label] ? (
                        <div key={label} className="flex min-w-0 items-baseline gap-1">
                          <dt className="shrink-0 text-slate-500">{label}</dt>
                          <dd className="truncate text-slate-300" title={row.specs[label]}>
                            {row.specs[label]}
                          </dd>
                        </div>
                      ) : null
                    )}
                  </dl>
                ) : null}

                <div className="mt-2 flex justify-end">
                  <ExternalLink href={row.url} label={row.name} />
                </div>
              </li>
            ))}
          </ul>
          </>
        )}
      </div>

      <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-slate-600">
        <span>
          口径：{view.note || '美国零售价（最低价），非中国行情，不含运费税费'}
        </span>
        <span className="text-slate-700">·</span>
        <a
          className="text-slate-500 hover:text-brand-300 hover:underline"
          href={view.source.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          数据来源 {view.source.name}
        </a>
        <span className="text-slate-700">·</span>
        <span>与上方显卡 / 内存的三市场行情口径不同，请勿直接对比</span>
      </p>
    </section>
  );
}

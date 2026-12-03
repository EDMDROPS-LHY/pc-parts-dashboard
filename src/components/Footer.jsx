import { formatDateTime } from '../utils/money.js';

/**
 * 页脚：数据来源、口径声明、快照时间。
 *
 * 口径声明不是可选项：VRAMGlass 给的是「在售要价的中位数」，
 * 不是成交价。把要价当成交价会直接影响用户的砍价判断，
 * 所以这里连同「来源 + 可点链接 + 市场 + 日期」一起写清楚。
 *
 * @param {{generatedAt: string|null, isSample: boolean, sourceUrl: string}} props
 */
export default function Footer({ generatedAt, isSample, sourceUrl = 'https://vramglass.com' }) {
  return (
    <footer className="panel mt-1 px-4 py-3 text-[11px] leading-relaxed text-slate-500">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
        <p className="max-w-3xl">
          数据来源：
          <a
            className="text-brand-400 hover:text-brand-300 hover:underline"
            href={sourceUrl}
            target="_blank"
            rel="noreferrer noopener"
          >
            VRAMGlass
          </a>
          （显卡与内存条价格指数，数据取自 eBay 美国、闲鱼、日本亚马逊，每 6 小时更新）
        </p>
        <p className="text-slate-600">快照时间：{generatedAt ? formatDateTime(generatedAt) : '—'}</p>
      </div>
      <p className="mt-1 text-slate-600">
        口径说明：展示的是<b className="text-slate-500">在售要价的中位数</b>
        ，不是成交价；区间为四分位 q1–q3；各市场货币不同（闲鱼 ¥ CNY / eBay $ USD / 日亚 ¥ JPY），
        不做汇率换算，跨市场比较请以每 GB 美元单价为参考。
      </p>
      <p className="mt-1 text-slate-600">
        下方「全品类配件行情」（CPU / 主板 / 固态 / 电源 / 机箱 / 散热 / 显示器 / 键鼠 / 耳机）来自
        <a
          className="text-brand-400 hover:text-brand-300 hover:underline"
          href="https://pcpartpicker.com"
          target="_blank"
          rel="noreferrer noopener"
        >
          PCPartPicker
        </a>
        （经 api.sh），是<b className="text-slate-500">美国零售最低价（USD）</b>
        ，非中国行情、不含运费税费，与上述三市场口径不同，请勿直接对比。
      </p>
      <p className="mt-1 text-slate-600">
        本看板仅呈现聚合价格统计，不展示卖家个人信息，也不提供代购或交易功能。
      </p>
      {isSample ? (
        <p className="mt-1 text-amber-500/80">
          当前为示例数据（非真实行情），接入 VRAMGlass API key 后由 GitHub Actions 每 6 小时自动更新。
        </p>
      ) : null}
    </footer>
  );
}

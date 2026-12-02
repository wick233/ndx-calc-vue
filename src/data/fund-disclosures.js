const southernPdf = path => `https://www.nffund.com/main/files/${path}.pdf`;
const directOffer = ['直销申购优惠公告', southernPdf('2026/07/29/169512935699')];
const southernLimits = ['南方基金业务状态及限额', 'https://www.nffund.com/new/transaction-guide/product-status-and-limits.html'];
const shortHoldRedemption = '赎回费：持有未满 7 天 1.50%，满 7 天免赎回费。';
const appPurchase = '南方基金 App 符合条件的申购和定投免申购费（固定费用除外）。';
const netValueRule = '场外申购和赎回按有效申请日收市后计算的基金净值计价。';
const nasdaqTrading = `${netValueRule} 境外市场休市时可能暂停申赎，确认和到账时间以南方基金 App 显示为准。`;
const nasdaqTracking = {
  description: 'A 类和 I 类是同一基金的不同份额，共用一套投资组合。基金原则上按纳斯达克 100 指数的成份股和权重复制，随指数调整。科技公司权重可能较高。',
  methodology: 'https://indexes.nasdaq.com/docs/Methodology_NDX.pdf',
};

function nasdaqLimit(amount, date, notice) {
  return {
    text: `单日每个基金账户累计 ${amount} 元，同一份额类别的申购、定投和转换转入合并计算。超过限额的申请可能部分确认或被拒绝。`,
    date,
    notice: southernPdf(notice),
  };
}

const nasdaqPortfolio = {
  date: '2026-09-30',
  report: southernPdf('2026/10/26/167131493004'),
  groups: [{
    title: '主要持仓（占本基金净资产）',
    rows: [
      ['NVDA · 英伟达', 7.60], ['AAPL · 苹果', 6.71], ['MSFT · 微软', 5.26],
      ['MU · 美光科技', 4.58], ['AMD · 超威半导体', 3.81], ['AMZN · 亚马逊', 3.71],
      ['META · Meta Platforms', 2.98], ['GOOGL · Alphabet A 类', 2.79],
      ['GOOG · Alphabet C 类', 2.60], ['TSLA · 特斯拉', 2.57], ['Invesco Nasdaq 100 ETF', 2.54],
    ],
  }],
};

export const fundPresets = [
  {
    code: '008163', name: '南方标普红利低波50ETF联接A', listed: false,
    fees: { management: '0.50%', custody: '0.10%', sales: '0.00%' },
    purchase: appPurchase,
    standardPurchase: '标准申购费：不足 100 万元 1.20%，100 万至不足 300 万元 0.80%，300 万至不足 500 万元 0.40%，500 万元及以上每笔 1,000 元。',
    redemption: shortHoldRedemption,
    limit: {
      text: '500 万元限额仅适用于非个人投资者，按单日每个基金账户合计申购、定投和转换转入金额。个人投资者请查看南方基金 App 的当日额度。',
      date: '2026-12-02',
      notice: southernPdf('2026/12/01/050909991615'),
    },
    trading: `${netValueRule} 正常情况下 T+1 日内确认，到账时间以销售渠道为准。`,
    tracking: {
      description: '基金主要通过 515450 跟踪标普中国 A 股大盘红利低波 50 指数。指数按股息率和波动率等公开规则筛选成份股，目标 ETF 随指数调整。',
      methodology: 'https://www.spglobal.com/spdji/zh/documents/methodologies/methodology-sp-low-volatility-high-dividend-indices-chinese.pdf',
    },
    feeNote: '投资于目标 ETF 的部分免收本联接基金的管理费和托管费。',
    feeSource: southernPdf('2026/11/26/845991546970'),
    extraSources: [directOffer, southernLimits, ['招募说明书', southernPdf('2026/11/27/673199484780')]],
    portfolio: {
      date: '2026-09-30',
      report: southernPdf('2026/10/26/167086166334'),
      groups: [
        {
          title: '联接基金直接持仓（占联接基金净资产）',
          rows: [['515450 · 南方标普中国A股大盘红利低波50ETF', 91.44]],
        },
        {
          title: '目标 ETF 前十大股票（占目标 ETF 净资产）',
          rows: [
            ['格力电器', 3.66], ['雅戈尔', 3.09], ['五粮液', 3.04], ['双汇发展', 3.02],
            ['伊利股份', 2.88], ['中国建筑', 2.74], ['宝钢股份', 2.72], ['中国移动', 2.68],
            ['中国电信', 2.66], ['美的集团', 2.62],
          ],
          report: southernPdf('2026/10/26/167237484562'),
        },
      ],
    },
  },
  {
    code: '021000', name: '南方纳斯达克100指数发起（QDII）I', listed: false,
    fees: { management: '0.50%', custody: '0.15%', sales: '0.10%' },
    purchase: 'I 类份额免申购费。',
    redemption: shortHoldRedemption,
    limit: nasdaqLimit(200, '2026-07-21', '2026/07/20/267420143677'),
    trading: nasdaqTrading,
    tracking: nasdaqTracking,
    feeNote: 'I 类销售服务费标准为 0.10%/年。南方基金直销优惠为 0.01%/年，优惠以最新公告为准。',
    feeSource: southernPdf('2026/10/20/854348079303'),
    extraSources: [['销售服务费优惠披露', southernPdf('2026/08/28/222967342369')], southernLimits],
    portfolio: nasdaqPortfolio,
  },
  {
    code: '016452', name: '南方纳斯达克100指数发起（QDII）A', listed: false,
    fees: { management: '0.50%', custody: '0.15%', sales: '0.00%' },
    purchase: appPurchase,
    standardPurchase: '标准申购费：不足 100 万元 1.20%，100 万至不足 200 万元 0.80%，200 万至不足 500 万元 0.40%，500 万元及以上每笔 1,000 元。',
    redemption: shortHoldRedemption,
    limit: nasdaqLimit(10, '2026-07-09', '2026/07/08/015716542930'),
    trading: nasdaqTrading,
    tracking: nasdaqTracking,
    feeSource: southernPdf('2026/10/20/746433865139'),
    extraSources: [directOffer, southernLimits],
    portfolio: nasdaqPortfolio,
  },
  {
    code: '513650', name: '标普500ETF南方', listed: true,
    fees: { management: '0.60%', custody: '0.15%', sales: '0.00%' },
    purchase: '二级市场买卖佣金及最低收费以券商实际收取为准。一级市场申购和赎回的代理券商佣金各不超过 0.20%。',
    limit: {
      text: '场内二级市场买入以 100 份为一手，不适用场外基金的每日申购限额，单笔申报上限按交易所规则执行。一级市场申赎门槛和额度以当日申购赎回清单为准。',
    },
    trading: '在上交所交易时段通过券商按市场价格买卖，支持 T+0，当日买入可当日卖出。交易时注意场内报价相对参考净值的折溢价，以及买卖价差。',
    tracking: {
      description: '基金主要复制标普 500 指数。标普道琼斯指数公司按公开方法维护指数，由指数委员会决定成份股调整。指数覆盖多个行业，部分大型科技股也属于纳斯达克 100。',
      methodology: 'https://www.spglobal.com/spdji/en/documents/methodologies/methodology-sp-us-indices.pdf',
    },
    feeSource: southernPdf('2026/08/11/390245120039'),
    extraSources: [
      ['上交所 ETF 交易规则', 'https://www.sse.com.cn/assortment/fund/etf/question/'],
      ['上交所跨境 ETF 说明', 'https://etf.sse.com.cn/fund/learning/knowledge/c/5704994.shtml'],
      ['场内溢价风险公告', 'https://www.sse.com.cn/disclosure/fund/announcement/c/new/2026-11-27/513650_20261127_SMLU.pdf'],
    ],
    portfolio: {
      date: '2026-09-30',
      report: 'https://www.sse.com.cn/disclosure/fund/announcement/c/new/2026-10-27/513650_20261027_HQQY.pdf',
      groups: [{
        title: '主要股票持仓（占本基金净资产）',
        rows: [
          ['NVDA · 英伟达', 8.25], ['AAPL · 苹果', 7.25], ['MSFT · 微软', 5.68],
          ['AMZN · 亚马逊', 3.65], ['GOOGL · Alphabet A 类', 3.01], ['AVGO · 博通', 2.49],
          ['GOOG · Alphabet C 类', 2.42], ['META · Meta Platforms', 2.39],
          ['MU · 美光科技', 1.80], ['TSLA · 特斯拉', 1.49], ['AMD · 超威半导体', 1.49],
        ],
      }],
    },
  },
];

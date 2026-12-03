const southernPdf = path => `https://www.nffund.com/main/files/${path}.pdf`;
const directOffer = ['直销申购优惠公告', southernPdf('2026/07/29/169512935699')];
const southernLimits = ['南方基金业务状态及限额', 'https://www.nffund.com/new/transaction-guide/product-status-and-limits.html'];
const shortHoldRedemption = '赎回费：持有未满 7 天 1.50%，满 7 天免赎回费。';
const appPurchase = '南方基金 App 符合条件的申购和定投免申购费（固定费用除外）。';
const netValueRule = '场外申购和赎回按有效申请日收市后计算的基金净值计价。';
const nasdaqTrading = `${netValueRule} 境外市场休市时可能暂停申赎，确认和到账时间以南方基金 App 显示为准。`;
const nasdaqPurchaseRules = [
  '交易截止与计价：交易日 15:00 前提交有效申购或定投，按当日净值计价；15:00 后及非交易日顺延至下一开放日。',
  '份额确认：QDII 基金一般于 T+2 个工作日确认份额，确认后可查询盈亏或发起赎回。',
  '节假日安排：若遇美股休市或境内非交易日，基金可能暂停申购与定投，具体以基金公告为准。',
];
const nasdaqRedemptionRules = [
  '赎回计价与到账：交易日 15:00 前提交赎回按当日净值计价；QDII 基金一般 T+2 个工作日确认，资金通常 T+4 至 T+7 个工作日到账。',
  '持有期与费用：按「先进先出」计算持有天数；持有未满 7 天收 1.50% 赎回费，满 7 天免赎回费。',
];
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
    code: '021000', name: '南方纳斯达克100指数发起（QDII）I', listed: false,
    fees: { management: '0.50%', custody: '0.15%', sales: '0.10%' },
    purchase: 'I 类份额免申购费。',
    redemption: shortHoldRedemption,
    limit: nasdaqLimit(200, '2026-07-21', '2026/07/20/267420143677'),
    trading: nasdaqTrading,
    purchaseRules: nasdaqPurchaseRules,
    redemptionRules: nasdaqRedemptionRules,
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
    purchaseRules: nasdaqPurchaseRules,
    redemptionRules: nasdaqRedemptionRules,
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

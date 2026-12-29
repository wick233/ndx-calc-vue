import { TOP100 } from "./top100.js";
import { INDICES, FALLBACK } from "./indices.js";
import { PROFILES } from "./profiles.js";

const RANGES = new Set(["1wk", "1mo", "3mo", "6mo", "1y", "2y", "5y", "max"]);
const INTERVALS = new Set(["1d", "1wk", "1mo"]);
const INDEX_HISTORY = {
  sp500: { ticker: "^GSPC", name: "标普500指数" },
  ndx100: { ticker: "^NDX", name: "纳指100指数" },
};
const LOGO_SOURCES = [
  (s) => `https://financialmodelingprep.com/image-stock/${encodeURIComponent(s)}.png`,
  (s) => `https://assets.parqet.com/logos/symbol/${encodeURIComponent(s)}.png`,
  (s) => `https://companiesmarketcap.com/img/company-logos-64/${encodeURIComponent(s)}.png`,
];

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  });
}
function error(message, status = 400) { return json({ detail: message }, status); }
function urlFor(path, query = {}) {
  const url = new URL(path);
  for (const [key, value] of Object.entries(query)) if (value != null) url.searchParams.set(key, value);
  return url;
}
// The D1 cache is best-effort in both directions: a failed read is a cache miss and a
// failed write (outage, exhausted write quota, missing migration) must not fail a
// response whose data was already fetched upstream.
async function cached(env, key) {
  try {
    const row = await env.DB.prepare("SELECT payload FROM cache WHERE cache_key=? AND expires_at>? ").bind(key, Date.now()).first();
    return row ? JSON.parse(row.payload) : null;
  } catch (e) {
    console.warn(`cache read failed for ${key}: ${e?.message}`);
    return null;
  }
}
async function putCache(env, key, value, ttl = 300) {
  try {
    await env.DB.prepare("INSERT INTO cache(cache_key,payload,expires_at) VALUES(?,?,?) ON CONFLICT(cache_key) DO UPDATE SET payload=excluded.payload,expires_at=excluded.expires_at")
      .bind(key, JSON.stringify(value), Date.now() + ttl * 1000).run();
  } catch (e) {
    console.warn(`cache write failed for ${key}: ${e?.message}`);
  }
}

async function yahooChart(ticker, range, interval) {
  const endpoint = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=${encodeURIComponent(range)}&interval=${encodeURIComponent(interval)}&events=div%2Csplits`;
  const response = await fetch(endpoint, { headers: { "user-agent": "Mozilla/5.0 Top100Dashboard/1.0" } });
  if (!response.ok) throw new Error(`Yahoo Finance HTTP ${response.status}`);
  const payload = await response.json();
  const result = payload?.chart?.result?.[0];
  if (!result) throw new Error(payload?.chart?.error?.description || "Yahoo Finance returned no chart data");
  const quote = result.indicators?.quote?.[0] || {};
  const bars = (result.timestamp || []).map((ts, i) => {
    const date = new Date(ts * 1000).toISOString().slice(0, 10);
    const [open, high, low, close, volume] = [quote.open?.[i], quote.high?.[i], quote.low?.[i], quote.close?.[i], quote.volume?.[i]];
    if ([open, high, low, close].some((n) => !Number.isFinite(n))) return null;
    return { date, open, high, low, close, volume: Number.isFinite(volume) ? volume : 0 };
  }).filter(Boolean);
  return { meta: result.meta || {}, bars };
}

async function getBars(env, ticker, interval, range) {
  const upstreamRange = range === "1wk" ? "5d" : range;
  const cacheKey = `bars:${ticker}:${interval}:${range}`;
  const hit = await cached(env, cacheKey);
  if (hit?.bars?.length) return hit;
  const { meta, bars } = await yahooChart(ticker, upstreamRange, interval);
  if (!bars.length) return { meta, bars: [] };
  const result = { meta, bars };
  await putCache(env, cacheKey, result, 300);
  return result;
}

const TOP100_BY_SYMBOL = new Map(TOP100.map((row) => [row[0], row]));

// Index members that are also in the bundled Top100 reuse its market cap and sector,
// so the list has something to show without a per-company quote request.
function constituentRow(rank, symbol, name, weightPct) {
  const top = TOP100_BY_SYMBOL.get(symbol);
  return { rank, symbol, name, weight_pct: weightPct, market_cap_b: top ? Number(top[2]) : null, sector: top ? top[3] : PROFILES[symbol]?.[0] ?? null };
}

// Returns { rows, live }; live is false when the bundled fallback list was used.
async function indexConstituents(id) {
  if (id === "top100") return { live: true, rows: TOP100.map(([symbol, name, cap, sector], i) => ({ rank: i + 1, symbol, name, weight_pct: null, market_cap_b: Number(cap), sector })) };
  const fallback = FALLBACK[id] || [];
  const candidates = id === "sp500" ? ["https://www.slickcharts.com/sp500"] : ["https://www.slickcharts.com/nasdaq100"];
  for (const source of candidates) {
    try {
      const response = await fetch(source, { headers: { "user-agent": "Mozilla/5.0 Top100Dashboard/1.0" } });
      if (!response.ok) continue;
      const html = await response.text();
      const rows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].slice(1).map((match) => {
        const cells = [...match[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1].replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").trim());
        if (cells.length < 4 || !/^[A-Z][A-Z0-9.-]*$/.test(cells[2])) return null;
        // Yahoo and the bundled lists write share classes with a dash (BRK-B), not a dot.
        const symbol = cells[2].replace(/\./g, "-");
        const parsedWeight = Number.parseFloat(cells[3].replace(/[^0-9.-]/g, ""));
        return constituentRow(Number.parseInt(cells[0], 10) || 0, symbol, cells[1], Number.isFinite(parsedWeight) ? parsedWeight : null);
      }).filter(Boolean);
      if (rows.length) return { live: true, rows };
    } catch { /* use bundled fallback */ }
  }
  return { live: false, rows: fallback.map(([rank, symbol, name]) => constituentRow(rank, symbol, name, null)) };
}

const TENCENT_BATCH_SIZE = 60;
const YAHOO_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
let yahooSession = { cookie: "", crumb: "", expiresAt: 0 };

function toTencentSymbol(symbol) {
  return `us${String(symbol).toUpperCase().replace(/-/g, ".")}`;
}
function fromTencentSymbol(raw) {
  return String(raw).toUpperCase().replace(/\./g, "-");
}
function parseFinite(raw) {
  if (raw == null || raw === "") return null;
  const num = Number(raw);
  return Number.isFinite(num) ? num : null;
}
function decodeQuoteBuffer(buffer) {
  try { return new TextDecoder("gbk").decode(buffer); }
  catch { return new TextDecoder("utf-8").decode(buffer); }
}
function parseTencentQuotes(text) {
  const map = new Map();
  for (const rawLine of String(text || "").split(";")) {
    const match = rawLine.match(/v_us([A-Za-z0-9.]+)="([^"]*)"/);
    if (!match) continue;
    const symbol = fromTencentSymbol(match[1]);
    const parts = match[2].split("~");
    if (parts.length < 46) continue;
    const capYi = parseFinite(parts[45]);
    const price = parseFinite(parts[3]);
    const prevClose = parseFinite(parts[4]);
    const rawDate = parts[30]?.trim().slice(0, 10) || "";
    const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : null;
    const rawChgPct = parseFinite(parts[32]);
    const computedChgPct = (price != null && price > 0 && prevClose != null && prevClose > 0)
      ? Number(((price - prevClose) / prevClose * 100).toFixed(2))
      : null;
    map.set(symbol, {
      symbol,
      name: parts[46]?.trim() || null,
      price: price != null && price > 0 ? price : null,
      prev_close: prevClose != null && prevClose > 0 ? prevClose : null,
      change: parseFinite(parts[31]),
      chg_pct: rawChgPct != null ? rawChgPct : computedChgPct,
      date,
      currency: parts[35]?.trim() || "USD",
      trailing_pe: parseFinite(parts[39]),
      market_cap: capYi != null && capYi > 0 ? capYi * 1e8 : null,
      market_cap_b: capYi != null && capYi > 0 ? Number((capYi / 10).toFixed(2)) : null,
      trailing_eps: parseFinite(parts[47]),
      fifty_two_week_high: parseFinite(parts[48]),
      fifty_two_week_low: parseFinite(parts[49]),
      price_to_book: parseFinite(parts[51]),
      dividend_yield_pct: parseFinite(parts[52]),
    });
  }
  return map;
}
async function fetchTencentQuotes(symbols, fetcher = fetch) {
  const unique = [...new Set(symbols.map((s) => String(s || "").trim().toUpperCase()).filter(Boolean))];
  const merged = new Map();
  if (!unique.length) return merged;
  const chunks = [];
  for (let i = 0; i < unique.length; i += TENCENT_BATCH_SIZE) chunks.push(unique.slice(i, i + TENCENT_BATCH_SIZE));
  await Promise.all(chunks.map(async (chunk) => {
    try {
      const query = chunk.map(toTencentSymbol).join(",");
      const response = await fetcher(`https://qt.gtimg.cn/q=${query}`, { headers: { "user-agent": YAHOO_UA } });
      if (!response.ok) return;
      const text = decodeQuoteBuffer(await response.arrayBuffer());
      for (const [symbol, quote] of parseTencentQuotes(text)) merged.set(symbol, quote);
    } catch { /* partial failures leave remaining symbols intact */ }
  }));
  return merged;
}
async function enrichMarketCaps(rows, fetcher = fetch) {
  if (!rows.length) return { rows, enriched: false };
  const quotes = await fetchTencentQuotes(rows.map((r) => r.symbol), fetcher);
  if (!quotes.size) return { rows, enriched: false };
  let hits = 0;
  const next = rows.map((row) => {
    const capB = quotes.get(row.symbol)?.market_cap_b;
    if (capB != null && capB > 0) {
      hits += 1;
      return { ...row, market_cap_b: capB, capSource: "tencent", capDate: quotes.get(row.symbol).date };
    }
    return row;
  });
  return { rows: next, enriched: hits > 0 };
}
function extractCookieHeader(response) {
  const cookies = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [response.headers.get("set-cookie")].filter(Boolean);
  return cookies.map((c) => c.split(";")[0]).filter(Boolean).join("; ");
}
async function getYahooSession(force = false) {
  if (!force && yahooSession.crumb && yahooSession.expiresAt > Date.now()) return yahooSession;
  const cookieRes = await fetch("https://fc.yahoo.com", { headers: { "user-agent": YAHOO_UA } });
  const cookie = extractCookieHeader(cookieRes);
  if (!cookie) throw new Error("Yahoo session cookie missing");
  const crumbRes = await fetch("https://query1.finance.yahoo.com/v1/test/getcrumb", { headers: { "user-agent": YAHOO_UA, cookie } });
  const crumb = crumbRes.ok ? (await crumbRes.text()).trim() : "";
  if (!crumb) throw new Error(`Yahoo crumb HTTP ${crumbRes.status}`);
  yahooSession = { cookie, crumb, expiresAt: Date.now() + 10 * 60 * 1000 };
  return yahooSession;
}
async function fetchYahooQuoteSummary(symbol, modules) {
  for (const force of [false, true]) {
    const { cookie, crumb } = await getYahooSession(force);
    const endpoint = `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(symbol)}?modules=${encodeURIComponent(modules)}&crumb=${encodeURIComponent(crumb)}`;
    const response = await fetch(endpoint, { headers: { "user-agent": YAHOO_UA, cookie } });
    if (response.status === 401 && !force) continue;
    const body = await response.json();
    const result = body?.quoteSummary?.result?.[0];
    if (!response.ok || !result) throw new Error(body?.quoteSummary?.error?.description || `HTTP ${response.status}`);
    return result;
  }
  throw new Error("Yahoo quoteSummary unauthorized");
}

// Cached constituent list shared by the stocks, quote and rank routes. v2 enriches live
// market_cap_b via Tencent batch quotes so non-TOP100 index members have real market caps.
async function constituents(env, id) {
  const key = `constituents:v2:${id}`;
  const hit = await cached(env, key);
  if (hit?.[0]?.constituentSource) return hit;
  const { rows: rawRows, live } = await indexConstituents(id);
  const { rows, enriched } = await enrichMarketCaps(rawRows.map(row => ({
    ...row,
    constituentSource: id === "top100" || !live ? "bundled" : "slickcharts",
    constituentFallback: !live,
    capSource: row.market_cap_b == null ? null : "bundled",
  })));
  await putCache(env, key, rows, live && enriched ? 6 * 3600 : 600);
  return rows;
}

function companyName(symbol) {
  const top = TOP100_BY_SYMBOL.get(symbol);
  if (top) return top[1];
  for (const rows of Object.values(FALLBACK)) {
    const match = rows.find((row) => row[1] === symbol);
    if (match) return match[2];
  }
  return symbol;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// Preset ranges that can serve a custom date window, shortest first, with the number of
// calendar days back from today each one reliably covers.
const COVERING = [["1mo", 28], ["3mo", 88], ["6mo", 178], ["1y", 360], ["2y", 725], ["5y", 1820]];

// Reads the optional start/end (YYYY-MM-DD) query params. Returns null when no custom
// window was requested, { error } when it is invalid, otherwise { start, end, covering }.
// A custom window is served by slicing the smallest preset range that contains it, so
// it shares the per-ticker cache with the preset buttons instead of adding upstream calls.
function customWindow(url) {
  const start = url.searchParams.get("start");
  if (!start) return null;
  const today = new Date().toISOString().slice(0, 10);
  const end = url.searchParams.get("end") || today;
  const valid = (d) => DATE_RE.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
  if (!valid(start) || !valid(end)) return { error: "日期格式需为 YYYY-MM-DD" };
  if (start > end) return { error: "开始日期不能晚于结束日期" };
  // The page sends dates in the viewer's time zone, which can be a day ahead of UTC.
  if (start > new Date(Date.now() + 86400000).toISOString().slice(0, 10)) return { error: "开始日期不能晚于今天" };
  // 10 extra days so the bar before `start` (the baseline close) is covered across holidays.
  const age = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000 + 10;
  return { start, end, covering: COVERING.find(([, days]) => age <= days)?.[0] || "max" };
}

// Bars inside the window, plus the close of the last bar before it. That earlier close
// is the baseline for the window's change, so a one-day window yields that day's move.
async function windowBars(env, ticker, interval, win) {
  const { bars } = await getBars(env, ticker, interval, win.covering);
  const before = bars.filter((b) => b.date < win.start).at(-1);
  return { bars: bars.filter((b) => b.date >= win.start && b.date <= win.end), prevClose: before ? before.close : null };
}

async function historyResponse(env, ticker, range, interval, displayName = companyName(ticker), win = null) {
  const { bars, prevClose } = win ? await windowBars(env, ticker, interval, win) : { bars: (await getBars(env, ticker, interval, range)).bars, prevClose: null };
  if (!bars.length) throw Object.assign(new Error(win ? "所选日期内没有交易数据" : `${ticker} has no history`), { status: win ? 404 : 502 });
  return { ticker, name: displayName, range: win ? "custom" : range, interval, start: bars[0].date, end: bars.at(-1).date, prev_close: prevClose,
    bars: bars.map((b) => [b.date, b.open, b.close, b.low, b.high, b.volume]) };
}

// An empty custom window is the caller's choice of dates (404), not an upstream failure (502).
function historyError(prefix, e) {
  return e?.status === 404 ? error(e.message, 404) : error(`${prefix}: ${e.message}`, 502);
}

async function stocksRoute(url, env) {
  const index = (url.searchParams.get("index") || "top100").toLowerCase();
  if (!INDICES[index]) return error(`未知指数: ${index}`, 400);
  return json(await constituents(env, index));
}

async function quoteRoute(symbol, env) {
  const key = `quote:v2:${symbol}`;
  const hit = await cached(env, key);
  if (hit) return json(hit);
  const top = TOP100_BY_SYMBOL.get(symbol);
  const known = top || (await constituents(env, "sp500")).some((item) => item.symbol === symbol)
    || (await constituents(env, "ndx100")).some((item) => item.symbol === symbol);
  if (!known) return error(`未知代码: ${symbol}`, 404);
  let result = { ticker: symbol, symbol, marketCap: top ? Number(top[2]) : 0 };
  const tencentQuote = (await fetchTencentQuotes([symbol])).get(symbol);
  if (tencentQuote?.market_cap_b != null) {
    result.marketCap = tencentQuote.market_cap_b;
  } else {
    try {
      const yahoo = await fetchYahooQuoteSummary(symbol, "price");
      const cap = yahoo?.price?.marketCap?.raw;
      if (Number.isFinite(cap)) result.marketCap = cap / 1e9;
    } catch { /* bundled market cap remains a fallback */ }
  }
  await putCache(env, key, result, 900);
  return json(result);
}

// Keep the legacy array and exact row shape unless the caller requests provenance.
function rankResponse(url, rows) {
  if (url.searchParams.get("includeMeta") === "1") return json(rows);
  return json(rows.map(({ rankSource, rankFallback, ...row }) => row));
}

async function rankRoute(url, env) {
  const index = (url.searchParams.get("index") || "top100").toLowerCase();
  if (!INDICES[index]) return error(`未知指数: ${index}`, 400);
  const win = customWindow(url);
  if (win?.error) return error(win.error);
  // Ranking loads history for every constituent, so it is limited to the last year.
  if (win && !["1mo", "3mo", "6mo", "1y"].includes(win.covering)) return error("涨跌榜仅支持最近一年内的日期");
  const range = url.searchParams.get("range") || "1d";
  if (!win && !["1d", "1wk", "1mo", "3mo", "6mo", "1y"].includes(range)) return error("range 需为 1d、1wk、1mo、3mo、6mo 或 1y");
  const key = win ? `rank:${index}:${win.start}:${win.end}` : `rank:${index}:${range}`;
  const hit = await cached(env, key);
  if (hit?.[0] && "rankSource" in hit[0]) return rankResponse(url, hit);
  const members = await constituents(env, index);
  const tencentQuotes = (!win && range === "1d")
    ? await fetchTencentQuotes(members.map((m) => m.symbol))
    : new Map();
  const rows = await Promise.all(members.map(async ({ symbol, name: listedName }) => {
    // The constituent list carries the real company name; companyName() only knows bundled symbols.
    const name = listedName || companyName(symbol);
    if (!win && range === "1d") {
      const tq = tencentQuotes.get(symbol);
      if (tq && tq.price != null && tq.chg_pct != null) {
        return { rankSource: "tencent", rankFallback: false, symbol, name, price: tq.price, prev_close: tq.prev_close, chg_pct: tq.chg_pct, date: tq.date, start_date: null };
      }
    }
    try {
      const { bars, prevClose } = win ? await windowBars(env, symbol, "1d", win)
        : { bars: (await getBars(env, symbol, "1d", range === "1d" ? "1mo" : range)).bars, prevClose: null };
      if (!bars.length || (!win && bars.length < 2)) throw new Error("not enough bars");
      const last = bars.at(-1);
      // Baseline: the close before a custom window, the previous bar for 1d, else the first bar.
      const base = win ? { close: prevClose ?? bars[0].close, date: bars[0].date } : range === "1d" ? bars.at(-2) : bars[0];
      const change = Number(((last.close - base.close) / base.close * 100).toFixed(2));
      return { rankSource: "yahoo", rankFallback: !win && range === "1d", symbol, name, price: last.close, prev_close: base.close, chg_pct: change, date: last.date, start_date: base.date };
    } catch { return { rankSource: null, rankFallback: null, symbol, name, price: null, prev_close: null, chg_pct: null, date: null, start_date: null }; }
  }));
  // A finished custom window does not change, so it can be kept longer than a live ranking.
  await putCache(env, key, rows, win && rows.some((row) => row.chg_pct != null) ? 300 : 60);
  return rankResponse(url, rows);
}

async function compareRoute(url, env) {
  const symbols = [...new Set((url.searchParams.get("symbols") || "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean))];
  const range = url.searchParams.get("range") || "1y";
  if (!symbols.length) return error("symbols 不能为空,逗号分隔");
  if (symbols.length > 15) return error("最多同时对比15家公司");
  if (!RANGES.has(range)) return error("无效的时间范围");
  const key = `compare:${symbols.join(",")}:${range}`;
  const hit = await cached(env, key);
  if (hit) return json(hit);
  const series = {};
  await Promise.all(symbols.map(async (symbol) => {
    try {
      const { bars } = await getBars(env, symbol, "1d", range);
      if (bars.length) {
        const first = bars[0].close, last = bars.at(-1).close;
        series[symbol] = { name: companyName(symbol), data: bars.map((b) => [Date.parse(`${b.date}T00:00:00Z`), b.close]), return_pct: Number(((last - first) / first * 100).toFixed(2)) };
      }
    } catch { /* omit symbols with unavailable history */ }
  }));
  if (!Object.keys(series).length) return error("无可用数据", 404);
  const result = { range, series, comparisonReturns: Object.fromEntries(Object.entries(series).map(([s, v]) => [s, v.return_pct])) };
  await putCache(env, key, result);
  return json(result);
}

// The bundled Chinese profile is applied when the response is built, not when it is
// cached, so editing profiles.js takes effect on the next deploy instead of a day later.
// It wins over the upstream (English) summary and sector; companies without a bundled
// profile keep whatever upstream returned, which may be nothing.
function withProfile(data) {
  const profile = PROFILES[data.ticker];
  if (!profile) return data;
  return { ...data, sector: profile[0], industry: null, business_summary: profile[1] };
}

async function fundamentalsRoute(symbol) {
  const [tencentRes, yahooRes] = await Promise.allSettled([
    fetchTencentQuotes([symbol]),
    fetchYahooQuoteSummary(symbol, "price,summaryDetail,defaultKeyStatistics,financialData,assetProfile"),
  ]);
  const tq = tencentRes.status === "fulfilled" ? tencentRes.value.get(symbol) || null : null;
  const yr = yahooRes.status === "fulfilled" ? yahooRes.value : null;
  const yahooErr = yahooRes.status === "rejected" ? yahooRes.reason?.message : null;
  if (!tq && !yr) {
    const top = TOP100_BY_SYMBOL.get(symbol);
    const fallbackCap = top ? Number(top[2]) * 1e9 : null;
    // No placeholder text: a null summary lets the page hide the section instead of
    // showing a sentence that says nothing.
    return {
      ticker: symbol,
      name: companyName(symbol),
      business_summary: null,
      sector: null,
      industry: null,
      currency: "USD",
      capSource: fallbackCap ? "bundled" : null,
      metrics: fallbackCap ? { market_cap: fallbackCap } : {},
      annual: [],
      dividends: [],
      source_error: `基本面数据源不可用：${yahooErr || "无可用数据"}`,
    };
  }
  const value = (obj, key) => Number.isFinite(obj?.[key]?.raw) ? obj[key].raw : null;
  const pick = (yahooVal, tencentVal) => (yahooVal != null ? yahooVal : tencentVal ?? null);
  const yahooDivYield = value(yr?.summaryDetail, "dividendYield");
  const yahooPayout = value(yr?.summaryDetail, "payoutRatio");
  const metrics = {
    market_cap: pick(value(yr?.price, "marketCap"), tq?.market_cap),
    trailing_pe: pick(value(yr?.summaryDetail, "trailingPE"), tq?.trailing_pe),
    forward_pe: value(yr?.summaryDetail, "forwardPE"),
    price_to_book: pick(value(yr?.defaultKeyStatistics, "priceToBook"), tq?.price_to_book),
    trailing_eps: pick(value(yr?.defaultKeyStatistics, "trailingEps"), tq?.trailing_eps),
    forward_eps: value(yr?.defaultKeyStatistics, "forwardEps"),
    dividend_yield_pct: pick(yahooDivYield == null ? null : yahooDivYield * 100, tq?.dividend_yield_pct),
    dividend_rate: value(yr?.summaryDetail, "dividendRate"),
    payout_ratio_pct: yahooPayout == null ? null : yahooPayout * 100,
    beta: value(yr?.defaultKeyStatistics, "beta"),
    fifty_two_week_high: pick(value(yr?.summaryDetail, "fiftyTwoWeekHigh"), tq?.fifty_two_week_high),
    fifty_two_week_low: pick(value(yr?.summaryDetail, "fiftyTwoWeekLow"), tq?.fifty_two_week_low),
  };
  return {
    ticker: symbol,
    name: yr?.price?.longName || yr?.price?.shortName || tq?.name || companyName(symbol),
    business_summary: yr?.assetProfile?.longBusinessSummary || null,
    sector: yr?.assetProfile?.sector || null,
    industry: yr?.assetProfile?.industry || null,
    currency: yr?.price?.currency || tq?.currency || "USD",
    capSource: value(yr?.price, "marketCap") != null ? "yahoo" : tq?.market_cap != null ? "tencent" : null,
    capDate: value(yr?.price, "marketCap") == null ? tq?.date : null,
    metrics,
    annual: [],
    dividends: [],
    updated_at: Math.floor(Date.now() / 1000),
  };
}

async function logoRoute(symbol) {
  for (const buildUrl of LOGO_SOURCES) {
    try {
      const response = await fetch(buildUrl(symbol), { headers: { "user-agent": "Mozilla/5.0 Top100Dashboard/1.0" } });
      const contentType = response.headers.get("content-type") || "";
      if (response.ok && contentType.startsWith("image/")) return new Response(response.body, { headers: { "content-type": contentType, "cache-control": "public, max-age=86400" } });
    } catch { /* try next provider */ }
  }
  const letter = symbol[0] || "?";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><rect width="48" height="48" fill="#efece6" rx="10"/><text x="24" y="32" font-size="24" text-anchor="middle" fill="#d97757" font-family="Arial" font-weight="bold">${letter}</text></svg>`;
  return new Response(svg, { headers: { "content-type": "image/svg+xml", "cache-control": "public, max-age=86400" } });
}

async function api(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (request.method !== "GET") return error("Method not allowed", 405);
  if (path === "/api/indices") return json(Object.entries(INDICES).map(([id, meta]) => ({ id, ...meta })));
  if (path === "/api/stocks") return stocksRoute(url, env);
  const m = path.match(/^\/api\/(quote|fundamentals|stock|logo)\/([^/]+)$/);
  if (m) {
    const [, kind, raw] = m, symbol = decodeURIComponent(raw).toUpperCase();
    if (!/^[A-Z0-9.^=-]+$/.test(symbol)) return error("Invalid symbol");
    if (kind === "quote") return quoteRoute(symbol, env);
    if (kind === "logo") return logoRoute(symbol);
    if (kind === "fundamentals") {
      // v3: merges Tencent live quotes with crumb-authenticated Yahoo quoteSummary so
      // market_cap and core valuation metrics work without stale 401 cache entries.
      const key = `fundamentals:v3:${symbol}`;
      const force = url.searchParams.get("refresh") === "true";
      const hit = force ? null : await cached(env, key);
      if (hit) return json(withProfile(hit));
      // A failed upstream lookup is retried after 30 minutes rather than pinned for a day.
      try { const result = await fundamentalsRoute(symbol); await putCache(env, key, result, result.source_error ? 1800 : 86400); return json(withProfile(result)); }
      catch (e) { return error(e.message, 502); }
    }
    if (kind === "stock") {
      const win = customWindow(url);
      if (win?.error) return error(win.error);
      const range = url.searchParams.get("range") || "1mo", interval = url.searchParams.get("interval") || "1d";
      if ((!win && !RANGES.has(range)) || !INTERVALS.has(interval)) return error("无效的 range 或 interval");
      try { return json(await historyResponse(env, symbol, range, interval, undefined, win)); }
      catch (e) { return historyError("拉取数据失败", e); }
    }
  }
  if (path === "/api/rank") return rankRoute(url, env);
  if (path === "/api/compare") return compareRoute(url, env);
  if (path === "/api/index-history/" || path.startsWith("/api/index-history/")) {
    const id = path.split("/").at(-1).toLowerCase();
    if (!INDEX_HISTORY[id]) return error("index_id 需为 sp500 或 ndx100");
    const win = customWindow(url);
    if (win?.error) return error(win.error);
    const range = url.searchParams.get("range") || "1y", interval = url.searchParams.get("interval") || "1d";
    if ((!win && !RANGES.has(range)) || !INTERVALS.has(interval)) return error("无效的时间范围或周期");
    try { return json(await historyResponse(env, INDEX_HISTORY[id].ticker, range, interval, INDEX_HISTORY[id].name, win)); }
    catch (e) { return historyError("拉取指数数据失败", e); }
  }
  if (path === "/api/export/" || path.startsWith("/api/export/")) {
    const symbol = decodeURIComponent(path.split("/").at(-1)).toUpperCase();
    const range = url.searchParams.get("range") || "1y", format = url.searchParams.get("fmt") || "csv";
    if (!RANGES.has(range) || !["csv", "json"].includes(format)) return error("无效的 range 或 fmt");
    try {
      const { bars } = await getBars(env, symbol, "1d", range);
      if (!bars.length) return error(`${symbol} 无数据`, 404);
      if (format === "json") return new Response(JSON.stringify(bars), { headers: { "content-type": "application/json", "content-disposition": `attachment; filename="${symbol}.json"` } });
      const lines = ["date,open,high,low,close,volume", ...bars.map((b) => [b.date, b.open, b.high, b.low, b.close, b.volume].join(","))];
      return new Response(`${lines.join("\n")}\n`, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${symbol}.csv"` } });
    } catch (e) { return error(`导出失败: ${e.message}`, 502); }
  }
  return error("Not found", 404);
}

export { parseTencentQuotes, toTencentSymbol, fromTencentSymbol, fetchTencentQuotes, enrichMarketCaps };
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    try { return await api(request, env); }
    catch (e) { return error(e?.message || "Internal error", 500); }
  },
};

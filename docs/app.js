import { unlock, refresh, remembered, forget, logOut, localData } from "./vault.js";
import { Portfolio } from "./portfolio.js";
import { drawMap, extremes } from "./map.js";
import { drawWheel } from "./wheel.js";
import { sortable, applySort } from "./sort.js";
import { Ride, smooth, thin, drawGate, sparkline } from "./ride.js";

const $ = id => document.getElementById(id);
const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
};

const RANGES = { "1D": "today", "1W": "this week", "1M": "in a month", "3M": "in three months", "1Y": "in a year" };
const MODES = { value: "Worth", profit: "Profit" };
const SPANS = { day: "Latest day", week: "Week", bought: "Since you bought" };
const state = { range: "1D", mode: "value", symbol: null, span: "day", days: "", pie: null, slice: null, pieRange: "1W", smooth: false, step: 1, measure: "price", day: "" };
const MEASURES = { price: "Share price", owned: "My shares" };
// Minutes between prices on the 1D and 1W charts.
const STEPS = { 1: "1 minute", 5: "5 minutes", 15: "15 minutes" };
// How far smoothing averages, in minutes either side.
const REACH = { "1D": 12, "1W": 40 };

// Your choices last until you close the tab or lock the site.
const CHOICES = "bhsl-view";
const allowed = { range: v => v in RANGES, pieRange: v => v in RANGES, mode: v => v in MODES, span: v => v in SPANS,
  measure: v => v in MEASURES, smooth: v => typeof v === "boolean", step: v => Number.isInteger(v) && v in STEPS, pie: v => typeof v === "string", days: v => typeof v === "string", day: v => typeof v === "string" };
try {
  const saved = JSON.parse(sessionStorage.getItem(CHOICES)) ?? {};
  for (const [key, valid] of Object.entries(allowed)) if (key in saved && valid(saved[key])) state[key] = saved[key];
} catch { /* storage is off, or was changed by hand */ }
function remember() {
  try {
    sessionStorage.setItem(CHOICES, JSON.stringify(Object.fromEntries(Object.keys(allowed).map(key => [key, state[key]]))));
  } catch { /* storage is off */ }
}

let folio, ride, pies = new Map(), pieRide;

const money = (n, currency = "GBP", digits = 2) => new Intl.NumberFormat("en-GB", {
  style: "currency", currency, currencyDisplay: "narrowSymbol", minimumFractionDigits: digits, maximumFractionDigits: digits,
}).format(n);
const percent = n => `${Math.abs(n * 100).toFixed(1)}%`;
const direction = n => (n > 0.004 ? "up" : n < -0.004 ? "down" : "");
const moved = (n, currency) => `${{ up: "▲ ", down: "▼ " }[direction(n)] ?? ""}${money(Math.abs(n), currency)}`;
const shares = n => `${Number(Math.abs(n).toFixed(4))} ${Math.abs(n) === 1 ? "share" : "shares"}`;
const when = (ms, options) => new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", ...options }).format(ms);
const DATE = { day: "numeric", month: "short", year: "numeric" };
const MINUTE = { weekday: "short", hour: "2-digit", minute: "2-digit" };

function buttons(host, options, key, draw = drawChart) {
  host.replaceChildren(...Object.keys(options).map(id => {
    const b = el("button", "", options === RANGES ? id : options[id]);
    b.type = "button";
    b.dataset.id = id;
    b.onclick = () => { state[key] = id; remember(); draw(); };
    return b;
  }));
}

/** What was bought and sold at one point on the chart, biggest first. */
function tradeList(trades, book) {
  const most = innerWidth <= 720 ? 8 : 16;
  return [["Bought", 1], ["Sold", -1]].flatMap(([verb, sign]) => {
    const groups = new Map();
    for (const t of trades) {
      if (Math.sign(t.quantity) !== sign) continue;
      const g = groups.get(t.symbol) ?? { label: book.label(t.symbol), quantity: 0, gbp: 0 };
      g.quantity += t.quantity;
      g.gbp += t.gbp;
      groups.set(t.symbol, g);
    }
    const list = [...groups.values()].sort((a, b) => b.gbp - a.gbp);
    if (!list.length) return [];
    const total = list.reduce((sum, g) => sum + g.gbp, 0);
    const head = el("p", `tip-head ${sign > 0 ? "bought" : "sold"}`);
    if (list.length === 1) {
      head.append(`${verb} ${shares(list[0].quantity)} of ${list[0].label}`, el("b", "", money(total)));
      return [head];
    }
    head.append(`${verb} ${list.length} stocks`, el("b", "", money(total)));
    const shown = list.length > most ? list.slice(0, most - 1) : list;
    const grid = el("ul", list.length > 4 ? "tip-trades two" : "tip-trades");
    // Fill down the first column, then the second.
    grid.style.setProperty("--rows", Math.ceil((shown.length + (shown.length < list.length)) / (list.length > 4 ? 2 : 1)));
    for (const g of shown) {
      const li = el("li");
      li.append(el("span", "", g.label), el("span", "", money(g.gbp)));
      grid.append(li);
    }
    if (shown.length < list.length) {
      const li = el("li", "more");
      li.append(el("span", "", `${list.length - shown.length} more`),
        el("span", "", money(total - shown.reduce((sum, g) => sum + g.gbp, 0))));
      grid.append(li);
    }
    return [head, grid];
  });
}

/** How a chart writes its axis, times and pop-up. */
function chartFormat(series, currency, book) {
  const label = p => when(p.t, series.daily ? DATE : MINUTE);
  const signed = (v, digits) => `${v < 0 ? "−" : ""}${money(Math.abs(v), currency, digits)}`;
  return {
    label, tick: v => signed(v, series.fine ? 2 : 0),
    time: (t, kind) => when(t, { hour: { hour: "2-digit", minute: "2-digit" }, day: { weekday: "short", day: "numeric" }, date: { day: "numeric", month: "short" }, month: { month: "short" } }[kind]),
    tip: p => ({ value: signed(p.y), time: label(p), trades: tradeList(p.trades ?? [], book) }),
  };
}

/** Applies your price step and smoothing to a minute-by-minute chart, and shows those buttons only where they apply. */
function applyDetail(series, range, host) {
  const button = host.querySelector(".smooth");
  button.parentNode.hidden = series.daily;
  button.setAttribute("aria-pressed", state.smooth);
  host.querySelector(".step-now").textContent = `${state.step}m`;
  host.querySelector(".steps summary").setAttribute("aria-label", `Price every ${STEPS[state.step]}. Change it`);
  for (const b of host.querySelectorAll(".step-menu button")) b.setAttribute("aria-pressed", Number(b.dataset.step) === state.step);
  if (series.daily) return;
  series.points = thin(series.points, state.step);
  if (state.smooth) smooth(series.points, Math.max(1, Math.round(REACH[range] / state.step)));
}

/** The coloured "▲ £1.20 (3%) today" line. */
function changeLine(series, currency, range) {
  const latest = series.points.at(-1).t, isToday = when(latest, DATE) === when(Date.now(), DATE);
  return [
    el("span", direction(series.change), moved(series.change, currency) + (series.base > 0 ? ` (${percent(series.change / series.base)})` : "")),
    // The latest session might not be today, e.g. at the weekend.
    el("span", "", range === "1D" && !isToday ? `on ${when(latest, { weekday: "long", day: "numeric", month: "long" })}` : RANGES[range]),
  ];
}

function drawChart() {
  const { range, symbol } = state;
  const mode = symbol ? "price" : state.mode;
  const series = folio.series(range, symbol, mode);
  const holding = symbol && folio.holding(symbol);
  const currency = holding ? holding.currency : "GBP";
  const last = series.points.at(-1).y;

  $("subject").textContent = holding ? holding.name : mode === "profit" ? "Your profit so far" : "Everything you own";
  $("figure").textContent = `${last < 0 ? "−" : ""}${money(Math.abs(last), currency)}`;
  $("change").replaceChildren(...changeLine(series, currency, range));
  document.querySelector(".sky").classList.toggle("falling", series.change < 0);

  $("back").hidden = !symbol;
  $("modes").hidden = !!symbol;
  for (const [host, value] of [["modes", state.mode], ["ranges", range]])
    for (const b of $(host).children) b.setAttribute("aria-pressed", b.dataset.id === value);
  for (const row of $("holdings").rows) row.classList.toggle("on", row.dataset.symbol === symbol);

  const format = chartFormat(series, currency, folio), { label } = format;
  const what = holding ? `${holding.label} price` : MODES[mode];
  $("ride").setAttribute("aria-label",
    `${what}, ${range}. Now ${$("figure").textContent}, ${direction(series.change) || "level"} ${money(Math.abs(series.change), currency)}. Use the arrow keys to move along the chart.`);
  applyDetail(series, range, document.querySelector("[data-page=ride]"));
  ride.show(series, format);

  $("numbers-head").textContent = what;
  const step = series.daily ? 1 : 30 / state.step;
  $("numbers").replaceChildren(...series.points
    .filter((_, i, all) => (all.length - 1 - i) % step === 0).reverse()
    .map(p => {
      const row = el("tr");
      row.append(el("td", "", label(p)), el("td", "", `${p.y < 0 ? "−" : ""}${money(Math.abs(p.y), currency)}`));
      row.sorts = { when: p.t, value: p.y };
      return row;
    }));
  applySort($("numbers").parentNode);
}

function holdingRows(book, choose) {
  const list = book.holdings();
  const total = list.reduce((sum, h) => sum + h.value, 0);
  return list.map(h => {
    const row = el("tr");
    row.dataset.symbol = h.symbol;
    const pick = el("button", "pick");
    pick.type = "button";
    pick.append(el("b", "", h.label), el("small", "", h.name));
    const first = el("td"); first.append(pick);
    const spark = el("td", "spark-col"); spark.append(sparkline(h.latestDay, h.previousClose));
    const price = el("td", direction(h.dayChange), money(h.price, h.currency));
    price.append(el("small", direction(h.dayChange), `${{ up: "▲ ", down: "▼ " }[direction(h.dayChange)] ?? ""}${percent(h.dayChange / h.previousClose)}`));
    const worth = el("td", direction(h.profit), money(h.value));
    const held = el("small", "", shares(h.quantity));
    held.append(el("span", "share", `, ${percent(h.value / total)}`));
    worth.append(held);
    const profit = el("td", direction(h.profit), moved(h.profit));
    profit.append(el("small", direction(h.profit), percent(h.profit / h.cost)));
    row.append(first, spark, price, worth, profit);
    // Prices are compared in pounds, so dollars and euros sort fairly.
    row.sorts = {
      name: h.label, day: h.dayChange / h.previousClose, price: h.price * book.rate(h, book.now),
      worth: h.value, profit: h.profit, profitPct: h.profit / h.cost,
    };
    row.onclick = () => choose(h.symbol);
    return row;
  });
}

const glideTo = node => node.scrollIntoView({
  behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest",
});

function drawHoldings() {
  $("holdings").replaceChildren(...holdingRows(folio, symbol => {
    state.symbol = state.symbol === symbol ? null : symbol;
    drawChart();
    glideTo(document.querySelector(".sky"));
  }));
  applySort($("holdings").parentNode);
  const sold = folio.realised();
  $("sold").hidden = Math.abs(sold) < 0.005;
  $("sold").textContent = `Profit here covers shares you still own. Past sales ${sold < 0 ? "lost" : "made"} another ${money(Math.abs(sold))}.`;
}

function drawTrades() {
  const thisYear = when(Date.now(), { year: "numeric" });
  $("trades").replaceChildren(...folio.hindsight().map(t => {
    const bought = t.quantity > 0, good = bought ? t.since >= 0 : t.since <= 0, pct = t.then ? t.since / t.then : 0;
    const verdict = bought ? (good ? "Up since you bought" : "Bought high") : (good ? "Fell after you sold" : "Sold low");
    const date = t.ts * 1000, sameYear = when(date, { year: "numeric" }) === thisYear;
    const stock = el("td");
    stock.append(el("b", "", t.label), el("small", "", `${bought ? "Bought" : "Sold"} ${shares(t.quantity)}`));
    const now = el("td", good ? "up" : "down", money(t.now));
    now.append(el("small", good ? "up" : "down", `${{ up: "▲ ", down: "▼ " }[direction(t.since)] ?? ""}${percent(pct)}`));
    const row = el("tr");
    row.append(el("td", "", when(date, sameYear ? { day: "numeric", month: "short" } : DATE)), stock,
      el("td", "wide", money(t.price, t.currency)), el("td", "", money(t.then)), now, el("td", `wide ${good ? "up" : "down"}`, verdict));
    row.sorts = {
      when: date, name: t.label, price: t.price * folio.rate(t, folio.now), then: t.then, now: t.now, pct, verdict,
    };
    return row;
  }));
  applySort($("trades").parentNode);
}

function drawStockMap() {
  const { span } = state;
  for (const b of $("spans").children) b.setAttribute("aria-pressed", b.dataset.id === span);
  const list = folio.holdings();
  const total = list.reduce((sum, h) => sum + h.value, 0);
  const items = list.map(h => ({ ...h, change: folio.moveOf(h, span) }));
  const signed = n => `${n > 0.0005 ? "▲ " : n < -0.0005 ? "▼ " : ""}${percent(n)}`;
  drawMap($("map"), items, h => ({
    title: h.label,
    change: signed(h.change),
    detail: `${money(h.value)}, ${percent(h.value / total)}`,
    label: `${h.name}: ${money(h.value)}, ${percent(h.value / total)} of your money, ${h.change < 0 ? "down" : "up"} ${percent(h.change)}`,
  }), symbol => { state.symbol = symbol; drawChart(); location.hash = "#/ride"; });
  const { rise, fall } = extremes(items);
  $("legend-low").textContent = fall < 0.0005 ? "No falls" : `▼ ${percent(fall)}, biggest fall`;
  $("legend-high").textContent = rise < 0.0005 ? "No rises" : `▲ ${percent(rise)}, biggest rise`;
  $("map-note").textContent = span === "bought"
    ? "Change in pounds since you bought, including currency changes."
    : `Change in share price ${span === "day" ? "since the previous close" : "over the last five trading days"}.`;
}

function drawPie() {
  $("pie-tab").hidden = !pies.size;
  if (!pies.size) return;
  if (!pies.has(state.pie)) state.pie = pies.keys().next().value;
  const book = pies.get(state.pie), list = book.holdings();
  if (!list.some(h => h.symbol === state.slice)) state.slice = null;
  const sum = key => list.reduce((n, h) => n + h[key], 0);
  const value = sum("value"), cost = sum("cost"), profit = value - cost;

  $("pie-name").textContent = state.pie;
  $("pie-choose").hidden = pies.size < 2;
  $("pie-pick").replaceChildren(...[...pies.keys()].map(name => new Option(name, name, false, name === state.pie)));

  drawWheel($("wheel"), list.map(h => ({ ...h, change: h.profit / h.cost })), state.slice, h => {
    const gain = h ? h.profit : profit, part = h ? h.profit / h.cost : profit / cost;
    return {
      name: h ? `${h.label}, ${percent(h.value / value)}` : "Worth", value: money(h ? h.value : value),
      change: `${moved(gain)} (${percent(part)})`, way: direction(gain),
      label: h && `${h.name}: ${money(h.value)}, ${percent(h.value / value)} of the pie, ${gain < 0 ? "down" : "up"} ${percent(part)}`,
    };
  }, symbol => { state.slice = symbol; drawPie(); });

  const today = book.series("1D", null, "value"), ranked = [...list].sort((a, b) => b.profit / b.cost - a.profit / a.cost);
  const stock = h => [el("b", "", h.label), el("span", direction(h.profit), ` ${{ up: "▲", down: "▼" }[direction(h.profit)] ?? ""} ${percent(h.profit / h.cost)}`)];
  const line = changeLine(today, "GBP", "1D");
  const facts = [["You put in", [money(cost)]], ["Profit", [el("span", direction(profit), `${moved(profit)} (${percent(profit / cost)})`)]],
    ["Latest day", [line[0]]], ["Stocks", [String(list.length)]], ["Doing best", stock(ranked[0])], ["Doing worst", stock(ranked.at(-1))]];
  $("pie-facts").replaceChildren(...facts.map(([name, content]) => {
    const box = el("div"), dd = el("dd");
    dd.append(...content);
    box.append(el("dt", "", name), dd);
    return box;
  }));

  // Chart the profit: adding money to a small pie would dwarf every rise and fall.
  const range = state.pieRange, series = book.series(range, null, "profit"), format = chartFormat(series, "GBP", book);
  for (const b of $("pie-ranges").children) b.setAttribute("aria-pressed", b.dataset.id === range);
  $("pie-change").replaceChildren(...changeLine(book.series(range, null, "value"), "GBP", range));
  $("pie-sky").classList.toggle("falling", series.change < 0);
  $("pie-ride").setAttribute("aria-label", `${state.pie} profit, ${range}. Now ${format.tip(series.points.at(-1)).value}. Use the arrow keys to move along the chart.`);
  pieRide ??= new Ride($("pie-ride"), $("pie-tip"));
  applyDetail(series, range, document.querySelector("[data-page=pie]"));
  pieRide.show(series, format);

  $("pie-holdings").replaceChildren(...holdingRows(book, symbol => {
    state.slice = state.slice === symbol ? null : symbol;
    drawPie();
    glideTo($("wheel"));
  }));
  for (const row of $("pie-holdings").rows) row.classList.toggle("on", row.dataset.symbol === state.slice);
  applySort($("pie-holdings").parentNode);
}

function levelRow(name, detail, s, currency, clock, sorts) {
  // Phones only have room for whole pounds on large figures, and the day or the time.
  const phone = innerWidth <= 720, whole = phone ? 1000 : 10000;
  if (phone && clock.weekday) clock = { weekday: "short" };
  const show = n => money(n, currency, n >= whole ? 0 : 2);
  const row = el("tr"), first = el("th", "", name);
  first.scope = "row";
  if (detail) first.append(el("small", "", detail));
  row.sorts = sorts;
  const cell = (key, n, move, t) => {
    const way = move === undefined ? "" : direction(move);
    const td = el("td", way);
    if (way) {
      const arrow = el("i", "arrow", way === "up" ? "▲" : "▼");
      arrow.setAttribute("role", "img");
      arrow.setAttribute("aria-label", way === "up" ? "Higher:" : "Lower:");
      td.append(arrow);
    }
    td.append(show(n));
    const meta = el("span", "meta");
    // The figure minus its move is what it's being compared with.
    const pct = move !== undefined && n !== move ? move / (n - move) : undefined;
    sorts[key] = n * sorts.rate;
    sorts[`${key}Pct`] = pct;
    if (pct !== undefined) meta.append(el("small", `pct ${way}`, percent(pct)));
    if (t) meta.append(el("small", "at", when(t, clock)));
    td.append(meta);
    return td;
  };
  row.append(first, cell("low", s.low.y, s.moves?.low, s.low.t), cell("high", s.high.y, s.moves?.high, s.high.t),
    cell("average", s.average, s.moves?.average), cell("last", s.last, s.moves?.last));
  return row;
}

function drawLevels() {
  const TIME = { hour: "2-digit", minute: "2-digit" };
  const everything = { symbol: null, label: "Everything", currency: "GBP" };
  const list = [everything, ...folio.holdings()];
  const levels = list.map(h => ({ h, ...folio.levels(h.symbol) }));
  const days = levels[0].days, latest = days.at(-1);
  const name = d => when(d.last.t, { weekday: "short", day: "numeric", month: "short" });
  const isToday = d => when(d.last.t, DATE) === when(Date.now(), DATE);

  const rows = (items, shown, clock, inPounds) => items.map(({ h, s }) => {
    // Before New York opens, US stocks still show the day before. Say so.
    const behind = when(s.last.t, DATE) !== when(shown.last.t, DATE);
    return levelRow(h.label, behind ? `${h.name}, ${name(s)}` : h.name,
      { ...s, last: s.last.y }, inPounds ? "GBP" : h.currency, behind ? { weekday: "short", ...clock } : clock,
      // Your whole portfolio stays at the top however the stocks are sorted.
      { name: h.label, pinned: !h.symbol, rate: h.symbol && !inPounds ? folio.rate(h, folio.now) : 1 });
  });

  // One day, with only the stocks you owned on it.
  const shown = days.find(d => d.day === state.day) ?? latest, owned = state.measure === "owned";
  $("today-days").replaceChildren(...days.map(d => {
    const b = el("button", "", isToday(d) ? "Today" : when(d.last.t, { weekday: "short", day: "numeric" }));
    b.type = "button";
    b.setAttribute("aria-pressed", d === shown);
    // The newest day is saved as "latest", so tomorrow it moves on by itself.
    b.onclick = () => { state.day = d === latest ? "" : d.day; remember(); drawLevels(); $("today-days").querySelector("[aria-pressed=true]").focus(); };
    return b;
  }));
  for (const b of $("today-by").children) b.setAttribute("aria-pressed", b.dataset.id === state.measure);
  $("today-title").textContent = isToday(shown) ? "Today" : when(shown.last.t, { weekday: "long", day: "numeric", month: "long" });
  $("today-note").textContent = owned ? "What your shares that day were worth, in pounds." : "Stocks you owned that day, from minute-by-minute prices.";
  $("today-last").textContent = shown === latest ? "Latest" : "Close";
  const that = folio.stocks.map(h => ({ h, held: folio.heldOn(h.symbol, shown.day) })).filter(x => x.held)
    .map(x => ({ ...x, s: folio.levels(x.h.symbol, owned ? x.held : 0).every.findLast(d => d.day <= shown.day) }))
    .filter(x => x.s).sort((a, b) => b.held * b.s.last.y * (owned ? 1 : folio.rate(b.h, b.s.last.t)) - a.held * a.s.last.y * (owned ? 1 : folio.rate(a.h, a.s.last.t)));
  $("levels-day").replaceChildren(...rows([{ h: everything, s: shown }, ...that], shown, TIME, owned));

  $("week-note").textContent = `The last ${days.length} trading days, ${name(days[0])} to ${name(latest)}.`;
  $("week-key").hidden = !levels[0].week.moves;
  $("levels-week").replaceChildren(...rows(levels.map(l => ({ h: l.h, s: l.week })), latest, { weekday: "short", ...TIME }, false));

  const chosen = levels.find(l => l.h.symbol === (state.days || null)) ?? levels[0];
  $("levels-pick").replaceChildren(...list.map(h => new Option(h.label, h.symbol ?? "", false, h.symbol === chosen.h.symbol)));
  $("levels-days").replaceChildren(...[...chosen.days].reverse()
    .map(d => levelRow(name(d), "", { ...d, last: d.last.y }, chosen.h.currency, TIME, { name: d.last.t, rate: 1 })));
  for (const id of ["levels-day", "levels-week", "levels-days"]) applySort($(id).parentNode);
}

function showPage() {
  const pages = [...document.querySelectorAll("[data-page]")];
  const wanted = location.hash.slice(2);
  const page = pages.some(p => p.dataset.page === wanted) && (wanted !== "pie" || pies.size) ? wanted : "ride";
  for (const p of pages) p.hidden = p.dataset.page !== page;
  for (const a of document.querySelectorAll(".tabs a")) {
    if (a.hash === `#/${page}`) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  if (folio && page === "map") drawStockMap();
  scrollTo(0, 0);
}

function render(data) {
  folio = new Portfolio(data);
  // A pie is a small portfolio of its own, made only of the trades it did.
  pies = new Map([...new Set(data.trades.map(t => t.pie).filter(Boolean))].map(name => {
    const trades = data.trades.filter(t => t.pie === name), own = new Set(trades.map(t => t.symbol));
    return [name, new Portfolio({ ...data, trades, instruments: data.instruments.filter(i => i.kind === "fx" || own.has(i.symbol)) })];
  }).filter(([, book]) => book.holdings().length));
  if (state.symbol && !folio.holding(state.symbol)) state.symbol = null;
  $("updated").textContent = `Prices to ${when(data.updated * 1000, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`;
  $("sample").hidden = !data.sample;
  drawHoldings();
  drawTrades();
  drawChart();
  drawStockMap();
  drawPie();
  drawLevels();
}

function open(data) {
  $("gate").hidden = true;
  $("app").hidden = false;
  document.body.classList.remove("locked");
  ride ??= new Ride($("ride"), $("tip"));
  render(data);
  showPage();
  ride.roll();
}

for (const table of document.querySelectorAll("table")) sortable(table);
buttons($("modes"), MODES, "mode");
buttons($("ranges"), RANGES, "range");
buttons($("spans"), SPANS, "span", drawStockMap);
buttons($("today-by"), MEASURES, "measure", drawLevels);
buttons($("pie-ranges"), RANGES, "pieRange", drawPie);
$("pie-pick").onchange = event => { state.pie = event.target.value; state.slice = null; remember(); drawPie(); };
for (const box of document.querySelectorAll(".steps")) {
  const summary = box.querySelector("summary");
  summary.title = "Show a price every 1, 5 or 15 minutes";
  box.querySelector(".step-menu").append(...Object.entries(STEPS).map(([minutes, name]) => {
    const b = el("button", "", name);
    b.type = "button";
    b.dataset.step = minutes;
    b.onclick = () => { state.step = Number(minutes); box.open = false; summary.focus(); remember(); drawChart(); drawPie(); };
    return b;
  }));
  box.addEventListener("keydown", e => { if (e.key === "Escape" && box.open) { box.open = false; summary.focus(); } });
  document.addEventListener("pointerdown", e => { if (!box.contains(e.target)) box.open = false; });
}
for (const button of document.querySelectorAll(".smooth")) {
  button.title = "Averages out the minute-by-minute jumps. The figures stay exact.";
  button.onclick = () => { state.smooth = !state.smooth; remember(); drawChart(); drawPie(); };
}
$("levels-pick").onchange = event => { state.days = event.target.value; remember(); drawLevels(); };
matchMedia("(max-width: 720px)").addEventListener("change", () => folio && drawLevels());
addEventListener("hashchange", showPage);
new ResizeObserver(() => folio && drawStockMap()).observe($("map"));
$("back").onclick = () => { state.symbol = null; drawChart(); $("ranges").firstChild.focus(); };
const forgetChoices = () => { try { sessionStorage.removeItem(CHOICES); } catch { /* storage is off */ } };
$("lock").onclick = async () => { await logOut(); forgetChoices(); location.reload(); };
$("everywhere").onclick = async () => {
  try {
    await logOut(true);
    forgetChoices();
    location.reload();
  } catch (error) {
    $("everywhere-message").textContent = error.message;
  }
};

$("unlock").onsubmit = async event => {
  event.preventDefault();
  $("go").disabled = true;
  $("gate-message").textContent = "";
  try {
    const data = await unlock($("password").value, $("remember").checked);
    $("password").value = "";
    open(data);
  } catch (error) {
    $("gate-message").textContent = error.message;
    $("password").select();
  } finally {
    $("go").disabled = false;
  }
};

drawGate($("gate-ride"));
addEventListener("resize", () => { if (!$("gate").hidden) drawGate($("gate-ride")); });

const here = await localData();
if (here) {
  $("lock").hidden = $("everywhere").hidden = true;
  open(here);
} else {
  try {
    const earlier = await remembered();
    if (earlier) open(earlier);
  } catch (error) {
    $("gate-message").textContent = error.message;
  }
}

// Pick up new prices without a reload.
setInterval(async () => {
  if ($("app").hidden || document.hidden) return;
  try {
    const data = await refresh();
    if (data) render(data);
  } catch (error) {
    if (error.status === 401) { forget(); location.reload(); }
  }
}, 5 * 60 * 1000);

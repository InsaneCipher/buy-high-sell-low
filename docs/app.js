import { unlock, refresh, remembered, forget, logOut, localData } from "./vault.js";
import { Portfolio } from "./portfolio.js";
import { drawMap } from "./map.js";
import { Ride, drawGate, sparkline } from "./ride.js";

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
// The change that gets the strongest colour on the map.
const HEAT = { day: 0.03, week: 0.08, bought: 0.3 };
const state = { range: "1D", mode: "value", symbol: null, span: "day", days: "" };
let folio, ride;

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
    const b = el("button", "", key === "range" ? id : options[id]);
    b.type = "button";
    b.dataset.id = id;
    b.onclick = () => { state[key] = id; draw(); };
    return b;
  }));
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
  const span = el("span", direction(series.change),
    moved(series.change, currency) + (series.base > 0 ? ` (${percent(series.change / series.base)})` : ""));
  // The latest session might not be today, e.g. at the weekend.
  const isToday = when(series.points.at(-1).t, DATE) === when(Date.now(), DATE);
  $("change").replaceChildren(span, el("span", "", range === "1D" && !isToday
    ? `on ${when(series.points.at(-1).t, { weekday: "long", day: "numeric", month: "long" })}` : RANGES[range]));
  document.querySelector(".sky").classList.toggle("falling", series.change < 0);

  $("back").hidden = !symbol;
  $("modes").hidden = !!symbol;
  for (const [host, value] of [["modes", state.mode], ["ranges", range]])
    for (const b of $(host).children) b.setAttribute("aria-pressed", b.dataset.id === value);
  for (const row of $("holdings").rows) row.classList.toggle("on", row.dataset.symbol === symbol);

  const label = p => when(p.t, series.daily ? DATE : MINUTE);
  const what = holding ? `${holding.label} price` : MODES[mode];
  $("ride").setAttribute("aria-label",
    `${what}, ${range}. Now ${$("figure").textContent}, ${direction(series.change) || "level"} ${money(Math.abs(series.change), currency)}. Use the arrow keys to move along the chart.`);
  ride.show(series, {
    tick: v => `${v < 0 ? "−" : ""}${money(Math.abs(v), currency, series.fine ? 2 : 0)}`,
    time: (t, kind) => when(t, { hour: { hour: "2-digit", minute: "2-digit" }, day: { weekday: "short", day: "numeric" }, date: { day: "numeric", month: "short" }, month: { month: "short" } }[kind]),
    tip: p => [`${p.y < 0 ? "−" : ""}${money(Math.abs(p.y), currency)}`, label(p),
      p.trades?.map(t => `${t.quantity > 0 ? "Bought" : "Sold"} ${shares(t.quantity)} of ${folio.label(t.symbol)}`).join(", ") || ""],
  });

  $("numbers-head").textContent = what;
  const step = series.daily ? 1 : 30;
  $("numbers").replaceChildren(...series.points
    .filter((_, i, all) => (all.length - 1 - i) % step === 0).reverse()
    .map(p => {
      const row = el("tr");
      row.append(el("td", "", label(p)), el("td", "", `${p.y < 0 ? "−" : ""}${money(Math.abs(p.y), currency)}`));
      return row;
    }));
}

function drawHoldings() {
  const list = folio.holdings();
  const total = list.reduce((sum, h) => sum + h.value, 0);
  $("holdings").replaceChildren(...list.map(h => {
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
    row.onclick = () => {
      state.symbol = state.symbol === h.symbol ? null : h.symbol;
      drawChart();
      const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
      document.querySelector(".sky").scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "nearest" });
    };
    return row;
  }));
  const sold = folio.realised();
  $("sold").hidden = Math.abs(sold) < 0.005;
  $("sold").textContent = `Profit here covers shares you still own. Past sales ${sold < 0 ? "lost" : "made"} another ${money(Math.abs(sold))}.`;
}

function drawTrades() {
  $("trades").replaceChildren(...folio.hindsight().map(t => {
    const left = el("div");
    left.append(el("b", "", `${t.quantity > 0 ? "Bought" : "Sold"} ${shares(t.quantity)} of ${t.label}`),
      el("small", "", `${when(t.ts * 1000, DATE)} at ${money(t.price, t.currency)} a share`));
    const right = el("div");
    const good = t.quantity > 0 ? t.since >= 0 : t.since <= 0;
    const verdict = t.quantity > 0
      ? (good ? "Up since you bought" : "Bought high")
      : (good ? "Fell after you sold" : "Sold low");
    right.append(el("b", good ? "up" : "down", verdict),
      el("small", "", `${money(t.then)} then, `));
    right.lastChild.append(el("span", good ? "up" : "down", `${money(t.now)} now`));
    const li = el("li");
    li.append(left, right);
    return li;
  }));
}

function drawStockMap() {
  const { span } = state, limit = HEAT[span];
  for (const b of $("spans").children) b.setAttribute("aria-pressed", b.dataset.id === span);
  const list = folio.holdings();
  const total = list.reduce((sum, h) => sum + h.value, 0);
  const items = list.map(h => ({ ...h, change: folio.moveOf(h, span) }));
  const signed = n => `${n > 0.0005 ? "▲ " : n < -0.0005 ? "▼ " : ""}${percent(n)}`;
  drawMap($("map"), items, limit, h => ({
    title: h.label,
    change: signed(h.change),
    detail: `${money(h.value)}, ${percent(h.value / total)}`,
    label: `${h.name}: ${money(h.value)}, ${percent(h.value / total)} of your money, ${h.change < 0 ? "down" : "up"} ${percent(h.change)}`,
  }), symbol => { state.symbol = symbol; drawChart(); location.hash = "#/ride"; });
  $("legend-low").textContent = `▼ ${limit * 100}% or more`;
  $("legend-high").textContent = `▲ ${limit * 100}% or more`;
  $("map-note").textContent = span === "bought"
    ? "Change in pounds since you bought, including currency changes."
    : `Change in share price ${span === "day" ? "since the previous close" : "over the last five trading days"}.`;
}

function levelRow(name, detail, s, currency, clock) {
  // Pence add little to large figures, and there's no room for them on phones.
  const whole = innerWidth <= 720 ? 1000 : 10000;
  const show = n => money(n, currency, n >= whole ? 0 : 2);
  const row = el("tr"), first = el("th", "", name);
  first.scope = "row";
  if (detail) first.append(el("small", "", detail));
  const cell = (n, move, t) => {
    const way = move === undefined ? "" : direction(move);
    const td = el("td", way);
    if (way) {
      const arrow = el("i", "arrow", way === "up" ? "▲" : "▼");
      arrow.setAttribute("role", "img");
      arrow.setAttribute("aria-label", way === "up" ? "Higher:" : "Lower:");
      td.append(arrow);
    }
    td.append(show(n));
    if (t) td.append(el("small", "", when(t, clock)));
    return td;
  };
  row.append(first, cell(s.low.y, s.moves?.low, s.low.t), cell(s.high.y, s.moves?.high, s.high.t),
    cell(s.average, s.moves?.average), cell(s.last, s.moves?.last));
  return row;
}

function drawLevels() {
  const TIME = { hour: "2-digit", minute: "2-digit" };
  const list = [{ symbol: null, label: "Everything", currency: "GBP" }, ...folio.holdings()];
  const levels = list.map(h => ({ h, ...folio.levels(h.symbol) }));
  const days = levels[0].days, latest = days.at(-1);
  const name = d => when(d.last.t, { weekday: "short", day: "numeric", month: "short" });
  $("today-title").textContent = when(latest.last.t, DATE) === when(Date.now(), DATE)
    ? "Today" : when(latest.last.t, { weekday: "long", day: "numeric", month: "long" });
  $("week-note").textContent = `The last ${days.length} trading days, ${name(days[0])} to ${name(latest)}.`;
  const rows = (pick, clock) => levels.map(l => {
    const s = pick(l);
    // Before New York opens, US stocks still show the day before. Say so.
    const behind = when(s.last.t, DATE) !== when(latest.last.t, DATE);
    return levelRow(l.h.label, behind ? `${l.h.name}, ${name(s)}` : l.h.name,
      { ...s, last: s.last.y }, l.h.currency, behind ? { weekday: "short", ...clock } : clock);
  });
  $("week-key").hidden = !levels[0].week.moves;
  $("levels-day").replaceChildren(...rows(l => l.days.at(-1), TIME));
  $("levels-week").replaceChildren(...rows(l => l.week, { weekday: "short", ...TIME }));

  const chosen = levels.find(l => l.h.symbol === (state.days || null)) ?? levels[0];
  $("levels-pick").replaceChildren(...list.map(h => new Option(h.label, h.symbol ?? "", false, h.symbol === chosen.h.symbol)));
  $("levels-days").replaceChildren(...[...chosen.days].reverse()
    .map(d => levelRow(name(d), "", { ...d, last: d.last.y }, chosen.h.currency, TIME)));
}

function showPage() {
  const pages = [...document.querySelectorAll("[data-page]")];
  const wanted = location.hash.slice(2);
  const page = pages.some(p => p.dataset.page === wanted) ? wanted : "ride";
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
  if (state.symbol && !folio.holding(state.symbol)) state.symbol = null;
  $("updated").textContent = `Prices to ${when(data.updated * 1000, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`;
  $("sample").hidden = !data.sample;
  drawHoldings();
  drawTrades();
  drawChart();
  drawStockMap();
  drawLevels();
}

function open(data) {
  $("gate").hidden = true;
  $("app").hidden = false;
  document.body.classList.remove("locked");
  showPage();
  ride ??= new Ride($("ride"), $("tip"));
  render(data);
  ride.roll();
}

buttons($("modes"), MODES, "mode");
buttons($("ranges"), RANGES, "range");
buttons($("spans"), SPANS, "span", drawStockMap);
$("levels-pick").onchange = event => { state.days = event.target.value; drawLevels(); };
addEventListener("hashchange", showPage);
new ResizeObserver(() => folio && drawStockMap()).observe($("map"));
$("back").onclick = () => { state.symbol = null; drawChart(); $("ranges").firstChild.focus(); };
$("lock").onclick = async () => { await logOut(); location.reload(); };
$("everywhere").onclick = async () => {
  try {
    await logOut(true);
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

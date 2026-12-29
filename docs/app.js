import { unlock, refresh, remembered, forget, logOut, localData } from "./vault.js";
import { Portfolio, region } from "./portfolio.js";
import { $, el, money, percent, direction, moved, shares, when, DATE, MINUTE } from "./format.js";
import { drawMap, extremes } from "./map.js";
import { drawWheel, ring, spin } from "./wheel.js";
import { moodFor, lineFor, mumbleFor, drawKernel, blush } from "./kernel.js";
import { Journey } from "./journey.js";
import { Race } from "./race.js";
import { Game, readBest } from "./game.js";
import { Finish, readFinish } from "./guess.js";
import { BESTS } from "./arcade.js";
import { Higher } from "./higher.js";
import { Whose } from "./whose.js";
import { Snap } from "./snap.js";
import { Crash } from "./crash.js";
import { drawCalendar, drawBadges, noteVisit } from "./badges.js";
import { drawWeek, drawComing } from "./week.js";
import { drawDividends } from "./dividends.js";
import { drawInside } from "./inside.js";
import { marketsAt, marketsFor, phaseAt, timeUntil } from "./market.js";
import { sortable, applySort } from "./sort.js";
import { Ride, smooth, thin, drawGate, sparkline } from "./ride.js";

const RANGES = { "1D": "today", "1W": "this week", "1M": "in a month", "3M": "in three months", "1Y": "in a year" };
const MODES = { value: "Worth", profit: "Profit" };
const SPANS = { day: "Latest day", week: "Week", bought: "Since you bought" };
const state = { range: "1D", mode: "value", symbol: null, span: "day", days: "", pie: null, slice: null, pieRange: "1W", smooth: false, step: 1, measure: "price", day: "", who: "", trip: "1D", speed: 1, versus: false, heat: "1W", pace: 1, look: "companies" };
const LOOKS = { companies: "Companies", sectors: "Industries", regions: "Regions" };
const TRIPS = { "1D": "Latest day", "1W": "Week" };
const SPEEDS = { 1: "1×", 2: "2×", 4: "4×" };
const MEASURES = { price: "Share price", owned: "My shares" };
// Minutes between prices on the 1D and 1W charts.
const STEPS = { 1: "1 minute", 5: "5 minutes", 15: "15 minutes" };
// How far smoothing averages, in minutes either side.
const REACH = { "1D": 12, "1W": 40 };

// Your choices last until you close the tab or lock the site.
const CHOICES = "bhsl-view";
const allowed = { range: v => v in RANGES, pieRange: v => v in RANGES, mode: v => v in MODES, span: v => v in SPANS,
  measure: v => v in MEASURES, smooth: v => typeof v === "boolean", versus: v => typeof v === "boolean", heat: v => v in TRIPS, look: v => v in LOOKS, pace: v => Number.isInteger(v) && v in SPEEDS, step: v => Number.isInteger(v) && v in STEPS, pie: v => typeof v === "string", days: v => typeof v === "string", day: v => typeof v === "string",
  who: v => typeof v === "string", trip: v => v in TRIPS, speed: v => Number.isInteger(v) && v in SPEEDS };
try {
  const saved = JSON.parse(sessionStorage.getItem(CHOICES)) ?? {};
  for (const [key, valid] of Object.entries(allowed)) if (key in saved && valid(saved[key])) state[key] = saved[key];
} catch { /* storage is off, or was changed by hand */ }
function remember() {
  try {
    sessionStorage.setItem(CHOICES, JSON.stringify(Object.fromEntries(Object.keys(allowed).map(key => [key, state[key]]))));
  } catch { /* storage is off */ }
}

const ARCADE = { "higher-or-lower": Higher, "whose-chart": Whose, "stock-snap": Snap, "market-crash": Crash }, arcade = {};
let folio, journey, race, game, finish, latestData, ride, pies = new Map(), pieRide;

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
    tip: p => {
      const rival = el("p", "tip-head rival-tip", "All in VUAG");
      if (p.m !== undefined) rival.append(el("b", "", signed(p.m)));
      return { value: signed(p.y), time: label(p), trades: [...(p.m === undefined ? [] : [rival]), ...tradeList(p.trades ?? [], book)] };
    },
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

/** "today" or "this week". The latest session might not be today, e.g. at the weekend. */
function spanName(range, latest) {
  const isToday = when(latest, DATE) === when(Date.now(), DATE);
  return range === "1D" && !isToday ? `on ${when(latest, { weekday: "long", day: "numeric", month: "long" })}` : RANGES[range];
}

/** The coloured "▲ £1.20 (3%) today" line. */
function changeLine(series, currency, range) {
  return [
    el("span", direction(series.change), moved(series.change, currency) + (series.base > 0 ? ` (${percent(series.change / series.base)})` : "")),
    el("span", "", spanName(range, series.points.at(-1).t)),
  ];
}

/** Puts a stock on the track, or takes it off again. */
function toggleStock(symbol) {
  state.symbol = state.symbol === symbol ? null : symbol;
  drawChart();
  glideTo(document.querySelector(".sky"));
}

/** Names the stock that did most to push the total the way it went. */
function moverStory(change, list, span) {
  const way = direction(change);
  if (!way) return list.some(m => direction(m.change)) ? `The ups and downs cancelled out ${span}.` : `Nothing has moved ${span}.`;
  const lead = list.find(m => direction(m.change) === way);
  if (!lead) return `Lots of tiny moves added up ${span}.`;
  const [did, undid] = way === "up" ? ["made", "lost"] : ["lost", "made"], size = Math.abs(lead.change), all = Math.abs(change);
  if (Math.abs(size - all) < 0.005) return `${lead.label} ${did} all of the ${money(all)} ${span}.`;
  return size < all ? `${lead.label} ${did} ${money(size)} of the ${money(all)} ${span}.`
    : `${lead.label} ${did} ${money(size)} ${span}, and everything else ${undid} ${money(size - all)}.`;
}

/** A second line on the chart: the same money, but all of it in VUAG. */
function drawVersus(series, mode) {
  const able = !state.symbol && !!folio.market, on = able && state.versus;
  $("versus").parentNode.hidden = !able;
  $("versus").setAttribute("aria-pressed", on);
  $("versus-line").hidden = !on;
  if (!on) return;
  series.rival = true;
  for (const p of series.points) p.m = folio.marketValue(p.t, series.daily) - (mode === "profit" ? folio.spent(p.t) : 0);
  const { y, m } = series.points.at(-1), gap = y - m, way = direction(gap);
  $("versus-line").replaceChildren(`All in VUAG, you'd have ${mode === "profit" ? `${m < 0 ? "lost" : "made"} ` : ""}${money(Math.abs(m))}. `,
    el("b", way, way ? `You're ${money(Math.abs(gap))} ${way === "up" ? "ahead" : "behind"}.` : "You're level."));
}

/** How much came from share prices, and how much from the pound moving. */
function drawSplit() {
  const { change, prices, rates, pound, end } = folio.split(state.range), span = spanName(state.range, end);
  $("split-section").hidden = !pound.length;
  if (!pound.length) return;
  const names = { USD: "the dollar", EUR: "the euro" }, fx = pound.find(p => p.currency === "USD") ?? pound[0], still = Math.abs(fx.move) < 0.0005;
  const effect = direction(rates) ? `Exchange rates ${rates > 0 ? "added" : "cost you"} ${money(Math.abs(rates))} ${span}.` : `Exchange rates made no difference ${span}.`;
  $("split-story").textContent = `${effect} The pound ${still ? "barely moved" : `${fx.move > 0 ? "rose" : "fell"} ${percent(fx.move)}`} against ${names[fx.currency]}.`;
  const rows = [["Share prices", prices], ["Exchange rates", rates]], rise = Math.max(0, prices, rates), fall = Math.max(0, -prices, -rates);
  $("split").style.setProperty("--zero", `${fall / (rise + fall || 1) * 100}%`);
  $("split").replaceChildren(...[...rows, ["Together", change]].map(([name, n], i) => {
    const row = el("li", `mover ${direction(n)}${i === 2 ? " sum" : ""}`), track = el("span", "mover-track");
    if (i < 2) { const bar = el("i"); bar.style.width = `${Math.abs(n) / (rise + fall || 1) * 100}%`; track.append(bar); }
    row.append(el("b", "", name), track, el("span", "mover-sum", moved(n)));
    return row;
  }));
}

let everyMover = false;  // the smallest moves share one row until you open it
function drawMovers() {
  const { change, end, list } = folio.movers(state.range);
  $("movers-section").hidden = list.length < 2;
  $("movers-story").textContent = moverStory(change, list, spanName(state.range, end));
  const pennies = m => Math.round(m.change * 100);
  const moving = list.filter(pennies), still = list.filter(m => !pennies(m));
  const shown = everyMover || moving.length <= 7 ? moving : moving.slice(0, 5), rest = moving.slice(shown.length);
  const rise = Math.max(0, ...moving.map(m => m.change)), fall = Math.max(0, ...moving.map(m => -m.change));
  $("movers").style.setProperty("--zero", `${fall / (rise + fall || 1) * 100}%`);
  const sum = key => rest.reduce((total, m) => total + m[key], 0);
  const others = rest.length ? [{ label: `${rest.length} others`, name: "Show them all", change: sum("change"), base: sum("base") }] : [];
  $("movers-less").hidden = !everyMover || moving.length <= 7;
  $("movers").replaceChildren(...[...shown, ...others].map(m => {
    const way = pennies(m) ? direction(m.change) : "", row = el("button", `mover ${way}`), bar = el("i"), track = el("span", "mover-track");
    row.type = "button";
    row.title = m.name;
    if (m.symbol) row.setAttribute("aria-pressed", m.symbol === state.symbol);
    else row.setAttribute("aria-expanded", "false");
    bar.style.width = `${Math.abs(m.change) / (rise + fall) * 100}%`;
    track.append(bar);
    row.append(el("b", "", m.label), track, el("span", "mover-sum", moved(m.change)), el("span", "mover-pct", percent(m.change / m.base)));
    row.onclick = () => {
      if (m.symbol) return toggleStock(m.symbol);
      everyMover = true;
      drawMovers();
      $("movers").children[shown.length].firstChild.focus();
    };
    const item = el("li");
    item.append(row);
    return item;
  }));
  $("movers-still").hidden = !still.length;
  $("movers-still").textContent = `No change: ${still.map(m => m.label).join(", ")}.`;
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
  drawVersus(series, mode);
  drawMovers();
  drawSplit();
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
    pick.title = h.name;
    const first = el("td"); first.append(pick);
    const spark = el("td", "spark-col"); spark.append(sparkline(h.latestDay, h.previousClose));
    const price = el("td", direction(h.dayChange), money(h.price, h.currency));
    price.append(el("small", direction(h.dayChange), `${{ up: "▲ ", down: "▼ " }[direction(h.dayChange)] ?? ""}${percent(h.dayChange / h.previousClose)}`));
    const worth = el("td", `worth-col ${direction(h.profit)}`, money(h.value));
    const held = el("small", "", shares(h.quantity));
    held.append(el("span", "share", `, ${percent(h.value / total)}`));
    worth.append(held);
    const profit = el("td", direction(h.profit), moved(h.profit));
    profit.append(el("small", direction(h.profit), percent(h.profit / h.cost)));
    row.append(first, el("td", "region-col", region(h.country).replace(" markets", "")), spark, price, worth, profit);
    // Prices are compared in pounds, so dollars and euros sort fairly.
    row.sorts = {
      name: h.label, region: region(h.country), day: h.dayChange / h.previousClose, price: h.price * book.rate(h, book.now),
      worth: h.value, profit: h.profit, profitPct: h.profit / h.cost,
    };
    row.onclick = () => choose(h.symbol);
    return row;
  });
}

/** Scrolls something into view, from its top if it's too tall to fit under the header. */
const glideTo = node => {
  const { top, height } = node.getBoundingClientRect(), room = $("bar").getBoundingClientRect().bottom;
  node.scrollIntoView({
    behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    block: top < room || height > innerHeight - room ? "start" : "nearest",
  });
};

function drawHoldings() {
  $("holdings").replaceChildren(...holdingRows(folio, toggleStock));
  applySort($("holdings").parentNode);
  const sold = folio.realised();
  $("sold").hidden = Math.abs(sold) < 0.005;
  $("sold").textContent = `Profit here covers shares you still own. Past sales ${sold < 0 ? "lost" : "made"} another ${money(Math.abs(sold))}.`;
}

// What Hindsight says, by how far the price has moved: under 1%, then 1%, 5%, 10% and 20% or more.
const STEPS_UP = [1, 5, 10, 20];
const VERDICTS = {
  boughtUp: ["Up slightly since you bought", "Up since you bought", "Climbing nicely", "Great buy", "To the moon"],
  boughtDown: ["Down slightly since you bought", "Bought a bit high", "Bought high", "Bought very high", "Bought sky high"],
  soldDown: ["Fell slightly after you sold", "Fell after you sold", "Good time to sell", "Great time to sell", "Dodged a big drop"],
  soldUp: ["Rose slightly after you sold", "Sold a bit low", "Sold low", "Sold very low", "Sold way too soon"],
};
function verdictOn(bought, change) {
  // Rounded like the percentage on show, so the two always agree.
  const size = Math.round(Math.abs(change) * 1000) / 10;
  if (!size) return bought ? "No change since you bought" : "No change since you sold";
  return VERDICTS[(bought ? "bought" : "sold") + (change > 0 ? "Up" : "Down")][STEPS_UP.filter(step => size >= step).length];
}

function drawTrades() {
  const thisYear = when(Date.now(), { year: "numeric" });
  $("trades").replaceChildren(...folio.hindsight().map(t => {
    const bought = t.quantity > 0, pct = t.then ? t.since / t.then : 0, gain = bought ? pct : -pct;
    const way = Math.abs(pct) < 0.0005 ? "" : gain > 0 ? "up" : "down", verdict = verdictOn(bought, pct);
    const date = t.ts * 1000, sameYear = when(date, { year: "numeric" }) === thisYear;
    const stock = el("td");
    stock.append(el("b", "", t.label));
    const now = el("td", way, money(t.now));
    now.append(el("small", way, `${way ? (pct > 0 ? "▲ " : "▼ ") : ""}${percent(pct)}`));
    const row = el("tr");
    row.append(el("td", "", when(date, sameYear ? { day: "numeric", month: "short" } : DATE)), stock,
      // Always four decimals, so the points line up. A minus means you sold them.
      el("td", "", `${bought ? "" : "−"}${Math.abs(t.quantity).toFixed(4)}`),
      el("td", "wide", money(t.price, t.currency)), el("td", "", money(t.then)), now, el("td", `wide ${way}`, verdict));
    row.sorts = {
      when: date, name: t.label, shares: t.quantity, price: t.price * folio.rate(t, folio.now), then: t.then, now: t.now, pct, verdict: gain,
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
    : `Change in share price ${span === "day" ? "since the previous close" : `since the close on ${when(folio.series("1W", list[0].symbol, "price").start, { weekday: "long", day: "numeric", month: "long" })}`}.`;
}

/** The plaques on the Records tab. A record set on the latest day gets a "New" ribbon. */
function drawRecords() {
  const r = folio.records(), noon = day => Date.parse(`${day}T12:00:00Z`);
  const on = day => when(noon(day), { weekday: "short", ...DATE }), short = day => when(noon(day), { day: "numeric", month: "short" });
  const plaque = (title, set, value, tone, detail, empty) => {
    const node = el("div", `plaque ${set ? tone : "blank"}`), text = el("dd");
    if (set) text.append(el("strong", "", value), ...detail.filter(Boolean).map(line => el("span", "", line)));
    else text.append(el("span", "", empty));
    node.append(el("dt", "", title), text);
    if (set && set === r.latest) node.append(el("em", "ribbon", "New"));
    return node;
  };
  const { best, worst, highest, drop, streak, jump } = r, end = streak.at(-1)?.day;
  $("records").replaceChildren(
    plaque("Best day", best?.day, moved(best?.change), "up", [best && `Up ${percent(best.pct)}`, best && on(best.day)], "Still waiting for a day that ends up."),
    plaque("Worst day", worst?.day, moved(worst?.change), "down", [worst && `Down ${percent(worst.pct)}`, worst && on(worst.day)], "No down days yet. Enjoy it while it lasts."),
    plaque("Longest winning streak", end, `${streak.length} ${streak.length === 1 ? "day" : "days"}`, "up",
      [`Up ${money(streak.reduce((sum, d) => sum + d.change, 0))} in all`, end && (streak.length > 1 ? `${short(streak[0].day)} to ${short(end)}` : on(end))], "It starts with your first day up."),
    plaque("Biggest drop", drop?.to, moved(-drop?.size), "down",
      [drop && `Down ${percent(drop.pct)}, ${drop.from ? `${short(drop.from)} to ${short(drop.to)}` : `from the start to ${short(drop.to)}`}`,
        drop && (drop.recovered ? `Won back by ${on(drop.recovered)}` : "Not won back yet")], "Every day so far has been a new high."),
    plaque("Most profit", highest?.day, money(highest?.profit), "up", ["At the end of a day", highest && on(highest.day)], "You haven't ended a day in profit yet."),
    plaque("Biggest jump", jump?.day, jump?.label, "up", [jump && `Up ${percent(jump.pct)} in a day`, jump && on(jump.day)], "None of your stocks has had a day up yet."));
  $("records-note").textContent = `The best and worst of your whole portfolio since ${when(noon(r.first), { day: "numeric", month: "long", year: "numeric" })}. Money you add doesn't count as a gain.`;
}

/** Kernel reacts to your whole portfolio's latest day, whatever the chart is showing, and sleeps when the markets do. */
let kernelMood = null, kernelPick = 0, kernelDozing = null, awakeUntil = 0;
function drawKernelSays(another = false) {
  const day = folio.series("1D", null, "value"), change = day.base > 0 ? day.change / day.base : 0, mood = moodFor(change);
  const now = Date.now(), { open } = marketsAt(now), dozing = !open.length && now > awakeUntil;
  // Start on a different line each day, but keep it the same when you refresh.
  if (mood !== kernelMood || dozing !== kernelDozing) kernelPick = Math.floor(day.points.at(-1).t / 86400000);
  else if (another) kernelPick++;
  if (mood !== kernelMood || dozing !== kernelDozing || another) drawKernel($("kernel-art"), mood, dozing);
  [kernelMood, kernelDozing] = [mood, dozing];
  blush($("kernel-art"), change);
  $("kernel").setAttribute("aria-label", dozing ? "Kernel, asleep. Wake him up" : "Kernel the popcorn. Hear another line");
  const line = dozing ? mumbleFor(change, kernelPick) : lineFor(mood, change, kernelPick);
  if ($("kernel-line").textContent !== line) $("kernel-line").textContent = line;
}

// The same names and colours as Trading 212 (the colours are in style.css)
const PHASES = { open: "Open", closed: "Closed", pre: "Pre-market", after: "After hours", overnight: "Overnight" };
/** A clock for each market you have stocks in, set to when it next opens, or closes if it's open. UK time. */
function drawClocks() {
  const now = Date.now(), time = { hour: "2-digit", minute: "2-digit" }, day = t => when(t, DATE);
  const markets = marketsFor(folio.holdings()), phases = markets.map(m => phaseAt(m, now).phase);
  $("market-dots").firstChild.replaceChildren(...phases.map(phase => el("i", phase)));
  $("market-dots").setAttribute("aria-label", `Market times. ${markets.map((m, i) => `${m}: ${PHASES[phases[i]]}`).join(", ")}`);
  $("clocks").replaceChildren(...markets.map(market => {
    const { open: [open], next } = marketsAt(now, [market]), at = open ? open.close : next.open;
    const [hour, minute] = when(at, time).split(":").map(Number), { phase, until } = phaseAt(market, now), item = el("li", `clock ${phase}`), text = el("span", "clock-text"), line = el("span");
    const face = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    face.setAttribute("viewBox", "0 0 40 40");
    face.setAttribute("aria-hidden", "true");
    const add = (tag, attributes) => { const n = document.createElementNS(face.namespaceURI, tag); for (const [k, v] of Object.entries(attributes)) n.setAttribute(k, v); face.append(n); };
    add("circle", { cx: 20, cy: 20, r: 18 });
    add("line", { class: "hour", x1: 20, y1: 20, x2: 20, y2: 12, transform: `rotate(${(hour % 12) * 30 + minute / 2} 20 20)` });
    add("line", { class: "minute", x1: 20, y1: 20, x2: 20, y2: 7.5, transform: `rotate(${minute * 6} 20 20)` });
    line.append(`${open ? "Closes" : "Opens"} ${when(at, day(at) === day(now) ? time : { weekday: "short", ...time }).replace(",", "")}`);
    const name = el("b", "", market);
    // Open and closed are clear from the colour and the line below.
    if (!["open", "closed"].includes(phase)) name.append(" ", el("span", "phase", PHASES[phase]));
    text.append(name, line);
    item.title = `${until && !open ? `${PHASES[phase]} until ${when(until, time)}. ` : ""}${market} ${open ? "closes" : "opens"} in ${timeUntil(at - now)}, UK time`;
    item.append(face, text);
    return item;
  }));
}

/** The part of your portfolio you've chosen to ride: all of it, a pie or one stock. */
function journeyBook() {
  const [kind, name] = [state.who.slice(0, 2), state.who.slice(2)];
  if (kind === "p:" && pies.has(name)) return pies.get(name);
  if (kind === "s:" && folio.holding(name)) return new Portfolio({
    ...latestData, trades: latestData.trades.filter(t => t.symbol === name),
    instruments: latestData.instruments.filter(i => i.kind === "fx" || i.symbol === name),
  });
  state.who = "";
  return folio;
}

function setUpJourney() {
  const book = journeyBook(), range = state.trip;
  const option = (text, value) => new Option(text, value, false, value === state.who);
  $("journey-who").replaceChildren(option("Everything", ""), ...[...pies.keys()].map(n => option(n, `p:${n}`)),
    ...folio.holdings().map(h => option(h.label, `s:${h.symbol}`)));
  for (const b of $("journey-ranges").children) b.setAttribute("aria-pressed", b.dataset.id === range);
  for (const b of $("journey-speeds").children) b.setAttribute("aria-pressed", Number(b.dataset.id) === state.speed);

  const profit = book.series(range, null, "profit"), worth = book.series(range, null, "value").points;
  const start = profit.points.at(-1).y - profit.change;
  const points = profit.points.map((p, i) => ({ t: p.t, y: p.y, trades: p.trades, profit: p.y, worth: worth[i].y, gain: p.y - start }));

  // Things worth pointing out along the way
  const events = [], add = (i, kind, text, sign) => events.push({ i, kind, text, sign });
  const dollars = book.stocks.filter(s => s.currency === "USD" && book.quantity(s.symbol, book.now));
  const opens = new Set();
  for (const s of dollars) s.minute.t.forEach((t, i, all) => { if (!i || t - all[i - 1] > 3 * 3600000) opens.add(t); });
  let high = 0, low = 0;
  points.forEach((p, i) => {
    if (i && p.t - points[i - 1].t > 3 * 3600000) add(i, "day", when(p.t, { weekday: "long", day: "numeric", month: "long" }), when(p.t, { weekday: "short", day: "numeric" }));
    if (i && opens.has(p.t)) add(i, "open", "New York opens, hold on");
    if (p.trades && i) {
      const stocks = new Set(p.trades.map(t => t.symbol)), gbp = p.trades.reduce((n, t) => n + Math.sign(t.quantity) * t.gbp, 0);
      add(i, gbp >= 0 ? "bought" : "sold", `${gbp >= 0 ? "Bought" : "Sold"} ${stocks.size > 1 ? `${stocks.size} stocks` : book.label([...stocks][0])} for ${money(Math.abs(gbp))}`);
    }
    if (p.gain > points[high].gain) high = i;
    if (p.gain < points[low].gain) low = i;
  });
  const signed = n => `${n < 0 ? "−" : "+"}${money(Math.abs(n))}`;
  if (high) add(high, "high", `Top of the ride: ${signed(points[high].gain)}`);
  if (low) add(low, "low", `Lowest point: ${signed(points[low].gain)}`);
  events.sort((a, b) => a.i - b.i);

  $("scrub").max = points.length - 1;
  $("scrub").value = 0;
  $("journey-end").hidden = true;
  $("big-play").hidden = false;
  $("journey-event").classList.remove("on");
  const point = i => `${signed(points[i].gain)} at ${when(points[i].t, range === "1D" ? { hour: "2-digit", minute: "2-digit" } : MINUTE)}`;
  journey.summary = { last: points.at(-1), high: point(high), low: point(low) };
  journey.speed = state.speed;
  journey.load(points, range, events);
}

function makeJourney() {
  let hide;
  journey = new Journey({ stage: $("stage"), canvas: $("journey"), rider: $("rider"), art: $("rider-art"), shout: $("rider-shout") }, {
    frame(p, head) {
      const way = direction(p.gain), base = p.worth - p.gain;
      $("journey-worth").textContent = money(p.worth);
      $("journey-gain").textContent = moved(p.gain) + (base > 0 ? ` (${percent(p.gain / base)})` : "");
      $("journey-gain").className = `hud-gain ${way}`;
      $("journey-time").textContent = when(p.t, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
      if (document.activeElement !== $("scrub") || journey.playing) $("scrub").value = Math.round(head);
      $("scrub").setAttribute("aria-valuetext", `${$("journey-time").textContent}, ${money(p.worth)}`);
    },
    event(text) {
      $("journey-event").textContent = text;
      $("journey-event").classList.add("on");
      clearTimeout(hide);
      hide = setTimeout(() => $("journey-event").classList.remove("on"), 2400);
    },
    state(playing) {
      $("play").textContent = playing ? "Pause" : journey.finished ? "Play again" : "Play";
      $("big-play").hidden = playing || journey.finished;
      if (playing) $("journey-end").hidden = true;
    },
    end() {
      const { last, high, low } = journey.summary, base = last.worth - last.gain;
      const facts = [["Finished at", money(last.worth)], ["Over the ride", `${moved(last.gain)}${base > 0 ? ` (${percent(last.gain / base)})` : ""}`], ["Highest", high], ["Lowest", low]];
      const list = el("dl"), again = el("button", "play", "Ride again");
      for (const [name, text] of facts) list.append(el("dt", "", name), el("dd", name === "Over the ride" ? direction(last.gain) : "", text));
      again.type = "button";
      again.onclick = () => journey.play();
      $("journey-event").classList.remove("on");
      $("journey-end").replaceChildren(el("h3", "", last.gain > 0.004 ? "What a ride!" : last.gain < -0.004 ? "Well, that was bumpy" : "Back where you started"), list, again);
      $("journey-end").hidden = false;
      if (last.gain > 0.004) journey.fireworks();
    },
  });
  const toggle = () => (journey.playing ? journey.pause() : journey.play());
  $("play").onclick = $("big-play").onclick = toggle;
  $("journey").onclick = toggle;
  $("scrub").oninput = event => { journey.pause(); $("journey-end").hidden = true; journey.seek(Number(event.target.value)); $("play").textContent = journey.finished ? "Play again" : "Play"; $("big-play").hidden = true; };
  $("journey-who").onchange = event => { state.who = event.target.value; remember(); setUpJourney(); };
}

function setUpRace() {
  for (const b of $("race-ranges").children) b.setAttribute("aria-pressed", b.dataset.id === state.heat);
  race.speed = state.pace;
  race.load(folio, state.heat);
}

/** One card for each pie. The one you pick fills the rest of the page. */
function drawPieCards() {
  const host = $("pie-cards"), focused = host.contains(document.activeElement);
  host.hidden = pies.size < 2;
  if (host.hidden) return;
  host.replaceChildren(...[...pies].map(([name, book]) => {
    const list = book.holdings(), value = list.reduce((n, h) => n + h.value, 0), cost = list.reduce((n, h) => n + h.cost, 0), profit = value - cost;
    const card = el("button", "pie-card"), text = el("span", "pie-card-text");
    card.type = "button";
    card.setAttribute("aria-pressed", name === state.pie);
    text.append(el("b", "", name), el("span", "pie-card-worth", money(value)), el("span", direction(profit), `${moved(profit)} (${percent(profit / cost)})`));
    card.append(ring(list.map(h => ({ ...h, change: h.profit / h.cost }))), text);
    card.onclick = () => { state.pie = name; state.slice = null; remember(); drawPie(); };
    return card;
  }));
  if (focused) host.querySelector("[aria-pressed=true]").focus({ preventScroll: true });
}

function drawPie() {
  $("pie-tab").hidden = !pies.size;
  if (!pies.size) return;
  if (!pies.has(state.pie)) state.pie = pies.keys().next().value;
  const book = pies.get(state.pie), list = book.holdings();
  if (!list.some(h => h.symbol === state.slice)) state.slice = null;
  const sum = key => list.reduce((n, h) => n + h[key], 0);
  const value = sum("value"), cost = sum("cost"), profit = value - cost;

  const several = pies.size > 1;
  $("pie-tab").textContent = several ? "Pies" : "Pie";
  $("pie-title").textContent = several ? "Your pies" : state.pie;
  $("pie-ride-title").textContent = several ? `The ride: ${state.pie}` : "The pie's ride";
  $("pie-inside-title").textContent = several ? `Inside ${state.pie}` : "What's inside";
  $("wheel").setAttribute("aria-label", state.pie);
  drawPieCards();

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
    ["Latest day", [line[0]]], [list.every(h => h.fund) ? "Funds" : "Stocks", [String(list.length)]], ["Doing best", stock(ranked[0])], ["Doing worst", stock(ranked.at(-1))]];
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
    // Left empty when there's nothing to compare with, so the prices still line up.
    meta.append(el("small", `pct ${way}`, pct === undefined ? "" : percent(pct)));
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
    return levelRow(h.label, behind ? `${h.name}, ${when(s.last.t, { weekday: "short" })}` : h.name,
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
  $("levels-day").classList.toggle("mixed", that.some(x => x.s.day !== shown.day));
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
  for (const a of document.querySelectorAll(".tabs a, .game-link")) {
    if (a.hash === `#/${page}`) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  if (folio && page === "map") drawStockMap();
  if (journey) {
    if (page !== "journey") journey.pause();
    else if (!journey.points.length || !journey.head) setUpJourney();
  }
  if (["beat-the-ride", "call-the-finish", ...Object.keys(ARCADE)].includes(page)) $("game-link").setAttribute("aria-current", "true");
  if (page === "games") {
    $("games-best").textContent = readBest() ? `Your best: ${money(readBest())}` : "";
    $("games-best-finish").textContent = readFinish() ? `Your best: ${readFinish().toLocaleString("en-GB")}` : "";
    const wins = { higher: n => `Best streak: ${n}`, whose: n => `Your best: ${n.toLocaleString("en-GB")}`, snap: n => `Your best: ${n} turns`, crash: n => `Your best: ${n.toLocaleString("en-GB")}` };
    for (const [key, write] of Object.entries(wins)) $(`games-best-${key}`).textContent = BESTS[key].get() ? write(BESTS[key].get()) : "";
  }
  for (const [id, Kind] of Object.entries(ARCADE)) {
    if (id !== page) arcade[id]?.hide?.();
    else if (folio) (arcade[id] ??= new Kind(() => folio)).show();
  }
  if (page === "call-the-finish" && folio) (finish ??= new Finish(() => folio.stocks)).draw();
  if (page === "beat-the-ride") (game ??= new Game()).draw();
  else if (game?.playing) game.reset(); // leaving mid-game ends it
  if (race) {
    if (page !== "race") race.pause();
    else if (!race.times.length || !race.head) setUpRace();
  }
  document.querySelector(".tabs [aria-current]")?.scrollIntoView({ block: "nearest", inline: "center" });
  scrollTo(0, 0);
}

function render(data) {
  folio = new Portfolio(data);
  latestData = data;
  // A pie is a small portfolio of its own, made only of the trades it did.
  pies = new Map([...new Set(data.trades.map(t => t.pie).filter(Boolean))].map(name => {
    const trades = data.trades.filter(t => t.pie === name), own = new Set(trades.map(t => t.symbol));
    return [name, new Portfolio({ ...data, trades, instruments: data.instruments.filter(i => i.kind === "fx" || own.has(i.symbol)) })];
  }).filter(([, book]) => book.holdings().length));
  if (state.symbol && !folio.holding(state.symbol)) state.symbol = null;
  for (const node of document.querySelectorAll(".updated")) node.textContent = `Prices to ${when(data.updated * 1000, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`;
  $("sample").hidden = !data.sample;
  drawHoldings();
  drawTrades();
  drawChart();
  // New prices wait for the next ride, rather than interrupting this one.
  if (journey?.points.length && !journey.playing && (!journey.head || journey.finished)) setUpJourney();
  if (race?.times.length && !race.playing && (!race.head || race.finished)) setUpRace();
  // Regions come with the daily update, so leave the column out until then.
  document.body.classList.toggle("no-regions", !folio.stocks.some(i => i.country));
  drawClocks();
  drawKernelSays();
  drawStockMap();
  drawInside(folio, state.look);
  drawPie();
  drawLevels();
  drawRecords();
  drawCalendar(folio);
  drawBadges(folio, noteVisit());
  drawWeek(folio);
  drawComing(folio);
  drawDividends(folio);
  for (const id of ["payouts", "dividends-stocks"]) applySort($(id).parentNode);
}

function open(data) {
  $("gate").hidden = true;
  $("app").hidden = false;
  document.body.classList.remove("locked");
  ride ??= new Ride($("ride"), $("tip"));
  if (!journey) makeJourney();
  race ??= new Race();
  render(data);
  showPage();
  ride.roll();
}

for (const table of document.querySelectorAll("table")) sortable(table);
$("wheel-spin").onclick = spin;
new ResizeObserver(() => {
  const bar = $("bar").offsetHeight, root = document.documentElement.style;
  if (!bar) return; // still locked
  root.setProperty("--bar", `${bar}px`);
  root.setProperty("--head", `${document.querySelector(".tabs").offsetTop - $("bar").offsetTop - 6}px`);
}).observe($("bar"));
const showClocks = open => $("market-dots").setAttribute("aria-expanded", open);
$("market-dots").onclick = () => showClocks($("market-dots").getAttribute("aria-expanded") !== "true");
document.addEventListener("click", e => { if (!e.target.closest("#market-dots, #clocks")) showClocks(false); });
document.addEventListener("keydown", e => { if (e.key === "Escape") showClocks(false); });
$("movers-less").onclick = () => { everyMover = false; drawMovers(); $("movers").lastChild.firstChild.focus(); };
$("versus").onclick = () => { state.versus = !state.versus; remember(); drawChart(); };
$("versus").title = "Compares you with putting the same money into VUAG on the same days";
const tick = () => { if (folio && !document.hidden) { drawClocks(); drawKernelSays(); } };
setInterval(tick, 15000);
document.addEventListener("visibilitychange", tick);
document.addEventListener("visibilitychange", () => document.hidden && Object.values(arcade).forEach(g => g.hide?.()));
$("kernel").onclick = () => {
  // Poke him and he's up for a minute, then he nods off again.
  if (!marketsAt(Date.now()).open.length) awakeUntil = Date.now() + 60000;
  drawKernelSays(true);
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  $("kernel-art").animate([{ transform: "none" }, { transform: "translateY(3px) scale(1.06, .92)", offset: 0.2 },
    { transform: "translateY(-14px) rotate(-4deg)", offset: 0.55 }, { transform: "translateY(2px) scale(1.05, .94)", offset: 0.85 }, { transform: "none" }], 420);
};
buttons($("journey-ranges"), TRIPS, "trip", setUpJourney);
buttons($("race-ranges"), TRIPS, "heat", setUpRace);
function speeds(host, key, player) {
  for (const [value, name] of Object.entries(SPEEDS)) {
    const b = el("button", "", name);
    b.type = "button";
    b.dataset.id = value;
    b.setAttribute("aria-pressed", Number(value) === state[key]);
    b.onclick = () => {
      state[key] = player().speed = Number(value);
      remember();
      for (const other of host.children) other.setAttribute("aria-pressed", other === b);
    };
    host.append(b);
  }
}
speeds($("journey-speeds"), "speed", () => journey);
speeds($("race-speeds"), "pace", () => race);
buttons($("modes"), MODES, "mode");
buttons($("ranges"), RANGES, "range");
buttons($("spans"), SPANS, "span", drawStockMap);
buttons($("inside-views"), LOOKS, "look", () => drawInside(folio, state.look));
buttons($("today-by"), MEASURES, "measure", drawLevels);
buttons($("pie-ranges"), RANGES, "pieRange", drawPie);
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

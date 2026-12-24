// The Records tab: the calendar and the badges.
import { $, el, money, percent, moved, direction, when, count, noon, today, DATE } from "./format.js";
import { extremes, tone, heat } from "./map.js";
const DAY = 86400000;
const plus = (day, n) => new Date(noon(day) + n * DAY).toISOString().slice(0, 10);

let shown = null;
/** A square for every weekday, coloured by how your money did. It fills up over a year, then rolls along. */
export function drawCalendar(folio) {
  const history = new Map(folio.history().map(d => [d.day, { ...d, change: d.pct, pounds: d.change }])), days = [...history.keys()];
  const monday = day => plus(day, -((new Date(noon(day)).getUTCDay() + 6) % 7));
  const newest = monday(days.at(-1)), whole = (noon(newest) - noon(monday(days[0]))) / DAY / 7;
  const start = whole > 52 ? plus(newest, -52 * 7) : monday(days[0]), visible = [...history.values()].filter(d => d.day >= start), scale = extremes(visible);
  const cells = [], months = [];
  let month = "";
  for (let week = 0; week < 53; week++) {
    const name = when(noon(plus(start, week * 7 + 4)), { month: "short" });
    if (name !== month && week < 52) { const m = el("span", "", name); m.style.gridColumn = `${week + 1} / span 3`; months.push(m); month = name; }
    for (let n = 0; n < 5; n++) {
      const day = plus(start, week * 7 + n), d = history.get(day), cell = el(d ? "button" : "i", `day ${d ? tone(d.pct) : ""}`);
      if (d) {
        cell.type = "button";
        cell.dataset.day = day;
        cell.style.setProperty("--heat", heat(d.pct, scale));
        cell.setAttribute("aria-label", describe(d));
        cell.onpointerenter = cell.onfocus = () => choose(day);
        cell.onclick = () => choose(day);
      }
      cells.push(cell);
    }
  }
  function choose(day) {
    shown = day;
    $("calendar-day").replaceChildren(...line(history.get(day)));
    for (const c of $("calendar").querySelectorAll("button")) { c.classList.toggle("on", c.dataset.day === day); c.tabIndex = c.dataset.day === day ? 0 : -1; }
  }
  $("calendar-months").replaceChildren(...months);
  $("calendar").replaceChildren(...cells);
  $("calendar").onkeydown = e => {
    const list = visible.map(d => d.day), at = list.indexOf(shown), next = { ArrowLeft: at - 5, ArrowRight: at + 5, ArrowUp: at - 1, ArrowDown: at + 1, Home: 0, End: list.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    $("calendar").querySelector(`[data-day="${list[Math.max(0, Math.min(list.length - 1, next))]}"]`).focus();
  };
  choose(visible.some(d => d.day === shown) ? shown : visible.at(-1).day);
  const ups = visible.filter(d => direction(d.pounds) === "up").length, downs = visible.filter(d => direction(d.pounds) === "down").length;
  $("calendar-note").textContent = `${count(ups, "day")} up and ${count(downs, "day")} down so far. The deeper the colour, the bigger the move.`;
}
const describe = d => `${when(noon(d.day), { weekday: "long", ...DATE })}: ${direction(d.pounds) === "down" ? "down" : "up"} ${money(Math.abs(d.pounds))}, ${percent(d.pct)}`;
const line = d => [el("span", "", when(noon(d.day), { weekday: "long", day: "numeric", month: "long" })), el("b", direction(d.pounds), `${moved(d.pounds)} (${percent(d.pct)})`)];

// ---- Badges ----

const VISITS = "bhsl-visits";
/** Notes today's visit in this browser, and the first day you managed to stay away. */
export function noteVisit() {
  try {
    const seen = JSON.parse(localStorage.getItem(VISITS)) ?? {}, day = today();
    if (!seen.rested && seen.last && noon(day) - noon(seen.last) > 1.5 * DAY) seen.rested = plus(seen.last, 1);
    localStorage.setItem(VISITS, JSON.stringify({ ...seen, last: day }));
    return seen.rested ?? null;
  } catch { return null; /* storage is off */ }
}

/** [picture, name, how to earn it, the day you did, or null] */
function badges(folio, rested) {
  const days = folio.history(), trades = folio.trades, first = days[0].day, now = days.at(-1).day;
  const dayOf = t => when(t.ts * 1000, { year: "numeric", month: "2-digit", day: "2-digit" }).split("/").reverse().join("-");
  const find = test => days.find(test)?.day ?? null, profit = n => find(d => d.profit >= n), held = n => { const day = plus(first, n); return day <= now ? day : null; };
  const run = n => { let streak = 0; return find(d => (streak = d.change > 0.004 ? streak + 1 : 0) >= n); };
  const owned = new Map();
  const collector = trades.find(t => { owned.set(t.symbol, (owned.get(t.symbol) ?? 0) + t.quantity); return [...owned.values()].filter(q => q > 1e-9).length >= 10; });
  let peak = 0, red = false;
  const steel = find(d => { peak = Math.max(peak, d.profit); return peak - d.profit >= 0.05 * (d.spent + peak); });
  const back = find(d => { if (d.profit < -0.004) red = true; return red && d.profit > 0.004; });
  const loop = days.find((d, i) => i && days[i - 1].pct <= -0.03 && d.pct >= 0.03)?.day ?? null;
  const dip = days.find(d => d.change < -0.004 && trades.some(t => t.quantity > 0 && dayOf(t) === d.day))?.day ?? null;
  const paid = folio.payouts.find(p => p.gbp > 0);
  return [
    ["1st", "All aboard", "Buy your first shares", first],
    ["10", "Collector", "Own 10 different stocks", collector ? dayOf(collector) : null],
    ["3", "Hat trick", "Three days up in a row", run(3)],
    ["5", "High five", "Five days up in a row", run(5)],
    ["3%", "Big climb", "Go up 3% in a day", find(d => d.pct >= 0.03)],
    ["±3", "Loop the loop", "Down 3% one day, up 3% the next", loop],
    ["+/−", "Round trip", "Fall into the red, then climb back out", back],
    ["Dip", "Bought the dip", "Buy on a day that ends down", dip],
    ["5%", "Stomach of steel", "Sit through a 5% drop", steel],
    ...(folio.market ? [["VS", "Market beater", "End a day ahead of VUAG", find(d => d.ahead > 0.004)]] : []),
    ["£50", "Fifty up", "End a day £50 in profit", profit(50)],
    ["£100", "Ton up", "End a day £100 in profit", profit(100)],
    ["£500", "Monkey business", "End a day £500 in profit", profit(500)],
    ["£1k", "Grand day out", "End a day £1,000 in profit", profit(1000)],
    ["30", "Season ticket", "Stay invested for 30 days", held(30)],
    ["1yr", "Annual pass", "Stay invested for a year", held(365)],
    ["p", "Pocket money", "Get paid a dividend", paid ? dayOf(paid) : null],
    ["Zzz", "Hands off", "Go a whole day without looking", rested],
  ];
}
export function drawBadges(folio, rested) {
  const all = badges(folio, rested), won = all.filter(b => b[3]), latest = folio.history().at(-1).day;
  won.sort((a, b) => (a[3] < b[3] ? 1 : a[3] > b[3] ? -1 : 0));
  $("badges-note").textContent = `You've earned ${won.length} of ${all.length}.`;
  $("badges").replaceChildren(...[...won, ...all.filter(b => !b[3])].map(([picture, name, how, day]) => {
    const item = el("li", day ? "badge won" : "badge"), pin = el("span", "pin", picture), text = el("div");
    pin.setAttribute("aria-hidden", "true");
    text.append(el("b", "", name), el("span", "", how));
    if (day) text.append(el("small", "", `${day === latest ? "New! " : ""}Earned ${when(noon(day), DATE)}`));
    item.append(pin, text);
    return item;
  }));
}

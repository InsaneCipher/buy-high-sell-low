// The This week tab: Kernel's round-up and what's coming up.
import { $, el, money, percent, moved, direction, when, noon, today, factBoxes, listed } from "./format.js";
import { drawKernel, blush, moodFor } from "./kernel.js";
import { closures, session, MARKETS } from "./market.js";

const OPENERS = { ecstatic: "What a week! I need a bigger bucket.", thrilled: "That was a good one. Hands up if you screamed.", happy: "A nice, steady climb.",
  pleased: "Up, just about. I'll take it.", bored: "I've seen more action at a bus stop.", uneasy: "A little dip. Nobody panic.",
  worried: "Bumpy. Check your pockets for loose change.", panicking: "Well, that was horrible.", devastated: "Let's never speak of this week again." };

let back = 0;
export function drawWeek(folio) {
  const weeks = folio.weeks();
  back = Math.max(0, Math.min(weeks.length - 1, back));
  const chosen = weeks[back], w = folio.week(chosen), first = chosen.days[0].day, last = chosen.days.at(-1).day;
  const friday = new Date(noon(chosen.monday) + 4 * 86400000).toISOString().slice(0, 10);
  // It's over once no market has another session before the weekend.
  let left = false;
  for (let t = noon(today()); t <= noon(friday); t += 86400000) left ||= MARKETS.some(m => { const s = session(m, new Date(t).toISOString().slice(0, 10)); return s && s.close > Date.now(); });
  const short = day => when(noon(day), { day: "numeric", month: "short" }), weekday = d => when(noon(d.day), { weekday: "long" });
  $("week-title").textContent = back === 0 ? (left ? "Your week so far" : "Your week") : back === 1 ? "The week before" : `Week of ${short(chosen.monday)}`;
  $("week-dates").textContent = first === last ? when(noon(first), { weekday: "long", day: "numeric", month: "long" }) : `${when(noon(first), { weekday: "long", day: "numeric", month: "short" })} to ${when(noon(last), { weekday: "long", day: "numeric", month: "short" })}`;
  const from = chosen.before ? `${when(noon(chosen.before.day), { weekday: "long" })}'s close on ${short(chosen.before.day)}` : "your first purchase";
  $("week-dates").textContent += `, counted from ${from}`;
  $("week-older").disabled = back === weeks.length - 1;
  $("week-newer").disabled = back === 0;
  $("week-older").onclick = () => { back++; drawWeek(folio); };
  $("week-newer").onclick = () => { back--; drawWeek(folio); };

  const mood = moodFor(w.pct), way = direction(w.change), gains = w.list.filter(m => direction(m.change) === "up"), falls = w.list.filter(m => direction(m.change) === "down");
  const story = [OPENERS[mood.id]];
  if (way) story.push(`You're ${way} ${money(Math.abs(w.change))}${w.pct ? `, or ${percent(w.pct)}` : ""}${back || !left ? " on the week" : " so far"}.`);
  const by = m => `${m.label} ${m.change > 0 ? "made" : "lost"} ${money(Math.abs(m.change))}`;
  if (gains[0] && falls[0]) story.push(`${by(gains[0])}, while ${by(falls[0])}.`);
  else if (gains[0] || falls[0]) story.push(`${by(gains[0] ?? falls[0])}.`);
  if (w.market !== null && w.market !== undefined && Math.abs(w.change - w.market) > 0.5)
    story.push(w.change > w.market ? `That beats VUAG by ${money(w.change - w.market)}.` : `VUAG would have done ${money(w.market - w.change)} better.`);
  drawKernel($("week-art"), mood);
  blush($("week-art"), w.pct);
  $("week-says").textContent = story.join(" ");

  const ranked = w.list.filter(m => m.base > 0).sort((a, b) => b.change / b.base - a.change / a.base), share = m => `${m.label} ${{ up: "▲ ", down: "▼ " }[direction(m.change)] ?? ""}${percent(m.change / m.base)}`;
  const day = d => `${weekday(d)}, ${moved(d.change)}`;
  $("week-facts").replaceChildren(...factBoxes([
    ["Change", `${moved(w.change)} (${percent(w.pct)})`, way],
    ["If it were all VUAG", w.market == null ? "Not known" : moved(w.market), w.market == null ? "" : direction(w.market)],
    ["Best day", day(w.best), direction(w.best.change)], ["Worst day", day(w.worst), direction(w.worst.change)],
    ["Best stock", share(ranked[0]), direction(ranked[0].change)], ["Worst stock", share(ranked.at(-1)), direction(ranked.at(-1).change)],
    ["Days up", `${w.days.filter(d => d.change > 0.004).length} of ${w.days.length}`], ["You put in", money(w.added)],
  ]));
}

const AHEAD = 92, FEW = 8;
let everyEvent = false;
export function drawComing(folio) {
  const now = today(), limit = new Date(noon(now) + AHEAD * 86400000).toISOString().slice(0, 10), upcoming = folio.dividends().coming.filter(d => d.status !== "expected");
  const events = closures(now, 45).map(c => ({ ...c, kind: "Market",
    text: c.text ?? c.half.map(s => `${s.market} closes at ${when(s.close, { hour: "2-digit", minute: "2-digit" })}`).join(", ") }));
  const same = new Map(); // companies reporting on the same day share a line
  for (const h of folio.holdings()) {
    if (!h.results || h.results.to < now) continue;
    const { from, to, estimated } = h.results, range = from !== to ? `, some time up to ${when(noon(to), { day: "numeric", month: "long" })}` : "";
    const key = `${from}${to}${estimated}`, group = same.get(key) ?? { day: from < now ? now : from, labels: [], names: [], tail: `${range}${estimated ? ". The date is Yahoo's estimate" : ""}` };
    group.labels.push(h.label);
    group.names.push(h.name);
    same.set(key, group);
  }
  for (const g of same.values()) events.push({ day: g.day, kind: "Results", title: `${listed(g.labels)} results`, text: listed(g.names) + g.tail });
  for (const d of upcoming) {
    const about = d.gbp >= 0.005 ? `${d.status === "dated" ? "Around" : "About"} ${money(d.gbp)} before tax` : "Less than a penny";
    if (d.exDay > now) events.push({ day: d.exDay, kind: "Dividend", title: `${d.label} dividend cut-off`, text: `Own it before this day to be paid. ${about}` });
    events.push({ day: d.payDay, kind: "Dividend", title: `${d.label} pays a dividend`, text: `${about}${d.status === "dated" ? ", if it matches the last one" : ""}` });
  }
  const list = events.filter(e => e.day >= now && e.day <= limit).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  const away = day => { const n = Math.round((noon(day) - noon(now)) / 86400000); return n === 0 ? "Today" : n === 1 ? "Tomorrow" : `In ${n} days`; };
  const shown = everyEvent ? list : list.slice(0, FEW);
  $("coming-more").hidden = list.length <= FEW;
  $("coming-more").textContent = everyEvent ? "Show fewer" : `Show ${list.length - FEW} more`;
  $("coming-more").onclick = () => { everyEvent = !everyEvent; drawComing(folio); };
  $("coming").replaceChildren(...shown.map(e => {
    const item = el("li", `event ${e.kind.toLowerCase()}`), date = el("span", "event-date"), text = el("div");
    date.append(el("b", "", when(noon(e.day), { day: "numeric" })), el("span", "", when(noon(e.day), { month: "short" })));
    text.append(el("b", "", e.title), el("span", "", e.text));
    item.append(date, text, el("span", "event-away", away(e.day)));
    return item;
  }));
  const known = folio.stocks.some(s => "results" in s);
  $("coming-note").textContent = known ? "The next three months for the stocks you own, plus market holidays. Results often move a share price sharply."
    : "Only market holidays for now. Results and dividend dates come with the server's daily update.";
}

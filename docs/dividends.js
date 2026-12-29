// The Dividends tab: what's on its way, what to expect, and what you've been paid.
import { $, el, money, percent, direction, when, noon, today, DATE, factBoxes, listed } from "./format.js";

const OFTEN = { 0: "Doesn't pay", 1: "Once a year", 2: "Twice a year", 4: "Every 3 months", 12: "Every month" };
const pounds = n => (n >= 0.005 ? money(n) : "Under 1p");
const each = (n, currency) => money(n, currency, Math.abs(n * 100 - Math.round(n * 100)) > 0.01 ? 4 : 2);
const long = day => when(noon(day), { day: "numeric", month: "long" });

export function drawDividends(folio) {
  const { stocks, coming, yearly, paid, known } = folio.dividends(), now = today(), next = coming[0];
  const sure = coming.filter(p => p.status !== "expected"), payers = stocks.filter(s => s.times || s.coming.length);
  $("dividends-note").textContent = known ? "Companies announce each payment a few weeks ahead. Anything later is a guess based on the past year. Amounts are before tax: the US normally keeps 15%."
    : "Dividend dates come with the server's daily update, and this copy of your data doesn't have them yet.";
  $("dividends-known").hidden = !known;
  $("dividend-facts").replaceChildren(...factBoxes([
    ["Paid to you so far", money(paid), direction(paid)],
    ["Next payment", next ? `${next.label}, ${next.status === "expected" ? `around ${when(noon(next.payDay), { month: "long" })}` : long(next.payDay)}` : "None in sight"],
    ["Expected in the next year", known ? `About ${money(yearly)}` : "Not known yet"],
    ["Compared with what you own", known ? percent(yearly / folio.holdings().reduce((n, h) => n + h.value, 0)) : "Not known yet"]]));

  const missed = stocks.filter(s => s.missed).map(s => s.missed), bought = m => folio.trades.find(t => t.symbol === m.symbol && t.quantity > 0).ts * 1000;
  $("dividends-missed").hidden = !missed.length;
  $("dividends-missed").replaceChildren(...missed.map(m => el("li", "", `${m.label}'s payment on ${long(m.payDay)} wasn't for you. You had to own it before ${long(m.exDay)}, and you bought on ${when(bought(m), { day: "numeric", month: "long" })}.`)));

  $("dividends-none").hidden = !!sure.length;
  $("dividends-sure").hidden = !sure.length;
  $("dividends-sure").replaceChildren(...sure.map(p => {
    const item = el("li", "event dividend"), date = el("span", "event-date"), text = el("div");
    date.append(el("b", "", when(noon(p.payDay), { day: "numeric" })), el("span", "", when(noon(p.payDay), { month: "short" })));
    text.append(el("b", "", `${p.label} pays ${each(p.amount, p.currency)} a share${p.status === "dated" ? ", if it matches the last one" : ""}`),
      el("span", "", p.exDay > now ? `Own it before ${long(p.exDay)} to be paid` : "You owned it in time, so this one's yours"));
    item.append(date, text, el("b", "event-sum", pounds(p.gbp)));
    return item;
  }));

  // A year from today ends partway through a 13th month. Leave this one out if nothing is left in it.
  const months = Array.from({ length: 13 }, (_, i) => { const d = new Date(noon(`${now.slice(0, 7)}-15`)); d.setUTCMonth(d.getUTCMonth() + i); return d.toISOString().slice(0, 7); })
    .map(month => { const list = coming.filter(p => p.payDay.startsWith(month)); return { month, list, total: list.reduce((n, p) => n + p.gbp, 0) }; });
  if (!months[0].list.length) months.shift();
  const most = Math.max(...months.map(m => m.total), 0.01);
  $("dividends-months").replaceChildren(...months.map(({ month, list, total }) => {
    const item = el("li", total ? "month" : "month none"), track = el("span", "own-track"), names = [...list].sort((a, b) => b.gbp - a.gbp);
    for (const [cls, sum] of [["sure", list.filter(p => p.status !== "expected")], ["guess", list.filter(p => p.status === "expected")]].map(([c, l]) => [c, l.reduce((n, p) => n + p.gbp, 0)]))
      if (sum) { const bar = el("i", cls); bar.style.width = `${sum / most * 100}%`; track.append(bar); }
    const who = el("span", "month-who", listed([...new Set(names.map(p => p.label))]));
    item.append(el("b", "", when(noon(`${month}-15`), { month: "short", year: "numeric" })), track, el("span", "month-sum", total ? pounds(total) : "–"), who);
    return item;
  }));

  $("dividends-stocks").replaceChildren(...payers.sort((a, b) => b.yearly - a.yearly).map(s => {
    const row = el("tr"), first = el("td");
    first.append(el("b", "", s.label), el("small", "", s.name));
    const cutoff = s.coming.find(p => p.exDay > now), guess = cutoff?.status === "expected";
    row.append(first, el("td", "wide", OFTEN[s.times] ?? `${s.times} times a year`), el("td", "", s.last ? each(s.last.amount, s.currency) : "–"),
      el("td", "", cutoff ? (guess ? `Around ${when(noon(cutoff.exDay), { month: "short" })}` : when(noon(cutoff.exDay), { day: "numeric", month: "short" })) : "–"),
      el("td", "", pounds(s.yearly)), el("td", "wide", percent(s.yield)));
    row.sorts = { name: s.label, times: s.times, each: s.last ? s.last.amount * folio.rate(folio.all.get(s.symbol), folio.now) : 0, cutoff: cutoff ? noon(cutoff.exDay) : Infinity, year: s.yearly, yield: s.yield };
    return row;
  }));
  const none = stocks.filter(s => !payers.includes(s) && !s.fund).map(s => s.label), funds = stocks.filter(s => s.fund && !s.gold && !payers.includes(s)).map(s => s.label), gold = stocks.filter(s => s.gold).map(s => s.label);
  $("dividends-rest").textContent = [none.length ? `${listed(none)} ${none.length === 1 ? "hasn't" : "haven't"} paid a dividend in the past year.` : "",
    funds.length ? `${listed(funds)} ${funds.length === 1 ? "reinvests its" : "reinvest their"} dividends inside the fund, so they show up in the price instead.` : "",
    gold.length ? `${listed(gold)} ${gold.length === 1 ? "is" : "are"} gold, which doesn't pay any.` : ""].filter(Boolean).join(" ");

  const got = new Map();
  for (const p of folio.payouts) { const g = got.get(p.symbol) ?? { gbp: 0, times: 0, last: 0 }; got.set(p.symbol, { gbp: g.gbp + p.gbp, times: g.times + 1, last: Math.max(g.last, p.ts) }); }
  $("payouts").parentNode.hidden = !got.size;
  $("payouts-none").hidden = !!got.size;
  $("payouts").replaceChildren(...[...got].sort((a, b) => b[1].gbp - a[1].gbp).map(([symbol, g]) => {
    const row = el("tr");
    row.append(el("td", "", folio.label(symbol)), el("td", "", String(g.times)), el("td", "", when(g.last * 1000, DATE)), el("td", direction(g.gbp), money(g.gbp)));
    row.sorts = { name: folio.label(symbol), times: g.times, last: g.last, paid: g.gbp };
    return row;
  }));
}

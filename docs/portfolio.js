// Turns prices and trades into the numbers on the page. No drawing in here.
const DAY = 86400000;
const endOf = day => Date.parse(`${day}T22:00:00Z`);
const londonDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" });
const dayOf = ms => londonDay.format(ms);

/** The last value at or before t, or undefined. */
function at(times, values, t) {
  let low = 0, high = times.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (times[mid] <= t) low = mid + 1; else high = mid;
  }
  return values[low - 1];
}

// The same company under two tickers, and Yahoo's sector names in plainer words.
const SAME_COMPANY = { GOOGL: "GOOG", "2330.TW": "TSM" };
const SECTORS = { technology: "Technology", financialservices: "Finance", healthcare: "Healthcare", consumercyclical: "Shopping and leisure",
  consumerdefensive: "Everyday essentials", communicationservices: "Media and internet", industrials: "Industrial", energy: "Energy",
  utilities: "Utilities", realestate: "Property", basicmaterials: "Raw materials", gold: "Gold", bonds: "Bonds" };

/** A country's name, kept short enough for a table. */
export const region = country => ({ "United States": "US", "United Kingdom": "UK" }[country] ?? country ?? "Not known");

export class Portfolio {
  constructor(data) {
    this.trades = data.trades;
    this.all = new Map(data.instruments.map(i => [i.symbol, {
      ...i,
      daily: { t: i.daily.d.map(endOf), c: i.daily.c },
      minute: { t: i.minute.t.map(m => m * 60000), c: i.minute.c },
    }]));
    this.fx = new Map([...this.all.values()].filter(i => i.kind === "fx").map(i => [i.currency, i]));
    this.stocks = [...this.all.values()].filter(i => i.kind === "holding");
    this.now = data.updated * 1000;
    this.payouts = data.payouts ?? [];
    // What everything gets compared with, if you own it
    this.market = this.stocks.find(i => i.label === "VUAG");
  }

  /** Days that have minute prices. Markets open at different times, so ask per stock. */
  minuteDays(sources) {
    return [...new Set(sources.flatMap(i => i.minute.t.map(t => Math.floor(t / DAY))))]
      .sort((a, b) => a - b).map(n => dayOf(n * DAY + DAY / 2));
  }

  label(symbol) { return this.all.get(symbol).label; }

  price(i, t, daily) {
    // Minute prices win, falling back to the last daily close before that day.
    if (!daily) {
      const close = at(i.minute.t, i.minute.c, t);
      if (close !== undefined) return close;
      return at(i.daily.t, i.daily.c, endOf(dayOf(t)) - 1) ?? i.daily.c[0];
    }
    return at(i.daily.t, i.daily.c, t) ?? i.daily.c[0];
  }

  rate(i, t, daily) { return i.currency === "GBP" ? 1 : 1 / this.price(this.fx.get(i.currency), t, daily); }

  quantity(symbol, t) {
    return this.trades.reduce((sum, x) => sum + (x.symbol === symbol && x.ts * 1000 <= t ? x.quantity : 0), 0);
  }

  /** Shares you had at the end of a day, or the most you had if you sold them all during it. */
  heldOn(symbol, day) {
    const start = Date.parse(`${day}T00:00:00Z`), end = start + DAY - 1;
    let held = this.quantity(symbol, start - 1), most = held;
    for (const t of this.trades) {
      if (t.symbol !== symbol || t.ts * 1000 < start || t.ts * 1000 > end) continue;
      held += t.quantity;
      most = Math.max(most, held);
    }
    return held > 1e-9 ? held : most > 1e-9 ? most : 0;
  }

  /** Money put in minus money taken out, in pounds. */
  spent(t, symbol) {
    return this.trades.reduce((sum, x) => sum + (x.ts * 1000 <= t && (!symbol || x.symbol === symbol) ? Math.sign(x.quantity) * x.gbp : 0), 0);
  }

  worth(i, t, daily) {
    const held = this.quantity(i.symbol, t);
    return held ? held * this.price(i, t, daily) * this.rate(i, t, daily) : 0;
  }

  value(t, daily) { return this.stocks.reduce((sum, i) => sum + this.worth(i, t, daily), 0); }

  /** How many pounds each stock added or lost, biggest first. Together they make the chart's change. */
  movers(range) {
    const { start, startDaily, end, daily, change } = this.series(range, null, "value");
    return { change, end, list: this.contributions(start, startDaily, end, daily) };
  }
  contributions(start, startDaily, end, daily) {
    return this.stocks.map(i => {
      const before = this.worth(i, start, startDaily), added = this.spent(end, i.symbol) - this.spent(start, i.symbol);
      const own = this.worth(i, end, daily) - before - added, base = before + Math.max(added, 0);
      return { symbol: i.symbol, label: i.label, name: i.name, change: own, base };
    }).filter(m => m.base > 0).sort((a, b) => Math.abs(b.change) - Math.abs(a.change));
  }

  /**
   * How much of the chart's change came from share prices, and how much from exchange
   * rates. Moves that happened together are shared equally, so the two add up exactly.
   * A purchase counts at the rate you really paid, so conversion fees are in `rates`.
   */
  split(range) {
    const { start, startDaily, end, daily, change } = this.series(range, null, "value");
    let prices = 0, rates = 0;
    for (const i of this.stocks) {
      const price = this.price(i, end, daily), rate = this.rate(i, end, daily);
      const add = (quantity, from, at) => {
        prices += quantity * (price - from) * (rate + at) / 2;
        rates += quantity * (rate - at) * (price + from) / 2;
      };
      add(this.quantity(i.symbol, start), this.price(i, start, startDaily), this.rate(i, start, startDaily));
      for (const t of this.trades) {
        if (t.symbol !== i.symbol || t.ts * 1000 <= start || t.ts * 1000 > end) continue;
        const each = t.gbp / Math.abs(t.quantity);
        if (i.currency === "GBP") add(t.quantity, each, 1); else add(t.quantity, t.price, each / t.price);
      }
    }
    const pound = [...this.fx.values()].map(fx => ({ currency: fx.currency,
      move: this.price(fx, end, daily) / this.price(fx, start, startDaily) - 1 }));
    return { change, end, prices, rates, pound };
  }

  /** What you'd have if every pound had gone into VUAG instead, at each day's closing price. */
  marketValue(t, daily) {
    this.marketLots ??= this.trades.map(x => ({ ts: x.ts * 1000, units: Math.sign(x.quantity) * x.gbp / this.price(this.market, endOf(dayOf(x.ts * 1000)), true) }));
    return this.marketLots.reduce((sum, lot) => sum + (lot.ts <= t ? lot.units : 0), 0) * this.price(this.market, t, daily);
  }

  /** Every company you own, directly or inside a fund, and every sector. Values are in pounds. */
  inside() {
    const companies = new Map(), sectors = new Map(), regions = new Map(), rest = [];
    const company = (code, name, label) => {
      const key = SAME_COMPANY[code] ?? code;
      if (!companies.has(key)) companies.set(key, { key, label: label ?? key.replace(/\.[A-Z]+$/, ""), name, direct: 0, via: 0, funds: [] });
      return companies.get(key);
    };
    const sector = (name, value) => {
      const key = SECTORS[(name ?? "").toLowerCase().replace(/[^a-z]/g, "")] ?? "Not known";
      sectors.set(key, (sectors.get(key) ?? 0) + value);
    };
    const holdings = this.holdings(), funds = holdings.filter(h => h.fund?.length);
    for (const h of holdings) regions.set(region(h.country), (regions.get(region(h.country)) ?? 0) + h.value);
    for (const h of holdings) if (!funds.includes(h)) {
      company(h.symbol, h.name, h.label).direct += h.value;
      sector(h.sector, h.value);
    }
    for (const f of funds) {
      const parts = kind => f.fund.filter(p => p.kind === kind), sum = list => list.reduce((n, p) => n + p.weight, 0);
      for (const p of parts("company")) {
        const c = company(p.code, p.name);
        c.via += p.weight * f.value;
        if (!c.funds.includes(f.label)) c.funds.push(f.label);
      }
      for (const p of parts("sector")) sector(p.code, p.weight * f.value);
      rest.push({ label: f.label, value: Math.max(0, 1 - sum(parts("company"))) * f.value });
      const known = sum(parts("sector"));
      if (known < 0.995) sector("", (1 - known) * f.value);
    }
    const total = holdings.reduce((n, h) => n + h.value, 0);
    const ranked = map => [...map].map(([name, value]) => ({ name, value })).filter(s => s.value > 0.004).sort((a, b) => b.value - a.value);
    return { total, funds, rest, companies: [...companies.values()].sort((a, b) => b.direct + b.via - a.direct - a.via),
      sectors: ranked(sectors), regions: holdings.some(h => h.country) ? ranked(regions) : [] };
  }

  /**
   * Dividends for each stock you hold over the next year. A payment is `announced` (Yahoo has
   * the date and amount), `dated` (it has the date) or `expected` (guessed from the last year).
   */
  dividends() {
    const day = dayOf(this.now), shift = (from, n) => new Date(Date.parse(`${from}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
    const gap = (a, b) => (Date.parse(b) - Date.parse(a)) / DAY, horizon = shift(day, 365);
    const stocks = this.holdings().map(h => {
      const all = h.dividends ?? [], past = all.filter(d => d.exDay <= day), last = past.at(-1), next = h.nextDividend;
      const lag = next?.payDay && next.payDay >= next.exDay ? gap(next.exDay, next.payDay) : 21;
      // A company that hasn't paid for over a year has probably stopped.
      const year = last && gap(last.exDay, day) < 400 ? past.filter(d => gap(d.exDay, last.exDay) < 350) : [];
      const near = (list, exDay, reach) => list.find(d => Math.abs(gap(d.exDay, exDay)) <= reach);
      const yearBefore = last && near(past, shift(last.exDay, -364), 40), cut = yearBefore && last.amount < yearBefore.amount * 0.95;
      // Usually the same as last time. Some pay more once a year, so look at the same time last year too.
      const guess = exDay => Math.max(last?.amount ?? 0, cut ? 0 : near(year, shift(exDay, -364), 40)?.amount ?? 0);
      const pays = [], add = (exDay, payDay, amount, status) => {
        // Only shares you had before the cut-off earn it.
        const quantity = exDay > day ? h.quantity : this.quantity(h.symbol, Date.parse(`${exDay}T00:00:00Z`) - 1);
        pays.push({ symbol: h.symbol, label: h.label, currency: h.currency, exDay, payDay, amount, status, quantity, gbp: amount * quantity * this.rate(h, this.now) });
      };
      for (const d of all.filter(d => d.exDay > day)) add(d.exDay, next?.exDay === d.exDay && next.payDay ? next.payDay : shift(d.exDay, lag), d.amount, "announced");
      if (next && (next.payDay ?? next.exDay) >= shift(day, -30) && !pays.some(p => p.exDay === next.exDay)) {
        const settled = all.find(d => d.exDay === next.exDay), amount = settled?.amount ?? guess(next.exDay);
        if (amount) add(next.exDay, next.payDay ?? shift(next.exDay, lag), amount, settled ? "announced" : "dated");
      }
      for (const d of year) {
        const exDay = shift(d.exDay, 364);
        if (exDay > day && !near(pays, exDay, 182 / year.length)) add(exDay, shift(exDay, lag), guess(exDay), "expected");
      }
      const coming = pays.filter(p => p.payDay >= day && p.payDay <= horizon && p.quantity > 1e-9).sort((a, b) => (a.payDay < b.payDay ? -1 : 1));
      const yearly = coming.reduce((n, p) => n + p.gbp, 0);
      return { symbol: h.symbol, label: h.label, name: h.name, currency: h.currency, fund: !!h.fund, gold: h.sector === "Gold", times: year.length, last, coming, yearly, yield: h.value ? yearly / h.value : 0,
        missed: pays.find(p => p.exDay <= day && p.quantity <= 1e-9) };
    });
    const coming = stocks.flatMap(s => s.coming).sort((a, b) => (a.payDay < b.payDay ? -1 : a.payDay > b.payDay ? 1 : b.gbp - a.gbp));
    return { stocks, coming, yearly: stocks.reduce((n, s) => n + s.yearly, 0), paid: this.payouts.reduce((n, p) => n + p.gbp, 0),
      known: this.stocks.some(s => "dividends" in s) };
  }

  /** Each week since you started, Monday to Friday, newest first. */
  weeks() {
    const groups = [];
    let before = null;
    for (const d of this.history()) {
      const t = Date.parse(`${d.day}T00:00:00Z`), monday = new Date(t - (new Date(t).getUTCDay() + 6) % 7 * DAY).toISOString().slice(0, 10);
      if (groups.at(-1)?.monday !== monday) groups.push({ monday, before, days: [] });
      groups.at(-1).days.push(d);
      before = d;
    }
    return groups.reverse();
  }
  /** One week's story: the total, each stock's part in it, and how VUAG would have done. */
  week({ before, days }) {
    const end = days.at(-1), start = before ? before.close : this.trades[0].ts * 1000 - 1;
    const added = end.spent - (before?.spent ?? 0), opening = before ? this.value(start, true) : 0;
    const change = end.profit - (before?.closed ?? 0), base = opening + Math.max(added, 0);
    const list = this.contributions(start, true, end.t, end.daily);
    const market = this.market && this.marketValue(end.t, end.daily) - (before ? this.marketValue(start, true) : 0) - added;
    const most = way => days.reduce((a, b) => (way * b.change > way * a.change ? b : a));
    return { change, pct: base > 0 ? change / base : 0, list, market, best: most(1), worst: most(-1), days, added };
  }

  series(range, symbol, mode) {
    const sources = symbol ? [this.all.get(symbol)] : this.stocks;
    const minutes = this.minuteDays(sources);
    const daily = !["1D", "1W", "2W"].includes(range) || !minutes.length;
    let times = [...new Set(sources.flatMap(i => (daily ? i.daily : i.minute).t))].sort((a, b) => a - b);
    let start;
    if (daily) {
      const from = new Date(times.at(-1));
      from.setUTCMonth(from.getUTCMonth() - ({ "3M": 3, "1Y": 12 }[range] ?? 1));
      times = times.filter(t => t >= from.getTime());
      start = times[0];
    } else {
      const size = { "1D": 1, "1W": 5, "2W": 10 }[range];
      let from = Date.parse(`${minutes.slice(-size)[0]}T00:00:00Z`);
      if (range !== "1D") {
        // Every stock's week starts on the same day, even if some haven't opened yet today.
        const shared = Date.parse(`${this.minuteDays(this.stocks).slice(-size)[0]}T00:00:00Z`);
        if (times.at(-1) >= shared) from = shared;
      }
      times = times.filter(t => t >= from);
      // Measure from the close before the first day on the chart.
      start = sources.flatMap(i => i.daily.t).filter(t => t < from).reduce((a, b) => Math.max(a, b), 0) || times[0];
    }
    // Before your first trade there's nothing to show, so begin there.
    const first = symbol ? 0 : this.trades[0].ts * 1000;
    if (first > times[0] && first <= times.at(-1)) {
      times = times.filter(t => t >= first);
      if (start < first) start = first - 1;
    }
    const startDaily = daily || start !== times[0];
    const read = (t, d) => symbol ? this.price(sources[0], t, d)
      : this.value(t, d) - (mode === "profit" ? this.spent(t) : 0);
    const points = times.map(t => ({ t, y: read(t, daily) }));

    if (!symbol || daily) for (const trade of this.trades) {
      if (symbol && trade.symbol !== symbol) continue;
      const ms = trade.ts * 1000;
      if (ms < times[0] - (daily ? DAY / 2 : 0)) continue;
      const point = points.find(p => p.t >= ms);
      if (point) (point.trades ??= []).push(trade);
    }

    const end = times.at(-1);
    const opening = read(start, startDaily);
    // New money isn't a gain, so take it out of the change.
    const added = symbol || mode === "profit" ? 0 : this.spent(end) - this.spent(start);
    const base = mode === "profit" ? 0 : opening + Math.max(added, 0);
    const ys = points.map(p => p.y);
    return {
      points, daily, range, base, start, startDaily, end, change: points.at(-1).y - opening - added,
      opening: range === "1D" ? opening : null,
      fine: Math.max(...ys) - Math.min(...ys) < 12,
    };
  }

  /** Your profit at the end of every trading day since you started, and how far each day moved it. */
  history() { return this.days ??= this.workOutHistory(); }
  workOutHistory() {
    const first = dayOf(this.trades[0].ts * 1000), ends = new Map();
    for (const i of this.stocks) for (const t of i.minute.t) ends.set(dayOf(t), Math.max(ends.get(dayOf(t)) ?? 0, t));
    const days = [...new Set(this.stocks.flatMap(i => i.daily.t))].map(dayOf).filter(day => day >= first).sort();
    const profit = (t, daily) => this.value(t, daily) - this.spent(t);
    let before = 0, worth = 0, spent = 0;
    return days.map(day => {
      const close = endOf(day), last = ends.get(day), now = this.spent(close);
      // Like the 1D chart: the day's last minute against the close before.
      const end = last ? profit(last, false) : profit(close, true), change = end - before, base = worth + Math.max(now - spent, 0);
      const closed = profit(close, true), t = last ?? close, daily = !last;
      const ahead = this.market ? this.value(t, daily) - this.marketValue(t, daily) : null;
      before = closed; worth = this.value(close, true); spent = now;
      return { day, t, daily, close, closed, ahead, profit: end, spent: now, change, pct: base > 0 ? change / base : 0 };
    });
  }

  /** The best and worst of `history`. Anything that hasn't happened yet is null. */
  records() {
    const days = this.history(), most = (list, f) => list.reduce((a, b) => (!a || f(b) > f(a) ? b : a), null);
    // A new peak starts whenever your profit beats every day before it. You start level.
    let peak = { day: null, profit: 0 }, drop = null, run = [], streak = [];
    for (const d of days) {
      if (d.profit >= peak.profit) peak = d;
      const size = peak.profit - d.profit;
      if (size > 0.004 && size > (drop?.size ?? 0)) drop = { size, from: peak.day, to: d.day, pct: size / (d.spent + peak.profit) };
      run = d.change > 0.004 ? [...run, d] : [];
      if (run.length > streak.length) streak = run;
    }
    if (drop) drop.recovered = days.find(d => d.day > drop.to && d.profit >= drop.size + days.find(x => x.day === drop.to).profit)?.day ?? null;
    // The biggest one-day jump in a share price, on a day you already owned it.
    const jumps = this.stocks.flatMap(i => i.daily.t.map((t, n) => ({
      day: dayOf(t), label: i.label, pct: n ? i.daily.c[n] / i.daily.c[n - 1] - 1 : 0, held: n > 0 && this.quantity(i.symbol, i.daily.t[n - 1]) > 1e-9,
    }))).filter(j => j.held && j.pct > 0.0005);
    return {
      first: days[0]?.day, latest: days.at(-1)?.day,
      best: most(days.filter(d => d.change > 0.004), d => d.change), worst: most(days.filter(d => d.change < -0.004), d => -d.change),
      highest: most(days.filter(d => d.profit > 0.004), d => d.profit), jump: most(jumps, j => j.pct), drop, streak,
    };
  }

  holding(symbol) { return this.holdings().find(h => h.symbol === symbol); }

  holdings() {
    return this.stocks.map(i => {
      // Average cost: a sale removes shares at the average price paid.
      let quantity = 0, cost = 0;
      for (const t of this.trades) {
        if (t.symbol !== i.symbol) continue;
        if (t.quantity > 0) cost += t.gbp;
        else cost *= 1 + t.quantity / quantity;
        quantity += t.quantity;
      }
      const price = this.price(i, this.now);
      const day = this.minuteDays([i]).at(-1) ?? i.daily.t.map(dayOf).at(-1);
      const from = Date.parse(`${day}T00:00:00Z`);
      const previousClose = at(i.daily.t, i.daily.c, from) ?? price;
      const value = quantity * price * this.rate(i, this.now);
      return {
        ...i, quantity, cost, price, value, previousClose,
        profit: value - cost, dayChange: price - previousClose,
        latestDay: i.minute.c.filter((_, n) => i.minute.t[n] >= from),
      };
    }).filter(h => h.quantity > 1e-9).sort((a, b) => b.value - a.value);
  }

  /** How far a holding has moved, as a fraction: day, week or bought. */
  moveOf(h, span) {
    if (span === "bought") return h.cost ? h.profit / h.cost : 0;
    const s = this.series(span === "day" ? "1D" : "1W", h.symbol, "price");
    return s.change / s.base;
  }

  /**
   * Low, high, average and last for each of the past five days, and for the week.
   * `moves` compares each with the same figure a day (or a week) earlier. It's
   * missing when there's nothing earlier to compare with. With `held`, a stock is
   * measured by what that many shares were worth, in pounds.
   */
  levels(symbol, held = 0) {
    let { points } = this.series("2W", symbol, symbol ? "price" : "value");
    if (symbol && held) {
      const stock = this.all.get(symbol);
      points = points.map(p => ({ t: p.t, y: p.y * held * this.rate(stock, p.t) }));
    }
    // Money added or taken out isn't a rise or fall, so compare without it.
    const spent = new Map();
    if (!symbol) for (const p of points) spent.set(p, this.spent(p.t));
    const net = p => p.y - (spent.get(p) ?? 0);
    const mean = (list, f) => list.reduce((sum, p) => sum + f(p), 0) / list.length;
    const summary = (list, before) => {
      const low = list.reduce((a, b) => (b.y < a.y ? b : a)), high = list.reduce((a, b) => (b.y > a.y ? b : a));
      const s = { day: dayOf(list[0].t), low, high, average: mean(list, p => p.y), last: list.at(-1),
        net: { low: net(low), high: net(high), average: mean(list, net), last: net(list.at(-1)) } };
      if (before) s.moves = Object.fromEntries(Object.keys(s.net).map(k => [k, s.net[k] - before.net[k]]));
      return s;
    };
    const days = Map.groupBy ? Map.groupBy(points, p => dayOf(p.t)) : points.reduce((map, p) => {
      const day = dayOf(p.t);
      return map.set(day, [...(map.get(day) ?? []), p]);
    }, new Map());
    const all = [...days.values()], daily = [];
    for (const list of all) daily.push(summary(list, daily.at(-1)));
    // The same five days for every stock, then the five before them.
    const calendar = this.minuteDays(this.stocks), within = span => all.filter(list => span.includes(dayOf(list[0].t)));
    const now = within(calendar.slice(-5)), then = calendar.length >= 10 ? within(calendar.slice(-10, -5)) : [];
    const earlier = then.length >= 4 ? summary(then.flat()) : undefined;
    return { every: daily, days: daily.slice(-5), week: summary((now.length ? now : all.slice(-5)).flat(), earlier) };
  }

  /** Profit already banked from sales: the total, minus what's still held. */
  realised() {
    const open = this.holdings().reduce((sum, h) => sum + h.profit, 0);
    return this.value(this.now) - this.spent(this.now) - open;
  }

  /** Each trade's shares, valued then and now in pounds. */
  hindsight() {
    return this.trades.map(t => {
      const i = this.all.get(t.symbol);
      const now = Math.abs(t.quantity) * this.price(i, this.now) * this.rate(i, this.now);
      return { ...t, label: i.label, currency: i.currency, then: t.gbp, now, since: now - t.gbp };
    }).reverse();
  }
}

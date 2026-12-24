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
  spent(t) {
    return this.trades.reduce((sum, x) => sum + (x.ts * 1000 <= t ? Math.sign(x.quantity) * x.gbp : 0), 0);
  }

  value(t, daily) {
    return this.stocks.reduce((sum, i) => {
      const held = this.quantity(i.symbol, t);
      return held ? sum + held * this.price(i, t, daily) * this.rate(i, t, daily) : sum;
    }, 0);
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
      const days = minutes.slice(-{ "1D": 1, "1W": 5, "2W": 10 }[range]);
      const from = Date.parse(`${days[0]}T00:00:00Z`);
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
      points, daily, range, base, change: points.at(-1).y - opening - added,
      opening: range === "1D" ? opening : null,
      fine: Math.max(...ys) - Math.min(...ys) < 12,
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
    const earlier = all.length >= 10 ? summary(all.slice(-10, -5).flat()) : undefined;
    return { every: daily, days: daily.slice(-5), week: summary(all.slice(-5).flat(), earlier) };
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

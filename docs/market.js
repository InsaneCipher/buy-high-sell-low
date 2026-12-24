// When London, Amsterdam and New York are open. Worked out from each exchange's own holiday rules,
// so there's no list of dates to keep up to date.
const DAY = 86400000;
const iso = ms => new Date(ms).toISOString().slice(0, 10);
const utc = (y, m, d) => Date.UTC(y, m - 1, d);
const weekday = ms => new Date(ms).getUTCDay(); // 0 is Sunday
const nth = (y, m, day, n) => { const first = utc(y, m, 1); return first + ((day - weekday(first) + 7) % 7 + (n - 1) * 7) * DAY; };
const last = (y, m, day) => { const end = utc(y, m + 1, 0); return end - (weekday(end) - day + 7) % 7 * DAY; };
const weekend = ms => weekday(ms) % 6 === 0;
const lastWorkday = ms => { while (weekend(ms)) ms -= DAY; return ms; };

function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const e = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - d - c % 4) % 7, f = d + e - 7 * Math.floor((a + 11 * d + 22 * e) / 451) + 114;
  return utc(y, Math.floor(f / 31), f % 31 + 1);
}

const RULES = {
  London: { zone: "Europe/London", open: "08:00", close: "16:30", early: "12:30", days(y) {
    const newYear = utc(y, 1, 1), christmas = utc(y, 12, 25);
    // A bank holiday on a weekend moves to the next working day that isn't one already.
    const moved = { 5: [0, 3], 6: [2, 3], 0: [2, 1] }[weekday(christmas)] ?? [0, 1];
    return {
      shut: [[newYear + ({ 6: 2, 0: 1 }[weekday(newYear)] ?? 0) * DAY, "New Year's Day"], [easter(y) - 2 * DAY, "Good Friday"], [easter(y) + DAY, "Easter Monday"],
        [nth(y, 5, 1, 1), "Early May bank holiday"], [last(y, 5, 1), "Spring bank holiday"], [last(y, 8, 1), "Summer bank holiday"],
        [christmas + moved[0] * DAY, "Christmas Day"], [christmas + moved[1] * DAY, "Boxing Day"]],
      half: [lastWorkday(utc(y, 12, 24)), lastWorkday(utc(y, 12, 31))],
    };
  } },
  Amsterdam: { zone: "Europe/Amsterdam", open: "09:00", close: "17:30", early: "14:05", days(y) {
    // Holidays here don't move when they land on a weekend.
    return {
      shut: [[utc(y, 1, 1), "New Year's Day"], [easter(y) - 2 * DAY, "Good Friday"], [easter(y) + DAY, "Easter Monday"], [utc(y, 5, 1), "Labour Day"],
        [utc(y, 12, 25), "Christmas Day"], [utc(y, 12, 26), "Boxing Day"]],
      half: [utc(y, 12, 24), utc(y, 12, 31)],
    };
  } },
  "New York": { zone: "America/New_York", open: "09:30", close: "16:00", early: "13:00", days(y) {
    // A Saturday holiday is taken on the Friday, and a Sunday one on the Monday.
    const near = ms => ms + ({ 6: -1, 0: 1 }[weekday(ms)] ?? 0) * DAY;
    const newYear = utc(y, 1, 1), july = utc(y, 7, 4), thanks = nth(y, 11, 4, 4);
    return {
      shut: [...(weekday(newYear) === 6 ? [] : [[near(newYear), "New Year's Day"]]), [nth(y, 1, 1, 3), "Martin Luther King Jr. Day"], [nth(y, 2, 1, 3), "Presidents' Day"],
        [easter(y) - 2 * DAY, "Good Friday"], [last(y, 5, 1), "Memorial Day"], [near(utc(y, 6, 19)), "Juneteenth"], [near(july), "Independence Day"],
        [nth(y, 9, 1, 1), "Labor Day"], [thanks, "Thanksgiving"], [near(utc(y, 12, 25)), "Christmas Day"]],
      half: [thanks + DAY, utc(y, 7, 3), utc(y, 12, 24)],
    };
  } },
};
export const MARKETS = Object.keys(RULES);

const years = new Map();
function rulesFor(market, year) {
  const key = market + year;
  if (!years.has(key)) {
    const { shut, half } = RULES[market].days(year);
    years.set(key, { shut: new Map(shut.map(([t, name]) => [iso(t), name])), half: new Set(half.map(iso)) });
  }
  return years.get(key);
}

/** A wall-clock time in a time zone, as a timestamp. */
function moment(day, time, zone) {
  const guess = Date.parse(`${day}T${time}:00Z`);
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
    .formatToParts(guess).map(p => [p.type, p.value]));
  return guess - (Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:00Z`) - guess);
}

/** Why a market is shut on a day: a holiday's name, "the weekend", or nothing if it's open. */
export function shutFor(market, day) {
  if (weekend(Date.parse(`${day}T00:00Z`))) return "the weekend";
  return rulesFor(market, Number(day.slice(0, 4))).shut.get(day);
}
export function session(market, day) {
  if (shutFor(market, day)) return null;
  const rules = RULES[market], half = rulesFor(market, Number(day.slice(0, 4))).half.has(day);
  return { market, day, half, open: moment(day, rules.open, rules.zone), close: moment(day, half ? rules.early : rules.close, rules.zone) };
}

/** Which markets are open at a moment, and the next one to open. Give a market's name to ask about just that one. */
export function marketsAt(now, markets = MARKETS) {
  const sessions = [];
  for (let i = -1; i < 12; i++) for (const market of markets) {
    const s = session(market, iso(now + i * DAY));
    if (s) sessions.push(s);
  }
  return {
    open: sessions.filter(s => s.open <= now && now < s.close),
    next: sessions.filter(s => s.open > now).sort((a, b) => a.open - b.open)[0],
  };
}

/**
 * What a market is doing: "open", "closed", or for New York one of Trading 212's extra
 * sessions. Its overnight hour and pre-market belong to the day that follows them, and
 * there's no after-hours trading on a day that finishes early.
 */
export function phaseAt(market, now) {
  for (let i = -1; i < 3; i++) {
    const s = session(market, iso(now + i * DAY));
    if (!s) continue;
    const phases = [["open", s.open, s.close]];
    if (market === "New York") {
      const { zone } = RULES[market], eve = iso(Date.parse(`${s.day}T00:00Z`) - DAY), pre = moment(eve, "21:00", zone);
      phases.push(["overnight", moment(eve, "20:00", zone), pre], ["pre", pre, s.open]);
      if (!s.half) phases.push(["after", s.close, moment(s.day, "20:00", zone)]);
    }
    const found = phases.find(([, from, to]) => from <= now && now < to);
    if (found) return { phase: found[0], until: found[2] };
  }
  return { phase: "closed" };
}

/** The markets your stocks trade on, from their Yahoo symbols. */
const ENDINGS = { "": "New York", L: "London", AS: "Amsterdam" };
export const marketsFor = stocks => MARKETS.filter(m => stocks.some(s => ENDINGS[s.symbol.split(".")[1] ?? ""] === m));

/** Holidays and half days from a day onwards: [{ day, text }]. */
export function closures(from, days) {
  const list = [], and = names => new Intl.ListFormat("en-GB").format(names);
  for (let i = 0; i < days; i++) {
    const day = iso(Date.parse(`${from}T00:00Z`) + i * DAY), shut = new Map();
    for (const m of MARKETS) { const why = shutFor(m, day); if (why) shut.set(why, [...(shut.get(why) ?? []), m]); }
    if (shut.has("the weekend")) continue;
    for (const [title, markets] of shut) list.push({ day, title, text: `${and(markets)} ${markets.length === 1 ? "is" : "are"} closed` });
    const half = MARKETS.map(m => session(m, day)).filter(s => s?.half);
    if (half.length) list.push({ day, title: "Early finish", half });
  }
  return list;
}

/** "2 days 4 h", "3 h 5 min" or "12 min". */
export function timeUntil(ms) {
  const minutes = Math.max(1, Math.ceil(ms / 60000)), d = Math.floor(minutes / 1440), h = Math.floor(minutes % 1440 / 60), m = minutes % 60;
  return d ? `${d} ${d === 1 ? "day" : "days"}${h ? ` ${h} h` : ""}` : h ? `${h} h${m ? ` ${m} min` : ""}` : `${m} min`;
}

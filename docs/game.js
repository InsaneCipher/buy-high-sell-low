// The Game page: one made-up share price, one minute, pretend money. Nothing here
// touches your real portfolio.
import { $, el, money, percent } from "./format.js";
import { drawKernel, moodFor, blush } from "./kernel.js";

const SECONDS = 60, STEPS = 10, START = 1000, SEEN = 7; // prices a second, and seconds of track on screen
const FASTEST = 3, QUICKENS = 0.16; // how fast the cart can go, and how much faster each second you hold
const BEST = "bhsl-best-2"; // 2: scores from before you could sell first don't compare
export const readBest = () => { try { return Number(localStorage.getItem(BEST)) || 0; } catch { return 0; } };
const keepBest = n => { try { localStorage.setItem(BEST, n); } catch { /* storage is off */ } };
const normal = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());

const pounds = n => money(n, "GBP", 0);
const gain = n => `${n < 0 ? "−" : "+"}${pounds(Math.abs(n))}`;

/** A price that climbs and falls in runs, so there's something to catch, but you can't know when it'll turn. */
function makePrices() {
  const prices = [100], temper = 0.6 + Math.random() * 0.85; // some rides are calm and some are wild
  let level = 0, slope = 0, left = 0;
  while (prices.length <= (SECONDS * FASTEST + 1) * STEPS) {
    if (!left--) {
      left = 10 + Math.floor(Math.random() * 28);
      slope = (Math.random() < 0.5 ? -1 : 1) * (0.002 + Math.random() * 0.009);
      if (Math.random() < 0.12) { slope *= 3; left = 5; } // now and then, a lurch
    }
    level += (slope + normal() * 0.005) * temper - level * 0.006;
    prices.push(100 * Math.exp(level));
  }
  return prices;
}

/** How a ride behaved: its highest and lowest against the start, where it ended, its big swings, and how wild it was from 0 to 1. */
export function behaviour(prices) {
  const start = prices[0], high = prices.indexOf(Math.max(...prices)), low = prices.indexOf(Math.min(...prices));
  // Count every turn that takes it at least 10% back the other way.
  let swings = 0, way = 0, top = start, bottom = start;
  for (const p of prices) {
    top = Math.max(top, p);
    bottom = Math.min(bottom, p);
    if (way >= 0 && p < top * 0.9) { if (way) swings++; way = -1; bottom = p; }
    else if (way <= 0 && p > bottom * 1.1) { if (way) swings++; way = 1; top = p; }
  }
  // The usual move in a second is about 6%. The calmest rides make about 3.5%, and the wildest about 8.5%.
  let moved = 0, seconds = 0;
  for (let i = STEPS; i < prices.length; i += STEPS) { moved += Math.abs(Math.log(prices[i] / prices[i - STEPS])); seconds++; }
  const wild = Math.max(0, Math.min(1, (moved / Math.max(1, seconds) - 0.035) / 0.05));
  return { high, low, highest: prices[high] / start - 1, lowest: prices[low] / start - 1, end: prices.at(-1) / start - 1, swings, wild };
}
const TEMPERS = [[0.2, "Calm"], [0.4, "Steady"], [0.6, "Choppy"], [0.8, "Wild"], [2, "Erratic"]];
const NS = "http://www.w3.org/2000/svg";
const COLOURS = { 1: "#72e3b4", "-1": "#ff8b98", 0: "#8d84bd" };

export class Game {
  constructor() {
    this.canvas = $("game-canvas");
    this.pen = this.canvas.getContext("2d");
    this.reset();
    $("game-go").onclick = () => this.start();
    $("game-buy").onclick = () => this.open(1);
    $("game-sell").onclick = () => this.open(-1);
    $("game-close").onclick = () => this.close();
    this.canvas.onpointerdown = () => this.close();
    document.addEventListener("keydown", e => {
      const act = { ArrowUp: () => this.open(1), ArrowDown: () => this.open(-1), Space: () => this.close() }[e.code];
      if (!act || e.repeat || !this.playing || !this.canvas.offsetWidth) return;
      e.preventDefault();
      act();
    });
    new ResizeObserver(() => { this.draw(); if (this.over) this.sketch(); }).observe(this.canvas);
  }

  /** `time` is the clock, and `at` is how far along the track you are. They drift apart as the cart speeds up. */
  reset() {
    cancelAnimationFrame(this.loop);
    Object.assign(this, { playing: false, over: false, time: 0, at: 0, speed: 1, cash: START, trade: null, marks: [], prices: makePrices(), low: null, mood: null, moved: 0 });
    $("game-end").hidden = true;
    $("game-end").parentNode.classList.remove("ended");
    $("game-go").disabled = false;
    this.draw();
  }

  price(at) {
    const n = Math.min(at * STEPS, this.prices.length - 1), i = Math.floor(n);
    return this.prices[i] + ((this.prices[i + 1] ?? this.prices[i]) - this.prices[i]) * (n - i);
  }
  /** Which way you were trading at a point on the track: 1 for bought, -1 for sold, 0 for neither. */
  wayAt(at) { let way = 0; for (const m of this.marks) if (m.at <= at) way = m.way; return way; }
  /** What the open trade is up or down. Buying gains when the price climbs, and selling when it falls. */
  get profit() { return this.trade ? this.trade.way * this.trade.units * (this.price(this.at) - this.trade.price) : 0; }
  get worth() { return Math.max(0, this.cash + this.profit); }

  start() {
    if (this.playing) return;
    if (this.over) this.reset();
    this.playing = true;
    this.before = performance.now();
    this.loop = requestAnimationFrame(now => this.tick(now));
    this.draw();
  }
  /** Opens a trade with everything you have. The pause stops a double tap undoing itself. */
  open(way) {
    if (!this.playing || this.trade || performance.now() - this.moved < 250) return;
    const price = this.price(this.at);
    this.trade = { way, price, units: this.cash / price };
    this.marks.push({ at: this.at, price, way, text: way > 0 ? "Buy" : "Sell" });
    this.moved = performance.now();
    this.draw();
  }
  close(late = false) {
    if (!this.trade || (!late && performance.now() - this.moved < 250)) return;
    const profit = this.profit;
    this.cash = this.worth;
    this.marks.push({ at: this.at, price: this.price(this.at), way: 0, profit, text: gain(profit) });
    this.trade = null;
    this.moved = performance.now();
    this.draw();
  }

  tick(now) {
    // The first frame can be stamped just before the click that started it, so never go backwards.
    const gone = Math.max(0, Math.min(0.1, (now - this.before) / 1000));
    this.before = now;
    this.speed = this.trade ? Math.min(FASTEST, this.speed + QUICKENS * gone) : Math.max(1, this.speed - 3 * gone);
    this.time = Math.min(SECONDS, this.time + gone);
    this.at += gone * this.speed;
    if (this.time >= SECONDS || this.worth <= 0) return this.finish();
    this.draw();
    this.loop = requestAnimationFrame(next => this.tick(next));
  }

  finish() {
    const traded = this.marks.length > 0;
    this.close(true);
    this.playing = false;
    this.over = true;
    this.speed = 1;
    const score = this.cash, held = START * this.price(this.at) / this.prices[0], best = readBest(), record = score > best && traded;
    if (record) keepBest(score);
    const change = score / START - 1;
    const title = !traded ? "You never got on!" : score <= 0 ? "Wiped out!" : record && best ? "New best!" : change > 0.0005 ? (score > held ? "You beat the ride" : "Not a bad ride") : "You bought high and sold low";
    const tone = n => (n > 0.004 ? "up" : n < -0.004 ? "down" : ""), closes = this.marks.filter(m => m.way === 0).map(m => m.profit);
    const line = el("p", "game-final", "You finished with ");
    line.append(el("b", tone(score - START), pounds(score)), `, ${change < 0 ? "down" : "up"} `, el("b", tone(score - START), percent(change)));
    const win = Math.max(0, ...closes), loss = Math.min(0, ...closes), trades = el("dl", "game-trades");
    for (const [name, n] of [["Biggest win", win], ["Biggest loss", loss]]) {
      const box = el("div");
      box.append(el("dt", "", name), el("dd", tone(n), tone(n) ? gain(n) : "None"));
      trades.append(box);
    }
    $("game-end").replaceChildren(el("h3", "", title), line, trades, this.report());
    $("game-end").parentNode.classList.add("ended");
    $("game-end").hidden = false;
    this.sketch();
    // A last-second tap shouldn't start the next game by accident.
    $("game-go").disabled = true;
    setTimeout(() => { $("game-go").disabled = false; }, 900);
    this.draw();
  }

  /** How the price behaved, in words and on a calm-to-wild scale. */
  report() {
    const ridden = this.prices.slice(0, Math.floor(this.at * STEPS) + 1), b = this.behaved = { ...behaviour(ridden), ridden };
    const box = el("div", "game-market"), chart = document.createElementNS(NS, "svg"), scale = el("div", "game-scale"), pin = el("i");
    const share = n => `${n < 0 ? "−" : "+"}${Math.round(Math.abs(n) * 100)}%`;
    const word = (name, n) => { const part = el("span", "", `${name} `); part.append(el("b", n > 0.004 ? "up" : n < -0.004 ? "down" : "", share(n))); return part; };
    chart.setAttribute("aria-hidden", "true");
    const facts = el("p", "game-facts");
    facts.append(word("Highest", b.highest), word("Lowest", b.lowest), word("Ended", b.end));
    pin.style.left = `${b.wild * 100}%`;
    scale.append(el("span", "", "Calm"), el("div", "game-bar"), el("span", "", "Wild"));
    scale.children[1].append(pin);
    box.append(el("h4", "", `The market: ${TEMPERS.find(([most]) => b.wild < most)[1].toLowerCase()}, with ${b.swings} big ${b.swings === 1 ? "swing" : "swings"}`), chart, facts, scale);
    return box;
  }
  /** Draws the whole ride small, coloured by what you were doing, with a dot on its highest and lowest points. */
  sketch() {
    const node = $("game-end").querySelector("svg"), width = node?.clientWidth, height = 72;
    if (!width) return;
    const { ridden, high, low } = this.behaved, top = ridden[high], bottom = ridden[low], last = Math.max(1, ridden.length - 1);
    const X = i => 5 + (width - 10) * i / last, Y = p => 6 + (height - 12) * (top - p) / (top - bottom || 1);
    const add = (tag, attributes) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attributes)) n.setAttribute(k, v); node.append(n); };
    node.setAttribute("viewBox", `0 0 ${width} ${height}`);
    node.replaceChildren();
    add("line", { class: "game-start", x1: 0, x2: width, y1: Y(ridden[0]), y2: Y(ridden[0]) });
    const joins = [0, ...this.marks.map(m => m.at * STEPS), last];
    for (let k = 0; k + 1 < joins.length; k++) {
      const points = [];
      for (let i = Math.floor(joins[k]); i <= Math.min(last, Math.ceil(joins[k + 1])); i++) points.push(`${X(i).toFixed(1)} ${Y(ridden[i]).toFixed(1)}`);
      if (points.length > 1) add("path", { d: `M${points.join("L")}`, stroke: COLOURS[this.wayAt(joins[k] / STEPS + 1e-6)] });
    }
    for (const i of [high, low]) add("circle", { cx: X(i), cy: Y(ridden[i]), r: 4 });
  }

  draw() {
    const worth = this.worth, change = worth / START - 1, best = readBest();
    $("game-worth").textContent = money(worth);
    $("game-worth").className = change > 0.0005 ? "up" : change < -0.0005 ? "down" : "";
    $("game-time").textContent = `${Math.ceil(SECONDS - this.time)}s`;
    $("game-speed").textContent = `${this.speed.toFixed(1)}×`;
    $("game-best").textContent = best ? pounds(best) : "–";
    $("game-go").hidden = this.playing;
    $("game-go").textContent = this.over ? "Play again" : "Start";
    $("game-buy").hidden = $("game-sell").hidden = !this.playing || !!this.trade;
    $("game-close").hidden = !this.trade;
    if (this.trade) {
      const profit = this.profit;
      $("game-close").textContent = `Close ${gain(profit)}`;
      $("game-close").classList.toggle("losing", profit < 0);
    }

    const width = this.canvas.clientWidth, height = this.canvas.clientHeight;
    if (!width) return;
    const sharp = Math.min(2, devicePixelRatio || 1), pen = this.pen;
    if (this.canvas.width !== Math.round(width * sharp) || this.canvas.height !== Math.round(height * sharp)) {
      this.canvas.width = Math.round(width * sharp);
      this.canvas.height = Math.round(height * sharp);
    }
    pen.setTransform(sharp, 0, 0, sharp, 0, 0);
    pen.clearRect(0, 0, width, height);

    // The cart stays put, three quarters of the way along, and the track rolls under it.
    const front = width * 0.74, wide = front / SEEN, X = t => front - (this.at - t) * wide;
    const first = Math.max(0, this.at - SEEN - 0.2), points = [];
    for (let i = Math.ceil(first * STEPS); i < this.at * STEPS; i++) points.push([i / STEPS, this.prices[i]]);
    points.push([this.at, this.price(this.at)]);
    const values = points.map(p => p[1]), middle = (Math.min(...values) + Math.max(...values)) / 2, reach = Math.max(9, Math.max(...values) - Math.min(...values)) / 2;
    // Glide the view towards where it should be, so it doesn't jump about.
    const glide = this.low === null || !this.playing ? 1 : 0.08 * this.speed;
    this.low = (this.low ?? 0) + (middle - reach - (this.low ?? 0)) * glide;
    this.high = (this.high ?? 0) + (middle + reach - (this.high ?? 0)) * glide;
    const small = width < 560, top = small ? 166 : 132, bottom = height - 46, Y = p => Math.max(top - 6, bottom - (p - this.low) / (this.high - this.low) * (bottom - top));

    pen.strokeStyle = "rgb(168 156 224 / .22)";
    pen.lineWidth = 1.5;
    pen.beginPath();
    for (let t = Math.ceil(first * 2) / 2; t <= this.at; t += 0.5) { pen.moveTo(X(t), Y(this.price(t)) + 5); pen.lineTo(X(t), height); }
    pen.stroke();

    // Green while you've bought, pink while you've sold, and grey while you're only watching
    const joins = [first, ...this.marks.map(m => m.at).filter(t => t > first), this.at];
    pen.lineWidth = 5;
    pen.lineJoin = pen.lineCap = "round";
    for (let i = 0; i + 1 < joins.length; i++) {
      const [from, to] = [joins[i], joins[i + 1]];
      pen.strokeStyle = COLOURS[this.wayAt(from)];
      pen.beginPath();
      pen.moveTo(X(from), Y(this.price(from)));
      for (const [t, p] of points) if (t > from && t < to) pen.lineTo(X(t), Y(p));
      pen.lineTo(X(to), Y(this.price(to)));
      pen.stroke();
    }

    pen.font = "800 14px Figtree, sans-serif";
    pen.textAlign = "center";
    for (const m of this.marks) if (m.at > first) {
      const x = X(m.at), y = Y(m.price);
      pen.fillStyle = m.way ? (m.way > 0 ? "#72e3b4" : "#ff8b98") : "#ffd166";
      pen.beginPath();
      pen.arc(x, y, 7, 0, 7);
      pen.fill();
      // Opening labels go below the track and closing ones above, so quick trades don't pile up.
      pen.fillText(m.text, x, y + (m.way ? 26 : -16));
    }

    // Streaks of wind behind the cart once it's really moving
    if (this.speed > 1.3) {
      const rush = (this.speed - 1.3) / (FASTEST - 1.3), y = Y(this.price(this.at));
      pen.strokeStyle = `rgb(246 241 255 / ${(0.15 + 0.4 * rush).toFixed(2)})`;
      pen.lineWidth = 2;
      pen.beginPath();
      (small ? [14, 32, 50, 66] : [22, 48, 74, 96]).forEach((up, i) => { const back = (small ? 40 : 56) + (this.at * 90 + i * 37) % 40, long = 14 + 46 * rush; pen.moveTo(front - back, y - up); pen.lineTo(front - back - long, y - up); });
      pen.stroke();
    }

    // Kernel and his cart lean with the track.
    const now = this.price(this.at), was = this.price(Math.max(0, this.at - 0.25)), lean = Math.max(-32, Math.min(32, Math.atan2(Y(now) - Y(was), 0.25 * wide) * 180 / Math.PI));
    $("game-rider").style.transform = `translate(${front.toFixed(1)}px, ${Y(now).toFixed(1)}px) rotate(${this.playing ? lean.toFixed(1) : 0}deg) scale(${small ? 0.72 : 1})`;
    const mood = moodFor(change / 3);
    if (mood !== this.mood) { this.mood = mood; drawKernel($("game-kernel"), mood); }
    blush($("game-kernel"), change / 3);
  }
}

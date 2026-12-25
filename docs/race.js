// The Race tab: every stock you own is a cart, and its distance is its % change.
import { $, el, percent, when, DATE, listed } from "./format.js";

const NS = "http://www.w3.org/2000/svg";
const LENGTH = { "1D": 26, "1W": 32 }; // seconds at normal speed
const tone = n => (n > 0.0005 ? "up" : n < -0.0005 ? "down" : "");
const signed = n => `${{ up: "▲ ", down: "▼ " }[tone(n)] ?? ""}${percent(n)}`;

function cart() {
  const node = document.createElementNS(NS, "svg");
  node.setAttribute("viewBox", "0 0 34 24");
  node.setAttribute("class", "racer");
  const add = (tag, attributes) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attributes)) n.setAttribute(k, v); node.append(n); };
  add("rect", { x: 2, y: 4, width: 30, height: 13, rx: 4 });
  add("circle", { cx: 9, cy: 19, r: 4 });
  add("circle", { cx: 25, cy: 19, r: 4 });
  return node;
}

export class Race {
  constructor() {
    Object.assign(this, { speed: 1, head: 0, playing: false, times: [] });
    $("race-play").onclick = () => (this.playing ? this.pause() : this.play());
    $("race-scrub").oninput = e => { this.pause(); this.head = Number(e.target.value); this.draw(true); this.say(""); this.buttons(); };
    new ResizeObserver(() => this.times.length && this.draw(true)).observe($("race"));
  }

  load(book, range) {
    this.pause();
    const stocks = book.holdings().filter(h => h.minute.t.length), days = book.minuteDays(stocks).slice(range === "1D" ? -1 : -5);
    const from = Date.parse(`${days[0]}T00:00:00Z`);
    this.times = [...new Set(stocks.flatMap(h => h.minute.t.filter(t => t >= from)))].sort((a, b) => a - b);
    this.range = range;
    this.head = 0;
    this.racers = stocks.map(h => {
      // Everyone starts level, at the close before the race.
      const base = h.daily.c[h.daily.t.findLastIndex(t => t < from)] ?? h.minute.c[0];
      let n = h.minute.t.findLastIndex(t => t < from), now = 0;
      const run = this.times.map(t => {
        while (n + 1 < h.minute.t.length && h.minute.t[n + 1] <= t) { n++; now = h.minute.c[n] / base - 1; }
        return now;
      });
      // Overnight jumps happen as the flag drops, not before it.
      return { label: h.label, name: h.name, run: [0, ...run] };
    });
    this.times.unshift(this.times[0]);
    this.low = Math.min(0, ...this.racers.map(r => Math.min(...r.run)));
    this.high = Math.max(0, ...this.racers.map(r => Math.max(...r.run)));
    if (this.high - this.low < 0.002) this.high = this.low + 0.002;
    $("race").style.setProperty("--start", this.place(0));
    $("race").replaceChildren(...this.racers.map(r => {
      const lane = el("li", "lane"), track = el("span", "lane-track");
      Object.assign(r, { lane, cart: cart(), figure: el("span", "lane-figure"), rank: el("span", "lane-rank") });
      track.append(r.cart);
      lane.title = r.name;
      lane.append(el("b", "", r.label), track, r.figure, r.rank);
      return lane;
    }));
    $("race-scrub").max = this.times.length - 1;
    this.say("");
    this.buttons();
    this.draw(true);
  }

  place(change) { return (change - this.low) / (this.high - this.low); }
  get finished() { return this.head >= this.times.length - 1; }

  play() {
    if (this.playing || this.times.length < 2) return;
    if (this.finished) this.head = 0;
    if (!this.head) { this.leader = null; this.spoke = performance.now(); this.say("And they're off!"); }
    this.playing = true;
    this.before = performance.now();
    this.buttons();
    this.loop = requestAnimationFrame(now => this.tick(now));
  }
  pause() {
    if (!this.playing) return;
    this.playing = false;
    cancelAnimationFrame(this.loop);
    this.buttons();
  }
  buttons() { $("race-play").textContent = this.playing ? "Pause" : this.finished ? "Race again" : this.head ? "Carry on" : "Start the race"; }
  say(text) { $("race-call").textContent = text; }

  tick(now) {
    if (!this.playing) return;
    const from = this.times[Math.floor(this.head)];
    this.head = Math.min(this.times.length - 1, this.head + Math.max(0, Math.min(0.05, (now - this.before) / 1000)) * this.speed * this.times.length / LENGTH[this.range]);
    this.before = now;
    this.draw(false);
    if (this.finished) { this.finish(); return this.pause(); }
    this.commentate(now, from);
    this.loop = requestAnimationFrame(next => this.tick(next));
  }

  commentate(now, from) {
    const t = this.times[Math.floor(this.head)], first = this.order[0];
    if (when(t, DATE) !== when(from, DATE)) { this.say(when(t, { weekday: "long" })); this.spoke = now; return; }
    if (first !== this.waiting) { this.waiting = first; this.since = now; }
    // Wait for a lead to last, so two neck and neck don't set it off every moment.
    if (first !== this.leader && now - this.since > 500 && now - this.spoke > 1800 && first.now > 0.0005) {
      this.say(this.leader ? `${first.label} takes the lead!` : `${first.label} is out in front`);
      this.leader = first;
      this.spoke = now;
    }
  }
  finish() {
    const [a, b, c] = this.order, back = this.order.at(-1);
    this.say(this.order.length < 2 ? `${a.label} finishes ${signed(a.now)}.`
      : `${a.label} wins with ${signed(a.now)}${c ? `, then ${listed([b.label, c.label])}` : ""}. ${back.label} is last with ${signed(back.now)}.`);
  }

  draw(still) {
    const i = Math.floor(this.head), part = this.head - i, last = this.times.length - 1;
    for (const r of this.racers) r.now = r.run[i] + (r.run[Math.min(last, i + 1)] - r.run[i]) * part;
    this.order = [...this.racers].sort((a, b) => b.now - a.now);
    this.order.forEach((r, n) => {
      const room = r.cart.parentNode.clientWidth - 34;
      r.cart.style.transform = `translateX(${(this.place(r.now) * room).toFixed(1)}px)`;
      r.lane.style.setProperty("--at", this.place(r.now));
      const text = signed(r.now);
      if (r.figure.textContent !== text) r.figure.textContent = text;
      r.lane.className = `lane ${tone(r.now)}${n === 0 && r.now > 0.0005 ? " first" : ""}`;
      if (r.rank.textContent !== String(n + 1)) r.rank.textContent = n + 1;
    });
    const clock = when(this.times[i], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    $("race-time").textContent = clock;
    if (still || document.activeElement !== $("race-scrub")) $("race-scrub").value = i;
    $("race-scrub").setAttribute("aria-valuetext", clock);
  }
}

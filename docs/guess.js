// Call the finish: five real ten-minute stretches from the stocks you own. You see the
// first five minutes and guess how far the price has moved by the end of the ten.
import { $, el, when } from "./format.js";

const ROUNDS = 5, HALF = 5, MINUTE = 60000;
const FULL = 1000;
const BEST = "bhsl-best-finish-2"; // 2: scores from before targets varied don't compare
export const readFinish = () => { try { return Number(localStorage.getItem(BEST)) || 0; } catch { return 0; } };
const keep = n => { try { localStorage.setItem(BEST, n); } catch { /* storage is off */ } };

const round2 = n => Math.round(n * 100) / 100 || 0;
const signed = n => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(2)}%`;
const points = n => n.toLocaleString("en-GB");
const way = n => (n > 0 ? "up" : n < 0 ? "down" : "");
const NS = "http://www.w3.org/2000/svg";
const svg = (tag, attributes, text) => {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attributes)) node.setAttribute(k, v);
  if (text != null) node.textContent = text;
  return node;
};

/**
 * How close counts as correct, in percentage points. A price that swung a lot in the first
 * half is harder to call, so it gets a wider target. Checked against real prices: with these
 * numbers, calm and wild stretches are equally hard.
 */
export const target = seen => round2(0.02 + 0.25 * (Math.max(...seen) - Math.min(...seen)));

/** Points for one guess: they halve for each target's width it's out by. The first correct guess in a row is ×1, then ×1.5, ×2 and so on. */
export const score = (miss, target, streak) => Math.round(FULL * 0.5 ** (miss / target) * (1 + 0.5 * Math.max(0, streak - 1)));

/** A random stock, then a random day, then a random ten minutes of it with a price for every minute. */
function pick(stocks, used) {
  for (let tries = 0; tries < 400; tries++) {
    const stock = stocks[Math.floor(Math.random() * stocks.length)], { t, c } = stock.minute;
    const days = [...new Set(t.map(m => Math.floor(m / 86400000)))], day = days[Math.floor(Math.random() * days.length)];
    const from = t.findIndex(m => Math.floor(m / 86400000) === day), to = t.findLastIndex(m => Math.floor(m / 86400000) === day);
    const at = from + Math.floor(Math.random() * (to - from + 1));
    if (at + 2 * HALF > to || t[at + 2 * HALF] - t[at] !== 2 * HALF * MINUTE) continue;
    const moves = c.slice(at, at + 2 * HALF + 1).map(p => (p / c[at] - 1) * 100);
    // Skip a stretch where nothing traded, and one you've just had.
    if (new Set(moves.slice(0, HALF + 1)).size < 3 || used.some(u => u.symbol === stock.symbol && Math.abs(u.start - t[at]) < 2 * HALF * MINUTE)) continue;
    return { symbol: stock.symbol, label: stock.label, name: stock.name, start: t[at], moves, half: round2(moves[HALF]), end: round2(moves[2 * HALF]), target: target(moves.slice(0, HALF + 1)) };
  }
  return null;
}

export class Finish {
  /** `stocks` is asked for afresh each round, so new prices are included. */
  constructor(stocks) {
    this.stocks = stocks;
    $("finish-form").onsubmit = e => { e.preventDefault(); this.guess(); };
    $("finish-next").onclick = () => this.next();
    $("finish-number").oninput = () => {
      const box = $("finish-number");
      // Typing a sign flips the switch, as many phone number pads don't have a minus.
      if (/[-−]/.test(box.value)) this.side(-1);
      else if (box.value.includes("+")) this.side(1);
      box.value = box.value.replace(",", ".").replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1");
      $("finish-problem").textContent = "";
      this.draw();
    };
    $("finish-up").onclick = () => { this.side(1); this.draw(); };
    $("finish-down").onclick = () => { this.side(-1); this.draw(); };
    new ResizeObserver(() => this.draw()).observe($("finish-chart"));
    this.restart();
  }

  restart() {
    Object.assign(this, { rounds: [], streak: 0, total: 0 });
    this.past();
    this.next();
  }

  next() {
    if (this.rounds.length === ROUNDS) return this.restart();
    this.now = pick(this.stocks().filter(s => s.minute.t.length > 2 * HALF), this.rounds);
    this.shown = HALF;
    this.called = null;
    $("finish-result").hidden = true;
    $("finish-form").hidden = !this.now;
    $("finish-number").value = "";
    $("finish-problem").textContent = "";
    if (!this.now) { $("finish-stock").textContent = "There aren't enough minute-by-minute prices to play yet."; return this.status(); }
    const { label, name, start, half } = this.now;
    $("finish-stock").replaceChildren(el("b", "", label), ` ${name}`);
    $("finish-when").textContent = `${when(start, { weekday: "long", day: "numeric", month: "long" })}, ${when(start, { hour: "2-digit", minute: "2-digit" })} to ${when(start + 2 * HALF * MINUTE, { hour: "2-digit", minute: "2-digit" })}`;
    $("finish-half").replaceChildren("After 5 minutes: ", el("b", way(half), signed(half)));
    $("finish-target").textContent = `Get within ${this.now.target.toFixed(2)}% to be correct`;
    this.side(half < 0 ? -1 : 1);
    this.status();
    this.draw();
    // On a phone this would open the keyboard over the chart.
    if (matchMedia("(pointer: fine)").matches && $("finish-form").offsetWidth) $("finish-number").focus({ preventScroll: true });
  }

  side(sign) {
    this.sign = sign;
    $("finish-up").setAttribute("aria-pressed", sign > 0);
    $("finish-down").setAttribute("aria-pressed", sign < 0);
  }
  get typed() {
    const text = $("finish-number").value, n = Number(text);
    return text === "" || text === "." || !Number.isFinite(n) ? null : round2(this.sign * n);
  }

  guess() {
    if (this.called !== null || !this.now) return;
    const call = this.typed;
    if (call === null || Math.abs(call) > 50) {
      $("finish-problem").textContent = call === null ? "Type a number first, like 0.25." : "That's a lot for ten minutes. Try something under 50.";
      $("finish-number").focus();
      return;
    }
    this.called = call;
    $("finish-form").hidden = true;
    const miss = round2(Math.abs(call - this.now.end)), { target } = this.now, correct = miss <= target;
    this.streak = correct ? this.streak + 1 : 0;
    const base = score(miss, target, 0), won = score(miss, target, this.streak);
    this.rounds.push({ ...this.now, call, miss, correct, won });
    const began = performance.now(), quick = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const play = now => {
      this.shown = quick ? 2 * HALF : Math.min(2 * HALF, HALF + Math.max(0, now - began) / 1800 * HALF);
      this.draw();
      if (this.shown < 2 * HALF) requestAnimationFrame(play); else this.reveal(miss, correct, base, won);
    };
    requestAnimationFrame(play);
  }

  reveal(miss, correct, base, won) {
    this.total += won;
    const { end, target } = this.now, over = this.rounds.length === ROUNDS, times = 1 + 0.5 * Math.max(0, this.streak - 1), best = readFinish(), record = over && this.total > best;
    if (record) keep(this.total);
    const title = miss === 0 ? "Spot on!" : correct ? "Correct!" : miss <= 2 * target ? "Not far off" : miss <= 5 * target ? "A bit out" : "Way out";
    const parts = [el("h3", correct ? "up" : "", title), el("p", "", `It finished at ${signed(end)}. You said ${signed(this.called)}, so you were ${miss.toFixed(2)} out. The target was ${target.toFixed(2)}.`),
      el("p", "finish-won", `+${points(won)} points${times > 1 ? ` (${points(base)} × ${times})` : ""}`)];
    if (over) parts.push(el("h3", "", `Final score: ${points(this.total)}${record && best ? ". New best!" : ""}`));
    $("finish-text").replaceChildren(...parts);
    $("finish-next").textContent = over ? "Play again" : "Next one";
    $("finish-result").hidden = false;
    this.past();
    this.status();
    if ($("finish-next").offsetWidth) {
      $("finish-next").focus({ preventScroll: true });
      $("finish-result").scrollIntoView({ block: "nearest" });
    }
  }

  /** This game's guesses so far, under the button. */
  past() {
    $("finish-past").hidden = !this.rounds.length;
    $("finish-rounds").replaceChildren(...this.rounds.map(r => {
      const item = el("li");
      item.append(el("b", "", r.label), el("span", "", `You said ${signed(r.call)}`), el("span", "", `It was ${signed(r.end)}`), el("b", r.correct ? "up" : "", points(r.won)));
      return item;
    }));
  }

  status() {
    const done = this.rounds.length, playing = this.called === null && this.now;
    $("finish-round").textContent = `${Math.min(ROUNDS, done + (playing ? 1 : 0))} of ${ROUNDS}`;
    $("finish-score").textContent = points(this.total);
    $("finish-streak").textContent = done === ROUNDS ? "–" : `×${1 + 0.5 * this.streak}`; // what a correct guess earns next
    $("finish-best").textContent = readFinish() ? points(readFinish()) : "–";
  }

  draw() {
    const node = $("finish-chart"), width = node.clientWidth, height = node.clientHeight;
    if (!width || !this.now) return;
    const { moves } = this.now, call = this.called ?? this.typed, small = width < 520;
    // Before the answer, the scale only comes from what you can see, so it gives nothing away.
    const seen = moves.slice(0, Math.floor(this.shown) + 1), next = Math.ceil(this.shown), part = this.shown - Math.floor(this.shown);
    const tip = part ? seen.at(-1) + (moves[next] - seen.at(-1)) * part : seen.at(-1);
    const reach = Math.max(0.1, ...seen.map(m => Math.abs(m) * 1.5), Math.abs(tip) * 1.25, call === null ? 0 : Math.min(3, Math.abs(call) + this.now.target) * 1.1);
    const left = small ? 46 : 60, right = width - (small ? 12 : 20), top = 16, bottom = height - 30;
    const X = m => left + (right - left) * m / (2 * HALF), Y = v => (top + bottom) / 2 - Math.max(-1.05, Math.min(1.05, v / reach)) * (bottom - top) / 2;
    node.setAttribute("viewBox", `0 0 ${width} ${height}`);
    node.replaceChildren(svg("rect", { class: "finish-hidden", x: X(HALF), y: top - 8, width: right - X(HALF), height: bottom - top + 16, rx: 8 }));
    const step = [0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 25].find(s => reach / s <= 3.2) ?? 50;
    for (let v = -Math.floor(reach / step) * step; v <= reach + 1e-9; v += step) {
      const y = Y(v), zero = Math.abs(v) < 1e-9;
      node.append(svg("line", { class: zero ? "finish-zero" : "finish-line", x1: left, x2: right, y1: y, y2: y }), svg("text", { x: left - 8, y: y + 4, "text-anchor": "end" }, `${zero ? "0" : (v > 0 ? "+" : "−") + Number(Math.abs(v).toFixed(2))}%`));
    }
    for (const m of [0, HALF, 2 * HALF]) node.append(svg("text", { x: X(m), y: height - 8, "text-anchor": m === 0 ? "start" : m === HALF ? "middle" : "end" }, when(this.now.start + m * MINUTE, { hour: "2-digit", minute: "2-digit" })));
    if (this.called === null && call === null) node.append(svg("text", { class: "finish-ask", x: X(HALF * 1.5), y: Y(0) + 18, "text-anchor": "middle" }, "?"));
    // Everything in the band would count as correct.
    if (call !== null) node.append(svg("rect", { class: "finish-band", x: X(HALF), width: right - X(HALF), y: Y(call + this.now.target), height: Math.max(0, Y(call - this.now.target) - Y(call + this.now.target)) }),
      svg("line", { class: "finish-call", x1: X(HALF), x2: right, y1: Y(call), y2: Y(call) }));
    const name = call !== null && svg("text", { class: "finish-call-name", x: X(HALF) + 10, y: Y(call) + (Y(call) < top + 26 ? 18 : -8) }, `Your guess ${signed(call)}`);
    const path = list => `M${list.map(([m, v]) => `${X(m).toFixed(1)} ${Y(v).toFixed(1)}`).join("L")}`, all = seen.map((v, m) => [m, v]);
    if (part) all.push([this.shown, tip]);
    node.append(svg("path", { class: "finish-track", d: path(all.slice(0, HALF + 1)) }));
    if (all.length > HALF + 1) node.append(svg("path", { class: `finish-track ${way(round2(tip) - this.now.half) || "level"}`, d: path(all.slice(HALF)) }));
    node.append(svg("circle", { class: "finish-dot", cx: X(this.shown), cy: Y(tip), r: 6 }));
    if (name) node.append(name); // on top, so the track can't cover it
  }
}

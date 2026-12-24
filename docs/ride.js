// Draws the rollercoaster: the track is the data, and the cart is the cursor.
const NS = "http://www.w3.org/2000/svg";
const svg = (tag, attributes = {}, text) => {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attributes)) node.setAttribute(k, v);
  if (text != null) node.textContent = text;
  return node;
};
const line = points => points.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join("");

/** Height of the track at x, between the two nearest points. */
function heightAt(points, x) {
  let low = 0, high = points.length - 1;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (points[mid][0] <= x) low = mid; else high = mid;
  }
  const [a, b] = [points[low], points[high]];
  return b[0] === a[0] ? b[1] : a[1] + (b[1] - a[1]) * Math.min(1, Math.max(0, (x - a[0]) / (b[0] - a[0])));
}

function structure(points, ground) {
  const [left, right] = [points[0][0], points.at(-1)[0]];
  const bays = Math.max(1, Math.round((right - left) / 30)), bay = (right - left) / bays, cell = 34;
  let d = "";
  const top = x => heightAt(points, x) + 7;
  for (let i = 0; i <= bays; i++) {
    const x = left + i * bay;
    d += `M${x.toFixed(1)} ${top(x).toFixed(1)}V${ground}`;
    if (i === bays) continue;
    const x2 = x + bay, limit = Math.max(top(x), top(x2));
    for (let y = ground, flip = i % 2; y - cell > limit; y -= cell, flip ^= 1)
      d += flip ? `M${x.toFixed(1)} ${y}L${x2.toFixed(1)} ${y - cell}` : `M${x2.toFixed(1)} ${y}L${x.toFixed(1)} ${y - cell}`;
  }
  const group = svg("g");
  group.append(svg("path", { class: "timber", d }),
    svg("path", { class: "rail", d: line(points), transform: "translate(0 7)" }),
    svg("path", { class: "track", d: line(points) }),
    svg("path", { class: "bulbs", d: line(points) }));
  return group;
}

function makeCart() {
  // The outer group follows the track, and the inner one hops.
  const cart = svg("g", { class: "cart" }), g = svg("g", { class: "hop" });
  cart.append(g);
  g.append(svg("rect", { x: -13, y: -17, width: 26, height: 12, rx: 3 }),
    svg("circle", { cx: -7, cy: -4, r: 3.5 }), svg("circle", { cx: 7, cy: -4, r: 3.5 }));
  return cart;
}
function placeCart(cart, points, x) {
  const a = Math.max(points[0][0], x - 12), b = Math.min(points.at(-1)[0], x + 12);
  const tilt = Math.atan2(heightAt(points, b) - heightAt(points, a), b - a) * 180 / Math.PI;
  cart.setAttribute("transform", `translate(${x.toFixed(1)} ${heightAt(points, x).toFixed(1)}) rotate(${Math.max(-50, Math.min(50, tilt)).toFixed(1)})`);
}

function niceTicks(min, max, count) {
  const raw = (max - min) / count, power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(n => n * power).find(n => n >= raw);
  const ticks = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step / 1e6; v += step) ticks.push(Math.abs(v) < step / 1e6 ? 0 : v);
  return ticks;
}

/**
 * Keeps one price every `step` minutes, on the clock (10:00, 10:05 and so on),
 * plus the last price of each day. Trades move to the next price that's kept.
 */
export function thin(points, step) {
  if (step <= 1) return points;
  const kept = [], bucket = p => Math.floor(p.t / (step * 60000));
  let waiting = [];
  points.forEach((p, i) => {
    const next = points[i + 1];
    if (p.trades) waiting.push(...p.trades);
    const first = !i || bucket(points[i - 1]) !== bucket(p), closing = !next || next.t - p.t >= 30 * 60000;
    if (!first && !closing) return;
    kept.push(waiting.length ? { ...p, trades: waiting } : p);
    waiting = [];
  });
  return kept;
}

/**
 * Gives each point a smoothed height, `s`, averaged over `reach` points either
 * side. The real value stays in `y`. Averages never cross a night or a trade,
 * and shrink near the ends, so the track still starts and finishes on real prices.
 */
export function smooth(points, reach) {
  let start = 0;
  for (let i = 1; i <= points.length; i++) {
    if (i < points.length && points[i].t - points[i - 1].t < 30 * 60000 && !points[i].trades) continue;
    const sums = [0];
    for (let k = start; k < i; k++) sums.push(sums.at(-1) + points[k].y);
    for (let k = start; k < i; k++) {
      const r = Math.min(reach, k - start, i - 1 - k), at = k - start;
      points[k].s = (sums[at + r + 1] - sums[at - r]) / (2 * r + 1);
    }
    start = i;
  }
}

export class Ride {
  constructor(node, tip) {
    Object.assign(this, { node, tip, index: null });
    node.addEventListener("pointermove", e => this.hover(e));
    node.addEventListener("pointerdown", e => this.hover(e));
    node.addEventListener("click", () => this.hop());
    node.addEventListener("pointerleave", () => this.rest());
    node.addEventListener("blur", () => this.rest());
    node.addEventListener("keydown", e => {
      if (e.key === " ") {
        e.preventDefault();
        if (!e.repeat) this.hop();
        return;
      }
      const last = this.points.length - 1, step = e.shiftKey ? 10 : 1;
      const target = { ArrowLeft: (this.index ?? last) - step, ArrowRight: (this.index ?? last) + step, Home: 0, End: last }[e.key];
      if (target === undefined) return;
      e.preventDefault();
      this.point(Math.max(0, Math.min(last, target)));
    });
    new ResizeObserver(() => this.series && this.draw()).observe(node);
  }

  show(series, format) {
    cancelAnimationFrame(this.frame);
    Object.assign(this, { series, format });
    this.draw();
  }

  draw() {
    const { node, series, format } = this;
    const { width, height } = node.getBoundingClientRect();
    if (!width) return;
    const small = width < 600;
    const box = { left: small ? 66 : 70, right: width - 18, top: 58, bottom: height - 34 };
    const high = p => p.s ?? p.y;
    const ys = series.points.map(high).concat(series.opening ?? [], series.rival ? series.points.map(p => p.m) : []);
    let min = Math.min(...ys), max = Math.max(...ys);
    const room = (max - min || Math.abs(max) * 0.02 || 1);
    min -= room * 0.28; // leaves some structure under the lowest dip
    const X = i => box.left + (box.right - box.left) * (series.points.length > 1 ? i / (series.points.length - 1) : 1);
    const Y = v => box.bottom - (v - min) / (max - min) * (box.bottom - box.top);
    this.points = series.points.map((p, i) => [X(i), Y(high(p))]);

    node.setAttribute("viewBox", `0 0 ${width} ${height}`);
    node.replaceChildren();
    for (const v of niceTicks(min, max, small ? 4 : 5)) {
      const y = Y(v);
      if (y > box.bottom - 10) continue;
      node.append(svg("line", { class: "grid", x1: box.left, x2: box.right, y1: y, y2: y }),
        svg("text", { class: "axis", x: box.left - 10, y: y + 4, "text-anchor": "end" }, format.tick(v)));
    }
    node.append(structure(this.points, box.bottom));
    if (series.opening !== null) {
      const y = Y(series.opening);
      node.append(svg("line", { class: "zero", x1: box.left, x2: box.right, y1: y, y2: y }),
        svg("text", { class: "axis halo", ...this.clearSpot(y, box) }, "Previous close"));
    }
    if (series.rival) node.append(svg("path", { class: "rival", d: line(series.points.map((p, i) => [X(i), Y(p.m)])) }));
    node.append(svg("line", { class: "ground", x1: 0, x2: width, y1: box.bottom, y2: box.bottom }));
    this.timeLabels(X, box, small);

    series.points.forEach((p, i) => {
      if (!p.trades) return;
      const [x, y] = this.points[i];
      const g = svg("g", { class: p.trades.every(t => t.quantity < 0) ? "flag sold" : "flag" });
      const way = x > box.right - 20 ? -1 : 1;
      g.append(svg("line", { x1: x, x2: x, y1: y, y2: y - 30 }), svg("path", { d: `M${x} ${y - 30}l${13 * way} 5l${-13 * way} 5z` }));
      node.append(g);
    });
    this.cart = makeCart();
    node.append(this.cart);
    this.rest();
  }

  /** Somewhere along a level line where a label won't sit on the track. */
  clearSpot(y, box) {
    const width = 96;
    let best = { room: -1 };
    for (const baseline of [y - 8, y + 18]) {
      for (let x = box.right - width - 24; x >= box.left; x -= 24) {
        let room = Infinity;
        for (let i = 0; i <= width; i += 6) room = Math.min(room, Math.abs(heightAt(this.points, x + i) - (baseline - 5)));
        if (room > 26) return { x, y: baseline };
        if (room > best.room) best = { x, y: baseline, room };
      }
    }
    return { x: best.x ?? box.left, y: best.y ?? y - 8 };
  }

  timeLabels(X, box, small) {
    const { points, range } = this.series, marks = [];
    const kind = { "1D": "hour", "1W": "day", "1M": "date", "3M": "date", "1Y": "month" }[range];
    if (range === "1D") {
      points.forEach((p, i) => { const d = new Date(p.t); if (d.getUTCMinutes() === 0 && d.getUTCHours() % 2 === 0) marks.push(i); });
    } else if (range === "1W" || range === "1Y") {
      const unit = t => this.format.time(t, kind);
      points.forEach((p, i) => { if ((range === "1W" && !i) || (i && unit(p.t) !== unit(points[i - 1].t))) marks.push(i); });
    } else {
      const count = small ? 3 : 6;
      for (let i = 0; i < count; i++) marks.push(Math.round(i * (points.length - 1) / count));
    }
    let lastX = -Infinity;
    for (const i of marks) {
      const x = X(i), start = range === "1W";
      if (x - lastX < (small ? 52 : 60) || (!start && x > box.right - 14)) continue;
      lastX = x;
      this.node.append(svg("text", { class: "axis", x, y: box.bottom + 22, "text-anchor": start || x < 40 ? "start" : "middle" }, this.format.time(points[i].t, kind)));
    }
  }

  hover(event) {
    cancelAnimationFrame(this.frame);
    const x = event.clientX - this.node.getBoundingClientRect().left;
    const [first, last] = [this.points[0][0], this.points.at(-1)[0]];
    const share = last > first ? (x - first) / (last - first) : 1;
    let index = Math.round(Math.max(0, Math.min(1, share)) * (this.points.length - 1));
    // Flags are easy to miss by a few pixels, so snap to them.
    const flag = this.series.points.findIndex((p, i) => p.trades && Math.abs(this.points[i][0] - x) < 6);
    if (flag >= 0) index = flag;
    this.point(index);
  }

  point(index) {
    cancelAnimationFrame(this.frame);
    this.index = index;
    const [x, y] = this.points[index];
    placeCart(this.cart, this.points, x);
    const [value, time, trades] = this.tip.children;
    const text = this.format.tip(this.series.points[index]);
    value.textContent = text.value;
    time.textContent = text.time;
    trades.replaceChildren(...text.trades);
    trades.hidden = !text.trades.length;
    this.tip.hidden = false;
    const w = this.tip.offsetWidth, h = this.tip.offsetHeight, max = this.node.clientWidth - w;
    let left = x + 22;
    if (left > max) left = x - w - 22;
    // Above the cart if it fits, beside it if there's space, and otherwise below.
    let top = y - h - 22;
    if (top < 0) top = left >= 0 && left <= max ? 0 : y + 16;
    this.tip.style.transform = `translate(${Math.max(0, Math.min(max, left))}px, ${top}px)`;
  }

  rest() {
    this.index = null;
    this.tip.hidden = true;
    if (this.points) placeCart(this.cart, this.points, this.points.at(-1)[0]);
  }

  /** A little jump. Do it again in mid-air for a somersault. */
  hop() {
    if (!this.cart || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const body = this.cart.firstChild, flying = this.jump?.playState === "running" && this.jump.effect.target === body;
    if (flying && this.flipped) return;
    const from = flying ? getComputedStyle(body).transform : "none";
    this.jump?.cancel();
    this.flipped = flying;
    body.style.transformOrigin = "0px -11px";
    this.jump = body.animate(flying ? [
      { transform: from, easing: "ease-out" },
      { transform: "translateY(-46px) rotate(180deg)", offset: 0.45, easing: "ease-in" },
      { transform: "translateY(0) rotate(360deg)", offset: 0.88 },
      { transform: "translateY(2px) scale(1.12, .82) rotate(360deg)", offset: 0.93 },
      { transform: "translateY(0) rotate(360deg)" },
    ] : [
      { transform: "none" },
      { transform: "translateY(2px) scale(1.1, .82)", offset: 0.12, easing: "ease-out" },
      { transform: "translateY(-32px)", offset: 0.48, easing: "ease-in" },
      { transform: "none", offset: 0.84 },
      { transform: "translateY(2px) scale(1.12, .82)", offset: 0.91 },
      { transform: "none" },
    ], { duration: flying ? 700 : 480 });
  }

  /** One trip along the track, right after unlocking. */
  roll() {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || !this.points) return;
    const began = performance.now();
    const step = now => {
      const p = Math.max(0, Math.min(1, (now - began) / 1600)), eased = p < .5 ? 2 * p * p : 1 - (2 - 2 * p) ** 2 / 2;
      const [a, b] = [this.points[0][0], this.points.at(-1)[0]];
      placeCart(this.cart, this.points, a + (b - a) * eased);
      if (p < 1) this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }
}

/** The made-up track on the password page. It isn't based on any data. */
export function drawGate(node) {
  const { width, height } = node.getBoundingClientRect();
  if (!width) return;
  const points = [];
  for (let x = -20; x <= width + 20; x += 4) {
    const u = x / Math.max(width, 700);
    points.push([x, height * (0.48 - 0.24 * Math.sin(u * 9 + 0.6) - 0.12 * Math.sin(u * 17))]);
  }
  node.setAttribute("viewBox", `0 0 ${width} ${height}`);
  const cart = makeCart();
  node.replaceChildren(structure(points, height), cart);
  placeCart(cart, points, width * 0.3);
}

export function sparkline(values, previous) {
  const w = 130, h = 36, pad = 3;
  const way = values.at(-1) > previous ? " rising" : values.at(-1) < previous ? " sinking" : "";
  const node = svg("svg", { class: "spark" + way, viewBox: `0 0 ${w} ${h}`, "aria-hidden": "true" });
  const min = Math.min(previous, ...values), span = Math.max(previous, ...values) - min || 1;
  const Y = v => h - pad - (v - min) / span * (h - 2 * pad), step = Math.max(1, Math.floor(values.length / 65));
  const thin = values.filter((_, i) => i % step === 0 || i === values.length - 1);
  node.append(svg("line", { x1: 0, x2: w, y1: Y(previous), y2: Y(previous) }),
    svg("path", { d: line(thin.map((v, i) => [i / Math.max(1, thin.length - 1) * w, Y(v)])) }));
  return node;
}

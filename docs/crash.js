// Market crash: a brick breaker. The bricks are your stocks, and the more you own, the more hits they take.
import { $, el, count } from "./format.js";
import { layout } from "./map.js";
import { numbers, button, points, BESTS } from "./arcade.js";

const LIVES = 3, BALL = 8, GAP = 3;
const between = (n, low, high) => Math.max(low, Math.min(high, n));

export class Crash {
  constructor(folio) {
    this.folio = folio;
    this.host = $("crash");
    this.hud = numbers("Score", "Lives", "Level", "Your best");
    this.stage = el("div", "crash-stage");
    this.canvas = el("canvas");
    this.canvas.setAttribute("role", "img");
    this.canvas.setAttribute("aria-label", "A brick breaker made of your stocks");
    this.end = el("div", "journey-end");
    this.end.setAttribute("role", "status");
    this.go = button("Start", "play", () => this.start());
    this.foot = el("div", "arcade-foot row");
    this.foot.append(el("p", "note", "Slide your finger or mouse to move, and tap to launch. Arrow keys and space work too."));
    this.go.classList.add("crash-go");
    this.stage.append(this.canvas, this.end, this.go);
    this.host.append(this.hud.node, this.stage, this.foot);
    this.pen = this.canvas.getContext("2d");
    this.keys = new Set();
    this.canvas.onpointermove = e => this.steer(e);
    this.canvas.onpointerdown = e => { this.steer(e); this.launch(); };
    document.addEventListener("keydown", e => {
      if (!this.host.offsetWidth || !this.playing || !["ArrowLeft", "ArrowRight", "Space"].includes(e.code)) return;
      e.preventDefault();
      if (e.code === "Space") { if (!e.repeat) this.launch(); } else this.keys.add(e.code);
    });
    document.addEventListener("keyup", e => this.keys.delete(e.code));
    new ResizeObserver(() => this.draw()).observe(this.canvas);
    this.reset();
  }
  show() { this.draw(); }
  /** Leaving the page, or the browser, holds the game where it is. */
  hide() { if (this.playing) { this.paused = true; cancelAnimationFrame(this.loop); this.keys.clear(); this.draw(); } }

  reset() {
    cancelAnimationFrame(this.loop);
    const small = (this.host.clientWidth || innerWidth) < 600;
    [this.W, this.H] = small ? [400, 500] : [900, 520];
    this.stage.style.aspectRatio = `${this.W} / ${this.H}`;
    this.stage.style.maxWidth = `calc((100svh - 11.5rem) * ${this.W / this.H})`; // always fits the screen
    Object.assign(this, { small, playing: false, paused: false, score: 0, lives: LIVES, level: 1, bits: [], drops: [], wide: 0 });
    this.end.hidden = true;
    this.paddle = this.W / 2;
    this.build();
    this.ready();
    this.status();
    this.draw();
  }
  start() {
    if (this.playing) { if (this.paused) this.resume(); return; }
    this.reset();
    this.playing = true;
    this.resume();
    this.stage.scrollIntoView({ block: "nearest" });
  }
  resume() {
    this.paused = false;
    this.stage.classList.add("playing");
    this.go.hidden = true;
    this.before = performance.now();
    cancelAnimationFrame(this.loop);
    this.loop = requestAnimationFrame(now => this.tick(now));
  }
  status() {
    this.hud.set("Score", points(this.score));
    this.hud.set("Lives", "●".repeat(Math.max(0, this.lives)) || "0");
    this.hud.set("Level", this.level);
    this.hud.set("Your best", BESTS.crash.get() ? points(BESTS.crash.get()) : "–");
  }

  /** The wall. True sizes would leave most stocks as slivers, so the differences are squeezed. */
  build() {
    const list = this.folio().holdings(), total = list.reduce((n, h) => n + h.value, 0);
    const top = 14, height = this.small ? 190 : 210;
    this.bricks = layout(list.map(h => ({ h, value: h.value ** 0.32 })), this.W - 2 * GAP, height).map(({ item: { h }, x, y, w, h: tall }) => {
      const hits = Math.max(1, Math.round(12 * Math.sqrt(h.value / total))) + this.level - 1;
      return { label: h.label, up: h.dayChange >= 0, x: x + 2 * GAP, y: y + top, w: w - 2 * GAP, h: tall - 2 * GAP, hits, full: hits };
    });
  }
  get reach() { return this.W * (this.small ? 0.22 : 0.15) * (this.wide > 0 ? 1.6 : 1); }
  get floor() { return this.H - 36; }
  get pace() { return (this.small ? 270 : 400) * (1 + 0.1 * (this.level - 1)) * this.quick; }
  /** Puts a fresh ball on the cart. */
  ready() { this.quick = 1; this.wide = 0; this.drops = []; this.balls = [{ x: this.paddle, y: this.floor - BALL, vx: 0, vy: 0, held: true }]; }
  launch() {
    if (!this.playing) return;
    if (this.paused) return this.resume();
    for (const b of this.balls) if (b.held) { b.held = false; this.aim(b, (Math.random() - 0.5) * 0.7); }
  }
  aim(b, angle) { b.vx = Math.sin(angle); b.vy = -Math.cos(angle); }
  steer(e) {
    const box = this.canvas.getBoundingClientRect();
    this.paddle = between((e.clientX - box.left) / box.width * this.W, this.reach / 2, this.W - this.reach / 2);
    if (!this.playing || this.paused) this.draw();
  }

  tick(now) {
    const time = Math.max(0, Math.min(0.04, (now - this.before) / 1000));
    this.before = now;
    const push = (this.keys.has("ArrowRight") ? 1 : 0) - (this.keys.has("ArrowLeft") ? 1 : 0);
    this.paddle = between(this.paddle + push * this.W * 0.95 * time, this.reach / 2, this.W - this.reach / 2);
    this.wide = Math.max(0, this.wide - time);
    // Small steps, so a fast ball can't jump through a brick.
    const steps = Math.max(1, Math.ceil(this.pace * time / 4));
    for (let i = 0; i < steps; i++) for (const b of this.balls) this.move(b, this.pace * time / steps);
    this.balls = this.balls.filter(b => b.y < this.H + BALL * 2);
    for (const d of this.drops) {
      d.y += 130 * time;
      if (d.y > this.floor - 8 && d.y < this.floor + 18 && Math.abs(d.x - this.paddle) < this.reach / 2 + 12) { d.y = this.H + 99; this.treat(d.kind); }
    }
    this.drops = this.drops.filter(d => d.y < this.H + 20);
    for (const p of this.bits) { p.x += p.vx * time; p.y += p.vy * time; p.vy += 500 * time; p.life -= time; }
    this.bits = this.bits.filter(p => p.life > 0);
    if (!this.bricks.length) { this.level++; this.score += 250; this.build(); this.ready(); this.status(); }
    else if (!this.balls.length) {
      this.lives--;
      this.status();
      if (!this.lives) return this.finish();
      this.ready();
    }
    this.draw();
    this.loop = requestAnimationFrame(next => this.tick(next));
  }

  move(b, far) {
    if (b.held) { b.x = this.paddle; b.y = this.floor - BALL; return; }
    b.x += b.vx * far;
    b.y += b.vy * far;
    if (b.x < BALL) { b.x = BALL; b.vx = Math.abs(b.vx); }
    if (b.x > this.W - BALL) { b.x = this.W - BALL; b.vx = -Math.abs(b.vx); }
    if (b.y < BALL) { b.y = BALL; b.vy = Math.abs(b.vy); }
    // Where it lands on the cart decides where it goes.
    if (b.vy > 0 && b.y > this.floor - BALL && b.y < this.floor + 12 && Math.abs(b.x - this.paddle) < this.reach / 2 + BALL) {
      this.aim(b, between((b.x - this.paddle) / (this.reach / 2), -1, 1) * 1.05);
      b.y = this.floor - BALL;
      this.quick = Math.min(1.5, this.quick + 0.012);
      return;
    }
    for (const k of this.bricks) {
      const dx = b.x - between(b.x, k.x, k.x + k.w), dy = b.y - between(b.y, k.y, k.y + k.h);
      if (dx * dx + dy * dy > BALL * BALL) continue;
      if (Math.abs(dx) > Math.abs(dy)) b.vx = Math.abs(b.vx) * (dx > 0 ? 1 : -1); else b.vy = Math.abs(b.vy) * (dy > 0 || (dy === 0 && b.vy < 0) ? 1 : -1);
      // Never let it get stuck going side to side.
      if (Math.abs(b.vy) < 0.2) { b.vy = 0.25 * (Math.sign(b.vy) || 1); const n = Math.hypot(b.vx, b.vy); b.vx /= n; b.vy /= n; }
      this.hit(k);
      break;
    }
  }
  hit(k) {
    k.hits--;
    this.score += 10 * this.level;
    if (k.hits <= 0) {
      this.score += 40 * this.level;
      this.bricks.splice(this.bricks.indexOf(k), 1);
      if (Math.random() < 0.3) this.drops.push({ x: k.x + k.w / 2, y: k.y + k.h / 2, kind: Math.random() < 0.5 ? "wide" : "more" });
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
        for (let i = 0; i < 14; i++) this.bits.push({ x: k.x + Math.random() * k.w, y: k.y + Math.random() * k.h, vx: (Math.random() - 0.5) * 220, vy: -Math.random() * 160, life: 0.8, up: k.up });
    }
    this.status();
  }
  treat(kind) {
    if (kind === "wide") { this.wide = 12; return; }
    const b = this.balls.find(x => !x.held);
    if (b && this.balls.length < 6) for (const turn of [-0.5, 0.5]) { const extra = { ...b }; this.aim(extra, turn); this.balls.push(extra); }
  }

  finish() {
    this.playing = false;
    const record = BESTS.crash.try(this.score);
    this.status();
    this.end.replaceChildren(el("h3", "", record ? "New best!" : "The market survives"), el("p", "", `You scored ${points(this.score)} and reached level ${this.level}, with ${count(this.bricks.length, "stock")} still standing.`));
    this.end.hidden = false;
    this.stage.classList.remove("playing");
    this.go.textContent = "Play again";
    this.go.hidden = false;
    this.draw();
  }

  draw() {
    const { pen, canvas, W, H } = this, width = canvas.clientWidth;
    if (!width) return;
    const sharp = Math.min(2, devicePixelRatio || 1), size = Math.round(width * sharp), tall = Math.round(width * H / W * sharp);
    if (canvas.width !== size || canvas.height !== tall) { canvas.width = size; canvas.height = tall; }
    pen.setTransform(size / W, 0, 0, size / W, 0, 0);
    pen.clearRect(0, 0, W, H);
    pen.textAlign = "center";
    pen.textBaseline = "middle";
    const box = (x, y, w, h, r) => { pen.beginPath(); pen.roundRect(x, y, w, h, r); };
    for (const k of this.bricks) {
      // Fades as it takes damage.
      const left = k.hits / k.full;
      pen.globalAlpha = 0.4 + 0.6 * left;
      pen.fillStyle = k.up ? "#1b8f67" : "#c03f58";
      box(k.x, k.y, k.w, k.h, 6);
      pen.fill();
      pen.globalAlpha = 1;
      pen.fillStyle = "#f6f1ff";
      const big = between(Math.min(k.w / k.label.length * 1.1, k.h * 0.45), 9, 34), both = k.full > 1 && k.h > big * 2.1;
      pen.font = `800 ${big}px Figtree, sans-serif`;
      pen.fillText(k.label, k.x + k.w / 2, k.y + k.h / 2 - (both ? big * 0.45 : 0));
      if (both) { pen.font = `600 ${Math.max(9, big * 0.6)}px Figtree, sans-serif`; pen.fillText(count(k.hits, "hit"), k.x + k.w / 2, k.y + k.h / 2 + big * 0.55); }
    }
    for (const p of this.bits) { pen.globalAlpha = Math.max(0, p.life / 0.8); pen.fillStyle = p.up ? "#72e3b4" : "#ff8b98"; pen.fillRect(p.x - 3, p.y - 3, 6, 6); }
    pen.globalAlpha = 1;
    for (const d of this.drops) {
      pen.fillStyle = "#ffd166";
      box(d.x - 25, d.y - 10, 50, 20, 10);
      pen.fill();
      pen.fillStyle = "#1a1540";
      pen.font = "800 12px Figtree, sans-serif";
      pen.fillText(d.kind === "wide" ? "Wider" : "+2 balls", d.x, d.y + 1, 44);
    }
    // The cart
    const x = this.paddle - this.reach / 2, y = this.floor;
    pen.strokeStyle = "#1a1540";
    pen.lineWidth = 2.5;
    pen.fillStyle = "#ffd166";
    for (const at of [0.22, 0.78]) { pen.beginPath(); pen.arc(x + this.reach * at, y + 19, 6.5, 0, 7); pen.fill(); pen.stroke(); }
    pen.fillStyle = "#ef4f5f";
    box(x, y, this.reach, 17, 6);
    pen.fill();
    pen.stroke();
    pen.strokeStyle = "#ffd166";
    pen.beginPath(); pen.moveTo(x + 7, y + 6); pen.lineTo(x + this.reach - 7, y + 6); pen.stroke();
    // Popcorn for a ball
    for (const b of this.balls) {
      pen.fillStyle = "#fff3d6";
      for (const [ox, oy, r] of [[-3.5, -2, 5], [3.5, -2.5, 5], [0, 3, 5.2]]) { pen.beginPath(); pen.arc(b.x + ox, b.y + oy, r, 0, 7); pen.fill(); }
      pen.fillStyle = "#ffd166";
      pen.beginPath(); pen.arc(b.x, b.y, 2.4, 0, 7); pen.fill();
    }
    const say = !this.playing ? "" : this.paused ? "Paused. Tap to carry on" : this.balls.some(b => b.held) ? "Tap to launch" : "";
    if (say) { pen.fillStyle = "#f6f1ff"; pen.font = "800 22px Figtree, sans-serif"; pen.fillText(say, W / 2, H * 0.66); }
  }
}

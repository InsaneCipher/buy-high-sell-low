// The Journey tab: Kernel rides your money's real path, one minute at a time.
// The height of the track is your profit, so buying more doesn't look like a climb.
import { smooth } from "./ride.js";
import { drawKernel, moodFor, nudge, blush } from "./kernel.js";

// Minutes played each second at normal speed, and pixels for each minute.
// A move of more than `jolt` within `feel` minutes counts as a sudden one.
const PACE = { "1D": { rate: 13, px: 9, feel: 10, jolt: 0.003 }, "1W": { rate: 42, px: 3.4, feel: 28, jolt: 0.005 } };
const GROUND = 54, HEADROOM = 205, clamp = (n, low, high) => Math.max(low, Math.min(high, n));
const SHOUTS = {
  climbing: ["Wheeeee!", "Up we go!", "Again, again!"], recovering: ["That's better!", "Here we go!", "Come on, cart!"],
  dipping: ["Just a dip!", "Still up overall!", "Wobbly bit!"], falling: ["Hold on!", "Oh no oh no", "My popcorn!"],
};

export class Journey {
  /** `hooks`: frame(point, index), event(text), state(playing), end() */
  constructor({ stage, canvas, rider, art, shout }, hooks) {
    Object.assign(this, { stage, canvas, rider, art, shout, hooks, points: [], head: 0, speed: 1, playing: false, bits: [] });
    this.calm = matchMedia("(prefers-reduced-motion: reduce)");
    const css = getComputedStyle(document.documentElement), colour = name => css.getPropertyValue(`--${name}`).trim();
    this.colours = Object.fromEntries(["night", "dusk-mid", "horizon", "storm-top", "storm-mid", "storm-low", "bulb", "timber", "soft", "ink", "up", "down", "cart", "panel-up"].map(n => [n, colour(n)]));
    this.stars = Array.from({ length: 70 }, (_, i) => ({ x: (i * 0.6180339) % 1, y: ((i * 0.7548776) % 1) * 0.62, r: 0.6 + (i % 4) * 0.35 }));
    new ResizeObserver(() => this.resize()).observe(stage);
  }

  /** events: [{ i, text, kind }], in order. */
  load(points, range, events) {
    this.pause();
    smooth(points, range === "1D" ? 3 : 5);
    const heights = points.map(p => p.s);
    Object.assign(this, { points, events, ...PACE[range], head: 0, bits: [], camera: null, mood: null, storm: 0,
      whole: Math.max(...heights) - Math.min(...heights) || 1 });
    this.resize();
  }

  get finished() { return this.head >= this.points.length - 1; }

  play() {
    if (this.playing || this.points.length < 2) return;
    if (this.finished) this.seek(0);
    this.playing = true;
    this.before = performance.now();
    this.hooks.state(true);
    this.loop = requestAnimationFrame(now => this.tick(now));
  }
  pause() {
    if (!this.playing) return;
    this.playing = false;
    cancelAnimationFrame(this.loop);
    this.hooks.state(false);
  }
  seek(index) {
    this.head = clamp(index, 0, this.points.length - 1);
    this.camera = null;
    this.bits = [];
    this.hush();
    this.draw(0);
  }

  /** A value at a point between two minutes. */
  at(index, key = "s") {
    const i = clamp(index, 0, this.points.length - 1), a = Math.floor(i), b = Math.min(a + 1, this.points.length - 1);
    return this.points[a][key] + (this.points[b][key] - this.points[a][key]) * (i - a);
  }

  tick(now) {
    if (!this.playing) return;
    const dt = Math.max(0, Math.min(0.05, (now - this.before) / 1000)), from = this.head;
    this.before = now;
    // Like a real coaster: slow up the hills, fast down them.
    this.head = Math.min(this.points.length - 1, from + this.rate * this.speed * clamp(1 - this.slope() * 0.5, 0.55, 1.9) * dt);
    const passed = this.events.filter(e => e.i > from && e.i <= this.head);
    if (passed.length) this.hooks.event(passed.map(e => e.text).join(". "));
    if (passed.some(e => e.kind === "high")) this.fireworks();
    this.draw(dt);
    if (this.finished) {
      this.pause();
      this.hush();
      this.hooks.end();
    } else this.loop = requestAnimationFrame(next => this.tick(next));
  }

  /** How steep the track is under the cart, in pixels up per pixel along. */
  slope() {
    if (!this.camera) return 0;
    const reach = 14 / this.px;
    const rise = this.at(this.head + reach) - this.at(this.head - reach);
    return rise / this.camera.span * this.room / (2 * reach * this.px);
  }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.stage;
    if (!w || !this.points.length) return;
    const ratio = Math.min(2, devicePixelRatio || 1);
    this.canvas.width = w * ratio;
    this.canvas.height = h * ratio;
    this.ctx = this.canvas.getContext("2d");
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    Object.assign(this, { w, h, room: h - GROUND - 40 - HEADROOM, cartX: w * (w < 600 ? 0.52 : 0.6) });
    this.camera = null;
    this.draw(0);
  }

  follow(dt) {
    // Frame what's on screen, but never zoom in so far that a flat hour looks dramatic.
    const from = Math.max(0, Math.floor(this.head - this.cartX / this.px)), to = Math.min(this.points.length - 1, Math.ceil(this.head + 20 / this.px));
    let low = Infinity, high = -Infinity;
    for (let i = from; i <= to; i++) { low = Math.min(low, this.points[i].s); high = Math.max(high, this.points[i].s); }
    const span = Math.max((high - low) * 1.15, this.whole * 0.4), aim = { span, low: (low + high) / 2 - span / 2 };
    if (!this.camera) this.camera = aim;
    const ease = 1 - Math.exp(-dt * 2.2);
    for (const k of ["span", "low"]) this.camera[k] += (aim[k] - this.camera[k]) * ease;
  }
  y(value) { return this.h - GROUND - 40 - (value - this.camera.low) / this.camera.span * this.room; }
  x(index) { return this.cartX + (index - this.head) * this.px; }

  draw(dt) {
    if (!this.ctx) return;
    this.follow(dt);
    const point = this.points[Math.round(this.head)], next = this.head + this.feel * 0.2;
    const pull = (this.at(next, "profit") - this.at(this.head - this.feel, "profit")) / (point.worth || 1);
    this.storm += ((point.gain < 0 ? 1 : 0) - this.storm) * (dt ? 1 - Math.exp(-dt * 1.5) : 1);
    this.scenery();
    this.track();
    this.particles(dt, pull);
    this.kernel(pull, point);
    this.hooks.frame(point, this.head);
  }

  scenery() {
    const { ctx, w, h, colours: c } = this, far = this.head * this.px;
    const sky = (top, mid, low, alpha) => {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, top); g.addColorStop(0.55, mid); g.addColorStop(1, low);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.globalAlpha = 1;
    };
    sky(c.night, c["dusk-mid"], c.horizon, 1);
    if (this.storm > 0.01) sky(c["storm-top"], c["storm-mid"], c["storm-low"], this.storm);
    ctx.fillStyle = c.ink;
    for (const s of this.stars) {
      ctx.globalAlpha = 0.55 * (1 - this.storm * 0.7);
      ctx.beginPath();
      ctx.arc(((s.x * w * 1.2 - far * 0.03) % (w * 1.2) + w * 1.2) % (w * 1.2), s.y * h, s.r, 0, 7);
      ctx.fill();
    }
    // Two rows of hills, sliding by at different speeds.
    for (const [drift, height, alpha] of [[0.08, 70, 0.35], [0.2, 42, 0.55]]) {
      ctx.globalAlpha = alpha;
      ctx.fillStyle = c.night;
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let x = 0; x <= w + 12; x += 12) {
        const u = (x + far * drift) / 150;
        ctx.lineTo(x, h - GROUND - height * (0.75 + 0.35 * Math.sin(u) + 0.25 * Math.sin(u * 2.3 + 1)));
      }
      ctx.lineTo(w, h);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  track() {
    const { ctx, w, h, colours: c, points } = this, floor = h - GROUND;
    const first = Math.max(0, Math.floor(this.head - this.cartX / this.px) - 2), last = Math.min(points.length - 1, Math.ceil(this.head + (w - this.cartX) / this.px) + 1);
    const top = x => this.y(this.at(this.head + (x - this.cartX) / this.px));
    // The track ahead fades into the dark, so you can't see what's coming.
    const reach = Math.min(w - this.cartX, 190), fade = x => clamp(1 - (x - this.cartX - 24) / reach, 0, 1);

    // Height lines, labelled in pounds of profit
    const raw = this.camera.span / 4, power = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map(n => n * power).find(n => n >= raw);
    ctx.font = "600 13px Figtree, sans-serif";
    ctx.textAlign = "left";
    for (let v = Math.ceil((this.camera.low - this.camera.span * 0.1) / step) * step; this.y(v) > 78; v += step) {
      const y = this.y(v);
      if (y > floor - 12) continue;
      ctx.strokeStyle = c.ink;
      ctx.globalAlpha = Math.abs(v) < step / 1e6 ? 0.4 : 0.1;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
      if (y < 128) continue; // the figures are up there
      ctx.globalAlpha = 0.8;
      ctx.fillStyle = c.soft;
      const size = Math.abs(v) < step / 1e6 ? 0 : v;
      ctx.fillText(size ? `${size < 0 ? "−" : "+"}£${Math.abs(size).toFixed(step < 1 ? 2 : 0)}` : "Break even", 12, y - 6);
    }

    // Timber, fixed to the track so it rolls past
    const bay = 30, offset = this.head * this.px - this.cartX, left = this.x(0), right = this.x(points.length - 1);
    ctx.strokeStyle = c.timber;
    ctx.lineWidth = 1.25;
    for (let n = Math.floor(offset / bay); n * bay - offset < w + bay; n++) {
      const x = n * bay - offset, x2 = x + bay;
      if (x < left - 0.5 || x > right + 0.5) continue;
      ctx.globalAlpha = 0.26 * fade(x);
      if (!ctx.globalAlpha) break;
      ctx.beginPath();
      ctx.moveTo(x, top(x) + 7); ctx.lineTo(x, floor);
      if (x2 <= right) {
        const limit = Math.max(top(x), top(x2)) + 7;
        for (let y = floor, flip = n & 1; y - 34 > limit; y -= 34, flip ^= 1) {
          ctx.moveTo(flip ? x : x2, y); ctx.lineTo(flip ? x2 : x, y - 34);
        }
      }
      ctx.stroke();
    }

    const line = (from, to, drop) => {
      ctx.beginPath();
      for (let i = from; i <= to; i++) ctx.lineTo(this.x(i), this.y(points[i].s) + drop);
      ctx.stroke();
    };
    const near = Math.min(last, Math.ceil(this.head + 24 / this.px));
    ctx.lineJoin = ctx.lineCap = "round";
    for (const [drop, width, colour, alpha] of [[7, 1.5, c.timber, 0.5], [0, 3, c.bulb, 0.75]]) {
      ctx.strokeStyle = colour;
      ctx.lineWidth = width;
      ctx.globalAlpha = alpha;
      line(first, near, drop);
      for (let i = near; i < last; i++) {
        ctx.globalAlpha = alpha * fade(this.x(i));
        if (!ctx.globalAlpha) break;
        line(i, i + 1, drop);
      }
    }
    // Bulbs, glowing brighter behind the cart
    ctx.fillStyle = c.bulb;
    for (let n = Math.floor(offset / 16); n * 16 - offset < w; n++) {
      const x = n * 16 - offset;
      if (x < left || x > right) continue;
      const y = top(x), alpha = fade(x);
      if (!alpha) break;
      ctx.globalAlpha = 0.22 * alpha * (1 - this.storm * 0.6);
      ctx.beginPath(); ctx.arc(x, y, 7, 0, 7); ctx.fill();
      ctx.globalAlpha = alpha;
      ctx.beginPath(); ctx.arc(x, y, 2.6, 0, 7); ctx.fill();
    }

    // Signs for each new day, and flags where you bought or sold
    ctx.textAlign = "center";
    for (const e of this.events) {
      if (e.i < first || e.i > last) continue;
      const x = this.x(e.i), y = this.y(points[e.i].s), alpha = fade(x);
      if (!alpha) continue;
      ctx.globalAlpha = alpha;
      if (e.kind === "day") {
        ctx.fillStyle = c.timber;
        ctx.fillRect(x - 1.5, floor - 36, 3, 36);
        ctx.fillStyle = c["panel-up"];
        const width = ctx.measureText(e.sign).width + 18;
        ctx.beginPath(); ctx.roundRect(x - width / 2, floor - 54, width, 24, 6); ctx.fill();
        ctx.fillStyle = c.ink;
        ctx.fillText(e.sign, x, floor - 37.5);
      } else if (e.kind === "bought" || e.kind === "sold") {
        ctx.strokeStyle = c.ink;
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y - 40); ctx.stroke();
        ctx.fillStyle = e.kind === "bought" ? c.up : c.down;
        ctx.beginPath(); ctx.moveTo(x, y - 40); ctx.lineTo(x + 17, y - 33); ctx.lineTo(x, y - 26); ctx.fill();
      }
    }
    ctx.globalAlpha = 0.7;
    ctx.fillStyle = c.timber;
    ctx.fillRect(0, floor, w, 2);
    ctx.globalAlpha = 1;
  }

  particles(dt, pull) {
    const { ctx } = this, x = this.cartX, y = this.y(this.at(this.head)) - 70, slope = this.slope();
    if (dt && !this.calm.matches) {
      // Popcorn comes loose when things move fast, in either direction.
      const force = Math.abs(pull) * 100;
      if (Math.random() < clamp((force - 0.15) * 14, 0, 26) * dt)
        this.bits.push({ x: x + (Math.random() - 0.5) * 34, y, vx: -90 - Math.random() * 120, vy: pull < 0 ? -200 - Math.random() * 90 : -110 - Math.random() * 120, life: 1.6, r: 4, corn: true });
      // Sparks off the wheels on steep drops
      if (slope < -0.5) this.bits.push({ x: x - 22, y: y + 66, vx: -170 - Math.random() * 90, vy: -30 - Math.random() * 90, life: 0.45, r: 1.7, colour: this.colours.bulb });
    }
    this.bits = this.bits.filter(b => (b.life -= dt) > 0);
    for (const b of this.bits) {
      b.vy += (b.corn ? 420 : 260) * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      ctx.globalAlpha = clamp(b.life * 2, 0, 1);
      ctx.fillStyle = b.corn ? "#fff3d6" : b.colour;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, 7);
      if (b.corn) { ctx.arc(b.x + 4, b.y + 1, b.r * 0.9, 0, 7); ctx.arc(b.x + 1, b.y - 4, b.r * 0.9, 0, 7); }
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  fireworks() {
    if (this.calm.matches) return;
    const { bulb, up, cart, ink } = this.colours;
    [[-190, 150, bulb], [-60, 105, up], [70, 140, cart]].forEach(([dx, y, colour]) => {
      for (let i = 0; i < 34; i++) {
        const angle = i / 34 * 2 * Math.PI, force = 110 + (i % 3) * 45;
        this.bits.push({ x: this.cartX + dx, y, vx: Math.cos(angle) * force, vy: Math.sin(angle) * force - 60, life: 1.1 + (i % 4) * 0.12, r: 2.3, colour: i % 5 ? colour : ink });
      }
    });
  }

  kernel(pull, point) {
    const y = this.y(this.at(this.head)), tilt = clamp(-Math.atan(this.slope()) * 57.3, -52, 52);
    const shake = this.playing && !this.calm.matches ? Math.sin(performance.now() / 45) * clamp(Math.abs(pull) * 260, 0, 2) : 0;
    this.rider.style.transform = `translate(${this.cartX}px, ${(y + shake).toFixed(1)}px) rotate(${tilt.toFixed(1)}deg)`;
    this.shout.style.transform = `translate(${this.cartX + 46}px, ${Math.max(84, y - 124).toFixed(1)}px)`;
    const now = performance.now(), sudden = Math.abs(pull) > this.jolt ? Math.sign(pull) : 0;
    // His mood is how the whole ride is going. A sudden climb cheers him up by one step, and
    // a sudden dip only takes the edge off a good ride: he never makes a loss look worse.
    const side = Math.sign(Math.round(point.gain * 100)), turned = side !== this.side;
    if (turned) this.hush();
    this.side = side;
    const paid = point.worth - point.gain, change = paid > 0 ? point.gain / paid : 0;
    const mood = nudge(moodFor(change), sudden < 0 && side < 0 ? 0 : sudden);
    blush(this.art, change);
    if (sudden && !turned && this.playing && now - (this.shouted ?? 0) > 4000) {
      const lines = SHOUTS[sudden > 0 ? (point.gain >= 0 ? "climbing" : "recovering") : point.gain >= 0 ? "dipping" : "falling"];
      this.shouted = now;
      this.shout.textContent = lines[Math.floor(Math.random() * lines.length)];
      this.shout.hidden = false;
      clearTimeout(this.quiet);
      this.quiet = setTimeout(() => this.hush(), 1500);
    }
    if (mood.id === this.mood || (this.playing && !turned && now - (this.changed ?? 0) < 1000)) return;
    this.mood = mood.id;
    this.changed = now;
    drawKernel(this.art, mood);
  }
  hush() { this.shout.hidden = true; }
}

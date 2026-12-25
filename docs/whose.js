// Whose chart is it? A stock's past year with no name on it, and four of your stocks to choose from.
import { $, el, money } from "./format.js";
import { shuffle, signed, way, numbers, button, chart, points, BESTS } from "./arcade.js";

const YEAR = 365.25 * 86400000, ROUNDS = 8, SECONDS = 12, HINT = 5, MOST = 1000, LEAST = 250;

/** A stock's past year of closing prices, or null if there's too little to draw. */
function yearOf(stock) {
  const { t, c } = stock.daily, from = t.findIndex(x => x >= t.at(-1) - YEAR), prices = c.slice(from);
  return prices.length > 60 ? { stock, prices, change: prices.at(-1) / prices[0] - 1 } : null;
}

export class Whose {
  constructor(folio) {
    this.folio = folio;
    this.host = $("whose");
    this.hud = numbers("Round", "Score", "Your best");
    this.stage = el("div", "whose-stage");
    this.host.append(this.hud.node, this.stage);
    document.addEventListener("keydown", e => {
      const n = "1234".indexOf(e.key);
      if (e.key.length !== 1 || n < 0 || e.repeat || !this.host.offsetWidth || !this.asking) return;
      this.answer(this.choices[n]);
    });
    this.idle();
  }
  get rounds() { return Math.min(ROUNDS, this.folio().stocks.filter(yearOf).length); }
  show() {}
  hide() { if (this.running) this.idle(); } // leaving mid-game ends it

  stop() { cancelAnimationFrame(this.loop); clearTimeout(this.wait); this.asking = false; }
  idle() {
    this.stop();
    Object.assign(this, { running: false, round: 0, score: 0 });
    this.status();
    this.stage.replaceChildren(el("p", "arcade-say", `${this.rounds} charts, ${SECONDS} seconds each.`), button("Start", "play", () => this.start()));
  }
  status() {
    this.hud.set("Round", `${Math.max(1, this.round)} of ${this.rounds}`);
    this.hud.set("Score", points(this.score));
    this.hud.set("Your best", BESTS.whose.get() ? points(BESTS.whose.get()) : "–");
  }

  start() {
    this.stop();
    Object.assign(this, { running: true, round: 0, score: 0, right: 0, years: shuffle(this.folio().stocks.map(yearOf).filter(Boolean)) });
    this.next();
    this.host.scrollIntoView({ block: "nearest" });
  }
  next() {
    if (this.round === this.rounds) return this.finish();
    this.round++;
    this.year = this.years[this.round - 1]; // never the same stock twice in a game
    const { stock, prices, change } = this.year;
    this.choices = shuffle([stock, ...shuffle(this.folio().stocks.filter(s => s.symbol !== stock.symbol)).slice(0, 3)]);
    this.fuse = el("div", "fuse");
    this.fuse.append(el("i"));
    this.hint = el("p", "note", "The price shows up in a few seconds.");
    const line = el("p", "whose-facts", "The past year, "), grid = el("div", "whose-choices");
    line.append(el("b", way(change), signed(change)));
    this.buttons = this.choices.map((s, i) => { const b = button("", "whose-choice", () => this.answer(s)); b.append(el("b", "", s.label), el("span", "", s.name)); b.title = `Press ${i + 1}`; return b; });
    grid.append(...this.buttons);
    this.stage.replaceChildren(this.fuse, line, chart(prices, "whose-chart", prices[0]), this.hint, grid);
    this.status();
    Object.assign(this, { asking: true, gone: 0, hinted: false });
    this.began = performance.now();
    this.loop = requestAnimationFrame(now => this.tick(now));
  }
  tick(now) {
    if (!this.asking) return;
    this.gone = Math.max(0, (now - this.began) / 1000);
    this.fuse.firstChild.style.width = `${Math.max(0, 100 - this.gone / SECONDS * 100)}%`;
    if (this.gone >= HINT && !this.hinted) { this.hinted = true; this.hint.textContent = `Hint: it's now ${money(this.year.prices.at(-1), this.year.stock.currency)}.`; }
    if (this.gone >= SECONDS) return this.answer(null);
    this.loop = requestAnimationFrame(next => this.tick(next));
  }

  answer(pick) {
    if (!this.asking) return;
    this.stop();
    this.gone = Math.max(0, (performance.now() - this.began) / 1000);
    const { stock } = this.year, correct = pick?.symbol === stock.symbol;
    const won = correct ? Math.round(MOST - (MOST - LEAST) * Math.min(1, this.gone / SECONDS)) : 0;
    this.score += won;
    if (correct) this.right++;
    this.buttons.forEach((b, i) => {
      b.disabled = true;
      if (this.choices[i].symbol === stock.symbol) b.classList.add("right");
      else if (this.choices[i] === pick) b.classList.add("wrong");
    });
    this.hint.className = "arcade-say";
    this.hint.textContent = correct ? `Correct! +${points(won)}` : pick ? `No, it was ${stock.label}.` : `Out of time. It was ${stock.label}.`;
    this.hint.setAttribute("role", "status");
    this.status();
    this.wait = setTimeout(() => this.next(), 1700);
  }
  finish() {
    this.running = false;
    const record = BESTS.whose.try(this.score);
    this.status();
    this.stage.replaceChildren(el("h3", "arcade-title", record ? "New best!" : this.right >= 6 ? "You know your stocks" : this.right >= 3 ? "Not bad at all" : "They do all look alike"),
      el("p", "", `You got ${this.right} of ${this.rounds} and scored ${points(this.score)}.`), button("Play again", "play", () => this.start()));
  }
}

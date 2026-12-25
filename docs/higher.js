// Higher or lower: two of your stocks in two random months. Did the second do better or worse?
import { $, el, when } from "./format.js";
import { any, signed, way, numbers, button, BESTS } from "./arcade.js";

/** How a stock did in each of the last 12 full months, from one month's last close to the next. */
function monthsOf({ daily: { t, c } }) {
  const ends = []; // the last close of each month
  t.forEach((x, i) => {
    const month = new Date(x).toISOString().slice(0, 7);
    if (ends.at(-1)?.month === month) ends.pop();
    ends.push({ month, t: x, close: c[i] });
  });
  // The newest month isn't over yet, so it's left out.
  return ends.slice(0, -1).map((m, i, all) => ({ t: m.t, change: i ? m.close / all[i - 1].close - 1 : null })).slice(1).slice(-12);
}

export class Higher {
  constructor(folio) {
    this.folio = folio;
    this.host = $("higher");
    this.hud = numbers("Streak", "Your best");
    this.table = el("div", "versus-cards");
    this.foot = el("div", "arcade-foot");
    this.foot.setAttribute("role", "status");
    this.host.append(this.hud.node, this.table, this.foot);
    document.addEventListener("keydown", e => {
      const guess = { ArrowUp: 1, ArrowDown: -1 }[e.code];
      if (!guess || e.repeat || !this.host.offsetWidth || !this.asking) return;
      e.preventDefault();
      this.guess(guess);
    });
    this.restart();
  }
  show() {}

  restart() {
    this.streak = 0;
    this.left = this.draw();
    this.next();
  }
  /** A random stock in a random month of the past year. */
  draw(other) {
    for (let tries = 0; tries < 200; tries++) {
      const stock = any(this.folio().stocks), month = any(monthsOf(stock));
      if (!month) continue;
      const card = { symbol: stock.symbol, label: stock.label, name: stock.name, ...month };
      // Different stocks, and never a tie once they're rounded.
      if (!other || (other.symbol !== card.symbol && signed(other.change) !== signed(card.change))) return card;
    }
    return null;
  }
  next() {
    this.right = this.draw(this.left);
    this.asking = true;
    this.table.replaceChildren(this.card(this.left, true), this.card(this.right, false));
    this.foot.replaceChildren();
    this.status();
  }
  status() { this.hud.set("Streak", this.streak); this.hud.set("Your best", BESTS.higher.get() || "–"); }

  card(c, open) {
    const node = el("div", "versus-card"), change = el("p", `versus-change ${open ? way(c.change) : ""}`, open ? signed(c.change) : "?");
    node.append(el("b", "versus-label", c.label), el("span", "", c.name), change, el("span", "", when(c.t, { month: "long", year: "numeric" })));
    if (!open) {
      const choices = el("div", "versus-choices");
      choices.append(button("Higher", "play buy", () => this.guess(1)), button("Lower", "play sell", () => this.guess(-1)));
      node.append(choices);
      Object.assign(this, { change, choices });
    }
    return node;
  }

  guess(side) {
    if (!this.asking) return;
    this.asking = false;
    const right = Math.sign(this.right.change - this.left.change) === side, was = this.right;
    for (const b of this.choices.children) b.disabled = true;
    this.change.textContent = signed(was.change);
    this.change.className = `versus-change ${way(was.change)} pop`;
    this.change.parentNode.classList.add(right ? "right" : "wrong");
    if (right) {
      this.streak++;
      this.status();
      this.foot.replaceChildren(el("p", "arcade-say up", "Correct!"));
      // The one you just called becomes the one to beat.
      setTimeout(() => { this.left = was; this.next(); }, 1100);
      return;
    }
    const record = BESTS.higher.try(this.streak);
    this.status();
    this.foot.replaceChildren(el("p", "arcade-say", record ? `New best: ${this.streak} in a row!` : this.streak ? `Your run ends at ${this.streak}.` : "Unlucky, that's no streak this time."), button("Play again", "play", () => this.restart()));
  }
}

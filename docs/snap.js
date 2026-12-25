// Stock snap: pairs. Each stock's name matches the card with its chart from the latest day.
import { $, el, count } from "./format.js";
import { shuffle, signed, way, numbers, button, daysOf, chart, BESTS } from "./arcade.js";

const PAIRS = 8;

export class Snap {
  constructor(folio) {
    this.folio = folio;
    this.host = $("snap");
    this.hud = numbers("Turns", "Pairs", "Your best");
    this.table = el("div", "snap-table");
    this.foot = el("div", "arcade-foot");
    this.foot.setAttribute("role", "status");
    this.host.append(this.hud.node, this.table, this.foot);
    this.deal();
  }
  show() {}

  deal() {
    clearTimeout(this.wait);
    Object.assign(this, { turns: 0, found: 0, open: [], busy: false });
    // One day for each stock, and no two with the same change, as that's what links a pair.
    const used = new Set(), days = [];
    for (const stock of shuffle(this.folio().stocks)) {
      const day = daysOf(stock).at(-1), key = day && signed(day.change);
      if (!day || used.has(key) || days.length === PAIRS) continue;
      used.add(key);
      days.push(day);
    }
    this.pairs = days.length;
    this.cards = shuffle(days.flatMap(d => [{ d, kind: "name" }, { d, kind: "chart" }]));
    this.table.replaceChildren(...this.cards.map((card, i) => {
      const { d, kind } = card, node = button("", "snap-card", () => this.flip(card)), inside = el("span", "snap-inside"), back = el("span", "snap-back", "£"), face = el("span", `snap-face ${kind}`);
      if (kind === "name") face.append(el("b", "", d.stock.label), el("span", "", d.stock.name));
      else face.append(chart(d.prices, way(d.change), d.before));
      face.append(el("i", way(d.change), signed(d.change)));
      inside.append(back, face);
      node.append(inside);
      node.setAttribute("aria-label", `Card ${i + 1}, face down`);
      card.node = node;
      card.said = kind === "name" ? `${d.stock.name}, ${signed(d.change)}` : `A chart, ${signed(d.change)}`;
      card.place = i + 1;
      return node;
    }));
    this.foot.replaceChildren();
    this.status();
  }
  status() { this.hud.set("Turns", this.turns); this.hud.set("Pairs", `${this.found} of ${this.pairs}`); this.hud.set("Your best", BESTS.snap.get() ? count(BESTS.snap.get(), "turn") : "–"); }

  turn(card, up) {
    card.node.classList.toggle("open", up);
    card.node.setAttribute("aria-label", up ? card.said : `Card ${card.place}, face down`);
  }
  flip(card) {
    if (this.busy || card.done || this.open.includes(card)) return;
    this.turn(card, true);
    this.open.push(card);
    if (this.open.length < 2) return;
    const [a, b] = this.open;
    this.turns++;
    this.busy = true;
    const match = a.d === b.d;
    this.status();
    this.wait = setTimeout(() => {
      this.busy = false;
      this.open = [];
      if (!match) { this.turn(a, false); this.turn(b, false); return; }
      for (const c of [a, b]) { c.done = true; c.node.classList.add("done"); }
      this.found++;
      this.status();
      if (this.found === this.pairs) this.finish();
    }, match ? 450 : 1100);
  }
  finish() {
    const record = BESTS.snap.try(this.turns);
    this.status();
    this.foot.replaceChildren(el("p", "arcade-say", `${record ? "New best! " : ""}All ${this.pairs} pairs in ${count(this.turns, "turn")}.`), button("Deal again", "play", () => this.deal()));
    this.foot.scrollIntoView({ block: "nearest" });
  }
}

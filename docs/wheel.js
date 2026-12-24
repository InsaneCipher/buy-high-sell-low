// Draws a pie as a Ferris wheel: each slice is a stock's share of the money,
// and a cabin on the rim carries its name.
import { extremes, heat, tone } from "./map.js";

const NS = "http://www.w3.org/2000/svg";
const svg = (tag, attributes = {}, text) => {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attributes)) node.setAttribute(k, v);
  if (text != null) node.textContent = text;
  return node;
};
const CX = 260, CY = 244, HUB = 92, RIM = 170, CABIN = 210, GROUND = 512;
const at = (radius, angle) => [CX + radius * Math.sin(angle), CY - radius * Math.cos(angle)];
const xy = (radius, angle) => at(radius, angle).map(n => n.toFixed(2)).join(" ");

function slice(from, to) {
  // A whole circle can't be drawn as one arc, so stop a hair short.
  const end = Math.min(to, from + 2 * Math.PI - 1e-3), big = end - from > Math.PI ? 1 : 0;
  return `M${xy(HUB, from)}L${xy(RIM, from)}A${RIM} ${RIM} 0 ${big} 1 ${xy(RIM, end)}L${xy(HUB, end)}A${HUB} ${HUB} 0 ${big} 0 ${xy(HUB, from)}Z`;
}

/**
 * items: { symbol, label, value, change }, biggest first. `describe` gives the
 * three lines for the middle and a spoken label; it's called with null for the
 * whole pie. `choose` hears which stock was picked, or null.
 */
export function drawWheel(node, items, picked, describe, choose) {
  const total = items.reduce((sum, i) => sum + i.value, 0);
  const scale = extremes(items);
  node.setAttribute("viewBox", "0 0 520 530");
  node.replaceChildren();

  const stand = svg("g", { class: "stand" });
  stand.append(svg("path", { d: `M${CX - 128} ${GROUND}L${CX} ${CY}L${CX + 128} ${GROUND}M${CX - 86} ${GROUND - 88}H${CX + 86}` }),
    svg("path", { class: "platform", d: `M40 ${GROUND}H480` }));
  node.append(stand);

  const middle = [svg("text", { class: "hub-name", x: CX, y: CY - 30 }), svg("text", { class: "hub-value", x: CX, y: CY + 8 }),
    svg("text", { class: "hub-change", x: CX, y: CY + 36 })];
  const say = item => {
    const { name, value, change, way } = describe(item);
    [name, value, change].forEach((text, i) => { middle[i].textContent = text; });
    middle[2].setAttribute("class", `hub-change ${way}`);
    middle[1].setAttribute("font-size", Math.min(34, 270 / value.length));
  };
  const chosen = () => items.find(i => i.symbol === picked) ?? null;

  let angle = 0;
  const cabins = [];
  const slices = items.map(item => {
    const turn = item.value / total * 2 * Math.PI, from = angle, middleOf = angle + turn / 2;
    angle += turn;
    const g = svg("g", {
      class: `slice ${tone(item.change)}${item.symbol === picked ? " on" : ""}`,
      tabindex: 0, role: "button", "aria-label": describe(item).label, "aria-pressed": item.symbol === picked,
    });
    g.style.setProperty("--heat", heat(item.change, scale));
    g.append(svg("path", { class: "wedge", d: slice(from, from + turn) }));
    // Skip a cabin that would bump into one that's already hanging.
    const [x, y] = at(CABIN, middleOf);
    if (cabins.every(([a, b]) => Math.abs(a - x) > 54 || Math.abs(b - y) > 30)) {
      cabins.push([x, y]);
      const [rx, ry] = at(RIM + 6, middleOf);
      g.append(svg("line", { class: "arm", x1: rx, y1: ry, x2: x, y2: y }),
        svg("rect", { class: "cabin", x: x - 25, y: y - 13, width: 50, height: 26, rx: 7 }),
        svg("text", { class: "cabin-name", x, y: y + 4.5, "font-size": item.label.length > 4 ? 11 : 13 }, item.label));
    }
    g.addEventListener("pointerenter", () => say(item));
    g.addEventListener("pointerleave", () => say(chosen()));
    g.addEventListener("focus", () => say(item));
    g.addEventListener("blur", () => say(chosen()));
    const pick = () => choose(item.symbol === picked ? null : item.symbol);
    g.addEventListener("click", pick);
    g.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } });
    return g;
  });
  node.append(...slices, svg("circle", { class: "rim-bulbs", cx: CX, cy: CY, r: RIM + 5 }),
    svg("circle", { class: "hub", cx: CX, cy: CY, r: HUB - 3 }), ...middle);
  say(chosen());
}

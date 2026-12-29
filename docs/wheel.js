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

// How far round the wheel has turned, and how fast it's going, in radians. They live out
// here so a spin carries on when the wheel is redrawn with new prices.
let turned = 0, speed = 0, before = 0, parts = [];
const FASTEST = 30;

/** Turns the slices. The cabins stay upright, like on a real Ferris wheel. */
function turn() {
  for (const { middle, spokes, cabin } of parts) {
    spokes.setAttribute("transform", `rotate(${(turned * 180 / Math.PI).toFixed(2)} ${CX} ${CY})`);
    cabin.setAttribute("transform", `translate(${xy(CABIN, middle + turned)})`);
  }
}

/** Hides any cabin that would bump into a bigger stock's. */
function settle() {
  const hanging = [];
  for (const { middle, arm, cabin } of parts) {
    const [x, y] = at(CABIN, middle + turned), fits = hanging.every(([a, b]) => Math.abs(a - x) > 54 || Math.abs(b - y) > 30);
    if (fits) hanging.push([x, y]);
    for (const n of [arm, cabin]) n.style.display = fits ? "" : "none";
  }
}

function roll(now) {
  const time = Math.max(0, Math.min(0.05, (now - before) / 1000));
  before = now;
  turned = (turned + speed * time) % (2 * Math.PI);
  // Air slows it while it's fast, and the bearings bring it to a stop.
  speed = Math.max(0, speed - (speed * 0.5 + 0.35) * time);
  turn();
  if (speed) requestAnimationFrame(roll); else settle();
}

/** Gives the wheel a shove. Another one while it's moving makes it go faster. */
export function spin() {
  const push = 15 + Math.random() * 5;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) { turned = Math.random() * 2 * Math.PI; turn(); settle(); return; }
  const still = !speed;
  speed = Math.min(FASTEST, speed + push);
  if (still) { before = performance.now(); requestAnimationFrame(roll); }
}

/** A small ring of the same slices, for choosing between pies. */
export function ring(items) {
  const node = svg("svg", { class: "ring", viewBox: `${CX - RIM} ${CY - RIM} ${2 * RIM} ${2 * RIM}`, "aria-hidden": "true" });
  const total = items.reduce((sum, i) => sum + i.value, 0), scale = extremes(items);
  let angle = 0;
  for (const i of items) {
    const g = svg("g", { class: `slice ${tone(i.change)}` }), to = angle + i.value / total * 2 * Math.PI;
    g.style.setProperty("--heat", heat(i.change, scale));
    g.append(svg("path", { class: "wedge", d: slice(angle, to) }));
    node.append(g);
    angle = to;
  }
  return node;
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
  parts = [];
  const slices = items.map(item => {
    const width = item.value / total * 2 * Math.PI, from = angle, middleOf = angle + width / 2;
    angle += width;
    const g = svg("g", {
      class: `slice ${tone(item.change)}${item.symbol === picked ? " on" : ""}`,
      tabindex: 0, role: "button", "aria-label": describe(item).label, "aria-pressed": item.symbol === picked,
    });
    g.style.setProperty("--heat", heat(item.change, scale));
    const spokes = svg("g"), cabin = svg("g"), [rx, ry] = at(RIM + 6, middleOf), [x, y] = at(CABIN, middleOf);
    const arm = svg("line", { class: "arm", x1: rx, y1: ry, x2: x, y2: y });
    spokes.append(svg("path", { class: "wedge", d: slice(from, from + width) }), arm);
    cabin.append(svg("rect", { class: "cabin", x: -25, y: -13, width: 50, height: 26, rx: 7 }),
      svg("text", { class: "cabin-name", x: 0, y: 4.5, "font-size": item.label.length > 4 ? 11 : 13 }, item.label));
    g.append(spokes, cabin);
    parts.push({ middle: middleOf, spokes, arm, cabin });
    // Slices flying past the pointer shouldn't make the middle flicker.
    g.addEventListener("pointerenter", () => { if (!speed) say(item); });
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
  turn();
  settle();
}

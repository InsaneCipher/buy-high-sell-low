// Bits the smaller games share: best scores, the row of numbers, random picks and mini charts.
import { el } from "./format.js";

const NS = "http://www.w3.org/2000/svg", DAY = 86400000;
export const svg = (tag, attributes = {}) => {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attributes)) node.setAttribute(k, v);
  return node;
};
export const any = list => list[Math.floor(Math.random() * list.length)];
export const shuffle = list => { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
export const points = n => n.toLocaleString("en-GB");
/** 0.0123 as "+1.23%". */
export const signed = n => `${n > 0.00005 ? "+" : n < -0.00005 ? "−" : ""}${Math.abs(n * 100).toFixed(2)}%`;
export const way = n => (n > 0.00005 ? "up" : n < -0.00005 ? "down" : "");

/** A best score, kept in this browser. `lower` is for games where fewer is better. */
export const best = (key, lower = false) => ({
  get() { try { return Number(localStorage.getItem(key)) || 0; } catch { return 0; } },
  /** Saves a score if it's a new best, and says whether it beat an old one. */
  try(n) {
    const old = this.get();
    if (!n || (old && (lower ? n >= old : n <= old))) return false;
    try { localStorage.setItem(key, n); } catch { /* storage is off */ }
    return old > 0;
  },
});
export const BESTS = {
  higher: best("bhsl-best-higher-2"), whose: best("bhsl-best-whose-2"), snap: best("bhsl-best-snap", true), crash: best("bhsl-best-crash"),
};

/** The row of numbers above a game. `set` changes one of them. */
export function numbers(...names) {
  const node = el("dl", "finish-hud"), values = names.map(name => {
    const box = el("div"), value = el("dd");
    box.append(el("dt", "", name), value);
    node.append(box);
    return value;
  });
  return { node, set(name, text) { values[names.indexOf(name)].textContent = text; } };
}
export function button(text, cls, act) {
  const node = el("button", cls, text);
  node.type = "button";
  node.onclick = act;
  return node;
}

/** One stock's day in minute prices: how far it moved from the close before, and the prices themselves. */
export function daysOf(stock) {
  const byDay = new Map();
  stock.minute.t.forEach((t, i) => { const d = Math.floor(t / DAY); if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(stock.minute.c[i]); });
  return [...byDay].map(([d, prices]) => {
    const before = stock.daily.c[stock.daily.t.findLastIndex(t => t < d * DAY)];
    return { stock, t: d * DAY + DAY / 2, prices, before, change: before ? prices.at(-1) / before - 1 : null };
  }).filter(d => d.before && d.prices.length > 60);
}
/** A day's prices as a line, stretched to fill whatever it's put in. */
export function chart(prices, cls = "", from) {
  const step = Math.max(1, Math.floor(prices.length / 130)), list = prices.filter((_, i) => i % step === 0 || i === prices.length - 1);
  const low = Math.min(...list, from ?? Infinity), high = Math.max(...list, from ?? -Infinity), Y = p => (96 - 92 * (p - low) / (high - low || 1)).toFixed(1);
  const node = svg("svg", { class: `mini ${cls}`, viewBox: "0 0 200 100", preserveAspectRatio: "none", "aria-hidden": "true" });
  if (from) node.append(svg("line", { x1: 0, x2: 200, y1: Y(from), y2: Y(from) }));
  node.append(svg("path", { d: `M${list.map((p, i) => `${(200 * i / (list.length - 1)).toFixed(1)} ${Y(p)}`).join("L")}` }));
  return node;
}

// Small helpers for writing money, dates and page elements.
export const $ = id => document.getElementById(id);
export const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
};
export const money = (n, currency = "GBP", digits = 2) => new Intl.NumberFormat("en-GB", {
  style: "currency", currency, currencyDisplay: "narrowSymbol", minimumFractionDigits: digits, maximumFractionDigits: digits,
}).format(n);
export const percent = n => `${Math.abs(n * 100).toFixed(1)}%`;
export const direction = n => (n > 0.004 ? "up" : n < -0.004 ? "down" : "");
export const moved = (n, currency) => `${{ up: "▲ ", down: "▼ " }[direction(n)] ?? ""}${money(Math.abs(n), currency)}`;
export const shares = n => `${Number(Math.abs(n).toFixed(4))} ${Math.abs(n) === 1 ? "share" : "shares"}`;
export const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const when = (ms, options) => new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", ...options }).format(ms);
export const DATE = { day: "numeric", month: "short", year: "numeric" };
export const MINUTE = { weekday: "short", hour: "2-digit", minute: "2-digit" };
/** Midday on a YYYY-MM-DD day, so it's the same date in every season. */
export const noon = day => Date.parse(`${day}T12:00:00Z`);
export const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(Date.now());
export const listed = names => new Intl.ListFormat("en-GB").format(names);

/** Titled boxes in a grid: [[name, text, "up" or "down"]]. */
export const factBoxes = facts => facts.map(([name, text, way]) => {
  const box = el("div");
  box.append(el("dt", "", name), el("dd", way ?? "", text));
  return box;
});

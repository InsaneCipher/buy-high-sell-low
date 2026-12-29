// "What you really own" on the Map tab, looking inside your funds. One bar shows all your
// money. When a single thing takes up most of it, a second bar zooms in on the rest.
import { $, el, money, percent, listed } from "./format.js";

const ZOOM = 0.6; // zoom in once the biggest is more than this much of the whole
const sum = list => list.reduce((n, r) => n + r.value, 0);

/** One bar, with a block for each row. Blocks and lines in the list light up together. */
function bar(rows, light) {
  const node = el("div", "strip"), total = sum(rows);
  node.setAttribute("aria-hidden", "true"); // the list below says it all
  for (const r of rows) {
    const block = el("span", `block ${r.look ?? ""}`), share = r.value / total;
    block.style.flexGrow = share;
    if (r.via) block.style.setProperty("--via", `${r.via / r.value * 100}%`);
    if (r.shade !== undefined) block.style.setProperty("--shade", `${r.shade}%`);
    // Only write on a block that has the room (see fit).
    block.append(el("b", "", r.short ?? r.name));
    block.title = `${r.name}: ${percent(r.part)}, ${money(r.value)}`;
    block.onpointerenter = () => light(r, true);
    block.onpointerleave = () => light(r, false);
    (r.marks ??= []).push(block);
    node.append(block);
  }
  return node;
}
const fit = () => {
  const blocks = [...$("inside-bars").querySelectorAll(".block")];
  for (const b of blocks) b.classList.remove("tight");
  const tight = blocks.map(b => b.firstChild.offsetWidth + 10 > b.clientWidth); // measure them all, then change them
  blocks.forEach((b, i) => b.classList.toggle("tight", tight[i]));
};
new ResizeObserver(fit).observe($("inside-bars"));

function flare(from) {
  const NS = "http://www.w3.org/2000/svg", node = document.createElementNS(NS, "svg"), shape = document.createElementNS(NS, "path");
  node.setAttribute("viewBox", "0 0 100 10");
  node.setAttribute("preserveAspectRatio", "none");
  node.setAttribute("aria-hidden", "true");
  shape.setAttribute("d", `M${from} 0H100V10H0Z`);
  node.append(shape);
  return node;
}

export function drawInside(folio, view) {
  const { total, funds, rest, companies, sectors, regions } = folio.inside(), names = listed(funds.map(f => f.label));
  $("inside-section").hidden = !funds.length;
  if (!funds.length) return;
  if (view === "regions" && !regions.length) view = "companies";
  for (const b of $("inside-views").children) {
    b.setAttribute("aria-pressed", b.dataset.id === view);
    b.hidden = b.dataset.id === "regions" && !regions.length;
  }
  const own = view === "companies";
  const rows = own
    ? [...companies.map(c => ({ short: c.label, name: c.name, value: c.direct + c.via, via: c.via, direct: c.direct, funds: c.funds, look: "firm" })),
      ...rest.map(r => ({ short: `Rest of ${r.label}`, name: `Everything else in ${r.label}`, value: r.value, via: r.value, direct: 0, look: "firm" }))]
    : (view === "sectors" ? sectors : regions).map((s, i, all) => ({ ...s, shade: 100 - 50 * i / Math.max(4, all.length - 1), look: "kind" }));
  for (const r of rows) r.part = r.value / total;
  const [top, ...others] = rows, zoomed = top.part > ZOOM && others.length > 0;

  const place = view === "regions" && ["US", "UK", "Netherlands"].includes(top.name) ? `the ${top.name}` : top.name;
  $("inside-story").textContent = `${percent(top.part)} of your money is in ${own ? top.name : view === "sectors" ? top.name.toLowerCase() : place}.${own && top.via > 0.004 && top.direct ? ` That includes ${money(top.via)} inside ${listed(top.funds)}.` : ""}`;

  const light = (r, on) => r.marks.forEach(n => n.classList.toggle("lit", on));
  const parts = [bar(zoomed ? [top, { name: "Everything else", short: "The rest", value: sum(others), part: 1 - top.part, look: "others" }] : rows, light)];
  if (zoomed) {
    const zoom = el("div", "zoom");
    zoom.append(flare(top.part * 100), el("p", "", `The other ${percent(1 - top.part)}, up close`));
    parts.push(zoom, bar(others, light));
  }
  $("inside-bars").replaceChildren(...parts);
  fit();

  $("inside-list").replaceChildren(...rows.map(r => {
    const item = el("li", "stake"), dot = el("i", `dot ${r.look}`), title = el("span", "stake-name", own && r.direct + r.via > 0 && !r.name.startsWith("Everything") ? r.short : r.name);
    if (r.via) dot.style.setProperty("--via", `${r.via / r.value * 100}%`);
    if (r.shade !== undefined) dot.style.setProperty("--shade", `${r.shade}%`);
    const note = !own ? "" : r.name.startsWith("Everything") ? "Yahoo doesn't list these, and some may be stocks you own" : r.direct && r.via > 0.004 ? `${money(r.direct)} yours, ${money(r.via)} in ${listed(r.funds)}` : r.via > r.direct ? `Only in ${listed(r.funds)}` : "";
    const text = el("div");
    text.append(title);
    if (own && title.textContent === r.short) title.append(el("small", "", r.name));
    if (note) text.append(el("span", "stake-note", note));
    const figures = el("div", "stake-sum");
    figures.append(el("b", "", percent(r.part)), el("span", "", money(r.value)));
    item.append(dot, text, figures);
    item.onpointerenter = () => light(r, true);
    item.onpointerleave = () => light(r, false);
    (r.marks ??= []).push(item);
    return item;
  }));
  $("inside-list").classList.toggle("simple", !own);
  $("inside-key").parentNode.hidden = !own;
  $("inside-key").textContent = `Inside ${names}`;
}

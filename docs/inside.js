// "What you really own" on the Map tab, looking inside your funds.
import { $, el, money, percent, listed } from "./format.js";

function bars(host, rows, total) {
  const most = Math.max(...rows.map(r => r.parts.reduce((n, p) => n + p[1], 0)));
  host.replaceChildren(...rows.map(({ label, name, parts, soft }) => {
    const item = el("li", soft ? "own soft" : "own"), track = el("span", "own-track"), value = parts.reduce((n, p) => n + p[1], 0);
    for (const [cls, part] of parts) if (part > 0) { const bar = el("i", cls); bar.style.width = `${part / most * 100}%`; track.append(bar); }
    if (name) item.title = name;
    item.append(el("b", "", label), track, el("span", "own-pct", percent(value / total)), el("span", "own-sum", money(value)));
    return item;
  }));
}

export function drawInside(folio) {
  const { total, funds, rest, companies, sectors } = folio.inside(), section = $("inside-section");
  section.hidden = !funds.length;
  if (!funds.length) return;
  const names = listed(funds.map(f => f.label)), top = companies[0], count = 10, shown = companies.slice(0, count), other = companies.slice(count);
  const extra = top.via > 0.004 ? ` That includes ${money(top.via)} inside ${names}.` : "";
  $("inside-story").textContent = `${percent((top.direct + top.via) / total)} of your money is in ${top.name}.${extra}`;
  const sum = (list, key) => list.reduce((n, c) => n + c[key], 0);
  bars($("inside-companies"), [...shown.map(c => ({ label: c.label, name: c.name, parts: [["direct", c.direct], ["via", c.via]] })),
    ...(other.length ? [{ label: `${other.length} more`, parts: [["direct", sum(other, "direct")], ["via", sum(other, "via")]], soft: true }] : []),
    ...rest.map(r => ({ label: `Rest of ${r.label}`, parts: [["via", r.value]], soft: true }))], total);
  bars($("inside-sectors"), sectors.map(s => ({ label: s.name, parts: [["sector", s.value]] })), total);
  $("inside-key").textContent = `Inside ${names}`;
  $("inside-note").textContent = `Yahoo only lists the biggest companies in ${names}, so the rest are counted together. Some may be stocks you also own.`;
}

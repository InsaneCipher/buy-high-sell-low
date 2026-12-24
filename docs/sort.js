// Click-to-sort tables. A heading with data-sort sorts by that value, and
// data-pct adds a % button beside it. Each row carries its values in row.sorts.
const current = new WeakMap();
const words = new Intl.Collator("en-GB", { numeric: true });

function heading(table, th) {
  const label = th.textContent;
  const make = (key, text, name) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "sort";
    button.dataset.key = key;
    button.append(...text);
    button.setAttribute("aria-label", `Sort by ${name}`);
    button.onclick = () => {
      const now = current.get(table);
      const first = [...table.tBodies[0].rows].map(r => r.sorts?.[key]).find(v => v !== undefined);
      // Words start at A, and numbers start with the biggest.
      const down = now?.key === key ? !now.down : typeof first !== "string";
      current.set(table, { key, down });
      applySort(table);
    };
    return button;
  };
  const buttons = [make(th.dataset.sort, [...th.childNodes], label)];
  if (th.dataset.pct) buttons.push(make(th.dataset.pct, ["%"], `${label} percentage change`));
  const box = document.createElement("div");
  box.className = "sorts";
  box.append(...buttons);
  th.replaceChildren(box);
}

export function sortable(table) {
  for (const th of table.tHead.querySelectorAll("[data-sort]")) heading(table, th);
}

/** Puts the rows in the chosen order. Call it again whenever they're redrawn. */
export function applySort(table) {
  const body = table.tBodies[0], rows = [...body.rows], chosen = current.get(table);
  for (const button of table.tHead.querySelectorAll(".sort")) {
    const { key } = button.dataset;
    button.hidden = rows.length > 0 && rows.every(r => r.sorts?.[key] === undefined);
    button.dataset.order = chosen?.key === key ? (chosen.down ? "down" : "up") : "";
  }
  for (const th of table.tHead.rows[0].cells) {
    const on = th.querySelector(".sort:not([data-order=''])");
    if (on) th.setAttribute("aria-sort", on.dataset.order === "down" ? "descending" : "ascending");
    else th.removeAttribute("aria-sort");
  }
  if (!chosen) return;
  const { key, down } = chosen;
  rows.sort((a, b) => {
    const [x, y] = [a.sorts?.[key], b.sorts?.[key]];
    const pinned = !!b.sorts?.pinned - !!a.sorts?.pinned;
    if (pinned) return pinned;
    if (x === undefined || y === undefined) return (x === undefined) - (y === undefined);
    const order = typeof x === "string" ? words.compare(x, y) : x - y;
    return down ? -order : order;
  });
  body.append(...rows);
}

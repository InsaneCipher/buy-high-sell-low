// The stock map: tile area is the share of your money, colour is the change.

/** Squarified treemap. Items need a `value` and must be sorted largest first. */
export function layout(items, width, height) {
  const total = items.reduce((sum, i) => sum + i.value, 0), tiles = [];
  const areas = items.map(i => ({ item: i, area: i.value / total * width * height }));
  let x = 0, y = 0, w = width, h = height;
  const worst = (row, side) => {
    const sum = row.reduce((s, r) => s + r.area, 0);
    return Math.max(...row.map(r => Math.max(side * side * r.area / sum ** 2, sum ** 2 / (side * side * r.area))));
  };
  while (areas.length) {
    const side = Math.min(w, h), row = [areas.shift()];
    while (areas.length && worst([...row, areas[0]], side) <= worst(row, side)) row.push(areas.shift());
    const depth = row.reduce((s, r) => s + r.area, 0) / side;
    let offset = 0;
    for (const { item, area } of row) {
      const length = area / depth;
      tiles.push(w >= h ? { item, x, y: y + offset, w: depth, h: length } : { item, x: x + offset, y, w: length, h: depth });
      offset += length;
    }
    if (w >= h) { x += depth; w -= depth; } else { y += depth; h -= depth; }
  }
  return tiles;
}

/** `describe` gives each tile its text; `limit` is the change that gets full colour. */
export function drawMap(host, items, limit, describe, choose) {
  const width = host.clientWidth, height = host.clientHeight;
  if (!width || !items.length) return;
  host.replaceChildren(...layout(items, width, height).map(({ item, x, y, w, h }) => {
    const { title, change, detail, label } = describe(item);
    const tile = document.createElement("button");
    tile.type = "button";
    tile.className = `tile ${item.change < 0 ? "fell" : "rose"}`;
    tile.title = label;
    tile.setAttribute("aria-label", label);
    Object.assign(tile.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
    tile.style.setProperty("--heat", `${Math.round(Math.min(1, Math.abs(item.change) / limit) * 100)}%`);
    // Fit the ticker to the tile. Very small tiles keep only their colour and tooltip.
    const size = Math.min(52, Math.max(14, Math.sqrt(w * h) / 6), (w - 12) / (title.length * 0.86), h - 10);
    tile.style.setProperty("--size", `${size.toFixed(1)}px`);
    tile.classList.toggle("tiny", w < 90 || h < 60);
    const lines = [["b", title], ["span", change], ["small", detail]].slice(0, size < 9 ? 0 : h < 44 || w < 78 ? 1 : h < 92 || w < 110 ? 2 : 3);
    for (const [tag, text] of lines) {
      const node = document.createElement(tag);
      node.textContent = text;
      tile.append(node);
    }
    tile.onclick = () => choose(item.symbol);
    return tile;
  }));
}

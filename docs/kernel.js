// Kernel, the popcorn box who has feelings about your day.
const NS = "http://www.w3.org/2000/svg";
const svg = (tag, attributes = {}, ...children) => {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attributes)) node.setAttribute(k, v);
  node.append(...children);
  return node;
};

// From best to worst. `from` is the day's change in percent; {p} becomes that number.
// Add, change or delete lines freely.
const MOODS = [
  { id: "ecstatic", from: 5, lines: [
    "Up {p}. Nobody touch anything.",
    "Up {p}! I popped a kernel I didn't know I had.",
    "Up {p}. Quick, tell everyone you planned this.",
    "This is the bit of the ride they put on the poster."] },
  { id: "thrilled", from: 2, lines: [
    "Up {p}. Suddenly we're both geniuses.",
    "Up {p}! Extra butter for everyone.",
    "Keep your arms inside the cart and your smugness at a reasonable level.",
    "Up {p}. You may now check this page every four minutes."] },
  { id: "happy", from: 0.5, lines: [
    "Up {p}. Act casual.",
    "Up {p}. I'd clap, but I'd spill.",
    "Going up! That clanking noise is normal.",
    "Green looks good on you."] },
  { id: "pleased", from: 0.1, lines: [
    "Up {p}. Technically a party.",
    "Up {p}. Don't spend it all at once.",
    "A win's a win. A tiny, adorable win.",
    "Up {p}. I've been on escalators with more drama."] },
  { id: "bored", from: -0.1, lines: [
    "Nothing happened. I got all buttered up for this?",
    "Flat. This is less a rollercoaster, more a bench.",
    "The ride is moving. You'll just have to trust me.",
    "Perfectly balanced. Perfectly boring."] },
  { id: "uneasy", from: -0.5, lines: [
    "Down {p}. That's just the cart settling.",
    "Down {p}. We don't need to tell anyone.",
    "A small dip. Like guacamole.",
    "Down {p}. I blinked and missed it. Let's both say that."] },
  { id: "worried", from: -2, lines: [
    "Down {p}. The site's name was meant to be a joke.",
    "Down {p}. Put your hands up, it's more fun that way.",
    "Well, you did ask for a rollercoaster.",
    "Down {p}. Have you tried not looking?"] },
  { id: "panicking", from: -5, lines: [
    "Down {p}. I've dropped some popcorn over this.",
    "Down {p}. Smile! This is where they take the photo.",
    "Scream if you want to go slower.",
    "Down {p}. I'm fine. You're fine. Everything's fine."] },
  { id: "devastated", from: -Infinity, lines: [
    "Down {p}. Who designed this ride?!",
    "Down {p}. I've gone stale with worry.",
    "Down {p}. Is the ground meant to be that close?",
    "Deep breaths. The lap bar is there for a reason."] },
];

/** `change` is a fraction, so 0.039 is 3.9%. */
export function moodFor(change) {
  // Rounded like the percentage on the page, so the two always agree.
  const percent = Math.round(change * 1000) / 10;
  if (Math.abs(percent) < 0.1) return MOODS.find(m => m.id === "bored");
  return percent > 0 ? MOODS.find(m => percent >= m.from) : [...MOODS].reverse().find(m => m.from < 0 && percent <= nextUp(m));
}
// A falling mood covers everything from its own limit up to the milder mood's.
const nextUp = mood => MOODS[MOODS.indexOf(mood) - 1].from;

/** One mood brighter (1) or gloomier (-1), but never from happy to sad or back. */
export function nudge(mood, step) {
  const side = m => (m.id === "bored" ? 0 : m.from > 0 ? 1 : -1), other = MOODS[MOODS.indexOf(mood) - step];
  return other && side(other) === side(mood) ? other : mood;
}

/** Colours his face: greener the more you're up, redder the more you're down, deepest at 5%. */
export function blush(node, change) {
  const percent = Math.round(change * 1000) / 10, amount = percent ? 30 + 70 * Math.min(1, Math.abs(percent) / 5) : 0;
  node.style.setProperty("--blush", percent < 0 ? "var(--face-down)" : "var(--face-up)");
  node.style.setProperty("--blush-amount", `${Math.round(amount)}%`);
}

export function lineFor(mood, change, pick) {
  return mood.lines[pick % mood.lines.length].replace("{p}", `${Math.abs(change * 100).toFixed(1)}%`);
}

// What he mumbles when every market is shut
const MUMBLES = {
  up: ["Zzz… up {p}… zzz…", "Zzz… extra butter… zzz…", "Zzz… wheeee… zzz…"],
  down: ["Zzz… not the big drop… zzz…", "Zzz… down {p}… just a dream… zzz…", "Zzz… who greased the track… zzz…"],
  flat: ["Zzz… wake me if anything happens… zzz…", "Zzz… so… flat… zzz…"],
};
export function mumbleFor(change, pick) {
  const percent = Math.round(change * 1000) / 10, lines = MUMBLES[percent > 0 ? "up" : percent < 0 ? "down" : "flat"];
  return lines[pick % lines.length].replace("{p}", `${Math.abs(percent).toFixed(1)}%`);
}

/** He wears a Santa hat from 1 to 26 December. */
const festive = () => { const d = new Date(); return d.getMonth() === 11 && d.getDate() <= 26; };
function hat(kind) {
  return svg("g", { class: `hat ${kind}`, transform: "translate(60 34) scale(.78) translate(-60 -47)" }, svg("path", { class: "felt", d: "M35 40C40 16 58 2 76 6C90 9 98 20 101 32C92 24 86 24 82 28L85 40Z" }),
    svg("circle", { class: "fluff", cx: 102, cy: 34, r: 6.5 }), svg("rect", { class: "fluff", x: 29, y: 35, width: 62, height: 12, rx: 6 }));
}

const curve = (d, extra = {}) => svg("path", { class: "ink", d, ...extra });
function corn(x, y, size = 1, cls = "") {
  const g = svg("g", { class: `corn ${cls}`, transform: `translate(${x} ${y}) scale(${size})` });
  g.append(...[[-5, 1, 5], [5, 0, 5.5], [0, -5, 5.5], [1, 4, 4.5]].map(([cx, cy, r]) => svg("circle", { cx, cy, r })),
    svg("circle", { class: "butter", cx: 1, cy: 0, r: 2.6 }));
  return g;
}

const ARMS = {
  up: ["M34 82C22 76 17 64 14 50", "M86 82C98 76 103 64 106 50"],
  wave: ["M34 82C24 88 20 96 20 104", "M86 82C98 76 103 64 106 50"],
  down: ["M34 82C24 88 20 96 20 104", "M86 82C96 88 100 96 100 104"],
  cheeks: ["M34 88C22 98 28 104 40 92", "M86 88C98 98 92 104 80 92"],
};
const eyes = (dx = 0, dy = 0, r = 6, y = 77) => [50, 70].flatMap(x => [svg("circle", { class: "white", cx: x, cy: y, r }),
  svg("circle", { class: "pupil", cx: x + dx, cy: y + dy, r: r * 0.45 })]);
const brows = () => [curve("M45 73L54.5 68.5"), curve("M65.5 68.5L75 73")];
const sweat = (x, y) => svg("path", { class: "drop", d: `M${x} ${y}c4 6 5 8 5 10a5 5 0 0 1 -10 0c0 -2 1 -4 5 -10z` });
const mouth = (d, open) => svg("path", { class: open ? "mouth" : "ink", d });

const FACES = {
  ecstatic: { arms: "up", pop: "flying", face: () => [
    svg("path", { class: "shades", d: "M41 71H79L76 83Q69 87 62 79L60 76L58 79Q51 87 44 83Z" }), svg("path", { class: "glint", d: "M47 74L51 80M66 74L70 80" }),
    mouth("M48 89Q60 107 72 89Z", true)] },
  thrilled: { arms: "up", pop: "full", face: () => [curve("M44 79Q50 70 56 79"), curve("M64 79Q70 70 76 79"), mouth("M48 87Q60 106 72 87Z", true)] },
  happy: { arms: "wave", pop: "full", face: () => [...eyes(0, -1), mouth("M50 89Q60 99 70 89")] },
  pleased: { arms: "down", pop: "full", face: () => [...eyes(1, 0), mouth("M53 91Q61 96 68 90")] },
  bored: { arms: "down", pop: "full", face: () => [...eyes(0, 2), svg("path", { class: "lid", d: "M43 77A7 7 0 0 1 57 77ZM63 77A7 7 0 0 1 77 77Z" }), mouth("M53 93H67")] },
  uneasy: { arms: "down", pop: "full", face: () => [...eyes(2.5, 0), mouth("M52 94Q56 90 60 93T68 92"), sweat(86, 58)] },
  worried: { arms: "down", pop: "full", face: () => [...eyes(0, 1, 5.5, 81), ...brows(), mouth("M51 98Q60 90 69 98"), sweat(86, 58)] },
  panicking: { arms: "cheeks", pop: "spilling", face: () => [...eyes(0, 0, 6, 81), ...brows(), svg("ellipse", { class: "mouth", cx: 60, cy: 97, rx: 5.5, ry: 6.5 }), sweat(88, 56)] },
  devastated: { arms: "cheeks", pop: "spilled", face: () => [curve("M44 74L55 78L44 81"), curve("M76 74L65 78L76 81"), mouth("M49 98Q60 82 71 98Z", true),
    svg("path", { class: "tears", d: "M46 84C40 92 38 98 37 108M74 84C80 92 82 98 83 108" })] },
};

const SLEEPING = { arms: "down", pop: "full", face: () => [curve("M44 78Q50 84 56 78"), curve("M64 78Q70 84 76 78"), svg("ellipse", { class: "mouth", cx: 60, cy: 93, rx: 4, ry: 4.5 })] };

export function drawKernel(node, mood, asleep = false) {
  const { arms, pop, face } = asleep ? SLEEPING : FACES[mood.id];
  node.setAttribute("viewBox", "0 0 120 132");
  const box = svg("g", { class: "body" });
  for (let i = 0; i < 5; i++) {
    const [a, b, c, d] = [30 + 12 * i, 42 + 12 * i, 38 + 8.8 * (i + 1), 38 + 8.8 * i];
    box.append(svg("path", { class: i % 2 ? "card" : "stripe", d: `M${a} 52H${b}L${c} 116H${d}Z` }));
  }
  const heap = { full: 7, flying: 7, spilling: 5, spilled: 3 }[pop];
  const top = [[60, 46], [44, 47], [76, 47], [52, 39], [69, 39], [35, 49], [85, 49]].slice(0, heap).map(([x, y]) => corn(x, y));
  const loose = { full: [], flying: [[24, 26], [44, 14], [64, 20], [84, 10], [100, 30]], spilling: [[100, 66], [12, 74], [104, 121]],
    spilled: [[12, 122], [28, 126], [94, 126], [108, 121], [102, 72]] }[pop].map(([x, y]) => corn(x, y, 0.8, pop === "flying" ? "fly" : ""));
  node.replaceChildren(
    curve("M50 114V124M70 114V124", { class: "ink limb" }), curve("M43 126H52M68 126H77", { class: "ink limb" }),
    ...top, box, svg("path", { class: "ink", d: "M30 52H90L82 116H38Z" }), svg("ellipse", { class: "face", cx: 60, cy: 85, rx: 24, ry: 23 }),
    ...face(), ...ARMS[arms].map(d => curve(d, { class: "ink limb" })), ...loose);
  if (festive() || asleep) node.append(hat(festive() ? "santa" : "nightcap"));
  if (asleep) for (const [x, y, size] of [[98, 62, 13], [107, 50, 17]]) {
    const z = svg("text", { class: "zed", x, y, "font-size": size });
    z.textContent = "z";
    node.append(z);
  }
}

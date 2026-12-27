// wp-values.mjs: the axis of a bar or line chart, and how its values are written beside the bars and points: the size,
// the decimals and the side. Both writers draw what valueLabels says, so the PPTX and the HTML show the same numbers.

/** A "nice" axis: [min, max, step] covering the values with about 5 steps. */
export function niceAxis(values) {
  let lo = values.reduce((a, b) => Math.min(a, b), 0);
  let hi = values.reduce((a, b) => Math.max(a, b), 0);
  if (lo === hi) hi = lo + 1;
  const raw = (hi - lo) / 5;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  lo = Math.floor(lo / step) * step;
  hi = Math.ceil(hi / step) * step;
  return [lo, hi, step];
}

// The grid lines of both outputs: light, so a value written over one stays easy to read.
export const GRID = "D5D8DC";

// The plot of a chart slide in px at 96 dpi (13.333 in = 1280 px), the smaller of the two outputs' plots.
const PLOT = { w: 1016, h: 316 };
const POINTS = [12, 10]; // font sizes tried, in points
const PX = 96 / 72;
// Noto Sans advance widths in em.
const widthOf = (s) => Array.from(s).reduce((n, ch) => n + (/\d/.test(ch) ? 0.572 : ch === "-" ? 0.322 : 0.268), 0);

/** Decimals a value is written with; the noise of binary fractions (0.1 + 0.2) is not counted. */
function placesOf(v) {
  const [, frac = "", exp = 0] = /^-?\d+(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(String(Number(v.toPrecision(12)))) ?? [];
  return Math.min(20, Math.max(0, frac.length - Number(exp)));
}

/** A value as it is shown: thousands separated, always `decimals` places. */
export const valueText = (v, decimals) => v.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

/**
 * Which points of a line chart have their value below them ([series][point]), or null when values would overlap. A
 * value goes above its point. The lowest series of a label goes below when the one over it is too near, and so does
 * the bottom of a valley in a single line.
 */
function sidesOf(series, line) {
  const [lo, hi] = niceAxis(series.flatMap((s) => s.values));
  const up = (v) => ((v - lo) / (hi - lo)) * PLOT.h;
  const room = line + 8; // a value, the point's marker and a gap
  const below = series.map((s) => s.values.map(() => false));
  for (let i = 0; i < series[0].values.length; i++) {
    const at = series.map((s, k) => ({ k, y: up(s.values[i]) })).sort((a, b) => b.y - a.y);
    for (let n = 1; n < at.length; n++) {
      if (at[n - 1].y - at[n].y >= room) continue;
      if (n < at.length - 1 || at[n].y < room) return null;
      below[at[n].k][i] = true;
    }
    const [a, v, b] = [-1, 0, 1].map((d) => series[0].values[i + d]);
    if (series.length === 1 && a > v && b > v && up(v) >= room) below[0][i] = true;
  }
  return below;
}

/**
 * How the values of a bar or line chart are written: { pt, decimals, format (Excel number format), below }. null for a
 * pie (it shows percentages), and when the values would overlap at the smallest size.
 */
export function valueLabels({ kind, labels, series }) {
  if (kind === "pie") return null;
  const values = series.flatMap((s) => s.values);
  const decimals = Math.max(...values.map(placesOf));
  const widest = Math.max(...values.map((v) => widthOf(valueText(v, decimals))));
  const slot = PLOT.w / labels.length;
  // The bars of one label share 70% of its slot, so with several series a value has only its own bar's width.
  const free = kind === "bar" && series.length > 1 ? (slot * 0.7) / series.length : slot;
  for (const pt of POINTS.filter((p) => widest * p * PX + 2 <= free)) {
    const below = kind === "line" ? sidesOf(series, pt * PX * 1.2) : series.map((s) => s.values.map((v) => v < 0));
    if (below) return { pt, decimals, format: `#,##0${decimals ? `.${"0".repeat(decimals)}` : ""}`, below };
  }
  return null;
}

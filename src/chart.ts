// Playtime chart: one bar per local day, in hours. Plain SVG in Rocket's chart style (colours and
// text come from the CSS variables and .rc-* classes in styles.css). No library, no animation.

const SVG_NS = "http://www.w3.org/2000/svg";
const MIN_W = 320; // narrowest drawing; a hidden svg reports 0 wide
const H = 160; // matches .rc-svg height in styles.css
const PAD = { left: 40, right: 8, top: 10, bottom: 22 };

export interface DayBar {
  /** Local day, "YYYY-MM-DD". */
  key: string;
  seconds: number;
}

function el<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
  text?: string,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
  if (text !== undefined) node.textContent = text;
  return node;
}

/** "2h 05m", or "0m" before any play. */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds / 60));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}m`;
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

/** Top of the hour axis: a whole number of hours, at least 1. */
function axisTop(maxHours: number): number {
  if (maxHours <= 1) return 1;
  if (maxHours <= 2) return 2;
  if (maxHours <= 5) return 5;
  return Math.ceil(maxHours / 5) * 5;
}

/**
 * Draws the bars into `svg`, one viewBox unit per CSS pixel, so the text keeps its size at every window width.
 * Call again after a resize (main.ts does this with a ResizeObserver).
 */
export function drawPlaytime(svg: SVGSVGElement, days: DayBar[]): void {
  const W = Math.max(MIN_W, Math.round(svg.getBoundingClientRect().width) || MIN_W);
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.replaceChildren();

  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const maxSeconds = days.reduce((m, d) => Math.max(m, d.seconds), 0);

  if (maxSeconds === 0) {
    svg.appendChild(el("text", { x: W / 2, y: H / 2, "text-anchor": "middle" }, "No playtime yet"));
    return;
  }

  const top = axisTop(maxSeconds / 3600);
  const yOf = (hours: number) => PAD.top + plotH - (hours / top) * plotH;

  for (const tick of [0, top / 2, top]) {
    const y = yOf(tick);
    svg.appendChild(el("line", { class: "rc-grid", x1: PAD.left, x2: W - PAD.right, y1: y, y2: y }));
    svg.appendChild(el("text", { x: PAD.left - 6, y: y + 3.5, "text-anchor": "end" }, `${tick}h`));
  }

  const slot = plotW / days.length;
  const barW = Math.max(4, slot * 0.6);
  days.forEach((day, i) => {
    const x = PAD.left + i * slot + (slot - barW) / 2;
    const hours = day.seconds / 3600;
    if (hours > 0) {
      const y = yOf(hours);
      svg.appendChild(
        el("rect", { x, y, width: barW, height: PAD.top + plotH - y, rx: 2, style: "fill: var(--rc-1)" }),
      );
    }
    // Label every other day, and always the last one, so the labels never collide.
    if (i % 2 === 0 || i === days.length - 1) {
      svg.appendChild(
        el("text", { x: x + barW / 2, y: H - 6, "text-anchor": "middle" }, day.key.slice(5)),
      );
    }
  });
}

/** The last `count` local days, oldest first, with their playtime. */
export function lastDays(byDay: Record<string, number>, count: number, now: Date): DayBar[] {
  const out: DayBar[] = [];
  for (let back = count - 1; back >= 0; back--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);
    const key = dayKey(d);
    out.push({ key, seconds: byDay[key] ?? 0 });
  }
  return out;
}

/** Local day key, "YYYY-MM-DD". Same rule as electron/instances.ts dayKey. */
export function dayKey(at: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

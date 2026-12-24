/* The optics. A displacement map is a picture whose red and green say, for each pixel of the glass,
   from how far to the side the light really comes. The browser moves the backdrop by that amount. */

/** Rounded rectangle: distance to the edge (0 at the edge, grows inwards) and the direction that points out. */
function edge(x: number, y: number, w: number, h: number, r: number): [number, number, number] {
  const px = x - w / 2, py = y - h / 2;
  const qx = Math.abs(px) - (w / 2 - r), qy = Math.abs(py) - (h / 2 - r);
  const sx = px < 0 ? -1 : 1, sy = py < 0 ? -1 : 1;
  if (qx > 0 && qy > 0) {
    const l = Math.hypot(qx, qy) || 1;
    return [r - l, (qx / l) * sx, (qy / l) * sy];
  }
  return qx > qy ? [r - qx, sx, 0] : [r - qy, 0, sy];
}

/** How far a ray moves sideways through a rounded lip, by Snell's law with the index of glass. 0 at the edge, 1 where the lip ends. */
const INDEX = 1.5;
const SLOPE = Array.from({ length: 129 }, (_, i) => {
  const t = Math.min(0.995, Math.max(0.02, i / 128));
  const height = (1 - (1 - t) ** 4) ** 0.25;
  const angle = Math.atan((1 - t) ** 3 / (1 - (1 - t) ** 4) ** 0.75);
  return Math.tan(angle - Math.asin(Math.sin(angle) / INDEX)) * (0.35 + height);
});
const PEAK = Math.max(...SLOPE);
const bent = (t: number) => (t >= 1 ? 0 : SLOPE[Math.round(Math.max(0, t) * 128)]! / PEAK);

const canvasOf = (w: number, h: number) => Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) });

export interface Lens {
  w: number;
  h: number;
  radius: number;
  /** Width of the curved lip, px. */
  lip: number;
  /** Most that the light moves, px. */
  bend: number;
  /** Magnifies the middle: 1 is flat glass. */
  zoom: number;
}
const tiles = new Map<string, HTMLCanvasElement>();
/** Only the corners and one pixel of each side are computed; the rest is stretched, so a tall sidebar costs the same as a button. */
export function displacement({ w, h, radius, lip, bend, zoom }: Lens): { url: string; scale: number } {
  const r = Math.min(radius, w / 2, h / 2);
  const reach = (k: number) => (k / 2) * (1 - 1 / zoom);
  const scale = 2 * (bend + (zoom > 1 ? Math.max(reach(w), reach(h)) : 0));
  const byte = (v: number) => Math.round(128 + Math.max(-1, Math.min(1, v / (scale / 2))) * 127);
  const paint = (cw: number, ch: number) => {
    const c = canvasOf(cw, ch), g = c.getContext("2d")!, img = g.createImageData(c.width, c.height);
    for (let y = 0, i = 0; y < c.height; y++)
      for (let x = 0; x < c.width; x++, i += 4) {
        const [d, nx, ny] = edge(x + 0.5, y + 0.5, c.width, c.height, r);
        const b = d < 0 ? 0 : bent(d / lip) * bend;
        const zx = zoom > 1 ? (c.width / 2 - x - 0.5) * (1 - 1 / zoom) : 0, zy = zoom > 1 ? (c.height / 2 - y - 0.5) * (1 - 1 / zoom) : 0;
        img.data[i] = byte(zx - nx * b);
        img.data[i + 1] = byte(zy - ny * b);
        img.data[i + 2] = 128;
        img.data[i + 3] = 255;
      }
    g.putImageData(img, 0, 0);
    return c;
  };
  const cut = Math.ceil(Math.max(r, lip)) + 1;
  if (zoom > 1 || w <= cut * 2 + 1 || h <= cut * 2 + 1) return { url: paint(w, h).toDataURL(), scale };
  const key = [r, lip, bend].join();
  let tile = tiles.get(key);
  if (!tile) tiles.set(key, (tile = paint(cut * 2 + 1, cut * 2 + 1)));
  const out = canvasOf(w, h), g = out.getContext("2d")!;
  g.imageSmoothingEnabled = false;
  const from = [0, cut, cut + 1], size = [cut, 1, cut];
  const xs = [0, cut, out.width - cut], ys = [0, cut, out.height - cut], ws = [cut, out.width - cut * 2, cut], hs = [cut, out.height - cut * 2, cut];
  for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) g.drawImage(tile, from[i]!, from[j]!, size[i]!, size[j]!, xs[i]!, ys[j]!, ws[i]!, hs[j]!);
  return { url: out.toDataURL(), scale };
}

const rims = new Map<string, string>();
/** The bright line. It is strong where the edge looks at the light, comes back softer on the far side, and is nearly gone between the two. */
export function rim(radius: number, light: number): string {
  const key = `${radius},${light}`;
  const had = rims.get(key);
  if (had) return had;
  const k = 2, n = (radius * 2 + 2) * k, c = canvasOf(n, n), g = c.getContext("2d")!, img = g.createImageData(n, n);
  const lx = Math.cos((light * Math.PI) / 180), ly = -Math.sin((light * Math.PI) / 180);
  for (let y = 0, i = 0; y < n; y++)
    for (let x = 0; x < n; x++, i += 4) {
      const [dk, nx, ny] = edge(x + 0.5, y + 0.5, n, n, radius * k);
      const d = dk / k;
      if (d < -0.5) continue;
      const f = nx * lx + ny * ly;
      const lit = f > 0 ? f ** 1.4 : 0.62 * (-f) ** 2;
      const line = Math.max(0, Math.min(1, d + 0.5)) * Math.max(0, Math.min(1, 1.75 - d));
      const glow = d > 0 ? Math.exp(-d / 3.2) * 0.3 : 0;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
      img.data[i + 3] = Math.round(255 * Math.min(1, (0.1 + 0.9 * lit) * line + lit * glow));
    }
  g.putImageData(img, 0, 0);
  const url = `url(${c.toDataURL()})`;
  rims.set(key, url);
  return url;
}

// PROTOTYPE, throwaway. Glass that bends what passes under its edge: a displacement map drawn for each pane's own size.
window.LENS = (() => {
  const NS = "http://www.w3.org/2000/svg",
    made = new Map();
  function map(w, h, r, bezel) {
    // red pushes sideways, green up and down; flat grey in the middle leaves things where they are
    const k = Math.min(1, 700 / Math.max(w, h)),
      W = Math.max(2, Math.round(w * k)),
      H = Math.max(2, Math.round(h * k)),
      c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    const g = c.getContext("2d"),
      im = g.createImageData(W, H),
      d = im.data,
      hx = w / 2 - r,
      hy = h / 2 - r;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const px = (x + 0.5) / k - w / 2,
          py = (y + 0.5) / k - h / 2,
          ax = Math.abs(px) - hx,
          ay = Math.abs(py) - hy;
        const out = Math.hypot(Math.max(ax, 0), Math.max(ay, 0)),
          dist = r - out - Math.min(Math.max(ax, ay), 0); // from the rim inwards
        let nx = 0,
          ny = 0;
        if (ax > 0 && ay > 0) {
          nx = (ax / out) * Math.sign(px);
          ny = (ay / out) * Math.sign(py);
        } else if (ax > ay) nx = Math.sign(px);
        else ny = Math.sign(py);
        const t = Math.min(1, Math.max(0, dist / bezel)),
          m = Math.pow(1 - t, 2.2),
          i = (y * W + x) * 4;
        d[i] = 128 - nx * m * 127;
        d[i + 1] = 128 - ny * m * 127;
        d[i + 2] = 128;
        d[i + 3] = 255;
      }
    g.putImageData(im, 0, 0);
    return c.toDataURL();
  }
  const el = (n, a) => {
    const e = document.createElementNS(NS, n);
    for (const k in a) e.setAttribute(k, a[k]);
    return e;
  };
  function fit(node, id, { r, bezel = 20, pull = 46, blur = 5 }) {
    const w = node.offsetWidth,
      h = node.offsetHeight;
    if (!w || !h) return;
    const R = Math.min(r, w / 2, h / 2),
      key = [w, h, R, bezel, pull, blur].join();
    node.style.setProperty("--lens", `url(#${id})`);
    if (made.get(id) === key) return;
    made.set(id, key);
    document.getElementById(id)?.remove();
    const f = el("filter", {
      id,
      filterUnits: "userSpaceOnUse",
      primitiveUnits: "userSpaceOnUse",
      x: 0,
      y: 0,
      width: w,
      height: h,
      "color-interpolation-filters": "sRGB",
    });
    f.append(
      el("feGaussianBlur", { in: "SourceGraphic", stdDeviation: blur, result: "soft" }),
      el("feImage", {
        href: map(w, h, R, Math.min(bezel, w / 2, h / 2)),
        x: 0,
        y: 0,
        width: w,
        height: h,
        preserveAspectRatio: "none",
        result: "map",
      }),
      el("feDisplacementMap", { in: "soft", in2: "map", scale: pull, xChannelSelector: "R", yChannelSelector: "G" }),
    );
    document.getElementById("lenses").append(f);
  }
  return { fit };
})();

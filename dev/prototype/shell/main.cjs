// Spike: a Crew window that paints the desktop wallpaper itself (opaque window, no vibrancy).
// Run: node_modules/.bin/electron dev/prototype/shell/main.cjs [--x= --y= --w= --h= --shot=path.png]
const { app, BrowserWindow, Menu, screen } = require("electron");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const arg = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || "").slice(k.length + 3) || null;
const CACHE = path.join(__dirname, ".cache");
// One fixed place for the real lights, both sidebar states: top of the buttons' frame, so that the circles centre on y=32 (the sheet header's centre line).
const TRAFFIC_Y = 14; // header row 44px (--hh in index.html): its centre line is y=22, and the circles centre on TRAFFIC_Y + 8
const run = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8", timeout: 20000, stdio: ["ignore", "pipe", "ignore"] }).trim();
const mtime = (p) => { try { return fs.statSync(p).mtimeMs; } catch { return 0; } };

// Python only to read the binary plist (nested "data" values are plists themselves).
const PLIST_PY = `
import plistlib, json, sys
def unwrap(o):
    if isinstance(o, dict): return {k: unwrap(v) for k, v in o.items()}
    if isinstance(o, list): return [unwrap(v) for v in o]
    if isinstance(o, bytes):
        try: return unwrap(plistlib.loads(o))
        except Exception: return None
    return o
d = unwrap(plistlib.load(open(sys.argv[1], 'rb')))
def pick(n):
    c = (n or {}).get('Linked') or (n or {}).get('Desktop') or {}
    c = c.get('Content', {}).get('Choices', [])
    return c[0] if c else None
choice = None
for key in ('AllSpacesAndDisplays', 'SystemDefault'):
    choice = pick(d.get(key))
    if choice: break
print(json.dumps(choice, default=str))
`;

// Returns a still image path Chromium can't necessarily read yet (png/jpg/heic) or null.
function wallpaperSource() {
  // 1) The real config. NSWorkspace/System Events can be stale (answer DefaultDesktop.heic) for aerial/dynamic.
  try {
    const plist = path.join(os.homedir(), "Library/Application Support/com.apple.wallpaper/Store/Index.plist");
    const choice = JSON.parse(run("python3", ["-I", "-c", PLIST_PY, plist]) || "null");
    if (choice) {
      const prov = choice.Provider || "";
      const id = choice.Configuration && choice.Configuration.assetID;
      if (prov.includes("aerials") && id) {
        // Aerials are videos: take the first frame with Quick Look (no permission), else the tiny snapshot.
        const base = "/Library/Application Support/com.apple.idleassetsd";
        for (const d of fs.existsSync(`${base}/Customer`) ? fs.readdirSync(`${base}/Customer`) : []) {
          const mov = `${base}/Customer/${d}/${id}.mov`;
          if (fs.existsSync(mov)) return { path: mov, kind: "video" };
        }
        const snap = `${base}/snapshots/asset-preview-${id}.jpg`;
        if (fs.existsSync(snap)) return { path: snap, kind: "image" };
      }
      for (const f of choice.Files || []) {
        const u = typeof f === "string" ? f : f.relative || f.url;
        if (u && u.startsWith("file://")) {
          const p = decodeURIComponent(new URL(u).pathname);
          if (fs.existsSync(p) && fs.statSync(p).isFile()) return { path: p, kind: "image" };
        }
      }
    }
  } catch (e) { console.log("plist route failed:", e.message); }
  // 2) NSWorkspace via JXA (truthful for plain pictures).
  try {
    const p = run("osascript", ["-l", "JavaScript", "-e", 'ObjC.import("AppKit"); $.NSWorkspace.sharedWorkspace.desktopImageURLForScreen($.NSScreen.mainScreen).path.js']);
    if (p && fs.existsSync(p) && fs.statSync(p).isFile()) return { path: p, kind: "image" };
  } catch (e) { console.log("jxa route failed:", e.message); }
  return null;
}

let last = { key: null, out: null };
function wallpaperFile() {
  const src = wallpaperSource();
  if (!src) return null;
  const key = `${src.path}@${mtime(src.path)}`;
  if (last.key === key && last.out && fs.existsSync(last.out)) return last.out;
  fs.mkdirSync(CACHE, { recursive: true });
  const out = path.join(CACHE, `wall-${Buffer.from(key).toString("base64url").slice(-24)}.jpg`);
  if (!fs.existsSync(out)) {
    let still = src.path;
    if (src.kind === "video") {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "crewwall-"));
      run("qlmanage", ["-t", "-s", "3000", "-o", tmp, src.path]);
      still = path.join(tmp, fs.readdirSync(tmp)[0]);
    }
    run("sips", ["-s", "format", "jpeg", "-Z", "3000", still, "--out", out]);
  }
  const soft = out.replace(/\.jpg$/, ".soft.jpg"); // tiny copy: the browser upscales it, so it is already blurred
  if (!fs.existsSync(soft)) run("sips", ["-s", "format", "jpeg", "-Z", "96", out, "--out", soft]);
  last = { key, out, soft };
  return out;
}

async function pushWall(win) {
  if (win.isDestroyed()) return;
  let file = null;
  try { file = wallpaperFile(); } catch (e) { console.log("wallpaper failed:", e.message); }
  const js = file
    ? `{const w=new URLSearchParams(location.search).get("wall"); if(w==="mine") document.documentElement.dataset.wall="mine";}document.documentElement.style.setProperty("--custom-wall",'url("file://${encodeURI(file)}")');document.documentElement.style.setProperty("--soft-wall",'url("file://${encodeURI(last.soft)}")');`
    : `document.documentElement.dataset.wall="none";`;
  await win.webContents.executeJavaScript(js).catch(() => {});
}

// New: the renderer follows the window itself. Main only tells it which display it is on, and only when that changes.
let sentDisplay = "";
function pushDisplay(win, force) {
  if (win.isDestroyed()) return;
  const d = screen.getDisplayMatching(win.getBounds()).bounds;
  const key = `${d.x},${d.y},${d.width},${d.height}`;
  if (!force && key === sentDisplay) return;
  sentDisplay = key;
  win.webContents.executeJavaScript(`window.__geo && window.__geo(${JSON.stringify({ x: d.x, y: d.y, w: d.width, h: d.height })})`).catch(() => {});
}

// Live reload: .css hot-swaps the stylesheets; anything else reloads the page (debounced, one reload per burst).
function startLiveReload(win) {
  const ignored = (f) => !f || path.basename(f) === "main.cjs" || /(^|[\\/])\./.test(f) || f.startsWith(".cache") || /(~|\.swp|\.swx|\.tmp|\.bak)$/.test(f) || /^\d+$/.test(path.basename(f));
  let timer = null, needReload = false, needCss = false;
  const flush = () => {
    timer = null;
    if (win.isDestroyed()) return;
    if (needReload) {
      console.log("[live] reload");
      win.webContents.reloadIgnoringCache();
    } else if (needCss) {
      console.log("[live] css");
      win.webContents.executeJavaScript(
        `document.querySelectorAll('link[rel~="stylesheet"]').forEach(l=>{const u=new URL(l.href);u.searchParams.set("_live",Date.now());l.href=u.toString();})`
      ).catch(() => {});
    }
    needReload = needCss = false;
  };
  const onChange = (dir) => (_ev, f) => {
    f = f ? String(f) : "";
    const rel = dir ? path.join(dir, f) : f;
    if (ignored(f) || ignored(rel)) return;
    if (/\.css$/i.test(f)) needCss = true; else needReload = true;
    clearTimeout(timer);
    timer = setTimeout(flush, 400);
  };
  for (const dir of ["", "marks"]) {
    try { fs.watch(path.join(__dirname, dir), onChange(dir)); } catch (e) { console.log("[live] watch failed", dir, e.message); }
  }
  console.log("[live] watching");
}

app.whenReady().then(async () => {
  // Minimal menu: the default one binds Cmd+W (Close Window), reload keys, etc., which the page needs for itself.
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: app.name, submenu: [{ role: "hide" }, { type: "separator" }, { role: "quit" }] },
    { label: "Edit", submenu: [{ role: "undo" }, { role: "redo" }, { type: "separator" }, { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" }] },
    { label: "View", submenu: [{ role: "toggleDevTools", accelerator: "Alt+Cmd+I" }] },
  ]));
  console.log("[menu]", Menu.getApplicationMenu().items.map((m) => `${m.label}: ` + m.submenu.items.map((i) => `${i.role || i.label}${i.accelerator ? "(" + i.accelerator + ")" : ""}`).join(", ")).join(" | "));
  const shot = arg("shot");
  const quiet = !!shot; // measurement runs never show a window or a Dock icon
  if (quiet) app.dock && app.dock.hide();
  const x = arg("x"), y = arg("y");
  const win = new BrowserWindow({
    width: +(arg("w") || 1280), height: +(arg("h") || 800),
    ...(x !== null && y !== null ? { x: +x, y: +y } : {}),
    show: !quiet,
    titleBarStyle: "hiddenInset", trafficLightPosition: { x: 16, y: TRAFFIC_Y },
    backgroundColor: "#6f7c86", // opaque
    webPreferences: { contextIsolation: true, backgroundThrottling: false },
  });
  win.on("move", () => pushDisplay(win));
  screen.on("display-metrics-changed", () => pushDisplay(win, true));
  // Debug hook for measuring the real lights on a real screenshot: where the window is, in screen points.
  const writeBounds = () => {
    try {
      fs.mkdirSync(CACHE, { recursive: true });
      fs.writeFileSync(path.join(CACHE, "bounds.json"), JSON.stringify({ bounds: win.getBounds(), content: win.getContentBounds(), display: screen.getDisplayMatching(win.getBounds()).bounds, scale: screen.getDisplayMatching(win.getBounds()).scaleFactor }));
    } catch {}
  };
  win.on("move", writeBounds); win.on("resize", writeBounds); win.webContents.on("did-finish-load", writeBounds);
  win.on("focus", () => pushWall(win)); // wallpaper or Space may have changed
  const params = new URLSearchParams({ shell: "electron" });
  for (const [k, v] of new URLSearchParams(arg("q") || "")) params.set(k, v);
  if (shot) params.set("shot", "1");
  await win.loadFile(path.join(__dirname, "index.html"), { search: params.toString() });
  await pushWall(win);
  pushDisplay(win, true);

  if (!quiet) startLiveReload(win);

  if (shot) {
    setTimeout(async () => {
      const crop = arg("crop"); // x,y,w,h in css pixels: a zoomed look at one corner
      const [cx, cy, cw, ch] = crop ? crop.split(",").map(Number) : [];
      const img = await win.webContents.capturePage(crop ? { x: cx, y: cy, width: cw, height: ch } : undefined);
      fs.writeFileSync(shot, img.toPNG());
      console.log("shot", shot);
      console.log("check", await win.webContents.executeJavaScript("JSON.stringify(window.__checkHeader())"));
      app.quit();
    }, 800);
  }
});
app.on("window-all-closed", () => app.quit());

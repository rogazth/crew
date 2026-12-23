import { Dialog } from "@base-ui/react/dialog";
import { ChevronLeftIcon, ChevronRightIcon, ImageOffIcon, MinusIcon, PlusIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { FileTypeIcon } from "../../chrome/FileTypeIcon";
import { useFileGone, useImage } from "../../hooks/useImage";
import type { Upload } from "../../hooks/useUploads";
import { extensionOf, formatBytes, isImage } from "../../lib/attachments";
import type { AttachedFile } from "../../lib/blocks";
import { goneText, titleOf } from "../../lib/goneFile";
import { ActionMenu } from "../../chrome/ActionMenu";
import { filesHost } from "../../lib/host";
import type { MenuEntry, MenuPoint } from "../../lib/menu";
import { useChatEnv } from "./context";
import { FilePreview } from "./FilePreview";
import { bytesOf, downloadBytes } from "../../lib/filePreview";

type Props = {
  files: AttachedFile[];
  onRemove?: (path: string) => void;
  /** Files still on their way to where the agent reads them: in the composer, and under a message that waits for them. */
  uploads?: Upload[];
  onDismissUpload?: (id: number) => void;
  /** Inside the ink bubble chips are a lighter ink, not a darker card. */
  onInk?: boolean;
  /** The user's own message: every file a small square at the bubble's side, an image cropped, anything else its type's icon. */
  tiles?: boolean;
};

/** Which ends of the composer's scrolling strip have more past them; the stylesheet fades those. */
function useScrollFade(active: boolean, count: number) {
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = strip.current;
    if (!el || !active) return;
    const read = () => {
      el.toggleAttribute("data-fade-start", el.scrollLeft > 1);
      el.toggleAttribute("data-fade-end", el.scrollWidth - el.scrollLeft - el.clientWidth > 1);
    };
    read();
    el.addEventListener("scroll", read, { passive: true });
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => {
      el.removeEventListener("scroll", read);
      watch.disconnect();
    };
  }, [active, count]);
  return strip;
}

/** What every file's pill shares: a file a tool showed, under its row. */
const PILL = "inline-flex h-7 max-w-[240px] items-center gap-1.5 rounded-full px-2.5 text-[12px] leading-4 shadow-[inset_0_0_0_1px_var(--color-hairline)]";

/**
 * One strip for the composer and the sent turn. In the composer an image is
 * a square of itself and anything else a short card, its type's icon, its
 * name and its size, in one row that scrolls. Your own message shows them
 * the same way, without the X. An image a tool showed is drawn at size.
 * Every one of them opens: an image in the image viewer, anything else in
 * the file viewer.
 */
export function AttachmentStrip({ files, onRemove, onInk, tiles = false, uploads = [], onDismissUpload }: Props) {
  const images = files.filter(isImage);
  const others = files.filter((file) => !isImage(file));
  const [open, setOpen] = useState<number | null>(null);
  // Any other file opens in the file viewer.
  const [previewing, setPreviewing] = useState<AttachedFile | null>(null);
  const inComposer = onRemove !== undefined;
  const strip = useScrollFade(inComposer, files.length + uploads.length);
  // A viewer closed from the composer hands the caret back to it, not the card that opened it (which would wear a focus ring).
  const returnFocus = () => (inComposer ? (strip.current?.closest("form")?.querySelector<HTMLElement>(".cm-content") ?? null) : null);
  if (files.length === 0 && uploads.length === 0) return null;
  return (
    <div ref={strip} {...(inComposer ? { "data-composer-strip": "" } : {})} className={`flex flex-wrap items-center gap-2 ${tiles ? "justify-end" : ""}`}>
      {tiles || inComposer
        ? files.map((file) => {
            const remove = onRemove ? { onRemove: () => onRemove(file.path) } : {};
            return isImage(file) ? (
              <ImageCard key={file.path} file={file} onOpen={() => setOpen(images.indexOf(file))} {...remove} />
            ) : (
              <FileCard key={file.path} file={file} onOpen={() => setPreviewing(file)} {...remove} />
            );
          })
        : [
            ...images.map((file, index) => <Thumbnail key={file.path} file={file} onOpen={() => setOpen(index)} />),
            ...others.map((file) => <FilePill key={file.path} file={file} onOpen={() => setPreviewing(file)} onInk={onInk === true} />),
          ]}
      {uploads.map((upload) => (
        <UploadCard key={upload.id} upload={upload} {...(onDismissUpload ? { onDismiss: () => onDismissUpload(upload.id) } : {})} />
      ))}
      {previewing && (
        <FilePreview
          file={previewing}
          returnFocus={returnFocus}
          onClose={() => setPreviewing(null)}
        />
      )}
      {open !== null && images.length > 0 && (
        <Lightbox images={images} index={Math.min(open, images.length - 1)} onIndex={setOpen} onClose={() => setOpen(null)} returnFocus={returnFocus} />
      )}
    </div>
  );
}

/** What the composer's image squares and file cards share: the same height, a hairline, an X in the corner on hover. */
const CARD = "group/att relative h-14 shrink-0 overflow-hidden rounded-xl bg-card shadow-[inset_0_0_0_1px_var(--color-hairline)]";

/** The X on a composer card's corner: there on hover or focus, always once something failed. */
function CornerX({ label, title = "Remove", shown = false, onClick }: { label: string; title?: string; shown?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={title}
      onClick={onClick}
      className={`absolute top-1 right-1 z-[1] grid size-[18px] place-items-center rounded-full bg-[color-mix(in_oklab,var(--color-text)_78%,transparent)] text-canvas transition-opacity group-hover/att:opacity-100 focus-visible:opacity-100 ${shown ? "opacity-100" : "opacity-0"}`}
    >
      <XIcon className="size-3" strokeWidth={2.5} />
    </button>
  );
}

/** A long name keeps its end: the middle gives way, the extension stays. */
function FileName({ name, className = "" }: { name: string; className?: string }) {
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 && name.length - dot <= 8 ? name.slice(dot) : "";
  const stem = ext ? name.slice(0, dot) : name;
  return (
    <span className={`flex min-w-0 ${className}`}>
      <span className="min-w-0 truncate">{stem}</span>
      {ext && <span className="shrink-0">{ext}</span>}
    </span>
  );
}

/** What a card says under a file's name: its size when known, else what kind of file it is. */
function detailOf(file: AttachedFile): string {
  if (file.size !== undefined) return formatBytes(file.size);
  const ext = extensionOf(file.name);
  return ext ? ext.toUpperCase() : "File";
}

/** In an image's box once the image is gone: a quiet word, or its icon alone where there is no room for one. */
export function GoneImage({ path, small = false }: { path: string; small?: boolean }) {
  return (
    <span data-gone className="flex size-full flex-col items-center justify-center gap-1.5 px-2 text-center text-[12px] leading-4 text-text-muted">
      <ImageOffIcon aria-hidden className={small ? "size-4 opacity-70" : "size-5 opacity-70"} />
      {!small && <span>{goneText(path, "image").line}</span>}
    </span>
  );
}

/** An image: a square of the image itself. */
function ImageCard({ file, onOpen, onRemove }: { file: AttachedFile; onOpen: () => void; onRemove?: () => void }) {
  const { src, gone } = useImage(file.path, useChatEnv());
  return (
    <span title={titleOf(file, gone)} data-file-chip className={`${CARD} w-14`}>
      <button type="button" onClick={onOpen} aria-label={`Open ${titleOf(file, gone)}`} className="grid size-full place-items-center">
        {src ? <img src={src} alt="" draggable={false} className="size-full object-cover" /> : gone ? <GoneImage path={file.path} small /> : <FileTypeIcon name={file.name} className="size-6" />}
      </button>
      {onRemove && <CornerX label={`Remove ${file.name}`} onClick={onRemove} />}
    </span>
  );
}

/** The body of a file's card: its icon in a well, its name over a muted line. */
function CardBody({ name, detail, danger = false }: { name: string; detail: string; danger?: boolean }) {
  return (
    <>
      <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-fill">
        <FileTypeIcon name={name} className="size-5" />
      </span>
      <span className="flex min-w-0 flex-col gap-0.5 text-left">
        <FileName name={name} className="text-[13px] leading-[17px] text-text" />
        <span className={`truncate text-[11.5px] leading-[15px] tabular-nums ${danger ? "text-danger" : "text-text-muted"}`}>{detail}</span>
      </span>
    </>
  );
}

/** Any other file: a short card, its type's icon, its name and its size. */
export function FileCard({ file, onOpen, onRemove }: { file: AttachedFile; onOpen: () => void; onRemove?: () => void }) {
  const gone = useFileGone(file.path, useChatEnv());
  // The name, not the path: a sent or attached file lives in a folder of Crew's own that tells the reader nothing.
  return (
    <span title={titleOf(file, gone)} data-file-chip className={`${CARD} max-w-60 min-w-40`}>
      <button type="button" onClick={onOpen} aria-label={`Open ${titleOf(file, gone)}`} className={`flex size-full items-center gap-2.5 pl-2 ${onRemove ? "pr-6" : "pr-3"}`}>
        <CardBody name={file.name} detail={gone ? goneText(file.path).label : detailOf(file)} />
      </button>
      {onRemove && <CornerX label={`Remove ${file.name}`} onClick={onRemove} />}
    </span>
  );
}

function percentOf(upload: Upload): number {
  return upload.size > 0 ? Math.min(100, Math.round((upload.sent / upload.size) * 100)) : 0;
}

/** How far an upload has come, along the bottom of its card or tile. */
function UploadBar({ upload }: { upload: Upload }) {
  if (upload.error !== undefined) return null;
  return (
    <span aria-hidden className="absolute inset-x-0 bottom-0 h-[3px] bg-hairline">
      <span className="block h-full bg-accent transition-[width]" style={{ width: `${percentOf(upload)}%` }} />
    </span>
  );
}

/** A file on its way to where the agent can read it: how far it is, or why it stopped. The X cancels it, or clears it once failed. */
function UploadCard({ upload, onDismiss }: { upload: Upload; onDismiss?: () => void }) {
  const failed = upload.error !== undefined;
  const title = failed ? upload.error : `${upload.name}: ${formatBytes(upload.sent)} of ${formatBytes(upload.size)}`;
  const x = onDismiss && (
    <CornerX label={`${failed ? "Dismiss" : "Cancel upload of"} ${upload.name}`} title={failed ? "Dismiss" : "Cancel upload"} shown={failed} onClick={onDismiss} />
  );
  if (upload.preview && !failed) {
    return (
      <span title={title} data-uploading className={`${CARD} w-14`}>
        <img src={upload.preview} alt="" draggable={false} className="size-full object-cover opacity-60" />
        {x}
        <UploadBar upload={upload} />
      </span>
    );
  }
  return (
    <span title={title} data-uploading className={`${CARD} flex max-w-60 min-w-40 items-center gap-2.5 pl-2 ${onDismiss ? "pr-6" : "pr-3"} ${failed ? "shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--color-danger)_45%,transparent)]" : ""}`}>
      <CardBody name={upload.name} detail={failed ? "Couldn't upload" : `Uploading ${percentOf(upload)}%`} danger={failed} />
      {x}
      <UploadBar upload={upload} />
    </span>
  );
}

/**
 * An image a tool showed, in a box of one size whether it has loaded or not:
 * the image arrives a tick after the row mounts, and a box that changed size
 * then would move everything under it, and cut short a panel opening onto it.
 */
function Thumbnail({ file, onOpen }: { file: AttachedFile; onOpen: () => void }) {
  const { src, gone } = useImage(file.path, useChatEnv());
  return (
    <button
      type="button"
      onClick={onOpen}
      title={titleOf(file, gone)}
      aria-label={`Open ${titleOf(file, gone)}`}
      className="inline-flex h-40 w-60 shrink-0 overflow-hidden rounded-lg bg-card focus-visible:ring-[1.5px] focus-visible:ring-focus/50 focus-visible:outline-none"
    >
      {src ? <img src={src} alt={file.name} className="block size-full object-contain" /> : gone ? <GoneImage path={file.path} /> : null}
    </button>
  );
}

function FilePill({ file, onOpen, onInk }: { file: AttachedFile; onOpen: () => void; onInk?: boolean }) {
  const gone = useFileGone(file.path, useChatEnv());
  return (
    <span title={gone ? titleOf(file, gone) : file.path} data-file-chip className={`${PILL} ${onInk ? "crew-chip-on-ink" : "bg-card"}`}>
      <button type="button" onClick={onOpen} aria-label={`Open ${file.name}`} className="flex min-w-0 items-center gap-1.5 outline-none focus-visible:underline">
        <FileTypeIcon name={file.name} className="size-3.5" />
        <span className="min-w-0 truncate">{file.name}</span>
        {(gone || file.size !== undefined) && <span className="shrink-0 opacity-60">{gone ? goneText(file.path).label : formatBytes(file.size!)}</span>}
      </button>
    </span>
  );
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 8;
const ZOOM_STEP = 1.5;
/** How far a click zooms in. */
const CLICK_ZOOM = 2.5;
/** How far an arrow key moves a zoomed image. */
const PAN_PX = 80;

type View = { scale: number; x: number; y: number };

/** Where a pointer is, from the viewport's centre: the image's own centre at rest. */
function fromCentre(event: { clientX: number; clientY: number }) {
  return { x: event.clientX - innerWidth / 2, y: event.clientY - innerHeight / 2 };
}
const AT_REST: View = { scale: 1, x: 0, y: 0 };

/** The view zoomed to `scale`, keeping the point `at` (from the viewport's centre) where it is on screen. */
function zoomTo(view: View, scale: number, at = { x: 0, y: 0 }): View {
  const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale));
  if (next === MIN_ZOOM) return AT_REST;
  const k = next / view.scale;
  return { scale: next, x: at.x - (at.x - view.x) * k, y: at.y - (at.y - view.y) * k };
}

/** The bytes of a `data:` URL: the window's policy lets it draw them, not fetch them. */
function blobOf(src: string): Blob {
  const mime = /^data:([^;,]+)/.exec(src)?.[1] ?? "application/octet-stream";
  return new Blob([bytesOf(src.slice(src.indexOf(",") + 1))], { type: mime });
}

/** The image on the clipboard, as a PNG: what every app pastes. */
async function copyImage(src: string): Promise<void> {
  const blob = blobOf(src);
  let png = blob;
  if (blob.type !== "image/png") {
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
    bitmap.close();
    png = await new Promise<Blob>((resolve, reject) => canvas.toBlob((out) => (out ? resolve(out) : reject(new Error("No PNG"))), "image/png"));
  }
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
}

const IMAGE_MENU: MenuEntry[] = [
  { id: "copy", label: "Copy image", icon: "copy" },
  { id: "save", label: "Save image", icon: "download" },
];

/** How far a press may travel and still be a click. */
const CLICK_SLOP = 3;

/**
 * The image at rest, on a dim scrim, held back from the edges. A click zooms
 * in where it lands and the next click zooms back out; it also zooms with the
 * buttons, + and −, a pinch or ⌘ and the wheel. It drags: zoomed in, to look
 * around; at rest it follows the hand and settles back. Zoomed, the arrows
 * move it; otherwise they walk the strip. A right click copies or saves it.
 * 0 puts it back, Escape and the scrim close.
 */
export function Lightbox({
  images,
  index,
  onIndex,
  onClose,
  returnFocus,
}: {
  images: AttachedFile[];
  index: number;
  onIndex: (index: number) => void;
  onClose: () => void;
  /** Where the focus goes once it closes; nowhere when absent, so the thumbnail that opened it wears no ring. */
  returnFocus?: () => HTMLElement | null;
}) {
  const file = images[index]!;
  const { src: loaded, gone } = useImage(file.path, useChatEnv());
  // Moving to another image keeps the last one up until the next has loaded: the switch is a cut, never a blank.
  const [held, setHeld] = useState<string | null>(null);
  if (loaded && loaded !== held) setHeld(loaded);
  const src = gone ? null : (loaded ?? held);
  // Opened a beat after it mounts, so it fades in; closing lets it fade out before the caller drops it.
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setOpen(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  const close = () => setOpen(false);
  const many = images.length > 1;
  const [view, setView] = useState<View>(AT_REST);
  // Another image starts whole.
  const [shown, setShown] = useState(index);
  if (shown !== index) {
    setShown(index);
    setView(AT_REST);
  }
  const zoomed = view.scale > MIN_ZOOM;
  const drag = useRef<{ x: number; y: number; from: View; moved: boolean } | null>(null);
  // The right click's menu, and a word in the bar once it copied.
  const [menu, setMenu] = useState<{ point: MenuPoint; host: Element | null } | null>(null);
  const [copied, setCopied] = useState<"copied" | "saved" | "failed" | null>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  // A press that only closes the menu does nothing else: no zoom, no closing the viewer.
  const withMenu = useRef(false);
  // While the hand moves it, the image follows at once instead of easing after it.
  const [dragging, setDragging] = useState(false);
  // The keys are the viewer's, not the first button's: Enter would reset the zoom.
  const popup = useRef<HTMLDivElement>(null);
  const prev = () => onIndex((index - 1 + images.length) % images.length);
  const next = () => onIndex((index + 1) % images.length);
  const zoomBy = (factor: number) => setView((v) => zoomTo(v, v.scale * factor));

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // The menu's keys are its own.
      if (event.metaKey || event.ctrlKey || event.altKey || menu) return;
      const pan = { ArrowLeft: [PAN_PX, 0], ArrowRight: [-PAN_PX, 0], ArrowUp: [0, PAN_PX], ArrowDown: [0, -PAN_PX] }[event.key];
      if (pan && zoomed) {
        event.preventDefault();
        setView((v) => ({ ...v, x: v.x + pan[0]!, y: v.y + pan[1]! }));
      } else if (event.key === "ArrowLeft" && many) prev();
      else if (event.key === "ArrowRight" && many) next();
      else if (event.key === "+" || event.key === "=") zoomBy(ZOOM_STEP);
      else if (event.key === "-" || event.key === "_") zoomBy(1 / ZOOM_STEP);
      else if (event.key === "0") setView(AT_REST);
      else return;
      event.preventDefault();
    };
    // Captured: the popup stops arrow keys from bubbling past itself.
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  });

  const onWheel = (event: React.WheelEvent) => {
    // A trackpad pinch arrives as a wheel with ctrl held; ⌘ and the wheel zooms too.
    if (event.ctrlKey || event.metaKey) {
      const at = fromCentre(event);
      // A pinch sends small steps; a mouse wheel sends big ones, held to one notch's worth.
      const step = Math.max(-40, Math.min(40, event.deltaY));
      setView((v) => zoomTo(v, v.scale * Math.exp(-step / 100), at));
    } else if (zoomed) {
      setView((v) => ({ ...v, x: v.x - event.deltaX, y: v.y - event.deltaY }));
    }
  };

  return (
    <Dialog.Root
      open={open}
      // Escape with the menu up closes the menu alone.
      onOpenChange={(next) => !next && !menu && close()}
      onOpenChangeComplete={(next) => !next && onClose()}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="crew-lightbox-scrim" />
        <Dialog.Popup
          ref={popup}
          initialFocus={popup}
          finalFocus={() => returnFocus?.() ?? false}
          className="crew-lightbox"
          aria-label={file.name}
          onWheel={onWheel}
          onPointerDownCapture={() => (withMenu.current = menu !== null)}
          // The popup fills the viewport above the scrim, so the empty space around the image is the outside.
          onClick={(event) => event.target === event.currentTarget && !drag.current?.moved && !withMenu.current && close()}
        >
          {src ? (
            <img
              src={src}
              alt={file.name}
              draggable={false}
              data-zoomed={zoomed || undefined}
              data-dragging={dragging || undefined}
              className="crew-lightbox-image"
              style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
              onContextMenu={(event) => {
                event.preventDefault();
                const point = { x: event.clientX, y: event.clientY };
                // macOS's own menu in the app; the drawn one only where there is no app around the window.
                const native = filesHost()?.imageMenu;
                if (native) void native({ src, name: file.name, ...point }).then((done) => done && setCopied(done), () => undefined);
                else setMenu({ point, host: event.currentTarget.parentElement });
              }}
              onPointerDown={(event) => {
                if (event.button !== 0 || withMenu.current) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                drag.current = { x: event.clientX, y: event.clientY, from: view, moved: false };
              }}
              onPointerMove={(event) => {
                const start = drag.current;
                if (!start) return;
                const dx = event.clientX - start.x;
                const dy = event.clientY - start.y;
                if (!start.moved && Math.abs(dx) + Math.abs(dy) <= CLICK_SLOP) return;
                start.moved = true;
                setDragging(true);
                setView({ ...start.from, x: start.from.x + dx, y: start.from.y + dy });
              }}
              onPointerUp={(event) => {
                const start = drag.current;
                setDragging(false);
                if (start && !start.moved) {
                  // A click: in where it lands, or back out.
                  const at = fromCentre(event);
                  setView((v) => (v.scale > MIN_ZOOM ? AT_REST : zoomTo(v, CLICK_ZOOM, at)));
                } else if (start && start.from.scale === MIN_ZOOM) {
                  // Dragged at rest: it settles back where it was.
                  setView(AT_REST);
                }
                // The click that ends a drag is not one on the scrim.
                setTimeout(() => (drag.current = null));
              }}
              onPointerCancel={() => {
                setDragging(false);
                if (drag.current?.from.scale === MIN_ZOOM) setView(AT_REST);
                drag.current = null;
              }}
            />
          ) : gone ? (
            <div data-gone className="flex max-w-sm flex-col items-center gap-3 rounded-2xl bg-surface px-8 py-7 text-center">
              <ImageOffIcon aria-hidden className="size-6 text-icon" />
              <div className="flex flex-col gap-1">
                <p className="font-medium text-balance text-text">{goneText(file.path, "image").line}</p>
                <p className="text-[13px] text-pretty text-text-muted">{goneText(file.path, "image").reason}</p>
              </div>
            </div>
          ) : null}
          <div className="crew-lightbox-bar">
            <span className="min-w-0 truncate">{copied === "copied" ? "Copied to the clipboard" : copied === "saved" ? "Saved" : copied === "failed" ? "Couldn't copy the image" : file.name}</span>
            {many && (
              <span className="tabular-nums">
                {index + 1} / {images.length}
              </span>
            )}
            {!gone && (
              <span className="crew-lightbox-zoom">
                <button type="button" aria-label="Zoom out" title="Zoom out (−)" disabled={!zoomed} onClick={() => zoomBy(1 / ZOOM_STEP)}>
                  <MinusIcon className="size-3.5" />
                </button>
                <button type="button" aria-label="Actual size" title="Fit (0)" onClick={() => setView(AT_REST)} className="tabular-nums">
                  {Math.round(view.scale * 100)}%
                </button>
                <button type="button" aria-label="Zoom in" title="Zoom in (+)" disabled={view.scale >= MAX_ZOOM} onClick={() => zoomBy(ZOOM_STEP)}>
                  <PlusIcon className="size-3.5" />
                </button>
              </span>
            )}
          </div>
          {many && (
            <>
              <button type="button" aria-label="Previous" onClick={prev} className="crew-lightbox-nav left-3">
                <ChevronLeftIcon className="size-4" />
              </button>
              <button type="button" aria-label="Next" onClick={next} className="crew-lightbox-nav right-3">
                <ChevronRightIcon className="size-4" />
              </button>
            </>
          )}
          <Dialog.Close aria-label="Close" className="crew-lightbox-close">
            <XIcon className="size-4" />
          </Dialog.Close>
          {menu && src && (
            <ActionMenu
              point={menu.point}
              actions={IMAGE_MENU}
              compact
              container={menu.host}
              onClose={() => setMenu(null)}
              onPick={(id) => {
                setMenu(null);
                if (id === "copy") copyImage(src).then(() => setCopied("copied"), () => setCopied("failed"));
                else if (id === "save") downloadBytes(blobOf(src), file.name);
              }}
            />
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

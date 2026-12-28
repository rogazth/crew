import { buildPresentation, parseZipLazyMedia, RECOMMENDED_ZIP_LIMITS, renderSlide, type PresentationData } from "@aiden0z/pptx-renderer";
import { useEffect, useRef } from "react";
import { NotRead } from "../../lib/fileProblem";
import { openLink } from "../../lib/links";
import { checkOffice } from "../../lib/officeZip";
import { useNear } from "../useNear";
import { Waiting } from "../Waiting";
import { useMade, type ViewProps } from "./useBytes";
import { useWidth } from "./useWidth";

const WIDEST = 1100;

/** A presentation, one slide under the other. */
export default function Slides({ name, source, onFail }: ViewProps) {
  const [box, width] = useWidth();
  const made = useMade(
    source,
    onFail,
    async (bytes) => {
      const buffer = await bytes.arrayBuffer();
      checkOffice(buffer);
      const show = await parseZipLazyMedia(buffer, RECOMMENDED_ZIP_LIMITS)
        .then((files) => buildPresentation(files, { lazySlides: true }))
        .catch((failure: unknown) => {
          throw new NotRead("damaged", failure);
        });
      if (show.slides.length === 0) throw new NotRead("damaged");
      return { show, pictures: new Map<string, string>() };
    },
    ({ pictures }) => pictures.forEach((url) => URL.revokeObjectURL(url)),
  );
  return (
    <div ref={box} role="document" aria-label={name} className="flex w-full flex-1 flex-col items-center gap-4">
      {!made ? <Waiting /> : width > 0 && made.show.slides.map((_, at) => <Slide key={at} {...made} at={at} width={Math.min(WIDEST, width)} />)}
    </div>
  );
}

function Slide({ show, pictures, at, width }: { show: PresentationData; pictures: Map<string, string>; at: number; width: number }) {
  const [near, ref] = useNear(true);
  const paper = useRef<HTMLDivElement>(null);
  const scale = width / show.width;
  useEffect(() => {
    if (!near) return;
    const on = paper.current!;
    try {
      const drawn = renderSlide(show, show.slides[at]!, {
        externalMedia: "block",
        pdfjs: false,
        mediaUrlCache: pictures,
        onNavigate: ({ slideIndex, url }) => {
          if (url) openLink(url, { metaKey: false, ctrlKey: false });
          else if (slideIndex !== undefined) on.closest("[role=document]")?.children[slideIndex]?.scrollIntoView({ block: "start" });
        },
      });
      on.append(drawn.element);
      return () => {
        drawn.dispose();
        on.replaceChildren();
      };
    } catch (failure) {
      // The others still show.
      console.warn(`slides: ${at + 1}`, failure);
      return;
    }
  }, [near, show, pictures, at]);
  return (
    <div ref={ref} role="group" aria-label={`Slide ${at + 1}`} style={{ width, height: show.height * scale }} className="relative flex-none overflow-hidden rounded-r1 bg-white shadow-lift [color-scheme:only_light] [contain:layout_paint]">
      <div
        ref={paper}
        style={{ transform: `scale(${scale})` }}
        className="origin-top-left text-black select-text"
        onClickCapture={(event) => {
          const link = (event.target as Element).closest<HTMLAnchorElement>("a[href]");
          if (!link) return;
          event.preventDefault();
          event.stopPropagation();
          openLink(link.href, event);
        }}
      />
    </div>
  );
}

import { lazy, Suspense, type ComponentType } from "react";
import { viewOf, type FileViewer } from "../../lib/fileViews";
import { Waiting } from "../Waiting";
import type { ViewProps } from "./useBytes";

const Player = lazy(() => import("./Player"));
const VIEWS: Record<FileViewer, ComponentType<ViewProps>> = {
  sound: Player,
  film: Player,
  pdf: lazy(() => import("./Pdf")),
  word: lazy(() => import("./Word")),
  slides: lazy(() => import("./Slides")),
  book: lazy(() => import("./Book")),
};

/** What is neither text nor a picture, shown by who reads its kind: each comes with the first file of it. As high as it needs, but for what plays and a sheet, which take what there is. */
export function FileView(props: ViewProps) {
  const View = VIEWS[viewOf(props.name)!];
  return (
    <Suspense fallback={<Waiting />}>
      <View {...props} />
    </Suspense>
  );
}

import type { KeyboardEvent } from "react";
import { Field } from "../../../kit/Field";
import { drawnPicture } from "../../../lib/drawnPicture";
import { PicturePicker } from "../PicturePicker";
import { chooseImage, nameOf, pickPicture, pictureOf, typeName, useDraft, type Picture } from "./draft";
import { Question } from "./Question";

/** What draws its picture while it has no name. */
const UNNAMED = "New workspace";

/** What it is called, and the picture that makes. */
export function NameStep({ words: asks, onGo }: { words: string; onGo: () => void }) {
  const name = useDraft(nameOf);
  const typed = useDraft((state) => state.words);
  const picture = useDraft(pictureOf);
  const lettered = useDraft((state) => state.image === "initials");
  const locked = useDraft((state) => state.stage !== "draft");
  const words = typed || UNNAMED;
  const press = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing || event.target instanceof HTMLButtonElement) return;
    event.preventDefault();
    onGo();
  };
  return (
    <Question words={asks}>
      <div onKeyDown={press}>
        <PicturePicker
          name={name.trim() || UNNAMED}
          words={words}
          url={picture ?? (lettered ? null : drawnPicture(words))}
          disabled={locked}
          // Its name's own goes on following it.
          onPick={(pick) => pickPicture(pick !== "initials" && "words" in pick && pick.words === words.toLowerCase() ? null : (pick as Picture))}
          onChoose={() => void chooseImage()}
        >
          <Field
            autoFocus
            data-first
            aria-label="Name"
            placeholder="Name"
            maxLength={80}
            value={name}
            readOnly={locked}
            onChange={(event) => typeName(event.target.value)}
            className="h-11! w-full px-3! text-name"
          />
        </PicturePicker>
      </div>
    </Question>
  );
}

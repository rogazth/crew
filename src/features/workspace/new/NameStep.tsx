import { Field } from "../../../kit/Field";
import { PicturePicker } from "../PicturePicker";
import { chooseImage, nameOf, pickPicture, pictureOf, typeName, useDraft, type Picture } from "./draft";
import { Question } from "./Question";

/** What it is called, and under it the picture that makes. */
export function NameStep() {
  const name = useDraft(nameOf);
  const words = useDraft((state) => state.words);
  const picture = useDraft(pictureOf);
  const locked = useDraft((state) => state.stage !== "draft");
  return (
    <Question words="What is this workspace for?">
      <Field
        autoFocus
        aria-label="Name"
        placeholder="Lisbon trip"
        maxLength={80}
        value={name}
        readOnly={locked}
        onChange={(event) => typeName(event.target.value)}
        className="h-11! w-full rounded-r3! px-4! text-name"
      />
      <div className="pt-6">
        <PicturePicker
          name={name.trim()}
          words={words}
          url={picture}
          disabled={locked}
          // Its name's own goes on following it.
          onPick={(pick) => pickPicture(pick !== "initials" && "words" in pick && pick.words === words.toLowerCase() ? null : (pick as Picture))}
          onChoose={() => void chooseImage()}
        />
      </div>
    </Question>
  );
}

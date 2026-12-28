import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { Markdown } from "./Markdown";

const TEXT = "See the timeline[^1] first.\n\n[^1]: Only *weekdays* count.";
const draw = (text: string, growing = false) => renderToStaticMarkup(<Markdown text={text} growing={growing} />);

it("sends to its note at the foot, which sends back", () => {
  const html = draw(TEXT);
  expect(html).toMatch(/timeline<sup[^>]*><button[^>]*aria-label="Note 1"/);
  expect(html).toMatch(/<section aria-label="Notes".*<em>weekdays<\/em>.*aria-label="Back to note 1 in the text"/);
});

it("is a number that leads nowhere while its note is not there", () => {
  const html = draw("See the timeline[^1] first.");
  expect(html).toMatch(/<sup[^>]*>1<\/sup>/);
  expect(html).not.toContain("<button");
  expect(html).not.toContain("<section");
});

it("shows none of its marks while it is being written", () => {
  for (let end = 1; end <= TEXT.length; end++) expect(draw(TEXT.slice(0, end), true), TEXT.slice(0, end)).not.toMatch(/\[\^|\^1|\]:/);
});

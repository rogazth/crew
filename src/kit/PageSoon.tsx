import { PHONE } from "../lib/media";
import { Page, PageHead } from "./Page";
import { useMedia } from "./useMedia";

/** What a page is on a phone until its code comes, which over its network is seen: its title, where it stays. A window with its tabs has said it there. */
export function PageSoon({ title }: { title: string }) {
  return (
    useMedia(PHONE) && (
      <Page label={title}>
        <PageHead title={title} />
      </Page>
    )
  );
}

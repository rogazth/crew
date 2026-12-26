import { useEffect } from "react";
import PageLayer from "../features/browser/PageLayer";
import { answerPages } from "./pageKeys";

/** The pages, and the keys they are told things with: they come with the first of them. */
export default function PagesLoaded() {
  useEffect(answerPages, []);
  return <PageLayer />;
}

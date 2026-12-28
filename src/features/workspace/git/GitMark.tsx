import { GITHUB, Icon } from "../../../kit/Icon";
import type { Git, Mark } from "../../../lib/newWorkspace";

/** Each drawn by its owner, in its own colour. GitHub's is ink: black in the light and white in the dark. */
const MARKS: Record<Git, { path: string; ink: string }> = {
  GitHub: { ink: "text-t1", path: GITHUB },
  GitLab: {
    ink: "text-[#fc6d26]",
    path: "m23.6004 9.5927-.0337-.0862L20.3.9814a.851.851 0 0 0-.3362-.405.8748.8748 0 0 0-.9997.0539.8748.8748 0 0 0-.29.4399l-2.2055 6.748H7.5375l-2.2057-6.748a.8573.8573 0 0 0-.29-.4412.8748.8748 0 0 0-.9997-.0537.8585.8585 0 0 0-.3362.4049L.4332 9.5015l-.0325.0862a6.0657 6.0657 0 0 0 2.0119 7.0105l.0113.0087.03.0213 4.976 3.7264 2.462 1.8633 1.4995 1.1321a1.0085 1.0085 0 0 0 1.2197 0l1.4995-1.1321 2.4619-1.8633 5.006-3.7489.0125-.01a6.0682 6.0682 0 0 0 2.0094-7.003z",
  },
  Bitbucket: {
    ink: "text-[#2684ff]",
    path: "M.778 1.213a.768.768 0 0 0-.768.892l3.263 19.81c.084.5.515.868 1.022.873H19.95a.772.772 0 0 0 .77-.646l3.27-20.03a.768.768 0 0 0-.768-.891zM14.52 15.53H9.522L8.17 8.466h7.561z",
  },
};

/** Whose git something is, by its mark; a link for any other. */
export function GitMark({ of, size }: { of: Mark; size: number }) {
  if (of === "other") return <Icon name="link" size={size} className="text-quiet" />;
  const { path, ink } = MARKS[of];
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden className={`block flex-none ${ink}`}>
      <path d={path} />
    </svg>
  );
}

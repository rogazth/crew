import { CopyButton } from "./CopyButton";

/** A command to run by hand, whole, and what copies it. Never cut inside an option, at its hyphens. */
export const CommandLine = ({ children }: { children: string }) => (
  <div className="flex w-full items-center gap-1 rounded-r2 bg-box py-1 pr-1 pl-2.5 text-left">
    <code className="min-w-0 flex-1 font-mono text-label wrap-anywhere text-t1 select-text">
      {children.split(/(?<= )/).map((word, at) => (
        <span key={`${at} ${word}`} className="inline-block max-w-full whitespace-pre-wrap">
          {word}
        </span>
      ))}
    </code>
    <CopyButton text={children} />
  </div>
);

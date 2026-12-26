import { useState } from "react";
import { IconButton } from "./IconButton";

/** Copies some words, and says for a moment that it did. */
export function CopyButton({ text, label = "Copy", className }: { text: string; label?: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };
  return <IconButton icon={copied ? "check" : "copy"} label={copied ? "Copied" : label} {...(className && { className })} onClick={() => void copy()} />;
}

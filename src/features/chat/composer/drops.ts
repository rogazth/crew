type Heard = { over: (over: boolean) => void; files: (files: File[]) => void };

const brings = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;

/** Takes the files that are let go anywhere on a chat, and says while some are held over it. */
export function takeDrops(chat: HTMLElement, { over, files }: Heard): () => void {
  let on = false;
  const say = (next: boolean) => {
    if (next !== on) over((on = next));
  };
  const held = (event: DragEvent) => {
    if (!brings(event)) return;
    // Without this the window would open the file.
    event.preventDefault();
    say(true);
  };
  const left = (event: DragEvent) => {
    if (!chat.contains(event.relatedTarget as Node | null)) say(false);
  };
  const dropped = (event: DragEvent) => {
    if (!brings(event)) return;
    event.preventDefault();
    say(false);
    files([...event.dataTransfer!.files]);
  };
  chat.addEventListener("dragenter", held);
  chat.addEventListener("dragover", held);
  chat.addEventListener("dragleave", left);
  chat.addEventListener("drop", dropped);
  return () => {
    chat.removeEventListener("dragenter", held);
    chat.removeEventListener("dragover", held);
    chat.removeEventListener("dragleave", left);
    chat.removeEventListener("drop", dropped);
  };
}

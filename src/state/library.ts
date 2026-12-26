import { create } from "zustand";
import { client } from "../lib/client";
import { envOfSession } from "../lib/client/registry";
import type { Library, LibraryFile } from "../lib/protocol";
import { reloader } from "../lib/reloader";
import { isUnknown, whileShown } from "./botReader";

/** What went through a bot's chats. `untold`: its machine's Crew is older and does not say. */
export const useLibrary = create<Record<string, LibraryFile[] | "untold" | "failed">>()(() => ({}));

export const watchLibrary = (id: string) =>
  whileShown(
    id,
    reloader(
      () =>
        client.request<Library>("library_list", { id }, envOfSession(id)).then(
          ({ files }) => files,
          (failure: unknown) => {
            if (isUnknown(failure)) return "untold" as const;
            throw failure;
          },
        ),
      {
        loaded: (files) => useLibrary.setState({ [id]: files }),
        failed: () => Array.isArray(useLibrary.getState()[id]) || useLibrary.setState({ [id]: "failed" }),
      },
    ),
  );

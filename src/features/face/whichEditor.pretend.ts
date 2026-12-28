import { useEditors } from "./whichEditor";

/** Lets the other editor of a face be looked at, from Preview. */
export const begin = () => useEditors.setState({ pick: (which) => useEditors.setState({ which }) });

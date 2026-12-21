/**
 * What anything kept about an open file goes by: the machine it is on and its
 * path there. Two machines can hold the same path.
 */
export type FileKey = string & { readonly __fileKey: unique symbol };

export const fileKey = (envId: string, path: string) => `${envId}:${path}` as FileKey;

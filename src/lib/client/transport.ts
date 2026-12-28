import { actorOf } from "./acting";
import { on, onReconnect, openStream, request as ask, uploadPiece, writeStream } from "./registry";

const request: typeof ask = (method, params, envId) => {
  const actor = actorOf(method);
  return actor ? actor().then((act) => act(method, { ...params }, envId, ask) as ReturnType<typeof ask<never>>) : ask(method, params, envId);
};

export const transport = { request, on, onReconnect, openStream, writeStream, uploadPiece };

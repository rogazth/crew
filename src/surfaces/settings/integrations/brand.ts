// What a connector's mark and name are drawn from, whether it is installed
// or only in the registry.
import type { Connector, RegistryServer } from "../../../lib/protocol";
import { bareServerName, serverOrigin } from "../../../lib/serverNames";

/** What a mark is drawn from, whether the connector is installed or only in the registry. */
export type Brand = { id: string; name: string; publisher: string; logo: string | null };

export const brandOf = (connector: Connector): Brand => ({
  id: connector.id,
  name: connector.name,
  publisher: connector.publisher,
  logo: connector.iconUrl,
});

/** A registry server's display name: its title without "MCP Server", else the word its name is about. */
export function serverName(server: RegistryServer): string {
  const title = server.title?.replace(/\s+(MCP\s*Server|MCP)$/i, "").trim();
  if (title) return title;
  const [namespace = "", slug = ""] = server.name.split("/");
  const word = namespace.startsWith("io.github.") ? slug.replace(/(^mcp-|-mcp(-server)?$)/g, "") : (namespace.split(".")[1] ?? slug);
  return word.charAt(0).toUpperCase() + word.slice(1);
}

export const brandOfServer = (server: RegistryServer): Brand => ({
  id: server.name,
  name: serverName(server),
  publisher: server.publisher,
  logo: server.iconUrl,
});

/** Where a known server's favicon comes from; the rest draw a monogram. */
const PUBLISHERS: Record<string, string> = { sentry: "sentry.io", linear: "linear.app", context7: "context7.com", figma: "figma.com" };

/** A session's server as the user knows it. One of Crew's connectors is shown as a name, not as the slug its CLI needs. */
export const serverLabel = (name: string) => {
  const bare = bareServerName(name);
  if (serverOrigin(name) !== "Crew") return bare;
  const words = bare.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** The brand of a server known only by the name its session gives it. */
export const brandOfName = (name: string): Brand => {
  const nice = serverLabel(name);
  return { id: nice, name: nice, publisher: PUBLISHERS[nice.toLowerCase()] ?? nice, logo: null };
};

/** The popular ones, in plain words: the registry has what their makers wrote for developers. By their names there. */
export const KNOWN: Readonly<Record<string, { name: string; about: string }>> = {
  "com.notion/mcp": { name: "Notion", about: "Search your pages and write new ones" },
  "app.linear/linear": { name: "Linear", about: "Find, make and update issues and projects" },
  "io.github.github/github-mcp-server": { name: "GitHub", about: "Work with repositories, issues and pull requests" },
  "com.atlassian/atlassian-mcp-server": { name: "Atlassian", about: "Work with Jira issues and Confluence pages" },
  "io.github.getsentry/sentry-mcp": { name: "Sentry", about: "Look into errors and where they come from" },
  "com.figma.mcp/mcp": { name: "Figma", about: "Read designs and turn them into code" },
  "com.stripe/mcp": { name: "Stripe", about: "Look up payments, customers and invoices" },
  "com.supabase/mcp": { name: "Supabase", about: "Work with your databases and projects" },
  "com.vercel/vercel-mcp": { name: "Vercel", about: "Look at your sites, their releases and their logs" },
  "com.cloudflare.mcp/mcp": { name: "Cloudflare", about: "Manage your sites, domains and storage" },
  "com.gitlab/mcp": { name: "GitLab", about: "Work with repositories, issues and merge requests" },
  "com.neon/mcp": { name: "Neon", about: "Create and query databases" },
  "com.airtable/mcp": { name: "Airtable", about: "Read and fill in your bases" },
  "com.monday/monday.com": { name: "monday.com", about: "Work with boards, items and updates" },
  "com.canva.mcp/mcp": { name: "Canva", about: "Make designs and find the ones you have" },
  "com.webflow/mcp": { name: "Webflow", about: "Edit your sites and their content" },
  "com.zapier/mcp": { name: "Zapier", about: "Do things in the apps you use with Zapier" },
  "com.paypal.mcp/mcp": { name: "PayPal", about: "Look up payments and send invoices" },
  "co.huggingface/hf-mcp-server": { name: "Hugging Face", about: "Find models, datasets and papers" },
  "ai.exa/exa": { name: "Exa", about: "Search the web and read what it finds" },
  "io.github.upstash/context7": { name: "Context7", about: "Look up the documentation of code libraries" },
  "com.wix/mcp": { name: "Wix", about: "Build and manage your Wix sites" },
};

/** What a maker says of theirs, without the part that only says what kind of thing it is. */
export function plainAbout(text: string): string {
  const said = text
    .trim()
    .replace(/^((an?|the)\s+)?(official\s+)?([\w.]+\s+)?mcp\s+server\s+(that\s+|which\s+|for\s+|to\s+|integrating with\s+|[-:–]\s*)/i, "")
    .trim();
  return said ? said.charAt(0).toUpperCase() + said.slice(1) : text.trim();
}

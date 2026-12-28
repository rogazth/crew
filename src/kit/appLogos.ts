import airtable from "../assets/connectors/airtable.svg";
import atlassian from "../assets/connectors/atlassian.svg";
import drive from "../assets/connectors/drive.svg";
import gmail from "../assets/connectors/gmail.svg";
import huggingface from "../assets/connectors/huggingface.svg";
import linear from "../assets/connectors/linear.svg";
import monday from "../assets/connectors/monday.svg";
import notion from "../assets/connectors/notion.svg";
import stripe from "../assets/connectors/stripe.svg";
import supabase from "../assets/connectors/supabase.svg";
import webflow from "../assets/connectors/webflow.svg";

/** The logos of the apps that are offered first, by their names. They come with Crew: they are there at once, and with no network. */
const LOGOS: Record<string, string> = {
  Gmail: gmail,
  "Google Drive": drive,
  Notion: notion,
  Linear: linear,
  Atlassian: atlassian,
  Supabase: supabase,
  Stripe: stripe,
  Airtable: airtable,
  "monday.com": monday,
  Webflow: webflow,
  "Hugging Face": huggingface,
};
export const appLogo = (name: string): string | null => LOGOS[name] ?? null;

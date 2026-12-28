//! What a web page says about itself, for the card a chat link shows on hover:
//! its title, description, site name and picture (Open Graph, Twitter cards,
//! plain `<title>` and `<meta>`).
//!
//! A link in a chat is an address someone else wrote, so the fetch is guarded
//! the way the connectors' is (`connectors::net`): http or https on their own
//! ports, no credentials, and every host, on every redirect, must resolve to a
//! public address. The check sits in the resolver too, so a name that turns
//! private between the check and the connection (DNS rebinding) finds nothing.
//! Bodies are read up to a cap and the whole lookup has a short deadline.
//!
//! The page's words come back as plain text, tags stripped, entities decoded
//! and control characters gone, and the picture as a `data:` URL of bytes whose
//! own header says PNG, JPEG, GIF or WebP: the app's CSP allows `data:` images
//! and no site sees who is reading.

use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

use base64::Engine as _;
use regex::Regex;
use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use reqwest::header::{ACCEPT, CONTENT_TYPE, LOCATION, USER_AGENT};
use reqwest::{Client, Response};
use serde::Serialize;
use url::{Host, Url};

use crate::connectors::net::is_blocked;

/// What a card shows. `None` from `preview` when the page says nothing worth a card.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LinkPreview {
    /// Where the page ended up, after redirects.
    pub url: String,
    pub title: Option<String>,
    pub description: Option<String>,
    pub site_name: Option<String>,
    /// The page's picture as a `data:` URL.
    pub image: Option<String>,
}

const URL_MAX: usize = 2048;
const MAX_HOPS: usize = 5;
/// A page's `<head>` is what is read; most are well under this.
const PAGE_BYTES: usize = 512 * 1024;
const IMAGE_BYTES: usize = 2 * 1024 * 1024;
const HOP_TIMEOUT: Duration = Duration::from_secs(4);
/// The whole lookup, page and picture.
const DEADLINE: Duration = Duration::from_secs(8);
const KEEP: usize = 300;
const FRESH: Duration = Duration::from_secs(30 * 60);
/// A page that had nothing, or did not answer, is asked again sooner.
const FRESH_EMPTY: Duration = Duration::from_secs(5 * 60);
const TITLE_MAX: usize = 200;
const DESCRIPTION_MAX: usize = 300;
const SITE_MAX: usize = 60;

const AGENT: &str = concat!("Mozilla/5.0 (compatible; Crew/", env!("CARGO_PKG_VERSION"), " link preview)");

static CLIENT: LazyLock<Client> = LazyLock::new(|| {
    Client::builder()
        .user_agent(AGENT)
        .connect_timeout(Duration::from_secs(3))
        .redirect(reqwest::redirect::Policy::none())
        // A proxy would resolve the host itself, past the resolver's check.
        .no_proxy()
        .dns_resolver(Arc::new(PublicOnly))
        .build()
        .expect("the link preview HTTP client")
});

struct Cached {
    at: Instant,
    preview: Option<LinkPreview>,
    /// Everything the page offered arrived: a picture that failed (a site
    /// still drawing its card) is asked again as soon as an empty page is.
    whole: bool,
}

static CACHE: LazyLock<Mutex<(HashMap<String, Cached>, Vec<String>)>> =
    LazyLock::new(|| Mutex::new((HashMap::new(), Vec::new())));

/// The card for `raw`, from memory when it is fresh. `None` for an address
/// that may not be fetched or a page with nothing to show.
pub async fn preview(raw: &str) -> Option<LinkPreview> {
    let url = normalize(raw)?;
    let key = url.to_string();
    if let Some(kept) = cached(&key) {
        return kept;
    }
    let (found, whole) = tokio::time::timeout(DEADLINE, build(url)).await.unwrap_or((None, false));
    remember(key, found.clone(), whole);
    found
}

fn cached(key: &str) -> Option<Option<LinkPreview>> {
    let cache = crate::fault::lock(&CACHE);
    let entry = cache.0.get(key)?;
    let ttl = if entry.preview.is_some() && entry.whole { FRESH } else { FRESH_EMPTY };
    (entry.at.elapsed() < ttl).then(|| entry.preview.clone())
}

fn remember(key: String, preview: Option<LinkPreview>, whole: bool) {
    let mut cache = crate::fault::lock(&CACHE);
    let (map, order) = &mut *cache;
    if map.insert(key.clone(), Cached { at: Instant::now(), preview, whole }).is_none() {
        order.push(key);
    }
    while order.len() > KEEP {
        let oldest = order.remove(0);
        map.remove(&oldest);
    }
}

/// The address a preview is kept under: a fetchable one, without its fragment.
pub fn normalize(raw: &str) -> Option<Url> {
    let raw = raw.trim();
    if raw.is_empty() || raw.len() > URL_MAX {
        return None;
    }
    let mut url = Url::parse(raw).ok()?;
    url.set_fragment(None);
    fetchable(&url).then_some(url)
}

/// http on 80 or https on 443, no credentials, and no host that is plainly
/// this machine or the local network. Names are checked again as they resolve.
pub fn fetchable(url: &Url) -> bool {
    let port_ok = match url.scheme() {
        "https" => url.port().is_none_or(|p| p == 443),
        "http" => url.port().is_none_or(|p| p == 80),
        _ => false,
    };
    if !port_ok || !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    match url.host() {
        Some(Host::Ipv4(ip)) => !is_blocked(IpAddr::V4(ip)),
        Some(Host::Ipv6(ip)) => !is_blocked(IpAddr::V6(ip)),
        Some(Host::Domain(name)) => {
            let name = name.trim_end_matches('.').to_ascii_lowercase();
            let local = name == "localhost"
                || [".localhost", ".local", ".internal", ".home.arpa", ".lan"].iter().any(|end| name.ends_with(end))
                || !name.contains('.');
            !local
        }
        None => false,
    }
}

/// The addresses a connection may use: public ones only.
fn public_only(addrs: impl IntoIterator<Item = SocketAddr>) -> Vec<SocketAddr> {
    addrs.into_iter().filter(|a| !is_blocked(a.ip())).collect()
}

struct PublicOnly;

impl Resolve for PublicOnly {
    fn resolve(&self, name: Name) -> Resolving {
        Box::pin(async move {
            let host = name.as_str().to_string();
            let found: Vec<SocketAddr> = tokio::net::lookup_host((host.as_str(), 0)).await?.collect();
            // One private answer among public ones is a rebinding setup: refuse the name.
            let kept = public_only(found.iter().copied());
            if kept.is_empty() || kept.len() != found.len() {
                return Err(format!("{host} resolves to a private or local address").into());
            }
            Ok(Box::new(kept.into_iter()) as Addrs)
        })
    }
}

/// GET `url`, following redirects by hand so each hop is checked.
async fn get(mut url: Url, accept: &str) -> Option<(Url, Response)> {
    for _ in 0..=MAX_HOPS {
        if !fetchable(&url) {
            return None;
        }
        let res =
            CLIENT.get(url.clone()).header(ACCEPT, accept).header(USER_AGENT, AGENT).timeout(HOP_TIMEOUT).send().await.ok()?;
        if res.status().is_redirection() {
            let next = res.headers().get(LOCATION)?.to_str().ok()?;
            url = url.join(next).ok()?;
            continue;
        }
        return res.status().is_success().then_some((url, res));
    }
    None
}

/// At most `cap` bytes of the body. With `head_only`, stops once `</head>` has arrived.
async fn read_capped(mut res: Response, cap: usize, head_only: bool) -> Option<(Vec<u8>, bool)> {
    let mut body = Vec::new();
    while let Some(chunk) = res.chunk().await.ok()? {
        let room = cap - body.len();
        if chunk.len() >= room {
            body.extend_from_slice(&chunk[..room]);
            return Some((body, true));
        }
        body.extend_from_slice(&chunk);
        if head_only && contains_ci(&body[body.len().saturating_sub(chunk.len() + 8)..], b"</head") {
            return Some((body, true));
        }
    }
    Some((body, false))
}

fn contains_ci(hay: &[u8], needle: &[u8]) -> bool {
    hay.windows(needle.len()).any(|w| w.eq_ignore_ascii_case(needle))
}

fn content_type(res: &Response) -> String {
    res.headers().get(CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("").to_ascii_lowercase()
}

/// The card, and whether everything the page offered made it in.
async fn build(url: Url) -> (Option<LinkPreview>, bool) {
    match page_preview(url).await {
        Some((preview, whole)) => (Some(preview), whole),
        None => (None, false),
    }
}

async fn page_preview(url: Url) -> Option<(LinkPreview, bool)> {
    let (page, res) = get(url, "text/html,application/xhtml+xml;q=0.9,image/*;q=0.5").await?;
    let kind = content_type(&res);
    let host = page.host_str().unwrap_or("").trim_start_matches("www.").to_string();
    // A link straight to a picture is its own preview.
    if kind.starts_with("image/") {
        let (bytes, cut) = read_capped(res, IMAGE_BYTES, false).await?;
        let image = (!cut).then(|| data_url(&bytes)).flatten()?;
        let title = page.path_segments().and_then(|mut s| s.next_back()).and_then(|n| clean_text(&percent_decode(n), TITLE_MAX));
        return Some((
            LinkPreview { url: page.to_string(), title, description: None, site_name: None, image: Some(image) },
            true,
        ));
    }
    if !(kind.starts_with("text/html") || kind.starts_with("application/xhtml+xml")) {
        return None;
    }
    let (bytes, _) = read_capped(res, PAGE_BYTES, true).await?;
    let meta = parse_meta(&decode(&bytes, &kind), &page);
    let image = match &meta.image {
        Some(src) => fetch_image(src).await,
        None => None,
    };
    let title = meta.title.map(|t| tidy_title(t, &host));
    let description = meta.description.filter(|d| Some(d) != title.as_ref());
    if title.is_none() && description.is_none() && image.is_none() {
        return None;
    }
    let whole = meta.image.is_none() || image.is_some();
    Some((LinkPreview { url: page.to_string(), title, description, site_name: meta.site_name, image }, whole))
}

async fn fetch_image(src: &str) -> Option<String> {
    let url = Url::parse(src).ok()?;
    let (_, res) = get(url, "image/webp,image/png,image/jpeg,image/gif;q=0.9").await?;
    if !content_type(&res).starts_with("image/") {
        return None;
    }
    let (bytes, cut) = read_capped(res, IMAGE_BYTES, false).await?;
    if cut {
        return None;
    }
    data_url(&bytes)
}

/// A `data:` URL for bytes whose own header says a raster format a browser
/// decodes; the type comes from the bytes, never from the site. Never SVG.
pub fn data_url(bytes: &[u8]) -> Option<String> {
    let mime = sniff_image(bytes)?;
    Some(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}

pub fn sniff_image(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        Some("image/jpeg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if bytes.len() > 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

/// The page's text in the charset its header or its own `<meta>` names; UTF-8 otherwise.
fn decode(bytes: &[u8], content_type: &str) -> String {
    static HEADER: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?i)charset\s*=\s*["']?([\w:.-]+)"#).unwrap());
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(4096)]);
    let label =
        HEADER.captures(content_type).or_else(|| HEADER.captures(&head)).and_then(|c| c.get(1)).map(|m| m.as_str().to_string());
    let encoding = label.and_then(|l| encoding_rs::Encoding::for_label(l.as_bytes())).unwrap_or(encoding_rs::UTF_8);
    encoding.decode(bytes).0.into_owned()
}

fn percent_decode(text: &str) -> String {
    url::form_urlencoded::parse(format!("x={}", text.replace('+', "%2B")).as_bytes())
        .next()
        .map(|(_, v)| v.into_owned())
        .unwrap_or_else(|| text.to_string())
}

/// What a page's markup says about it, as plain text.
#[derive(Debug, Default, PartialEq)]
pub struct PageMeta {
    pub title: Option<String>,
    pub description: Option<String>,
    pub site_name: Option<String>,
    /// An absolute http(s) address.
    pub image: Option<String>,
}

pub fn parse_meta(html: &str, page: &Url) -> PageMeta {
    static INERT: LazyLock<Vec<Regex>> = LazyLock::new(|| {
        let mut all = vec![Regex::new(r"(?s)<!--.*?(?:-->|$)").unwrap()];
        for tag in ["script", "style", "noscript", "template", "svg"] {
            all.push(Regex::new(&format!(r"(?is)<{tag}\b.*?(?:</{tag}\s*>|$)")).unwrap());
        }
        all
    });
    static TAG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?i)<(meta|link|base)\b(?:[^>"']|"[^"]*"|'[^']*')*>"#).unwrap());
    static TITLE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?is)<title\b[^>]*>(.*?)</title\s*>").unwrap());

    let mut doc = html.to_string();
    for inert in INERT.iter() {
        doc = inert.replace_all(&doc, " ").into_owned();
    }
    let mut meta: HashMap<String, String> = HashMap::new();
    let mut image: Option<String> = None;
    let mut base = page.clone();
    for found in TAG.captures_iter(&doc) {
        let attrs = tag_attributes(&found[0]);
        match found[1].to_ascii_lowercase().as_str() {
            "base" => {
                if let Some(href) = attrs.get("href").and_then(|h| absolute_url(h, page)) {
                    base = Url::parse(&href).unwrap_or(base);
                }
            }
            "meta" => {
                let key = attrs
                    .get("property")
                    .or_else(|| attrs.get("name"))
                    .or_else(|| attrs.get("itemprop"))
                    .map(|k| k.trim().to_ascii_lowercase())
                    .unwrap_or_default();
                let Some(content) = attrs.get("content") else { continue };
                if key.is_empty() || content.trim().is_empty() {
                    continue;
                }
                let is_image = matches!(
                    key.as_str(),
                    "og:image" | "og:image:url" | "og:image:secure_url" | "twitter:image" | "twitter:image:src" | "image"
                );
                if is_image {
                    if image.is_none() {
                        image = absolute_url(content, &base);
                    }
                    continue;
                }
                meta.entry(key).or_insert_with(|| content.clone());
            }
            _ => {}
        }
    }
    let pick = |keys: &[&str]| keys.iter().find_map(|k| meta.get(*k).cloned());
    let title_tag = TITLE.captures(&doc).map(|c| c[1].to_string());
    PageMeta {
        title: pick(&["og:title", "twitter:title", "title"]).or(title_tag).and_then(|t| clean_text(&t, TITLE_MAX)),
        description: pick(&["og:description", "twitter:description", "description"])
            .and_then(|d| clean_text(&d, DESCRIPTION_MAX)),
        site_name: pick(&["og:site_name", "application-name"]).and_then(|s| clean_text(&s, SITE_MAX)),
        image,
    }
}

fn tag_attributes(tag: &str) -> HashMap<String, String> {
    static ATTR: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r#"([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?"#).unwrap());
    static NAME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^<[a-z]+").unwrap());
    let body = NAME.replace(tag, "");
    let body = body.trim_end_matches('>').trim_end_matches('/');
    let mut attrs = HashMap::new();
    for c in ATTR.captures_iter(body) {
        let name = c[1].to_ascii_lowercase();
        let value = c.get(2).or(c.get(3)).or(c.get(4)).map(|m| m.as_str()).unwrap_or("");
        attrs.entry(name).or_insert_with(|| value.to_string());
    }
    attrs
}

/// An http(s) address resolved against the page, or `None`.
pub fn absolute_url(raw: &str, base: &Url) -> Option<String> {
    let value = decode_entities(raw.trim());
    if value.is_empty() {
        return None;
    }
    let url = base.join(&value).ok()?;
    matches!(url.scheme(), "http" | "https").then(|| url.to_string())
}

fn decode_entities(text: &str) -> String {
    static ENTITY: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z][a-z0-9]{1,31});?").unwrap());
    ENTITY
        .replace_all(text, |c: &regex::Captures| {
            let body = &c[1];
            if let Some(num) = body.strip_prefix('#') {
                let code = match num.strip_prefix(['x', 'X']) {
                    Some(hex) => u32::from_str_radix(hex, 16).ok(),
                    None => num.parse::<u32>().ok(),
                };
                return code.and_then(char::from_u32).filter(|ch| *ch != '\0').map(String::from).unwrap_or_default();
            }
            let named = match body {
                "amp" => "&",
                "lt" => "<",
                "gt" => ">",
                "quot" => "\"",
                "apos" => "'",
                "nbsp" => "\u{a0}",
                "ndash" => "\u{2013}",
                "mdash" => "\u{2014}",
                "hellip" => "\u{2026}",
                "lsquo" => "\u{2018}",
                "rsquo" => "\u{2019}",
                "ldquo" => "\u{201c}",
                "rdquo" => "\u{201d}",
                "middot" => "\u{b7}",
                "bull" => "\u{2022}",
                "copy" => "\u{a9}",
                "reg" => "\u{ae}",
                "trade" => "\u{2122}",
                "euro" => "\u{20ac}",
                "laquo" => "\u{ab}",
                "raquo" => "\u{bb}",
                _ => return c[0].to_string(),
            };
            named.to_string()
        })
        .into_owned()
}

/// Plain text of a piece of markup, one line, at most `max` characters; `None`
/// when nothing is left. Control, bidi-override and zero-width characters go:
/// they can make a title pass for another (ZWJ stays, it joins emoji).
pub fn clean_text(raw: &str, max: usize) -> Option<String> {
    static TAGS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<[^>]*>").unwrap());
    let decoded = decode_entities(&TAGS.replace_all(raw, " "));
    let visible: String = decoded.chars().map(|c| if c != '\u{200d}' && is_hidden(c) { ' ' } else { c }).collect();
    let text = visible.split_whitespace().collect::<Vec<_>>().join(" ");
    if text.is_empty() {
        return None;
    }
    if text.chars().count() <= max {
        return Some(text);
    }
    let cut: String = text.chars().take(max - 1).collect();
    let short = match cut.rfind(' ') {
        Some(space) if cut[..space].chars().count() > max * 6 / 10 => &cut[..space],
        _ => cut.as_str(),
    };
    Some(format!("{}…", short.trim_end()))
}

/// Control and format characters (Unicode Cc and the Cf ones that matter).
fn is_hidden(c: char) -> bool {
    c.is_control()
        || matches!(c, '\u{ad}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2064}' | '\u{2066}'..='\u{206f}' | '\u{feff}' | '\u{fff9}'..='\u{fffb}')
}

/// The site's name at the end of its own title is already on the card's footer.
fn tidy_title(title: String, host: &str) -> String {
    let github = host == "github.com" || host.ends_with(".github.com");
    if let Some(rest) = title.strip_prefix("GitHub - ").filter(|rest| github && !rest.is_empty()) {
        return rest.to_string();
    }
    let rules: [(&str, &str); 2] = [("github.com", " · GitHub"), ("youtube.com", " - YouTube")];
    for (site, suffix) in rules {
        if (host == site || host.ends_with(&format!(".{site}"))) && title.len() > suffix.len() {
            if let Some(cut) = title.strip_suffix(suffix) {
                return cut.to_string();
            }
        }
    }
    title
}

#[cfg(test)]
mod tests {
    use super::*;

    fn page() -> Url {
        Url::parse("https://example.com/blog/post").unwrap()
    }

    #[test]
    fn open_graph_wins_over_the_plain_tags() {
        let html = r#"<html><head>
            <title>Plain title</title>
            <meta name="description" content="Plain description">
            <meta property="og:title" content="The &amp; real &#8220;title&#x201D;">
            <meta content="OG description" property="og:description" />
            <meta property="og:site_name" content='Example'>
            <meta property="og:image" content="/img/card.png">
            </head><body></body></html>"#;
        let meta = parse_meta(html, &page());
        assert_eq!(meta.title.as_deref(), Some("The & real \u{201c}title\u{201d}"));
        assert_eq!(meta.description.as_deref(), Some("OG description"));
        assert_eq!(meta.site_name.as_deref(), Some("Example"));
        assert_eq!(meta.image.as_deref(), Some("https://example.com/img/card.png"));
    }

    #[test]
    fn the_title_tag_and_description_are_the_fallback() {
        let html = "<head><TITLE>\n  Hello   <b>there</b>\n</TITLE><meta name=description content=Short></head>";
        let meta = parse_meta(html, &page());
        assert_eq!(meta.title.as_deref(), Some("Hello there"));
        assert_eq!(meta.description.as_deref(), Some("Short"));
        assert_eq!(meta.image, None);
    }

    #[test]
    fn scripts_comments_and_svg_are_not_read() {
        let html = r#"<!-- <meta property="og:title" content="Commented"> -->
            <script>var x = '<meta property="og:title" content="Scripted">';</script>
            <svg><title>Icon title</title></svg>
            <meta property="og:title" content="Real">"#;
        assert_eq!(parse_meta(html, &page()).title.as_deref(), Some("Real"));
    }

    #[test]
    fn an_image_that_is_not_http_is_dropped_and_base_is_honoured() {
        let bad = r#"<meta property="og:image" content="javascript:alert(1)">"#;
        assert_eq!(parse_meta(bad, &page()).image, None);
        let data = r#"<meta property="og:image" content="data:image/png;base64,AAAA">"#;
        assert_eq!(parse_meta(data, &page()).image, None);
        let based = r#"<base href="https://cdn.example.org/assets/"><meta property="og:image" content="a.jpg">"#;
        assert_eq!(parse_meta(based, &page()).image.as_deref(), Some("https://cdn.example.org/assets/a.jpg"));
    }

    #[test]
    fn text_is_cleaned_and_cut_at_a_word() {
        assert_eq!(clean_text("a\u{202e}b\u{200b}c\u{0007}d", 50).as_deref(), Some("a b c d"));
        assert_eq!(clean_text("  <i></i>  ", 50), None);
        assert_eq!(clean_text("&lt;script&gt;", 50).as_deref(), Some("<script>"));
        let long = "word ".repeat(100);
        let cut = clean_text(&long, 40).unwrap();
        assert!(cut.chars().count() <= 40, "{cut}");
        assert!(cut.ends_with("word…"), "{cut}");
    }

    #[test]
    fn a_github_title_loses_its_suffix() {
        assert_eq!(tidy_title("owner/repo: a thing · GitHub".into(), "github.com"), "owner/repo: a thing");
        assert_eq!(tidy_title("Keep · GitHub".into(), "example.com"), "Keep · GitHub");
        assert_eq!(tidy_title("GitHub - owner/repo: what it does".into(), "github.com"), "owner/repo: what it does");
    }

    #[test]
    fn only_public_web_addresses_are_fetched() {
        for ok in ["https://example.com/a?b=c", "http://example.com", "https://1.1.1.1/", "https://example.com:443/x"] {
            assert!(normalize(ok).is_some(), "{ok} should be fetched");
        }
        for refused in [
            "ftp://example.com/",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "https://user:pw@example.com/",
            "https://example.com:8443/",
            "http://localhost/",
            "http://localhost./",
            "http://app.localhost/",
            "http://printer.local/",
            "http://intranet/",
            "http://127.0.0.1/",
            "http://10.0.0.8/",
            "http://192.168.1.1/",
            "http://172.20.0.1/",
            "http://169.254.169.254/latest/meta-data",
            "http://100.100.1.1/",
            "http://0.0.0.0/",
            "http://[::1]/",
            "http://[fe80::1]/",
            "http://[fd00::1]/",
            "http://[::ffff:127.0.0.1]/",
        ] {
            assert!(normalize(refused).is_none(), "{refused} should be refused");
        }
        assert_eq!(normalize("https://example.com/a#part").unwrap().as_str(), "https://example.com/a");
        assert!(normalize(&format!("https://example.com/{}", "a".repeat(3000))).is_none());
    }

    #[test]
    fn a_name_that_resolves_to_any_private_address_finds_nothing() {
        let public: SocketAddr = "93.184.216.34:0".parse().unwrap();
        let local: SocketAddr = "127.0.0.1:0".parse().unwrap();
        let mapped: SocketAddr = "[::ffff:10.0.0.1]:0".parse().unwrap();
        assert_eq!(public_only([public]), [public]);
        assert_eq!(public_only([public, local, mapped]), [public]);
        assert!(public_only([local, mapped]).is_empty());
    }

    #[test]
    fn a_redirect_to_a_private_address_is_refused_before_it_is_followed() {
        // `get` checks every hop with `fetchable` before it sends anything.
        let start = page();
        for location in ["http://127.0.0.1/admin", "//localhost/x", "http://[::1]:80/", "file:///etc/hosts"] {
            let next = start.join(location).unwrap();
            assert!(!fetchable(&next), "{location}");
        }
    }

    #[test]
    fn only_raster_bytes_become_a_data_url() {
        assert_eq!(sniff_image(b"\x89PNG\r\n\x1a\n\0\0"), Some("image/png"));
        assert_eq!(sniff_image(&[0xff, 0xd8, 0xff, 0xe0]), Some("image/jpeg"));
        assert_eq!(sniff_image(b"GIF89a.."), Some("image/gif"));
        assert_eq!(sniff_image(b"RIFF\0\0\0\0WEBPVP8 "), Some("image/webp"));
        assert_eq!(sniff_image(b"<svg xmlns='http://www.w3.org/2000/svg'/>"), None);
        assert!(data_url(b"GIF89a..").unwrap().starts_with("data:image/gif;base64,"));
    }

    #[test]
    fn a_page_in_latin1_reads_right() {
        let bytes = b"<meta charset=\"iso-8859-1\"><title>Caf\xe9</title>";
        assert_eq!(parse_meta(&decode(bytes, "text/html"), &page()).title.as_deref(), Some("Café"));
        let header = b"<title>Ni\xf1o</title>";
        assert_eq!(parse_meta(&decode(header, "text/html; charset=windows-1252"), &page()).title.as_deref(), Some("Niño"));
    }
}

//! What the browser says it is. Headless Chrome gives itself away only by
//! `HeadlessChrome/` in its user agent; every other value is what the same
//! binary reports headed. So the identity is read from the binary once, and
//! only that token changes.
//!
//! It goes to Chrome twice: the `--user-agent` flag alone leaves the
//! high-entropy client hints empty, and a CDP override alone leaves
//! `HeadlessChrome` in service workers (Chrome 153, another app; the identity
//! test here checks page, worker and request headers on the installed one).

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::launch::{self, LaunchOptions};
use super::Connection;

pub const HIGH_ENTROPY_HINTS: &[&str] = &[
    "architecture",
    "bitness",
    "brands",
    "formFactors",
    "fullVersionList",
    "mobile",
    "model",
    "platform",
    "platformVersion",
    "uaFullVersion",
    "wow64",
];

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Identity {
    pub user_agent: String,
    /// CDP's `Emulation.UserAgentMetadata`.
    pub metadata: Value,
}

impl Identity {
    /// What a headless launch read, as that binary reports it headed. A build
    /// that names itself headless anywhere else is refused.
    pub fn headed(user_agent: &str, hints: &Value) -> Result<Self, String> {
        let user_agent = user_agent.replace("HeadlessChrome/", "Chrome/");
        if !user_agent.contains(" Chrome/") || user_agent.to_ascii_lowercase().contains("headless") {
            return Err(format!("The browser's user agent is not Chrome's: {user_agent}"));
        }
        let text =
            |key: &str| hints.get(key).and_then(Value::as_str).map(String::from).ok_or(format!("The browser reported no {key}."));
        let brands = |key: &str| -> Result<Value, String> {
            let list = hints
                .get(key)
                .and_then(Value::as_array)
                .filter(|list| !list.is_empty())
                .ok_or(format!("The browser reported no {key}."))?;
            if list.iter().any(|brand| brand["brand"].as_str().unwrap_or("").to_ascii_lowercase().contains("headless")) {
                return Err("The browser reports a headless brand.".into());
            }
            Ok(Value::Array(list.iter().map(|brand| json!({ "brand": brand["brand"], "version": brand["version"] })).collect()))
        };
        let metadata = json!({
            "brands": brands("brands")?,
            "fullVersionList": brands("fullVersionList")?,
            "fullVersion": text("uaFullVersion")?,
            "platform": text("platform")?,
            "platformVersion": text("platformVersion")?,
            "architecture": text("architecture")?,
            "model": text("model")?,
            "mobile": hints.get("mobile").and_then(Value::as_bool).unwrap_or(false),
            "bitness": text("bitness")?,
            "wow64": hints.get("wow64").and_then(Value::as_bool).unwrap_or(false),
            "formFactors": hints.get("formFactors").cloned().unwrap_or(json!([])),
        });
        Ok(Self { user_agent, metadata })
    }

    /// `Emulation.setUserAgentOverride`'s and `Network.setUserAgentOverride`'s params.
    pub fn override_params(&self) -> Value {
        json!({ "userAgent": self.user_agent, "userAgentMetadata": self.metadata })
    }

    /// The same Chrome on an Android phone, as Chrome's reduced user agent
    /// writes it, for a page that emulates a mobile viewport.
    pub fn mobile(&self) -> Self {
        let major = self.user_agent.split(" Chrome/").nth(1).and_then(|rest| rest.split('.').next()).unwrap_or("0");
        let user_agent = format!(
            "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/{major}.0.0.0 Mobile Safari/537.36"
        );
        let mut metadata = self.metadata.clone();
        metadata["platform"] = json!("Android");
        metadata["platformVersion"] = json!("14.0.0");
        metadata["architecture"] = json!("");
        metadata["bitness"] = json!("");
        metadata["model"] = json!("Pixel 8");
        metadata["mobile"] = json!(true);
        metadata["formFactors"] = json!(["Mobile"]);
        Self { user_agent, metadata }
    }

    /// Reads the identity from a throwaway launch of `chrome`, or from
    /// `cache` when it was read from this same binary before.
    pub fn of_binary(chrome: &Path, scratch: &Path, cache: Option<&Path>) -> Result<Self, String> {
        let stamp = binary_stamp(chrome);
        if let Some(cache) = cache {
            if let Ok(saved) =
                std::fs::read(cache).map_err(|_| ()).and_then(|bytes| serde_json::from_slice::<Cached>(&bytes).map_err(|_| ()))
            {
                if Some(&saved.stamp) == stamp.as_ref() {
                    return Ok(saved.identity);
                }
            }
        }
        let identity = calibrate(chrome, scratch)?;
        if let (Some(cache), Some(stamp)) = (cache, stamp) {
            let saved = Cached { stamp, identity: identity.clone() };
            let _ = std::fs::write(cache, serde_json::to_vec(&saved).unwrap_or_default());
        }
        Ok(identity)
    }
}

#[derive(Serialize, Deserialize)]
struct Cached {
    stamp: String,
    identity: Identity,
}

/// The binary's path, size and modification time: an update replaces it.
fn binary_stamp(chrome: &Path) -> Option<String> {
    let meta = std::fs::metadata(chrome).ok()?;
    let modified = meta.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs();
    Some(format!("{}:{}:{modified}", chrome.display(), meta.len()))
}

fn calibrate(chrome: &Path, scratch: &Path) -> Result<Identity, String> {
    let dir: PathBuf = scratch.join(format!("calibrate-{}", uuid::Uuid::new_v4()));
    let options = LaunchOptions::new(chrome.to_path_buf(), dir.clone());
    let (process, pipe) = launch::spawn(&options)?;
    let conn = Connection::new(pipe.to_chrome, pipe.from_chrome);
    let read = (|| {
        let version = conn.send_timeout(None, "Browser.getVersion", json!({}), Duration::from_secs(60))?;
        let targets = conn.send(None, "Target.getTargets", json!({}))?;
        let page = targets["targetInfos"]
            .as_array()
            .and_then(|list| list.iter().find(|target| target["type"] == "page"))
            .and_then(|target| target["targetId"].as_str())
            .ok_or("Chrome opened no page.")?
            .to_string();
        let attached = conn.send(None, "Target.attachToTarget", json!({ "targetId": page, "flatten": true }))?;
        let session = attached["sessionId"].as_str().ok_or("Chrome attached no session.")?;
        // about:blank is no secure context, so it has no userAgentData. This
        // page is, and runs no script of anyone's.
        super::page::open_offline(&conn, session, "http://localhost/__crew_identity")?;
        let hints = conn.send(
            Some(session),
            "Runtime.evaluate",
            json!({
                "expression": format!("navigator.userAgentData.getHighEntropyValues({})", serde_json::to_string(HIGH_ENTROPY_HINTS).unwrap_or_default()),
                "awaitPromise": true,
                "returnByValue": true,
            }),
        )?;
        if let Some(details) = hints.get("exceptionDetails") {
            return Err(format!(
                "Could not read the client hints: {}",
                details["exception"]["description"].as_str().unwrap_or("exception")
            ));
        }
        Identity::headed(version["userAgent"].as_str().unwrap_or(""), &hints["result"]["value"])
    })();
    let _ = conn.send_timeout(None, "Browser.close", json!({}), Duration::from_secs(5));
    conn.close();
    process.stop(Duration::from_secs(5));
    let _ = std::fs::remove_dir_all(&dir);
    read.map_err(|error| launch::explain_failure(&process.output()).unwrap_or(error))
}

#[cfg(test)]
mod unit {
    use super::*;

    fn hints() -> Value {
        json!({
            "brands": [{ "brand": "Google Chrome", "version": "158" }],
            "fullVersionList": [{ "brand": "Google Chrome", "version": "158.0.1.2" }],
            "uaFullVersion": "158.0.1.2", "platform": "macOS", "platformVersion": "14.6.0",
            "architecture": "arm", "model": "", "mobile": false, "bitness": "64", "wow64": false, "formFactors": ["Desktop"],
        })
    }

    #[test]
    fn drops_only_the_headless_token() {
        let read = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/158.0.0.0 Safari/537.36";
        let identity = Identity::headed(read, &hints()).unwrap();
        assert_eq!(identity.user_agent, read.replace("HeadlessChrome", "Chrome"));
        assert_eq!(identity.metadata["platformVersion"], "14.6.0");
        let mobile = identity.mobile();
        assert!(mobile.user_agent.contains("Chrome/158.0.0.0 Mobile Safari"));
        assert_eq!(mobile.metadata["mobile"], true);
    }

    #[test]
    fn refuses_a_headless_brand() {
        let mut hints = hints();
        hints["brands"] = json!([{ "brand": "HeadlessChrome", "version": "158" }]);
        assert!(Identity::headed("Mozilla/5.0 Chrome/158.0.0.0 Safari/537.36", &hints).is_err());
    }
}

use std::{
    fs,
    path::PathBuf,
    sync::atomic::{AtomicUsize, Ordering},
    thread,
    time::Duration,
};

use serde::Serialize;
use sha1::{Digest, Sha1};

use crate::paths;

/// One file to fetch. With `sha1` set, the bytes must match or the file is rejected.
#[derive(Clone, Debug)]
pub struct Job {
    pub url: String,
    pub path: PathBuf,
    pub sha1: Option<String>,
}

/// Event payload for the `install-progress` event.
#[derive(Clone, Serialize)]
pub struct Progress {
    pub stage: String,
    pub done: usize,
    pub total: usize,
}

/// Progress callback: stage name, files done, files total.
pub type Emit<'a> = &'a (dyn Fn(&str, usize, usize) + Sync);

pub fn client() -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .user_agent("Ladope/0.1 (+https://github.com/darkness22s/ladope)")
        .build()
        .map_err(|e| e.to_string())
}

pub fn sha1_hex(bytes: &[u8]) -> String {
    format!("{:x}", Sha1::digest(bytes))
}

/// Downloads a URL, retrying up to three times.
pub fn get_bytes(client: &reqwest::blocking::Client, url: &str) -> Result<Vec<u8>, String> {
    let mut last_err = String::new();
    for attempt in 1..=3u64 {
        let result = client
            .get(url)
            .send()
            .and_then(|r| r.error_for_status())
            .and_then(|r| r.bytes());
        match result {
            Ok(bytes) => return Ok(bytes.to_vec()),
            Err(e) => {
                last_err = format!("{url}: {e}");
                thread::sleep(Duration::from_millis(500 * attempt));
            }
        }
    }
    Err(last_err)
}

pub fn get_json(client: &reqwest::blocking::Client, url: &str) -> Result<serde_json::Value, String> {
    let bytes = get_bytes(client, url)?;
    serde_json::from_slice(&bytes).map_err(|e| format!("{url}: {e}"))
}

/// Makes sure the file exists and matches its SHA-1. Existing good files are not downloaded again.
pub fn ensure_file(client: &reqwest::blocking::Client, job: &Job) -> Result<(), String> {
    if let Ok(existing) = fs::read(&job.path) {
        if job.sha1.as_deref().map_or(true, |h| sha1_hex(&existing) == h) {
            return Ok(());
        }
    }
    let bytes = get_bytes(client, &job.url)?;
    if let Some(expected) = &job.sha1 {
        let got = sha1_hex(&bytes);
        if &got != expected {
            return Err(format!("checksum mismatch for {} (got {got})", job.url));
        }
    }
    paths::write_atomic(&job.path, &bytes)
}

/// Runs `ensure_file` on every job across 8 worker threads, reporting progress.
pub fn fetch_all(
    client: &reqwest::blocking::Client,
    jobs: &[Job],
    progress: &(dyn Fn(usize, usize) + Sync),
) -> Result<(), String> {
    let total = jobs.len();
    if total == 0 {
        return Ok(());
    }
    let done = AtomicUsize::new(0);
    let chunk = total.div_ceil(8);
    let results: Vec<Result<(), String>> = thread::scope(|s| {
        let handles: Vec<_> = jobs
            .chunks(chunk)
            .map(|part| {
                let done = &done;
                s.spawn(move || -> Result<(), String> {
                    for job in part {
                        ensure_file(client, job)?;
                        let n = done.fetch_add(1, Ordering::Relaxed) + 1;
                        progress(n, total);
                    }
                    Ok(())
                })
            })
            .collect();
        handles
            .into_iter()
            .map(|h| h.join().unwrap_or_else(|_| Err("download worker panicked".to_string())))
            .collect()
    });
    results.into_iter().collect()
}

/// Converts a Maven coordinate like `g:a:v[:classifier]` to its repository path.
pub fn maven_path(name: &str) -> Option<String> {
    let parts: Vec<&str> = name.split(':').collect();
    if parts.len() < 3 {
        return None;
    }
    let (group, artifact, version) = (parts[0], parts[1], parts[2]);
    let file = match parts.get(3) {
        Some(classifier) => format!("{artifact}-{version}-{classifier}.jar"),
        None => format!("{artifact}-{version}.jar"),
    };
    Some(format!("{}/{artifact}/{version}/{file}", group.replace('.', "/")))
}

/// `group:artifact` key, used to drop duplicate libraries on the class path.
pub fn ga_key(name: &str) -> String {
    name.split(':').take(2).collect::<Vec<_>>().join(":")
}

/// Evaluates Mojang-style `rules`. Missing rules allow. The last matching rule wins.
/// Only Windows is supported, and feature-gated rules never match.
pub fn rules_allow(rules: &serde_json::Value) -> bool {
    let Some(list) = rules.as_array() else {
        return true;
    };
    let mut allowed = false;
    for rule in list {
        if rule.get("features").is_some() {
            continue;
        }
        let matches = match rule.get("os") {
            None => true,
            // We ship 64-bit only, so a rule that names an arch never matches.
            Some(os) => os["name"] == "windows" && os.get("arch").is_none(),
        };
        if matches {
            allowed = rule["action"] == "allow";
        }
    }
    allowed
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn maven_paths() {
        assert_eq!(
            maven_path("org.ow2.asm:asm:9.10.1").as_deref(),
            Some("org/ow2/asm/asm/9.10.1/asm-9.10.1.jar")
        );
        assert_eq!(
            maven_path("org.lwjgl:lwjgl:3.3.3:natives-windows").as_deref(),
            Some("org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3-natives-windows.jar")
        );
        assert_eq!(maven_path("broken"), None);
    }

    #[test]
    fn rules() {
        assert!(rules_allow(&json!(null)));
        assert!(rules_allow(&json!([{ "action": "allow", "os": { "name": "windows" } }])));
        assert!(!rules_allow(&json!([{ "action": "allow", "os": { "name": "osx" } }])));
        assert!(!rules_allow(&json!([{ "action": "allow", "features": { "is_demo_user": true } }])));
        assert!(!rules_allow(&json!([
            { "action": "allow" },
            { "action": "disallow", "os": { "name": "windows" } }
        ])));
    }
}

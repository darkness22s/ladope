use std::path::{Path, PathBuf};

use serde_json::Value;

use crate::{
    download::{self, Emit, Job},
    mojang::Lib,
    paths::{FABRIC_LOADER, MC_VERSION},
};

const FABRIC_MAVEN: &str = "https://maven.fabricmc.net/";

/// The Fabric profile for 1.21.11 and its libraries.
pub struct Fabric {
    pub profile: Value,
    pub libraries: Vec<Lib>,
}

/// Fetches the Fabric profile for the pinned loader and downloads its libraries.
pub fn install(client: &reqwest::blocking::Client, root: &Path, emit: Emit) -> Result<Fabric, String> {
    let url = format!("https://meta.fabricmc.net/v2/versions/loader/{MC_VERSION}/{FABRIC_LOADER}/profile/json");
    let profile = download::get_json(client, &url)?;

    let empty = Vec::new();
    let mut jobs = Vec::new();
    let mut libraries = Vec::new();
    for lib in profile["libraries"].as_array().unwrap_or(&empty) {
        let name = lib["name"].as_str().ok_or("fabric library has no name")?;
        let rel = download::maven_path(name).ok_or_else(|| format!("bad maven name {name}"))?;
        let base = lib["url"].as_str().unwrap_or(FABRIC_MAVEN);
        let path: PathBuf = root.join("libraries").join(&rel);
        libraries.push(Lib {
            key: download::ga_key(name),
            path: path.clone(),
        });
        jobs.push(Job {
            url: format!("{base}{rel}"),
            path,
            sha1: lib["sha1"].as_str().map(str::to_string),
        });
    }
    download::fetch_all(client, &jobs, &|d, t| emit("Fabric", d, t))?;

    Ok(Fabric { profile, libraries })
}

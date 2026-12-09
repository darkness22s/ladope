use std::{
    fs,
    path::{Path, PathBuf},
};

use serde_json::Value;

use crate::{
    download::{self, Emit, Job},
    paths::MC_VERSION,
};

const MANIFEST_URL: &str = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";
const JAVA_INDEX_URL: &str =
    "https://piston-meta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json";
const ASSET_BASE: &str = "https://resources.download.minecraft.net";
pub const JAVA_PLATFORM: &str = "windows-x64";

/// A library on the class path, with the key used to drop duplicates.
#[derive(Clone, Debug)]
pub struct Lib {
    pub key: String,
    pub path: PathBuf,
}

/// Everything needed from the vanilla 1.21.11 install.
pub struct Vanilla {
    pub version: Value,
    pub client_jar: PathBuf,
    pub libraries: Vec<Lib>,
    pub java: PathBuf,
}

/// Downloads vanilla 1.21.11 and Mojang's Java 21 runtime into `root`.
/// Every file is checked by SHA-1. Files already present and correct are skipped.
pub fn install(client: &reqwest::blocking::Client, root: &Path, emit: Emit) -> Result<Vanilla, String> {
    // 1. Version JSON, found through Mojang's version manifest.
    let manifest = download::get_json(client, MANIFEST_URL)?;
    let entry = manifest["versions"]
        .as_array()
        .and_then(|list| list.iter().find(|e| e["id"] == MC_VERSION))
        .ok_or("1.21.11 is not in Mojang's version manifest")?;
    let version_path = root.join("versions").join(MC_VERSION).join(format!("{MC_VERSION}.json"));
    download::ensure_file(
        client,
        &Job {
            url: entry["url"].as_str().ok_or("manifest entry has no url")?.to_string(),
            path: version_path.clone(),
            sha1: entry["sha1"].as_str().map(str::to_string),
        },
    )?;
    let version: Value = serde_json::from_slice(&fs::read(&version_path).map_err(|e| e.to_string())?)
        .map_err(|e| format!("version json: {e}"))?;

    // 2. Client jar.
    let client_entry = &version["downloads"]["client"];
    let client_jar = root.join("versions").join(MC_VERSION).join(format!("{MC_VERSION}.jar"));
    let client_job = Job {
        url: client_entry["url"].as_str().ok_or("no client url")?.to_string(),
        path: client_jar.clone(),
        sha1: client_entry["sha1"].as_str().map(str::to_string),
    };
    download::ensure_file(client, &client_job)?;

    // 3. Libraries. Rules pick the Windows entries. Fabric libraries come later.
    let libraries_root = root.join("libraries");
    let empty = Vec::new();
    let mut lib_jobs = Vec::new();
    let mut libraries = Vec::new();
    for lib in version["libraries"].as_array().unwrap_or(&empty) {
        if !download::rules_allow(&lib["rules"]) {
            continue;
        }
        let artifact = match lib["natives"]["windows"].as_str() {
            Some(classifier) => {
                let key = classifier.replace("${arch}", "64");
                &lib["downloads"]["classifiers"][key]
            }
            None => &lib["downloads"]["artifact"],
        };
        let (Some(url), Some(rel)) = (artifact["url"].as_str(), artifact["path"].as_str()) else {
            continue;
        };
        let path = libraries_root.join(rel);
        libraries.push(Lib {
            key: download::ga_key(lib["name"].as_str().unwrap_or_default()),
            path: path.clone(),
        });
        lib_jobs.push(Job {
            url: url.to_string(),
            path,
            sha1: artifact["sha1"].as_str().map(str::to_string),
        });
    }
    download::fetch_all(client, &lib_jobs, &|d, t| emit("Libraries", d, t))?;

    // 4. Asset index, then every asset object.
    let index_ref = &version["assetIndex"];
    let index_id = index_ref["id"].as_str().ok_or("no asset index id")?.to_string();
    let index_path = root.join("assets").join("indexes").join(format!("{index_id}.json"));
    download::ensure_file(
        client,
        &Job {
            url: index_ref["url"].as_str().ok_or("no asset index url")?.to_string(),
            path: index_path.clone(),
            sha1: index_ref["sha1"].as_str().map(str::to_string),
        },
    )?;
    let index: Value = serde_json::from_slice(&fs::read(&index_path).map_err(|e| e.to_string())?)
        .map_err(|e| format!("asset index: {e}"))?;
    let objects = index["objects"].as_object().cloned().unwrap_or_default();
    let asset_jobs: Vec<Job> = objects
        .values()
        .filter_map(|obj| obj["hash"].as_str())
        .map(|hash| {
            let prefix = &hash[..2];
            Job {
                url: format!("{ASSET_BASE}/{prefix}/{hash}"),
                path: root.join("assets").join("objects").join(prefix).join(hash),
                sha1: Some(hash.to_string()),
            }
        })
        .collect();
    download::fetch_all(client, &asset_jobs, &|d, t| emit("Assets", d, t))?;

    // 5. Java runtime. The version JSON names the component, usually java-runtime-delta for Java 21.
    let component = version["javaVersion"]["component"].as_str().unwrap_or("jre-legacy");
    let all = download::get_json(client, JAVA_INDEX_URL)?;
    let runtime_entry = &all[JAVA_PLATFORM][component][0]["manifest"];
    let runtime_manifest = download::get_json(
        client,
        runtime_entry["url"].as_str().ok_or("no Java runtime manifest url")?,
    )?;
    let runtime_root = root.join("runtime").join(component).join(JAVA_PLATFORM).join(component);
    let mut java_jobs = Vec::new();
    if let Some(files) = runtime_manifest["files"].as_object() {
        for (rel, file) in files {
            if file["type"] != "file" {
                continue;
            }
            let raw = &file["downloads"]["raw"];
            if let Some(url) = raw["url"].as_str() {
                java_jobs.push(Job {
                    url: url.to_string(),
                    path: runtime_root.join(rel),
                    sha1: raw["sha1"].as_str().map(str::to_string),
                });
            }
        }
    }
    download::fetch_all(client, &java_jobs, &|d, t| emit("Java", d, t))?;

    Ok(Vanilla {
        version,
        client_jar,
        libraries,
        java: runtime_root.join("bin").join("javaw.exe"),
    })
}

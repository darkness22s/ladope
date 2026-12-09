use std::{
    collections::{HashMap, HashSet},
    fs::{self, File},
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

use serde_json::Value;
use tauri::{AppHandle, Emitter};

use crate::{
    download::{self, Progress},
    fabric::{self, Fabric},
    mojang::{self, Vanilla},
    paths::{self, MC_VERSION},
    settings::{self, Settings},
};

const LAUNCHER_NAME: &str = "Ladope";
const LAUNCHER_VERSION: &str = "0.1.0";

/// Installs anything missing, then starts Minecraft. Returns the process id.
/// Runs on a blocking thread, because the install does network and disk work.
pub fn play(app: &AppHandle) -> Result<u32, String> {
    let settings = settings::load()?;
    let root = paths::cache_dir()?;
    let game_dir = paths::instance_dir()?;
    fs::create_dir_all(game_dir.join("mods")).map_err(|e| e.to_string())?;
    fs::create_dir_all(game_dir.join("logs")).map_err(|e| e.to_string())?;

    let client = download::client()?;
    let emit = |stage: &str, done: usize, total: usize| {
        let _ = app.emit(
            "install-progress",
            Progress {
                stage: stage.to_string(),
                done,
                total,
            },
        );
    };
    let vanilla = mojang::install(&client, &root, &emit)?;
    let fabric = fabric::install(&client, &root, &emit)?;

    let java = match &settings.java_path {
        Some(custom) => PathBuf::from(custom),
        None => vanilla.java.clone(),
    };
    if !java.exists() {
        return Err(format!("Java not found at {}", java.display()));
    }
    spawn_game(&java, &root, &game_dir, &settings, &vanilla, &fabric)
}

/// Offline UUID, the same way Minecraft derives it: MD5 of "OfflinePlayer:<name>", as a version 3 UUID.
fn offline_uuid(name: &str) -> String {
    let mut bytes = md5::compute(format!("OfflinePlayer:{name}")).0;
    bytes[6] = (bytes[6] & 0x0f) | 0x30;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    let hex: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    format!("{}-{}-{}-{}-{}", &hex[0..8], &hex[8..12], &hex[12..16], &hex[16..20], &hex[20..32])
}

/// Turns Mojang argument entries (plain strings, or objects with `rules`) into a list.
fn push_args(list: &Value, out: &mut Vec<String>) {
    let Some(items) = list.as_array() else {
        return;
    };
    for item in items {
        if let Some(s) = item.as_str() {
            out.push(s.to_string());
        } else if download::rules_allow(&item["rules"]) {
            match &item["value"] {
                Value::String(s) => out.push(s.clone()),
                Value::Array(values) => {
                    out.extend(values.iter().filter_map(|v| v.as_str().map(str::to_string)));
                }
                _ => {}
            }
        }
    }
}

fn substitute(arg: &str, vars: &HashMap<&str, String>) -> String {
    let mut out = arg.to_string();
    for (key, value) in vars {
        out = out.replace(&format!("${{{key}}}"), value);
    }
    out
}

fn spawn_game(
    java: &Path,
    root: &Path,
    game_dir: &Path,
    settings: &Settings,
    vanilla: &Vanilla,
    fabric: &Fabric,
) -> Result<u32, String> {
    // Class path: Fabric libraries first, so their versions win. Duplicates are dropped by group:artifact.
    let mut seen = HashSet::new();
    let mut class_path: Vec<String> = Vec::new();
    for lib in fabric.libraries.iter().chain(vanilla.libraries.iter()) {
        if seen.insert(lib.key.clone()) {
            class_path.push(lib.path.display().to_string());
        }
    }
    class_path.push(vanilla.client_jar.display().to_string());
    let class_path = class_path.join(";");

    let natives = root.join("natives").join(MC_VERSION);
    fs::create_dir_all(&natives).map_err(|e| e.to_string())?;

    let asset_index = vanilla.version["assetIndex"]["id"].as_str().unwrap_or("legacy");
    let fabric_id = fabric.profile["id"].as_str().unwrap_or(MC_VERSION).to_string();
    let uuid = offline_uuid(&settings.username);
    let vars: HashMap<&str, String> = HashMap::from([
        ("auth_player_name", settings.username.clone()),
        ("version_name", fabric_id),
        ("game_directory", game_dir.display().to_string()),
        ("assets_root", root.join("assets").display().to_string()),
        ("assets_index_name", asset_index.to_string()),
        ("auth_uuid", uuid),
        ("auth_access_token", "0".to_string()),
        ("auth_xuid", "0".to_string()),
        ("clientid", String::new()),
        ("user_type", "legacy".to_string()),
        ("version_type", "release".to_string()),
        ("natives_directory", natives.display().to_string()),
        ("launcher_name", LAUNCHER_NAME.to_string()),
        ("launcher_version", LAUNCHER_VERSION.to_string()),
        ("classpath", class_path),
        ("classpath_separator", ";".to_string()),
        ("library_directory", root.join("libraries").display().to_string()),
        ("resolution_width", "854".to_string()),
        ("resolution_height", "480".to_string()),
    ]);

    // Vanilla arguments first, then the Fabric additions. Placeholders are filled last.
    let mut jvm = Vec::new();
    push_args(&vanilla.version["arguments"]["jvm"], &mut jvm);
    push_args(&fabric.profile["arguments"]["jvm"], &mut jvm);
    let mut game = Vec::new();
    push_args(&vanilla.version["arguments"]["game"], &mut game);
    push_args(&fabric.profile["arguments"]["game"], &mut game);

    let main_class = fabric.profile["mainClass"]
        .as_str()
        .ok_or("Fabric profile has no mainClass")?;

    // Game output goes to logs/latest.log, so a crash can be read afterwards.
    let log = File::create(game_dir.join("logs").join("latest.log")).map_err(|e| e.to_string())?;
    let log_err = log.try_clone().map_err(|e| e.to_string())?;

    let child = Command::new(java)
        .arg(format!("-Xmx{}M", settings.ram_mb))
        .args(jvm.iter().map(|a| substitute(a, &vars)))
        .arg(main_class)
        .args(game.iter().map(|a| substitute(a, &vars)))
        .current_dir(game_dir)
        .stdout(Stdio::from(log))
        .stderr(Stdio::from(log_err))
        .spawn()
        .map_err(|e| format!("could not start Java: {e}"))?;
    Ok(child.id())
}

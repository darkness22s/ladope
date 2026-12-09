use std::{
    fs,
    path::{Path, PathBuf},
};

pub const APP_DIR_NAME: &str = "Ladope";
pub const MC_VERSION: &str = "1.21.11";
pub const FABRIC_LOADER: &str = "0.20.1";
pub const DEFAULT_INSTANCE: &str = "default";

/// `%APPDATA%\Ladope`. Everything the launcher writes lives under here.
pub fn app_root() -> Result<PathBuf, String> {
    let appdata = std::env::var_os("APPDATA").ok_or("APPDATA is not set")?;
    Ok(PathBuf::from(appdata).join(APP_DIR_NAME))
}

/// Shared cache for the game version, libraries, assets and Java runtime.
pub fn cache_dir() -> Result<PathBuf, String> {
    Ok(app_root()?.join("minecraft"))
}

/// Game directory for an instance. Only the default instance exists for now.
pub fn instance_dir() -> Result<PathBuf, String> {
    Ok(app_root()?.join("instances").join(DEFAULT_INSTANCE))
}

/// Writes to a temp file next to `path`, then renames it over `path`.
/// A crash mid-write leaves the old file intact.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("create {}: {e}", parent.display()))?;
    }
    let tmp = PathBuf::from(format!("{}.tmp", path.display()));
    fs::write(&tmp, bytes).map_err(|e| format!("write {}: {e}", tmp.display()))?;
    fs::rename(&tmp, path).map_err(|e| format!("rename to {}: {e}", path.display()))
}

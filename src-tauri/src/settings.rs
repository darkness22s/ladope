use serde::{Deserialize, Serialize};

use crate::paths;

/// Global launcher settings, stored in `%APPDATA%\Ladope\settings.json`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub username: String,
    pub ram_mb: u32,
    pub java_path: Option<String>,
    pub theme: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            username: "Player".into(),
            ram_mb: 4096,
            java_path: None,
            theme: "dark".into(),
        }
    }
}

impl Settings {
    /// Brings values from the UI into the allowed range before they are saved.
    pub fn sanitized(mut self) -> Self {
        self.ram_mb = self.ram_mb.clamp(1024, 65536);
        let name: String = self
            .username
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '_')
            .take(16)
            .collect();
        self.username = if name.is_empty() { "Player".into() } else { name };
        self.java_path = self
            .java_path
            .map(|p| p.trim().to_string())
            .filter(|p| !p.is_empty());
        self
    }
}

fn settings_file() -> Result<std::path::PathBuf, String> {
    Ok(paths::app_root()?.join("settings.json"))
}

/// Loads settings. A missing file gives the defaults. A corrupt file is kept
/// as `settings.json.bad`, and the defaults are used.
pub fn load() -> Result<Settings, String> {
    let file = settings_file()?;
    match std::fs::read_to_string(&file) {
        Ok(text) => Ok(serde_json::from_str(&text).unwrap_or_else(|_| {
            let _ = std::fs::rename(&file, file.with_extension("json.bad"));
            Settings::default()
        })),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Settings::default()),
        Err(e) => Err(format!("read settings: {e}")),
    }
}

pub fn save(settings: &Settings) -> Result<(), String> {
    let text = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    paths::write_atomic(&settings_file()?, text.as_bytes())
}

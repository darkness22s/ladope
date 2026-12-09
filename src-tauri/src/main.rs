#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod download;
mod fabric;
mod launch;
mod mojang;
mod paths;
mod settings;

use settings::Settings;
use tauri::AppHandle;

#[tauri::command]
fn get_settings() -> Result<Settings, String> {
    settings::load()
}

#[tauri::command]
fn save_settings(settings: Settings) -> Result<Settings, String> {
    let clean = settings.sanitized();
    settings::save(&clean)?;
    Ok(clean)
}

/// Installs anything missing, then starts Minecraft. Returns the process id.
#[tauri::command]
async fn play(app: AppHandle) -> Result<u32, String> {
    tauri::async_runtime::spawn_blocking(move || launch::play(&app))
        .await
        .map_err(|e| e.to_string())?
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![get_settings, save_settings, play])
        .run(tauri::generate_context!())
        .expect("error while running Ladope");
}

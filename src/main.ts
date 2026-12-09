import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

interface Settings {
  username: string;
  ramMb: number;
  javaPath: string | null;
  theme: string;
}

interface Progress {
  stage: string;
  done: number;
  total: number;
}

const byId = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
};

const username = byId<HTMLInputElement>("username");
const ram = byId<HTMLInputElement>("ram");
const javaPath = byId<HTMLInputElement>("java");
const play = byId<HTMLButtonElement>("play");
const status = byId<HTMLParagraphElement>("status");

// The theme is not editable yet, but it is kept so saves do not drop it.
let theme = "dark";

function show(s: Settings): void {
  theme = s.theme;
  username.value = s.username;
  ram.value = String(s.ramMb);
  javaPath.value = s.javaPath ?? "";
}

// Every change is saved at once. The Rust side returns the cleaned values.
async function save(): Promise<void> {
  const next: Settings = {
    username: username.value,
    ramMb: Number(ram.value),
    javaPath: javaPath.value.trim() || null,
    theme,
  };
  try {
    show(await invoke<Settings>("save_settings", { settings: next }));
  } catch (err) {
    status.textContent = `Could not save settings: ${String(err)}`;
  }
}

async function start(): Promise<void> {
  play.disabled = true;
  status.textContent = "Preparing...";
  try {
    const pid = await invoke<number>("play");
    status.textContent = `Minecraft started (process ${pid}).`;
  } catch (err) {
    status.textContent = `Could not start: ${String(err)}`;
  } finally {
    play.disabled = false;
  }
}

async function init(): Promise<void> {
  show(await invoke<Settings>("get_settings"));
  await listen<Progress>("install-progress", (e) => {
    status.textContent = `${e.payload.stage}: ${e.payload.done} / ${e.payload.total}`;
  });
  username.addEventListener("change", save);
  ram.addEventListener("change", save);
  javaPath.addEventListener("change", save);
  play.addEventListener("click", start);
}

init().catch((err) => {
  status.textContent = `Startup failed: ${String(err)}`;
});

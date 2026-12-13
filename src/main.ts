// Ladope main window. Renders the instance list, the selected instance and its playtime chart.
// Every value comes from the main process through window.ladope (electron/preload.ts).
import type { Instance, Progress, Settings } from "../electron/types";
import { drawPlaytime, formatDuration, lastDays, type DayBar } from "./chart";

const DEFAULT_INSTANCE = "default";
const CHART_DAYS = 14;
const MINECRAFT = "Minecraft 1.21.11 · Fabric 0.20.1";

const byId = <T extends HTMLElement>(id: string): T => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing #${id}`);
  return node as T;
};

// The chart is an SVG element, which is not an HTMLElement.
const svgById = (id: string): SVGSVGElement => {
  const node = document.getElementById(id);
  if (!(node instanceof SVGSVGElement)) throw new Error(`missing svg #${id}`);
  return node;
};

const ui = {
  body: document.body,
  shell: byId("shell"),
  list: byId("instList"),
  newInst: byId("newInst"),
  railTotal: byId("railTotal"),
  themeTgl: byId("themeTgl"),
  loadError: byId("loadError"),
  loadErrorText: byId("loadErrorText"),
  loadRetry: byId("loadRetry"),
  emptyState: byId("emptyState"),
  emptyNew: byId("emptyNew"),
  noSelection: byId("noSelection"),
  detail: byId("detail"),
  backBtn: byId("backBtn"),
  mainTitle: byId("mainTitle"),
  mainState: byId("mainState"),
  specLine: byId("specLine"),
  playBtn: byId<HTMLButtonElement>("playBtn"),
  moreBtn: byId("moreBtn"),
  moreMenu: byId("moreMenu"),
  rmBtn: byId("rmBtn"),
  alert: byId("alert"),
  alertText: byId("alertText"),
  alertDismiss: byId("alertDismiss"),
  chartTitle: byId("chartTitle"),
  playTotal: byId("playTotal"),
  playChart: svgById("playChart"),
  playNote: byId("playNote"),
  launchCard: byId("launchCard"),
  launchText: byId("launchText"),
  launchBar: byId("launchBar"),
  username: byId<HTMLInputElement>("username"),
  ram: byId<HTMLInputElement>("ram"),
  java: byId<HTMLInputElement>("java"),
  toasts: byId("toasts"),
  mkScrim: byId("mkScrim"),
  mkName: byId<HTMLInputElement>("mkName"),
  mkErr: byId("mkErr"),
  mkCancel: byId("mkCancel"),
  mkDone: byId<HTMLButtonElement>("mkDone"),
  cfmScrim: byId("cfmScrim"),
  cfmTitle: byId("cfmTitle"),
  cfmText: byId("cfmText"),
  cfmCancel: byId("cfmCancel"),
  cfmOk: byId<HTMLButtonElement>("cfmOk"),
};

let instances: Instance[] = [];
let settings: Settings | null = null;
let selectedId: string | null = null;
let launching: string | null = null; // instance id while Play runs
let progress: Progress | null = null;
let menuOpen = false;
let openScrim: HTMLElement | null = null;
let dialogOpener: HTMLElement | null = null; // focus to return to when a dialog closes
let confirmAction: (() => Promise<void>) | null = null;
let creating = false; // a create request is in flight; a second submit is ignored

/** Messages from ipcRenderer.invoke come as "Error invoking remote method '…': Error: text". Keep the text. */
function errText(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw.replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
}

function h<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// ---------- theme ----------

function savedDark(): boolean {
  try {
    return localStorage.getItem("ladope.theme") === "dark";
  } catch {
    return false;
  }
}

function applyTheme(dark: boolean): void {
  document.documentElement.classList.toggle("dark", dark);
  try {
    localStorage.setItem("ladope.theme", dark ? "dark" : "light");
  } catch {
    // No storage: the choice lasts for this session only.
  }
}

// ---------- messages ----------

function toast(message: string, isErr = false): void {
  const node = h("div", "toast" + (isErr ? " err" : ""), message);
  ui.toasts.appendChild(node);
  setTimeout(() => node.remove(), isErr ? 6000 : 3500);
}

function showAlert(message: string): void {
  ui.alertText.textContent = message;
  ui.alert.hidden = false;
}

function clearAlert(): void {
  ui.alert.hidden = true;
  ui.alertText.textContent = "";
}

// ---------- layers: the create and confirm dialogs, and the More menu ----------

/** Shows a dialog, moves focus into it and remembers where focus was, so closing can return it. */
function openDialog(scrim: HTMLElement, initialFocus: HTMLElement): void {
  dialogOpener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  openScrim = scrim;
  scrim.classList.add("on");
  scrim.setAttribute("aria-hidden", "false");
  initialFocus.focus();
}

function closeDialog(): void {
  if (!openScrim) return;
  openScrim.classList.remove("on");
  openScrim.setAttribute("aria-hidden", "true");
  openScrim = null;
  confirmAction = null;
  dialogOpener?.focus();
  dialogOpener = null;
}

function setMenu(open: boolean): void {
  menuOpen = open;
  ui.moreMenu.hidden = !open;
  ui.moreBtn.setAttribute("aria-expanded", String(open));
}

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (openScrim) {
    closeDialog();
    event.preventDefault();
  } else if (menuOpen) {
    setMenu(false);
    event.preventDefault();
  }
});

document.addEventListener("click", (event) => {
  if (menuOpen && !ui.moreMenu.contains(event.target as Node) && event.target !== ui.moreBtn) setMenu(false);
});

// ---------- rendering ----------

function selectedInstance(): Instance | null {
  return instances.find((inst) => inst.id === selectedId) ?? null;
}

function renderRail(): void {
  // The rows are rebuilt on every refresh (a playtime tick causes one), so keep keyboard focus on the same instance.
  const focusedId = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.id : undefined;
  const totalSeconds = instances.reduce((sum, inst) => sum + inst.playtimeSeconds, 0);
  ui.railTotal.textContent = `${formatDuration(totalSeconds)} in total`;
  ui.list.replaceChildren();
  if (instances.length === 0) {
    ui.list.appendChild(h("p", "rail-empty", "No instances yet."));
    return;
  }
  for (const inst of instances) {
    const row = h("button", "inst-row" + (inst.id === selectedId ? " on" : ""));
    row.type = "button";
    row.dataset.id = inst.id;
    row.setAttribute("aria-current", String(inst.id === selectedId));
    const main = h("span", "inst-main");
    main.append(h("span", "inst-title", inst.name), h("span", "inst-meta", `${formatDuration(inst.playtimeSeconds)} played`));
    row.appendChild(main);
    row.addEventListener("click", () => select(inst.id));
    ui.list.appendChild(row);
  }
  if (focusedId) ui.list.querySelector<HTMLElement>(`[data-id="${focusedId}"]`)?.focus();
}

let chartDays: DayBar[] = [];

function renderChart(inst: Instance): void {
  chartDays = lastDays(inst.playtimeByDay, CHART_DAYS, new Date());
  drawPlaytime(ui.playChart, chartDays);
}

// The chart is drawn at its real width, so a resize (or the pane appearing) redraws it.
new ResizeObserver(() => drawPlaytime(ui.playChart, chartDays)).observe(ui.playChart);

function renderDetail(inst: Instance): void {
  const busy = launching === inst.id;
  ui.mainTitle.textContent = inst.name;
  ui.mainState.textContent = busy ? "Starting" : "Ready";
  ui.mainState.className = "badge" + (busy ? " st-starting" : "");
  const last = inst.lastPlayed ? `last played ${new Date(inst.lastPlayed).toLocaleDateString()}` : "never played";
  ui.specLine.textContent = `${MINECRAFT} · ${last}`;

  ui.playBtn.textContent = busy ? "Starting…" : "Play";
  ui.playBtn.disabled = launching !== null;
  ui.rmBtn.hidden = inst.id === DEFAULT_INSTANCE;

  ui.launchCard.hidden = !busy;
  if (busy) updateLaunchCard();

  ui.chartTitle.textContent = `Playtime, last ${CHART_DAYS} days`;
  ui.playTotal.textContent = `${formatDuration(inst.playtimeSeconds)} total`;
  ui.playNote.textContent = "Counted while Minecraft runs, one minute at a time.";
  renderChart(inst);
}

function updateLaunchCard(): void {
  const p = progress;
  ui.launchText.textContent = p ? (p.total > 0 ? `${p.stage}: ${p.done} of ${p.total}` : p.stage) : "Preparing…";
  const pct = p && p.total > 0 ? Math.min(100, Math.round((p.done / p.total) * 100)) : 0;
  ui.launchBar.style.width = `${pct}%`;
  ui.launchBar.parentElement?.setAttribute("aria-valuenow", String(pct));
}

function renderMain(): void {
  const inst = selectedInstance();
  const hasAny = instances.length > 0;
  ui.emptyState.hidden = hasAny;
  ui.noSelection.hidden = !hasAny || inst !== null;
  ui.detail.hidden = inst === null;
  ui.shell.classList.toggle("show-detail", inst !== null);
  setMenu(menuOpen && inst !== null);
  if (inst) renderDetail(inst);
}

function renderAll(): void {
  renderRail();
  renderMain();
}

function fillSettings(s: Settings): void {
  settings = s;
  ui.username.value = s.username;
  ui.ram.value = String(s.ramMb);
  ui.java.value = s.javaPath ?? "";
}

// ---------- actions ----------

// Each refresh gets a number. A slower, older list must not replace a newer one.
let refreshSeq = 0;

async function refresh(): Promise<void> {
  const seq = ++refreshSeq;
  const list = await window.ladope.listInstances();
  if (seq !== refreshSeq) return;
  instances = list;
  if (selectedId !== null && !instances.some((inst) => inst.id === selectedId)) selectedId = null;
  renderAll();
}

function select(id: string | null): void {
  selectedId = id;
  setMenu(false);
  clearAlert();
  renderAll();
}

async function play(inst: Instance): Promise<void> {
  if (launching !== null) return;
  launching = inst.id;
  progress = null;
  clearAlert();
  renderAll();
  try {
    const pid = await window.ladope.play(inst.id);
    toast(`${inst.name} started (process ${pid}).`);
  } catch (err) {
    showAlert(`Could not start ${inst.name}: ${errText(err)}`);
  } finally {
    // Clear the launch state first, so the button and the card recover even if the reload fails.
    launching = null;
    progress = null;
    renderAll();
    await refresh().catch((err: unknown) => toast(`Could not reload instances: ${errText(err)}`, true));
  }
}

function openCreate(): void {
  ui.mkName.value = "";
  ui.mkErr.textContent = "";
  openDialog(ui.mkScrim, ui.mkName);
}

async function createFromDialog(): Promise<void> {
  if (creating) return;
  const name = ui.mkName.value.trim();
  if (!name) {
    ui.mkErr.textContent = "Give the instance a name.";
    return;
  }
  creating = true;
  ui.mkDone.disabled = true;
  let created: Instance;
  try {
    created = await window.ladope.createInstance(name);
  } catch (err) {
    ui.mkErr.textContent = errText(err);
    return;
  } finally {
    creating = false;
    ui.mkDone.disabled = false;
  }
  // The instance exists now, so the dialog closes whatever happens with the reload.
  closeDialog();
  selectedId = created.id;
  clearAlert();
  try {
    await refresh();
    toast(`Created ${created.name}.`);
  } catch (err) {
    renderAll();
    toast(`Created ${created.name}, but the list could not reload: ${errText(err)}`, true);
  }
}

function askRemove(inst: Instance): void {
  setMenu(false);
  ui.cfmTitle.textContent = "Remove instance?";
  ui.cfmText.textContent = `${inst.name} and its mods, saves and logs are deleted. This cannot be undone.`;
  ui.cfmOk.textContent = "Remove instance";
  confirmAction = async () => {
    await window.ladope.removeInstance(inst.id);
    selectedId = null;
    clearAlert();
    await refresh();
    toast(`Removed ${inst.name}.`);
  };
  openDialog(ui.cfmScrim, ui.cfmCancel); // Cancel is the safe default
}

async function confirmOk(): Promise<void> {
  const action = confirmAction;
  if (!action) return;
  ui.cfmOk.disabled = true;
  try {
    await action();
  } catch (err) {
    showAlert(errText(err));
  } finally {
    ui.cfmOk.disabled = false;
    closeDialog();
  }
}

// Every change is saved at once. The main process returns the cleaned values, which are shown back.
async function saveSettingsNow(): Promise<void> {
  if (!settings) return;
  const next: Settings = {
    username: ui.username.value,
    ramMb: Number(ui.ram.value),
    javaPath: ui.java.value.trim() || null,
    theme: document.documentElement.classList.contains("dark") ? "dark" : "light",
  };
  try {
    fillSettings(await window.ladope.saveSettings(next));
  } catch (err) {
    toast(`Could not save settings: ${errText(err)}`, true);
  }
}

// ---------- startup ----------

function showLoadError(message: string): void {
  ui.loadErrorText.textContent = message;
  ui.loadError.hidden = false;
  ui.emptyState.hidden = true;
  ui.noSelection.hidden = true;
  ui.detail.hidden = true;
  // The error replaces the pane selector on narrow windows too (see styles.css).
  ui.shell.classList.add("has-error");
}

async function start(): Promise<void> {
  ui.loadError.hidden = true;
  ui.shell.classList.remove("has-error");
  try {
    fillSettings(await window.ladope.getSettings());
    await refresh();
  } catch (err) {
    // Show the error on the page instead of leaving the splash up.
    showLoadError(errText(err));
  } finally {
    ui.body.classList.remove("booting");
  }
}

function wire(): void {
  window.ladope.onInstallProgress((p: Progress) => {
    if (launching === null) return;
    progress = p;
    updateLaunchCard();
  });

  // The playtime tick writes to instance.json and tells us, so the chart and totals stay current.
  window.ladope.onInstancesChanged(() => {
    refresh().catch((err: unknown) => toast(`Could not reload instances: ${errText(err)}`, true));
  });

  ui.newInst.addEventListener("click", openCreate);
  ui.emptyNew.addEventListener("click", openCreate);
  ui.backBtn.addEventListener("click", () => select(null));
  ui.loadRetry.addEventListener("click", () => void start());

  ui.playBtn.addEventListener("click", () => {
    const inst = selectedInstance();
    if (inst) void play(inst);
  });
  ui.moreBtn.addEventListener("click", () => setMenu(!menuOpen));
  ui.rmBtn.addEventListener("click", () => {
    const inst = selectedInstance();
    if (inst) askRemove(inst);
  });
  ui.alertDismiss.addEventListener("click", clearAlert);

  ui.mkCancel.addEventListener("click", closeDialog);
  ui.mkDone.addEventListener("click", () => void createFromDialog());
  ui.mkName.addEventListener("keydown", (event) => {
    if (event.key === "Enter") void createFromDialog();
  });
  ui.mkScrim.addEventListener("click", (event) => {
    if (event.target === ui.mkScrim) closeDialog();
  });
  ui.cfmCancel.addEventListener("click", closeDialog);
  ui.cfmOk.addEventListener("click", () => void confirmOk());
  ui.cfmScrim.addEventListener("click", (event) => {
    if (event.target === ui.cfmScrim) closeDialog();
  });

  // The theme is kept in the browser store (so it applies before settings load) and in settings.json.
  ui.themeTgl.addEventListener("click", () => {
    applyTheme(!document.documentElement.classList.contains("dark"));
    void saveSettingsNow();
  });

  ui.username.addEventListener("change", () => void saveSettingsNow());
  ui.ram.addEventListener("change", () => void saveSettingsNow());
  ui.java.addEventListener("change", () => void saveSettingsNow());
}

// The page CSP blocks inline scripts, so the saved theme is applied here, when the module runs.
applyTheme(savedDark());
wire();
void start();

// Boot popup: asks for the offline testing username. Submitting stores it and opens the main window
// (the main process closes this window then).
const USERNAME = /^[A-Za-z0-9_]{1,16}$/;

// Same saved theme as the main window (the page CSP blocks inline scripts, so it is applied here).
try {
  document.documentElement.classList.toggle("dark", localStorage.getItem("ladope.theme") === "dark");
} catch {
  // No storage: the light theme is used.
}

const byId = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
};

const form = byId<HTMLFormElement>("bootForm");
const input = byId<HTMLInputElement>("bootName");
const go = byId<HTMLButtonElement>("bootGo");
const err = byId<HTMLParagraphElement>("bootErr");

// Continue stays disabled until the name is valid, so the main process rarely has to refuse one.
function check(): void {
  go.disabled = !USERNAME.test(input.value);
}

input.addEventListener("input", () => {
  err.textContent = "";
  check();
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!USERNAME.test(input.value)) return;
  go.disabled = true;
  err.textContent = "";
  window.ladope
    .submitUsername(input.value)
    .catch((e: unknown) => {
      // Only reached when the main process refused the name. The window closes on success.
      err.textContent = e instanceof Error ? e.message : String(e);
      go.disabled = false;
    });
});

window.ladope
  .getSettings()
  .then((s) => {
    input.value = s.username;
    check();
    input.focus();
  })
  .catch((e: unknown) => {
    err.textContent = `Could not read settings: ${String(e)}`;
  });

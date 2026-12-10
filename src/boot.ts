// Boot popup: asks for the offline testing username. Submitting stores it and opens the main window
// (the main process closes this window then).
const USERNAME = /^[A-Za-z0-9_]{1,16}$/;


const byId = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
};

const form = byId<HTMLFormElement>("bootForm");
const input = byId<HTMLInputElement>("bootName");
const go = byId<HTMLButtonElement>("bootGo");
const err = byId<HTMLParagraphElement>("bootErr");
// Set once the user types, so a late settings read does not replace what they entered.
let edited = false;

// Continue stays disabled until the name is valid, so the main process rarely has to refuse one.
// It also stays disabled while a submission is pending, so a late settings read cannot re-enable it.
let submitting = false;
function check(): void {
  go.disabled = submitting || !USERNAME.test(input.value);
}

input.addEventListener("input", () => {
  edited = true;
  err.textContent = "";
  check();
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (submitting || !USERNAME.test(input.value)) return;
  submitting = true;
  go.disabled = true;
  err.textContent = "";
  window.ladope
    .submitUsername(input.value)
    .catch((e: unknown) => {
      // Only reached when the main process refused the name. The window closes on success.
      err.textContent = e instanceof Error ? e.message : String(e);
      submitting = false;
      check();
    });
});

window.ladope
  .getSettings()
  .then((s) => {
    if (!edited) input.value = s.username;
    check();
    input.focus();
  })
  .catch((e: unknown) => {
    err.textContent = `Could not read settings: ${String(e)}`;
  });

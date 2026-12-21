// auth-overlay.js
import {
  configured, getSession, onAuthChange,
  signInWithProvider, signInWithEmail, signUpWithEmail,
} from "./supabase.js";

const overlay = document.getElementById("auth-overlay");
const form = document.getElementById("auth-form");
const errorBox = document.getElementById("auth-error");
const nameField = document.getElementById("name-field");
const nameInput = document.getElementById("auth-name");
const passwordInput = document.getElementById("auth-password");
const submitBtn = document.getElementById("auth-submit");
const tabIn = document.getElementById("tab-signin");
const tabUp = document.getElementById("tab-signup");
let mode = "signin";
let onDone = () => {};

function setMode(m) {
  mode = m;
  tabIn.classList.toggle("active", m === "signin");
  tabUp.classList.toggle("active", m === "signup");
  nameField.hidden = m !== "signup";
  nameInput.required = m === "signup";
  passwordInput.autocomplete = m === "signup" ? "new-password" : "current-password";
  submitBtn.textContent = m === "signup" ? "Create account" : "Sign in";
  errorBox.textContent = "";
}
tabIn.addEventListener("click", () => setMode("signin"));
tabUp.addEventListener("click", () => setMode("signup"));

export function openOverlay() {
  // next frame so the slide-down transition runs on first load
  requestAnimationFrame(() => requestAnimationFrame(() => overlay.classList.add("open")));
}
export function closeOverlay() {
  if (!overlay.classList.contains("open")) return;
  overlay.classList.remove("open");                  // slides back up
  onDone();
}

document.querySelectorAll(".oauth-btn").forEach((btn) =>
  btn.addEventListener("click", async () => {
    errorBox.textContent = "";
    const { error } = await signInWithProvider(btn.dataset.provider);
    if (error) errorBox.textContent = error.message;
  })
);  // page redirects to Google/GitHub and comes back signed in

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  errorBox.textContent = "";
  submitBtn.disabled = true;
  const email = document.getElementById("auth-email").value.trim();
  const password = passwordInput.value;
  const { data, error } = mode === "signup"
    ? await signUpWithEmail(email, password, nameInput.value.trim())
    : await signInWithEmail(email, password);
  submitBtn.disabled = false;
  if (error) { errorBox.textContent = error.message; return; }
  if (mode === "signup" && !data.session) {
    errorBox.textContent = "Check your email to confirm your account, then sign in.";
  }
  // success closes via onAuthChange below
});

document.getElementById("guest-btn").addEventListener("click", closeOverlay);

// Show on load unless already signed in. Call once from main().
export async function initAuthOverlay(afterClose) {
  onDone = afterClose;
  if (!configured) { onDone(); return; }            // no backend yet: just play
  onAuthChange((session) => {
    if (session) closeOverlay();
  });
  if (!(await getSession())) openOverlay();
  else onDone();
}

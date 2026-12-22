// auth-overlay.js
import {
  configured, getSession, onAuthChange,
  signInWithProvider, signInWithEmail, signUpWithEmail,
  isNameAvailable, resendConfirmation,
} from "./supabase.js";

const $ = (id) => document.getElementById(id);
const overlay = $("auth-overlay");
const card = overlay.querySelector(".auth-card");
const mainScreen = $("auth-main");
const verifyScreen = $("auth-verify");
const form = $("auth-form");
const errorBox = $("auth-error");
const nameField = $("name-field");
const nameInput = $("auth-name");
const nameMsg = $("name-msg");
const emailInput = $("auth-email");
const passwordInput = $("auth-password");
const submitBtn = $("auth-submit");
const tabIn = $("tab-signin");
const tabUp = $("tab-signup");
const resendBtn = $("verify-resend");
const verifyMsg = $("verify-msg");

const NAME_RULE = /^[A-Za-z0-9_]{3,16}$/;
const HINT = "3 to 16 letters, numbers or _";
let mode = "signin";
let nameOk = false;
let checkTimer = null;
let checkSeq = 0;            // ignores answers to older checks
let startedOnce = false;
let onDone = () => {};

// ---------- Screens and tabs ----------
function showScreen(which) {             // "main" | "verify"
  mainScreen.hidden = which !== "main";
  verifyScreen.hidden = which !== "verify";
  card.setAttribute("aria-labelledby", which === "verify" ? "verify-title" : "auth-title");
}

function setMode(m) {
  mode = m;
  tabIn.classList.toggle("active", m === "signin");
  tabUp.classList.toggle("active", m === "signup");
  nameField.hidden = m !== "signup";
  nameMsg.hidden = m !== "signup";
  nameInput.required = m === "signup";
  passwordInput.autocomplete = m === "signup" ? "new-password" : "current-password";
  submitBtn.textContent = m === "signup" ? "Create account" : "Sign in";
  errorBox.textContent = "";
  updateSubmit();
}
tabIn.addEventListener("click", () => setMode("signin"));
tabUp.addEventListener("click", () => { setMode("signup"); checkName(); });

function updateSubmit() {
  submitBtn.disabled = mode === "signup" && !nameOk;
}

// ---------- Player name check ----------
function setNameState(state, text) {     // state: "" | "bad" | "good"
  nameInput.classList.toggle("bad", state === "bad");
  nameInput.classList.toggle("good", state === "good");
  nameMsg.className = "name-msg" + (state ? " " + state : "");
  nameMsg.textContent = text;
  nameOk = state === "good";
  updateSubmit();
}

async function checkName() {
  clearTimeout(checkTimer);
  const name = nameInput.value.trim();
  if (!name) return setNameState("", HINT);
  if (!NAME_RULE.test(name)) return setNameState("bad", "Use 3 to 16 letters, numbers or _ only.");

  const seq = ++checkSeq;
  setNameState("", "Checking…");
  const free = await isNameAvailable(name);
  if (seq !== checkSeq) return;          // the player kept typing
  if (free === false) setNameState("bad", `“${name}” is already taken. Choose a different player name.`);
  else if (free === true) setNameState("good", `Nice, “${name}” is available.`);
  else setNameState("good", "");         // couldn't check: let the server decide on submit
}

nameInput.addEventListener("input", () => {
  nameOk = false;
  updateSubmit();
  clearTimeout(checkTimer);
  checkTimer = setTimeout(checkName, 400);
});

// ---------- Open / close ----------
export function openOverlay() {
  showScreen("main");
  setMode("signin");
  // next frame so the slide-down transition runs
  requestAnimationFrame(() => requestAnimationFrame(() => overlay.classList.add("open")));
}

export function closeOverlay() {
  if (!overlay.classList.contains("open")) return;
  overlay.classList.remove("open");      // slides back up
  if (!startedOnce) { startedOnce = true; onDone(); }
}

// ---------- Sign in / sign up ----------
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
  const email = emailInput.value.trim();
  const password = passwordInput.value;

  if (mode === "signup") {
    await checkName();                   // final check right before creating
    if (!nameOk) return;
  }

  submitBtn.disabled = true;             // only while the request runs
  const { data, error } = mode === "signup"
    ? await signUpWithEmail(email, password, nameInput.value.trim())
    : await signInWithEmail(email, password);
  updateSubmit();

  if (error) {
    if (mode === "signup" && /database error|player_name_taken/i.test(error.message)) {
      setNameState("bad", `“${nameInput.value.trim()}” was just taken. Choose a different player name.`);
    } else if (/email not confirmed/i.test(error.message)) {
      showVerify(email);                 // signed up earlier but never clicked the link
    } else {
      errorBox.textContent = error.message;
    }
    return;
  }

  if (mode === "signup" && !data.session) {
    // With email confirmation on, an already registered email comes back
    // as a user with no identities instead of an error.
    if (data.user && data.user.identities?.length === 0) {
      errorBox.textContent = "That email already has an account. Sign in instead.";
      return;
    }
    showVerify(email);
  }
  // successful sign in closes via onAuthChange below
});

$("guest-btn").addEventListener("click", closeOverlay);

// ---------- Verify email screen ----------
function showVerify(email) {
  $("verify-email").textContent = email;   // textContent: never render input as HTML
  verifyMsg.textContent = "";
  resendBtn.disabled = false;
  resendBtn.textContent = "Resend email";
  showScreen("verify");
  $("verify-back").focus();
}

$("verify-back").addEventListener("click", () => {
  showScreen("main");
  setMode("signin");                     // email stays filled in
  passwordInput.value = "";
  passwordInput.focus();
});

resendBtn.addEventListener("click", async () => {
  resendBtn.disabled = true;             // only while the request runs
  verifyMsg.className = "name-msg";
  verifyMsg.textContent = "Sending…";
  const { error } = await resendConfirmation($("verify-email").textContent);
  resendBtn.disabled = false;
  if (error) {
    verifyMsg.className = "name-msg bad";
    verifyMsg.textContent = /rate|security purposes/i.test(error.message)
      ? "Please wait a minute before asking for another email."
      : error.message;
  } else {
    resendBtn.textContent = "Resend again";
    verifyMsg.className = "name-msg good";
    verifyMsg.textContent = "Sent! Check your inbox.";
  }
});

// ---------- Startup ----------
// Show on load unless already signed in. Call once from main().
export async function initAuthOverlay(afterClose) {
  onDone = afterClose;
  if (!configured) { startedOnce = true; onDone(); return; }   // no backend yet: just play
  onAuthChange((session) => {
    if (session) closeOverlay();
  });
  if (!(await getSession())) openOverlay();
  else { startedOnce = true; onDone(); }
}

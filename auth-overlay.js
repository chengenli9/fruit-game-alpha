// auth-overlay.js
import {
  configured, getSession, onAuthChange,
  signInWithProvider, signInWithEmail, signUpWithEmail,
  isNameAvailable, resendConfirmation, fetchMyProfile, createMyProfile, signOut,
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
const chooseScreen = $("auth-choose");
const chooseForm = $("choose-form");
const chooseInput = $("choose-name");
const chooseError = $("choose-error");
const chooseBtn = $("choose-submit");
const emailInput = $("auth-email");
const passwordInput = $("auth-password");
const submitBtn = $("auth-submit");
const tabIn = $("tab-signin");
const tabUp = $("tab-signup");
const resendBtn = $("verify-resend");
const verifyMsg = $("verify-msg");

const NAME_RULE = /^[A-Za-z0-9_]{3,16}$/;
const HINT = "3 to 16 letters, numbers or _";
const TITLES = { main: "auth-title", verify: "verify-title", choose: "choose-title" };
let mode = "signin";
let onDone = () => {};

// ---------- Screens and tabs ----------
function showScreen(which) {             // "main" | "verify" | "choose"
  mainScreen.hidden = which !== "main";
  verifyScreen.hidden = which !== "verify";
  chooseScreen.hidden = which !== "choose";
  card.setAttribute("aria-labelledby", TITLES[which]);
}

function setMode(m) {
  mode = m;
  tabIn.classList.toggle("active", m === "signin");
  tabUp.classList.toggle("active", m === "signup");
  nameField.hidden = m !== "signup";
  nameMsg.hidden = m !== "signup";
  nameInput.required = m === "signup";
  nameInput.disabled = m !== "signup";   // a half-typed name must not block Sign in
  passwordInput.autocomplete = m === "signup" ? "new-password" : "current-password";
  submitBtn.textContent = m === "signup" ? "Create account" : "Sign in";
  errorBox.textContent = "";
  updateSubmit();
}
tabIn.addEventListener("click", () => setMode("signin"));
tabUp.addEventListener("click", () => { setMode("signup"); signupName.check(); });

function updateSubmit() {
  submitBtn.disabled = mode === "signup" && !signupName.ok;
}

// ---------- Player name check ----------
// Checks a name field as the player types. Used by Create account and Choose your name.
function nameChecker(input, msg, onChange) {
  let timer = null;
  let seq = 0;                           // ignores answers to older checks
  const checker = {
    ok: false,
    set(state, text) {                   // state: "" | "bad" | "good"
      input.classList.toggle("bad", state === "bad");
      input.classList.toggle("good", state === "good");
      msg.className = "name-msg" + (state ? " " + state : "");
      msg.textContent = text;
      checker.ok = state === "good";
      onChange();
    },
    async check() {
      clearTimeout(timer);
      const mySeq = ++seq;
      const name = input.value.trim();
      if (!name) return checker.set("", HINT);
      if (!NAME_RULE.test(name)) return checker.set("bad", "Use 3 to 16 letters, numbers or _ only.");

      checker.set("", "Checking…");
      const free = await isNameAvailable(name);
      if (mySeq !== seq) return;         // the player kept typing
      if (free === false) checker.set("bad", `“${name}” is already taken. Choose a different player name.`);
      else if (free === true) checker.set("good", `Nice, “${name}” is available.`);
      else checker.set("good", "");      // couldn't check: let the server decide on submit
    },
  };
  input.addEventListener("input", () => {
    seq++;                               // any check still running is for an older name
    checker.ok = false;
    onChange();
    clearTimeout(timer);
    timer = setTimeout(checker.check, 400);
  });
  return checker;
}

const signupName = nameChecker(nameInput, nameMsg, updateSubmit);
const chosenName = nameChecker(chooseInput, $("choose-msg"), () => {
  chooseBtn.disabled = !chosenName.ok;
});

// ---------- Open / close ----------
function slideDown() {
  // force a layout first so the slide-down transition runs
  void overlay.offsetHeight;
  overlay.classList.add("open");
}

export function openOverlay() {
  showScreen("main");
  setMode("signin");
  slideDown();
}

export function closeOverlay() {
  if (!overlay.classList.contains("open")) return;
  overlay.classList.remove("open");      // slides back up
  onDone();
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
    await signupName.check();            // final check right before creating
    if (!signupName.ok) return;
  }

  submitBtn.disabled = true;             // only while the request runs
  const { data, error } = mode === "signup"
    ? await signUpWithEmail(email, password, nameInput.value.trim())
    : await signInWithEmail(email, password);
  updateSubmit();

  if (error) {
    if (mode === "signup" && /database error|player_name_taken/i.test(error.message)) {
      signupName.set("bad", `“${nameInput.value.trim()}” was just taken. Choose a different player name.`);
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

// ---------- Choose your player name (Google/GitHub players have none yet) ----------
const choosing = () => overlay.classList.contains("open") && !chooseScreen.hidden;

function showChooseName(session) {
  if (choosing()) return;  // keep what they typed
  const meta = session.user.user_metadata ?? {};
  // Suggest a public username if there is one, never the real name or email.
  chooseInput.value = (meta.player_name ?? meta.user_name ?? "").replace(/[^A-Za-z0-9_]/g, "").slice(0, 16);
  chooseError.textContent = "";
  chosenName.check();
  showScreen("choose");
  slideDown();
  chooseInput.focus({ preventScroll: true });
}

chooseForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  chooseError.textContent = "";
  const name = chooseInput.value.trim();
  await chosenName.check();
  if (!chosenName.ok) return;

  chooseBtn.disabled = true;             // only while the request runs
  const { error, taken } = await createMyProfile(name);
  chooseBtn.disabled = !chosenName.ok;
  if (taken) chosenName.set("bad", `“${name}” was just taken. Choose a different player name.`);
  else if (error) chooseError.textContent = `Couldn't save your name: ${error.message}`;
  else closeOverlay();
});

$("choose-signout").addEventListener("click", async () => {
  const { error } = (await signOut()) ?? {};
  if (error) chooseError.textContent = error.message;
  else openOverlay();
});

// Signed in: ask for a name if there isn't one yet, otherwise get out of the way.
async function afterSignIn(session) {
  const { data: profile, error } = await fetchMyProfile();
  if (!profile && !error) { showChooseName(session); return false; }
  closeOverlay();                        // on an error too: don't block the game
  return true;
}

// ---------- Startup ----------
// When Google/GitHub sign-in fails, Supabase sends the reason back in the URL.
function takeUrlError() {
  const params = [location.search, location.hash].map((s) => new URLSearchParams(s.slice(1)));
  const message = params.map((p) => p.get("error_description")).find(Boolean);
  if (message) history.replaceState(null, "", location.pathname);
  return message;
}
const urlError = takeUrlError();         // read now, before Supabase loads and clears it

// Show on load unless already signed in. Call once from main().
// afterClose runs each time the player is done with the overlay.
export async function initAuthOverlay(afterClose) {
  onDone = afterClose;
  if (!configured) { onDone(); return; } // no backend yet: just play

  const session = await getSession();
  if (!session) {
    openOverlay();
    if (urlError) errorBox.textContent = `Sign-in failed: ${urlError}`;
  } else if (await afterSignIn(session)) {
    onDone();                            // the overlay never opened
  }

  // Supabase also repeats these events when the tab regains focus.
  onAuthChange((session) => {
    if (session) afterSignIn(session);
    else if (choosing()) openOverlay();   // signed out in another tab
  });
}

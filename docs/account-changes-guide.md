# Account changes: sign out, taken names, verify email

Follow-up to [leaderboard-implementation-guide.md](leaderboard-implementation-guide.md), written against the code on `main` (commit "leaderboard").
Drafts: **Account changes** page of the [concept canvas](https://claude.ai/artifact/GpEDFxrhf5Vb6yE7gonFbx).

| # | Change | Files |
|---|--------|-------|
| 1 | "Signed in as …" + **Sign out** under the Top 5 box (guests get "Playing as guest" + **Sign in**) | `index.html`, `style.css`, new `account.js`, `supabase.js`, `index.js` |
| 2 | **Name already taken** check on Create account; the button stays disabled until the name is free | SQL, `index.html`, `style.css`, `supabase.js`, `auth-overlay.js` |
| 3 | **Verify your email** screen with **Back to sign in** and **Resend email** | `index.html`, `style.css`, `supabase.js`, `auth-overlay.js` |

Suggested order: SQL (section 1), then `supabase.js` (2), HTML (3), CSS (4), JS (5 to 7), then test (8).

---

## 1. SQL (Supabase → SQL Editor)

### 1a. Check for existing clashes first

The unique rule can't be added while two profiles share a name (ignoring case). Run this first; it should return no rows:

```sql
select lower(player_name) as name, count(*)
from public.profiles
group by 1 having count(*) > 1;
```

If it returns rows, rename one of each pair in Table Editor → profiles before going on.

### 1b. Unique names, name check, new sign-up trigger

```sql
-- One player per name, case-insensitive ("Chengen" and "chengen" clash).
create unique index if not exists profiles_player_name_unique
  on public.profiles (lower(player_name));

-- Lets the sign-up form ask "is this name free?" without exposing anything else.
create or replace function public.is_name_available(name text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select name ~ '^[A-Za-z0-9_]{3,16}$'
     and not exists (
       select 1 from public.profiles p where lower(p.player_name) = lower(name)
     );
$$;

revoke all on function public.is_name_available(text) from public;
grant execute on function public.is_name_available(text) to anon, authenticated;

-- Replaces the old trigger function (same trigger keeps using it).
-- Email sign-ups: keep the typed name exactly, and refuse it if taken.
-- Google/GitHub sign-ups: build a name from the account and add a suffix
-- until it's free, so OAuth logins never fail.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  typed text := new.raw_user_meta_data->>'player_name';
  base  text;
  name  text;
  n     int := 0;
begin
  if typed is not null then
    if typed !~ '^[A-Za-z0-9_]{3,16}$' then
      raise exception 'player_name_invalid';
    end if;
    if exists (select 1 from public.profiles p where lower(p.player_name) = lower(typed)) then
      raise exception 'player_name_taken';
    end if;
    insert into public.profiles (id, player_name) values (new.id, typed);
    return new;
  end if;

  base := left(regexp_replace(
            coalesce(new.raw_user_meta_data->>'user_name',   -- GitHub
                     new.raw_user_meta_data->>'name',        -- Google
                     'Player'),
            '[^A-Za-z0-9_]', '', 'g'), 12);
  if char_length(base) < 3 then base := 'Player'; end if;

  name := base;
  while exists (select 1 from public.profiles p where lower(p.player_name) = lower(name)) loop
    n := n + 1;
    name := base || '_' || substr(md5(new.id::text || n), 1, 3);
  end loop;

  insert into public.profiles (id, player_name) values (new.id, name);
  return new;
end $$;
```

Notes:
- Existing players keep their current names (including the `_abc` suffix). New Google/GitHub players only get a suffix when their name is already used.
- If two people grab the same name at the same moment, the unique index makes the second sign-up fail. Supabase reports that to the browser as a general "Database error saving new user", which the code in section 7 turns back into the "already taken" message.
- An unconfirmed email sign-up reserves its name too. If you want to free names from accounts that never confirmed, delete those users in Authentication → Users.
- Also copy this SQL into `supabase/schema.sql` so the repo matches the database.

---

## 2. `supabase.js` additions

Add these next to the other auth functions:

```js
// Is this player name free? Returns true, false, or null when we couldn't check.
export async function isNameAvailable(name) {
  const supabase = await clientPromise;
  if (!supabase) return null;
  const { data, error } = await supabase.rpc("is_name_available", { name });
  return error ? null : data;
}

// Send the "confirm your email" link again.
export async function resendConfirmation(email) {
  const supabase = await clientPromise;
  if (!supabase) return OFFLINE;
  return supabase.auth.resend({
    type: "signup",
    email,
    options: { emailRedirectTo: REDIRECT },
  });
}

// The signed-in player's name for the "Signed in as" line.
export async function fetchMyProfile() {
  const supabase = await clientPromise;
  if (!supabase) return null;
  const session = await getSession();
  if (!session) return null;
  const { data } = await supabase.from("profiles")
    .select("player_name").eq("id", session.user.id).maybeSingle();
  return data;
}
```

`signOut()` already exists in `supabase.js`. Change it to sign out only this browser and report errors:

```js
export async function signOut() {
  const supabase = await clientPromise;
  if (!supabase) return OFFLINE;
  return supabase.auth.signOut({ scope: "local" });
}
```

Use `scope: "local"` to sign out only this browser. Use `"global"` (Supabase's default) to sign out on every device.

---

## 3. HTML (`index.html`)

### 3a. Account line under the Top 5 box

Add this right after the closing `</div>` of `<div class="top5">`, still inside `#left-content`:

```html
<div id="account-box" class="account-box" hidden>
  <div id="account-signed-in" hidden>
    <div class="account-label">Signed in as</div>
    <div id="account-name" class="account-name"></div>
    <button id="sign-out-btn" class="side-btn account-btn" type="button">Sign out</button>
  </div>
  <div id="account-guest" hidden>
    <div class="account-label">Playing as guest</div>
    <button id="sign-in-btn" class="side-btn account-btn" type="button">Sign in</button>
  </div>
</div>
```

### 3b. Player name field with a message line

Replace the existing `name-field` label with:

```html
<label class="auth-field" id="name-field" hidden>Player name
  <input id="auth-name" type="text" minlength="3" maxlength="16" pattern="[A-Za-z0-9_]+"
         autocomplete="nickname" aria-describedby="name-msg">
</label>
<div id="name-msg" class="name-msg" role="status" hidden>3 to 16 letters, numbers or _</div>
```

### 3c. Split the card into the form screen and the verify screen

Inside `.auth-card`, wrap **everything that's there now** (the `h1` through the guest button) in `<div id="auth-main">…</div>`. Then add the verify screen after it, still inside `.auth-card`:

```html
<div id="auth-verify" hidden>
  <svg class="verify-icon" aria-hidden="true" width="84" height="84" viewBox="0 0 24 24"
       fill="none" stroke="black" stroke-width="1.6" stroke-linejoin="round">
    <rect x="2.5" y="5" width="19" height="14" rx="1"/><path d="M3 6l9 7 9-7"/>
  </svg>
  <h1 id="verify-title" class="verify-title">Verify your email</h1>
  <p class="verify-text">
    We sent a link to <b id="verify-email"></b>.<br>
    Open it to verify your account, then come back and sign in.
  </p>
  <p class="verify-hint">Can't find it? Check your spam folder.</p>
  <button id="verify-back" class="auth-go" type="button">Back to sign in</button>
  <p class="verify-resend">
    Didn't get it? <button id="verify-resend" class="link-btn" type="button">Resend email</button>
  </p>
  <div id="verify-msg" class="name-msg" role="status"></div>
</div>
```

The `aria-labelledby` on `.auth-card` points at `auth-title`; the JS in section 7 switches it to `verify-title` while that screen shows.

---

## 4. CSS (`style.css`)

```css
/* ---------- Account line (left column) ---------- */
.account-box {
  margin-top: 28px;
  display: flex; flex-direction: column; align-items: center; gap: 2px;
  font-family: 'Arial'; text-align: center;
}
.account-box[hidden], .account-box [hidden] { display: none; }
.account-label { font-size: 16px; color: #dddddd; }
.account-name {
  font-size: 22px; font-weight: bold; color: gold;
  text-shadow: 2px 2px 4px #000000;
  max-width: 230px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.account-btn { font-size: 20px; margin: 2px auto 0; min-height: 44px; }

/* ---------- Player name check ---------- */
.name-msg { font-size: 14px; margin-top: 6px; text-align: left; color: #444; }
.name-msg[hidden] { display: none; }
.name-msg.bad  { color: #c00000; }
.name-msg.good { color: #0a7a0a; }
.auth-field input.bad  { border-color: #c00000; background: #fff5f5; }
.auth-field input.good { border-color: #0a7a0a; }
.auth-go:disabled { background: #cfcfcf; color: #555; cursor: not-allowed; opacity: 1; }

/* ---------- Verify email screen ---------- */
#auth-main[hidden], #auth-verify[hidden] { display: none; }
.verify-icon { display: block; margin: 0 auto 8px; }
.verify-title { font-size: 44px; }
.verify-text { font-size: 18px; color: #222; margin: 16px 0 6px; line-height: 1.45; }
.verify-hint { font-size: 15px; color: #444; margin-bottom: 24px; }
.verify-resend { margin-top: 10px; font-size: 15px; color: #333; }
.link-btn {
  font: bold 15px Arial; background: none; border: none; color: black;
  text-decoration: underline; cursor: pointer; min-height: 44px;
}
.link-btn:disabled { color: #777; cursor: default; }
```

---

## 5. New file `account.js` (sign out / sign in line)

```js
// account.js
import { getSession, fetchMyProfile, signOut, onAuthChange } from "./supabase.js";
import { openOverlay } from "./auth-overlay.js";
import { refreshLeaderboard } from "./leaderboard.js";

const box = document.getElementById("account-box");
const signedInEl = document.getElementById("account-signed-in");
const guestEl = document.getElementById("account-guest");
const nameEl = document.getElementById("account-name");
const signOutBtn = document.getElementById("sign-out-btn");

export async function refreshAccount() {
  const session = await getSession();
  box.hidden = false;
  signedInEl.hidden = !session;
  guestEl.hidden = !!session;
  if (session) {
    const profile = await fetchMyProfile();
    nameEl.textContent = profile?.player_name ?? session.user.email ?? "Player"; // textContent: names are player input
  }
}

signOutBtn.addEventListener("click", async () => {
  signOutBtn.disabled = true;                  // only while the request runs
  const { error } = (await signOut()) ?? {};
  signOutBtn.disabled = false;
  if (error) { console.warn("Sign out failed", error); return; }
  await refreshAccount();
  refreshLeaderboard();                        // removes the "your row" highlight
  openOverlay();                               // slide the sign-in card back down
});

document.getElementById("sign-in-btn").addEventListener("click", () => openOverlay());

export function initAccount() {
  refreshAccount();
  onAuthChange(() => {                         // also covers sign-out in another tab
    refreshAccount();
    refreshLeaderboard();                      // highlight (or un-highlight) your row
  });
}
```

In `index.js`:

```js
import { initAccount } from "./account.js";
// ...
function main() {
  // ...existing lines...
  initAccount();
}
```

If Supabase isn't configured, leave `account-box` hidden: wrap the call as `if (configured) initAccount();` and import `configured` from `supabase.js`.

**Mid-game sign out:** the current game's timed session belongs to the old account, so the score from that game won't be saved. That's expected. Pressing Restart starts a fresh game as a guest. In the same way, signing in again mid-game starts saving scores from the next game (Restart or Play Again).

---

## 6. `auth-overlay.js`: what changes

Sections 6 and 7 together replace `auth-overlay.js`. In short:
- `openOverlay()` now always resets to the form screen on the Sign in tab, so Sign in and Sign out open the overlay in a clean state.
- `closeOverlay()` runs the "game can start" callback only the first time. Later closes (after a re-sign-in) don't call `startGame()` twice.
- The name field is checked 400 ms after the player stops typing, and again on submit.
- Sign-up with no session shows the verify screen. An email that's already registered shows a clear message.

## 7. Full `auth-overlay.js`

```js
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
```

`account.js` imports `openOverlay` from here, and `auth-overlay.js` doesn't import `account.js`, so there's no import loop.

**Email settings to check** (Supabase → Authentication):
- **Sign In / Providers → Email → Confirm email** must be on, or the verify screen never shows (sign-up signs the player in straight away).
- **Emails / SMTP:** Supabase's built-in email sender only allows a few emails per hour. That's fine for testing. For real players, add your own SMTP provider (Resend, Brevo, SendGrid and others have free plans), or the Resend button will hit the limit quickly.
- **URL Configuration:** the confirm link returns to your Site URL. The player arrives already signed in, and the overlay closes on its own.

---

## 8. Test checklist

**Sign out**
- [ ] Signed in: the left column shows "Signed in as <your name>" in gold, with Sign out below it.
- [ ] Sign out: the overlay slides down, the line changes to "Playing as guest / Sign in", and your row loses its highlight in the leaderboard popup.
- [ ] Reload after signing out: you're still signed out (the overlay shows).
- [ ] Guest presses Sign in: the overlay slides down on the Sign in tab.
- [ ] Sign out in one tab: the other tab's line switches to guest.
- [ ] Sign in with Google, sign out, then sign in with GitHub: the name updates, and the game doesn't start twice.

**Taken names**
- [ ] Type an existing name (try a different case, e.g. `chengen`): red box, "already taken", and Create account greyed out.
- [ ] Type a free name: green "available" message, and Create account works.
- [ ] Type `ab` or `bad name!`: "Use 3 to 16 letters…" message, and the button is disabled.
- [ ] Race: open two browsers and sign up with the same new name at the same time. The second one gets "was just taken" and no account is created.
- [ ] New Google/GitHub player whose name is free gets it with no suffix. If it's taken, they get `Name_xyz`.

**Verify email**
- [ ] Create account with a new email: the card switches to "Verify your email" with that address shown (no red text).
- [ ] Back to sign in: returns to the Sign in tab with the email still filled in.
- [ ] Resend email: "Sent! Check your inbox." Pressing it again quickly shows the wait message instead of a raw error.
- [ ] Try to sign in before confirming: you land on the verify screen.
- [ ] Click the link in the email: you return to the game signed in, and the overlay closes.
- [ ] Sign up with an email that already has an account: "That email already has an account. Sign in instead."

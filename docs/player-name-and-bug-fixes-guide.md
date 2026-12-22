# Player names for Google/GitHub sign-up, and sign-in fixes

Follow-up to [account-changes-guide.md](account-changes-guide.md), written against `main` at commit `e947490` ("UI/UX changes").

In the code blocks marked as diffs, delete the lines starting with `-` and add the lines starting with `+` (without the sign). The other lines show where you are in the file.

**Shortcut:** `account/fruit-game-fixed-files.zip` in the project files holds every changed file. Unzip it over the repo, then do step 1 and the tests in step 8. If you've changed any of these files since `e947490`, use the steps below instead, because the zip would overwrite your changes.

## What was wrong

**Sign-up:** the email appeared because the account had no row in `profiles`, and `account.js` used the email as a fallback. The code alone doesn't show why the row is missing. The likely reasons are that the sign-up trigger wasn't there when the account was created, or that the row was deleted later. The trigger only runs when an account is first created, so signing in again never fixes it. Now anyone signed in without a profile is asked to choose a name, which covers both cases.

| # | Bug | Fixed in |
|---|-----|----------|
| 1 | Google/GitHub players had no profile and saw their email as their name | SQL, `supabase.js`, `auth-overlay.js`, `account.js`, `index.js`, `index.html`, `style.css` |
| 2 | A half-typed name under Create account silently blocked the Sign in button | `auth-overlay.js` |
| 3 | A slow name check could mark a newer, invalid name as available | `auth-overlay.js` |
| 4 | Failed Google/GitHub sign-ins showed no error | `auth-overlay.js` |
| 5 | The tab icon was missing | `index.html` |

## 1. SQL (Supabase → SQL Editor)

Do this first. Without it, saving a name will probably fail with a permission error. `account-changes.sql` must already have been run. This one is safe to run more than once.

```sql
-- Google/GitHub players choose their own player name.
-- Run in Supabase -> SQL Editor (after account-changes.sql). Safe to run more than once.
--
-- To see which accounts have no profile right now:
--   select u.id, u.email, u.created_at from auth.users u
--   left join public.profiles p on p.id = u.id where p.id is null;
-- Those players are asked for a name the next time they open the game.

-- Email sign-ups: keep the typed name exactly, and refuse it if taken.
-- Google/GitHub sign-ups: no name was typed, so don't invent one. The game sees
-- there is no profile yet and asks for a name.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  typed text := new.raw_user_meta_data->>'player_name';
begin
  if typed is null then
    return new;
  end if;
  if typed !~ '^[A-Za-z0-9_]{3,16}$' then
    raise exception 'player_name_invalid';
  end if;
  if exists (select 1 from public.profiles p where lower(p.player_name) = lower(typed)) then
    raise exception 'player_name_taken';
  end if;
  insert into public.profiles (id, player_name) values (new.id, typed);
  return new;
end $$;

-- Recreate the trigger too, in case it's missing from the live database.
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Signed-in players may create their own profile row, and only their own.
-- The table's check and unique index still enforce the name rules.
drop policy if exists "create own profile" on public.profiles;
create policy "create own profile" on public.profiles for insert
  to authenticated with check (auth.uid() = id);
grant insert (id, player_name) on public.profiles to authenticated;
```

Save it in the repo as `supabase/choose-name.sql`. Also add everything from "Email sign-ups: keep the typed name" down to the end of `supabase/schema.sql`, so the repo matches the database.

This SQL also stops adding suffixes such as `_a1b` to names. Names that already have one stay as they are until you rename them:

```sql
-- Find names that look like they have a suffix
select id, player_name from public.profiles where player_name ~ '_[0-9a-f]{3}$';

-- Rename one (fails safely if the new name is taken)
update public.profiles set player_name = 'Chengen' where player_name = 'Chengen_a1b';
```

## 2. `supabase.js`

`fetchMyProfile()` now returns `{ data, error }`, so the game can tell "no name yet" from "couldn't check". `createMyProfile()` is new.

```diff
@@ -103,13 +103,29 @@ export async function resendConfirmation(email) {
 }

-// The signed-in player's name for the "Signed in as" line.
+// The signed-in player's profile. { data: null, error: null } means they are
+// signed in but haven't chosen a name yet; an error means we couldn't check.
 export async function fetchMyProfile() {
   const supabase = await clientPromise;
-  if (!supabase) return null;
+  if (!supabase) return OFFLINE;
   const session = await getSession();
-  if (!session) return null;
-  const { data } = await supabase.from("profiles")
+  if (!session) return { data: null, error: new Error("Not signed in.") };
+  return supabase.from("profiles")
     .select("player_name").eq("id", session.user.id).maybeSingle();
-  return data;
+}
+
+// Saves the name a Google/GitHub player chose. Returns { error, taken }.
+export async function createMyProfile(playerName) {
+  const supabase = await clientPromise;
+  if (!supabase) return OFFLINE;
+  const session = await getSession();
+  if (!session) return { error: new Error("You're signed out. Sign in again.") };
+  const { error } = await supabase.from("profiles")
+    .insert({ id: session.user.id, player_name: playerName });
+  if (error?.code === "23505") {                       // unique violation
+    // Already has a profile (e.g. named in another tab): nothing left to do.
+    const { data } = await fetchMyProfile();
+    return data ? { error: null } : { error, taken: true };
+  }
+  return { error };
 }

```

## 3. `index.html`

```diff
@@ -5,5 +5,5 @@
   <meta name="viewport" content="width=device-width, initial-scale=1.0">
   <title>Ball Game</title>
-  <link rel="icon" href="images/tabIcon.png">
+  <link rel="icon" href="images/face2.png">
   <link rel="stylesheet" href="style.css">
 </head>
@@ -131,4 +131,19 @@
         <div id="verify-msg" class="name-msg" role="status"></div>
       </div>
+
+      <div id="auth-choose" hidden>
+        <h1 id="choose-title" class="verify-title">Choose your player name</h1>
+        <div class="auth-sub">This is the name shown on the leaderboard</div>
+        <form id="choose-form">
+          <label class="auth-field">Player name
+            <input id="choose-name" type="text" required minlength="3" maxlength="16" pattern="[A-Za-z0-9_]+"
+                   autocomplete="nickname" aria-describedby="choose-msg">
+          </label>
+          <div id="choose-msg" class="name-msg" role="status">3 to 16 letters, numbers or _</div>
+          <div id="choose-error" class="auth-error" role="alert"></div>
+          <button id="choose-submit" type="submit" class="auth-go" disabled>Save name</button>
+        </form>
+        <button id="choose-signout" class="auth-guest" type="button">Sign out</button>
+      </div>
     </div>
   </div>
```

## 4. `style.css`

```diff
@@ -315,5 +315,5 @@ body{

 /* ---------- Verify email screen ---------- */
-#auth-main[hidden], #auth-verify[hidden] { display: none; }
+#auth-main[hidden], #auth-verify[hidden], #auth-choose[hidden] { display: none; }
 .verify-icon { display: block; margin: 0 auto 8px; }
 .verify-title { font-size: 44px; }
```

## 5. `account.js`

```diff
@@ -17,6 +17,6 @@ export async function refreshAccount() {
   guestEl.hidden = !!session;
   if (session) {
-    const profile = await fetchMyProfile();
-    nameEl.textContent = profile?.player_name ?? session.user.email ?? "Player"; // textContent: names are player input
+    const { data: profile } = await fetchMyProfile();
+    nameEl.textContent = profile?.player_name ?? "Player"; // textContent: names are player input
   }
 }
```

## 6. `auth-overlay.js` (replace the whole file)

- The name check is now shared by Create account and the new screen.
- GitHub players get their username as a suggestion. Google players start with an empty box, so their real name isn't suggested for a public leaderboard.

```js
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
```

## 7. `index.js`

Only the sign-in hookup changes here.

```diff
@@ -5,5 +5,5 @@ import { configured, startGame, submitScore } from "./supabase.js";
 import { refreshLeaderboard } from "./leaderboard.js";
 import { initAuthOverlay } from "./auth-overlay.js";
-import { initAccount } from "./account.js";
+import { initAccount, refreshAccount } from "./account.js";

 // gets each canvas and window
@@ -385,8 +385,10 @@ function main() {
   animate(); // animate the game
   refreshLeaderboard(); // fill the Top 5 box
-  // game clock starts once the sign-in overlay is gone
+  // runs every time the sign-in overlay is finished with
   initAuthOverlay(() => {
-    startGame();
+    // the game clock starts now, unless a game is already being played
+    if (gameState.score === 0 && balls.length === 0) startGame();
     refreshLeaderboard(); // highlight the player's own row after sign in
+    if (configured) refreshAccount(); // show a newly chosen name
   });
   if (configured) initAccount(); // "Signed in as … / Sign out" line
```

## 8. Test checklist

The code was tested in a browser with a stand-in for Supabase, and the SQL on a separate Postgres. Items marked **(untested)** haven't been checked yet.

**Player name**
- [ ] **(untested)** Open the live site with your own Google/GitHub account: "Choose your player name" slides down.
- [ ] A taken name (try different capitals) is blocked, and a free one is accepted.
- [ ] **(untested)** After saving, the name shows under "Signed in as", and a new row appears in Table Editor → profiles.
- [ ] Reload: you aren't asked again.
- [ ] Sign out on the name screen goes back to the sign-in form.
- [ ] **(untested)** A new email sign-up still keeps the name typed on Create account.

**Sign-in form**
- [ ] Type `ab` under Create account, switch to Sign in, and sign in: it works.

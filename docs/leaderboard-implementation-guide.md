# Leaderboard + sign in: implementation guide

For **fruit-game-alpha** (static HTML/JS on GitHub Pages) with **Supabase** as the backend.
Visual drafts: [Fruit game leaderboard concept](https://claude.ai/artifact/GpEDFxrhf5Vb6yE7gonFbx) (3 artboards: game screen with Top 5, leaderboard popup, sign-in overlay).

## What you're building

1. **Sign-in overlay** that slides down when the site opens and slides back up once the player signs in (Google, GitHub, email) or picks "Play as guest".
2. **Top 5 box** in the left column under High Score, with a **Leaderboard** button directly above it.
3. **Leaderboard popup**, built like How to Play, listing the top 10 players and the player's own best.
4. **Secure score saving**: the browser can never write scores directly. A Supabase Edge Function checks each score against server-measured play time before saving it.

```
Browser (GitHub Pages)                         Supabase
 ├─ overlay ── signIn ───────────────────────▶ Auth (Google / GitHub / email)
 ├─ game start ── POST /functions/v1/score {start} ──▶ Edge Function ─▶ games row (server start time)
 ├─ game over ── POST /functions/v1/score {submit}──▶ Edge Function ─▶ checks ─▶ scores row
 └─ page load / after game ── select top_scores ──▶ Data API (read only, RLS)
```

## Suggested order of work

1. Supabase project setup (section 1)
2. Run the SQL (section 2)
3. Deploy the Edge Function (section 3)
4. Add `supabase.js` (section 4)
5. HTML + CSS for the overlay, Top 5 box and popup (section 5)
6. Wire it into `index.js` (section 6)
7. Test with the checklist (section 7)

---

## 1. Supabase project setup

1. Sign up at supabase.com (signing in with GitHub is easiest) and click **New project**. Pick a region near your players and store the database password somewhere safe.
2. On the project creation screen:
   - Keep **Enable Data API** checked (the game reads the leaderboard through it).
   - Check **Enable RLS on new tables automatically**.
   - Leave **Grant API access to new tables automatically** unchecked. The SQL below grants exactly what's needed.
3. **Project Settings → API keys**: copy the **Project URL** and the **publishable key** (`sb_publishable_...`; older projects call it the anon key). These two go in the game code and are safe to be public.
4. **Never** put the secret key / service role key or database password in the game, the repo, or chat. Only the Edge Function uses it, and Supabase gives it to the function automatically.
5. **Authentication → Sign In / Providers**:
   - Email is on by default. For quick testing you can turn off "Confirm email"; turn it back on before launch.
   - **GitHub**: on GitHub, Settings → Developer settings → OAuth Apps → New. Callback URL = the one Supabase shows on the GitHub provider page (`https://<project-ref>.supabase.co/auth/v1/callback`). Paste the Client ID and Secret into Supabase.
   - **Google**: Google Cloud Console → APIs & Services → Credentials → OAuth client ID (Web). Authorized redirect URI = the same Supabase callback URL. Paste ID and secret into Supabase.
6. **Authentication → URL Configuration**:
   - Site URL: `https://chengenli9.github.io/fruit-game-alpha/`
   - Redirect URLs: add that URL, plus `http://localhost:5500/**` (or whatever port your local static server uses).

---

## 2. Database (paste into SQL Editor and run)

```sql
-- ============ Tables ============

-- One row per player, holds the name shown on the leaderboard.
create table public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  player_name text not null check (char_length(player_name) between 3 and 16
                                   and player_name ~ '^[A-Za-z0-9_]+$'),
  created_at  timestamptz not null default now()
);

-- One row per game started. Start time is set by the server, so it can't be faked.
create table public.games (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  started_at   timestamptz not null default now(),
  submitted_at timestamptz
);
create index on public.games (user_id, started_at desc);

-- Accepted scores. Only the Edge Function inserts here.
create table public.scores (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  game_id     uuid not null unique references public.games(id) on delete cascade,
  score       integer not null check (score >= 0),
  duration_s  integer not null,
  created_at  timestamptz not null default now()
);
create index on public.scores (score desc);
create index on public.scores (user_id, created_at desc);

-- ============ Row level security ============
alter table public.profiles enable row level security;
alter table public.games    enable row level security;
alter table public.scores   enable row level security;

-- Everyone can read names and scores (needed for the leaderboard).
create policy "profiles are public" on public.profiles for select using (true);
create policy "scores are public"   on public.scores   for select using (true);

-- Players may change their own name only.
create policy "update own profile" on public.profiles for update
  to authenticated using (auth.uid() = id) with check (auth.uid() = id);

-- No insert/update/delete policies on scores or games: the browser can't write them.
-- The Edge Function uses the secret key, which bypasses RLS.

-- ============ Grants (API access was not auto-granted) ============
grant select on public.profiles, public.scores to anon, authenticated;
grant update (player_name) on public.profiles to authenticated;
-- The Edge Function's secret key skips RLS but still needs table rights,
-- because API access isn't granted automatically on this project.
grant select, insert, update on public.games, public.scores, public.profiles to service_role;
grant usage on all sequences in schema public to service_role;

-- ============ Leaderboard view ============
-- Each player's best score, highest first.
create view public.top_scores with (security_invoker = true) as
select p.player_name, best.user_id, best.score, best.created_at
from (
  select distinct on (user_id) user_id, score, created_at
  from public.scores
  order by user_id, score desc, created_at asc
) best
join public.profiles p on p.id = best.user_id
order by best.score desc, best.created_at asc;

grant select on public.top_scores to anon, authenticated;

-- ============ Auto-create a profile on sign up ============
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  raw  text := coalesce(new.raw_user_meta_data->>'player_name',
                        new.raw_user_meta_data->>'user_name',      -- GitHub
                        new.raw_user_meta_data->>'name',           -- Google
                        'Player');
  name text := left(regexp_replace(raw, '[^A-Za-z0-9_]', '', 'g'), 12);
begin
  if char_length(name) < 3 then name := 'Player'; end if;
  -- add a short suffix so names don't clash
  name := name || '_' || substr(replace(new.id::text, '-', ''), 1, 3);
  insert into public.profiles (id, player_name) values (new.id, name);
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
```

> If you want names to be unique, add `create unique index on public.profiles (lower(player_name));` and handle the error when a player renames.

---

## 3. Edge Function: `score`

Install the Supabase CLI, then in the repo (or a separate folder):

```bash
supabase login
supabase init                # creates supabase/ folder
supabase link --project-ref <your-project-ref>
supabase functions new score
```

`supabase/functions/score/index.ts`:

```ts
import { createClient } from "npm:@supabase/supabase-js@2";

// ---- Tuning ----
// Drops have a 700 ms cooldown, each drop causes at most one merge per ball removed,
// and the most a merge is worth is 100 points. So score can't grow faster than
// about 100 / 0.7 ≈ 143 points per second. 150 leaves a little slack.
const MAX_POINTS_PER_SECOND = 150;
const MIN_SECONDS_BETWEEN_STARTS = 2;   // stops start spam (a quick double Restart just skips saving that game)
const MAX_SUBMITS_PER_HOUR = 60;
const MAX_GAME_HOURS = 6;               // games older than this are rejected

const ALLOWED_ORIGINS = [
  "https://chengenli9.github.io",
  "http://localhost:5500",
];

function cors(origin: string | null) {
  const allow = origin && ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

// Secret key: new projects get SUPABASE_SECRET_KEYS (JSON), older ones SUPABASE_SERVICE_ROLE_KEY.
function secretKey(): string {
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (keys) return JSON.parse(keys).default;
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
}

const admin = createClient(Deno.env.get("SUPABASE_URL")!, secretKey(), {
  auth: { persistSession: false },
});

Deno.serve(async (req) => {
  const headers = { ...cors(req.headers.get("Origin")), "Content-Type": "application/json" };
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers });

  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return reply(405, { error: "method" });

  // ---- Who is calling? ----
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer /, "");
  const { data: userData, error: authErr } = await admin.auth.getUser(token);
  if (authErr || !userData?.user) return reply(401, { error: "not signed in" });
  const userId = userData.user.id;

  let body: { action?: string; gameId?: string; score?: number };
  try { body = await req.json(); } catch { return reply(400, { error: "bad json" }); }

  // ---- Start a game ----
  if (body.action === "start") {
    const { data: last } = await admin.from("games")
      .select("started_at").eq("user_id", userId)
      .order("started_at", { ascending: false }).limit(1).maybeSingle();
    if (last && Date.now() - Date.parse(last.started_at) < MIN_SECONDS_BETWEEN_STARTS * 1000) {
      return reply(429, { error: "slow down" });
    }
    const { data, error } = await admin.from("games")
      .insert({ user_id: userId }).select("id").single();
    if (error) return reply(500, { error: "db" });
    return reply(200, { gameId: data.id });
  }

  // ---- Submit a score ----
  if (body.action === "submit") {
    const score = body.score;
    if (typeof body.gameId !== "string" || !Number.isInteger(score) || score! < 0) {
      return reply(400, { error: "bad input" });
    }

    const { data: game } = await admin.from("games")
      .select("id, user_id, started_at, submitted_at").eq("id", body.gameId).maybeSingle();
    if (!game || game.user_id !== userId) return reply(404, { error: "unknown game" });
    if (game.submitted_at) return reply(409, { error: "already submitted" });

    const seconds = (Date.now() - Date.parse(game.started_at)) / 1000;
    if (seconds > MAX_GAME_HOURS * 3600) return reply(400, { error: "game too old" });
    if (score! > MAX_POINTS_PER_SECOND * seconds + 100) {
      return reply(422, { error: "score not possible for play time" });
    }

    const hourAgo = new Date(Date.now() - 3600_000).toISOString();
    const { count } = await admin.from("scores")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId).gte("created_at", hourAgo);
    if ((count ?? 0) >= MAX_SUBMITS_PER_HOUR) return reply(429, { error: "too many scores" });

    // Mark the game used first so a double submit can't slip through.
    const { data: marked } = await admin.from("games")
      .update({ submitted_at: new Date().toISOString() })
      .eq("id", game.id).is("submitted_at", null).select("id");
    if (!marked?.length) return reply(409, { error: "already submitted" });

    const { error } = await admin.from("scores").insert({
      user_id: userId, game_id: game.id, score, duration_s: Math.round(seconds),
    });
    if (error) return reply(500, { error: "db" });
    return reply(200, { ok: true });
  }

  return reply(400, { error: "unknown action" });
});
```

Deploy:

```bash
supabase functions deploy score
```

The function checks the player's token itself with `auth.getUser`, so it works with both the old and new key systems. If the dashboard shows "Verify JWT" for the function, leaving it on is fine for signed-in players.

**What the checks stop:** writing scores straight to the table (RLS blocks it), submitting the same game twice, scores that grow faster than the game allows, start/submit spam. **What they can't stop:** a player who edits the game in their browser and plays a long time while faking a score that stays under the speed limit. The speed cap keeps that bounded; it's the normal trade-off for browser games.

---

## 4. Client module: `supabase.js` (new file)

```js
// supabase.js
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

const SUPABASE_URL = "https://<project-ref>.supabase.co";
const SUPABASE_KEY = "sb_publishable_..."; // publishable/anon key: safe to commit

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

// Where OAuth sends the player back to (works on GitHub Pages and localhost).
const REDIRECT = window.location.origin + window.location.pathname;

// ---------- Auth ----------
export async function getSession() {
  const { data } = await supabase.auth.getSession();
  return data.session;
}

export function onAuthChange(cb) {
  supabase.auth.onAuthStateChange((_event, session) => cb(session));
}

export function signInWithProvider(provider) { // "google" | "github"
  return supabase.auth.signInWithOAuth({ provider, options: { redirectTo: REDIRECT } });
}

export function signInWithEmail(email, password) {
  return supabase.auth.signInWithPassword({ email, password });
}

export function signUpWithEmail(email, password, playerName) {
  return supabase.auth.signUp({
    email, password,
    options: { data: { player_name: playerName }, emailRedirectTo: REDIRECT },
  });
}

export function signOut() { return supabase.auth.signOut(); }

// ---------- Scores ----------
let currentGameId = null;

export async function startGame() {
  currentGameId = null;
  if (!(await getSession())) return;               // guests: local only
  const { data, error } = await supabase.functions.invoke("score", { body: { action: "start" } });
  if (!error) currentGameId = data.gameId;
}

export async function submitScore(score) {
  if (!currentGameId) return { skipped: true };
  const gameId = currentGameId;
  currentGameId = null;                              // one submit per game
  const { data, error } = await supabase.functions.invoke("score", {
    body: { action: "submit", gameId, score },
  });
  return error ? { error } : data;
}

export async function fetchTopScores(limit = 10) {
  const { data, error } = await supabase
    .from("top_scores").select("player_name, user_id, score").limit(limit);
  if (error) throw error;
  return data;
}

export async function fetchMyBest(userId) {
  // rank = number of players with a higher best + 1
  const { data: mine } = await supabase.from("top_scores")
    .select("score").eq("user_id", userId).maybeSingle();
  if (!mine) return null;
  const { count } = await supabase.from("top_scores")
    .select("user_id", { count: "exact", head: true }).gt("score", mine.score);
  return { score: mine.score, rank: (count ?? 0) + 1 };
}
```

`supabase.functions.invoke` sends the player's token automatically.

---

## 5. HTML + CSS (matches the drafts)

### 5a. `index.html`: left column

Replace the left `side-content` block with:

```html
<div class="side-content" id="left-content">
  <div class="side-txt">Score:</div>
  <div id="score" class="side-txt">0</div>

  <div class="high-score-txt">High Score:</div>
  <div id="high-score" class="hs-number-txt">0</div>

  <button id="leaderboard-btn" class="side-btn lb-btn">Leaderboard</button>
  <div class="top5">
    <div class="top5-title">Top 5</div>
    <ol id="top5-list" class="top5-list">
      <li class="top5-empty">Loading…</li>
    </ol>
  </div>
</div>
```

### 5b. `index.html`: leaderboard popup

Put it next to the other popups (inside `.container`):

```html
<div class="popup" id="leaderboard-popup">
  <h1 class="lb-title">Leaderboard</h1>
  <div class="lb-sub">Top 10 players of all time</div>
  <table class="lb-table">
    <thead>
      <tr><th class="lb-rank">Rank</th><th>Player</th><th class="lb-score">Score</th></tr>
    </thead>
    <tbody id="lb-rows"></tbody>
  </table>
  <div id="lb-mine" class="lb-mine"></div>
  <button id="close-leaderboard" class="ok-btn">OK</button>
</div>
```

### 5c. `index.html`: sign-in overlay

Put it at the end of `<body>`, before the script tag:

```html
<div id="auth-overlay" class="auth-overlay">
  <div class="auth-backdrop"></div>
  <div class="auth-card" role="dialog" aria-modal="true" aria-labelledby="auth-title">
    <h1 id="auth-title">Welcome!</h1>
    <div class="auth-sub">Sign in to put your scores on the leaderboard</div>

    <div class="auth-tabs">
      <button id="tab-signin" class="auth-tab active">Sign in</button>
      <button id="tab-signup" class="auth-tab">Create account</button>
    </div>

    <button class="oauth-btn" data-provider="google">Continue with Google</button>
    <button class="oauth-btn" data-provider="github">Continue with GitHub</button>

    <div class="auth-or"><span>or</span></div>

    <form id="auth-form">
      <label class="auth-field" id="name-field" hidden>Player name
        <input id="auth-name" type="text" minlength="3" maxlength="16" pattern="[A-Za-z0-9_]+">
      </label>
      <label class="auth-field">Email
        <input id="auth-email" type="email" required autocomplete="email">
      </label>
      <label class="auth-field">Password
        <input id="auth-password" type="password" required minlength="6" autocomplete="current-password">
      </label>
      <div id="auth-error" class="auth-error" role="alert"></div>
      <button id="auth-submit" type="submit" class="auth-go">Sign in</button>
    </form>

    <button id="guest-btn" class="auth-guest">Play as guest (scores stay on this device)</button>
  </div>
</div>
```

### 5d. `style.css` additions

```css
/* ---------- Top 5 box (left column) ---------- */
.lb-btn { margin: 32px auto 4px; }          /* same look as How to Play / Restart */

.top5 {
  width: 230px;
  box-sizing: border-box;
  border: 4px solid gold;                    /* same gold as the game canvas */
  padding: 12px 12px 8px;
  font-family: 'Arial';
  color: white;
  text-shadow: 2px 2px 4px #000000;
}
.top5-title { font-size: 24px; font-weight: bold; margin-bottom: 6px; }
.top5-list { list-style: none; counter-reset: rank; text-align: left; }
.top5-list li {
  display: flex; gap: 8px; align-items: center;
  padding: 6px 4px; font-size: 18px;
  border-bottom: 1px solid rgba(255, 215, 0, 0.35);
}
.top5-list li:last-child { border-bottom: 0; }
.top5-list li::before {
  counter-increment: rank; content: counter(rank);
  width: 18px; font-weight: bold; color: gold;
}
.top5-list .top5-empty::before { content: none; }
.top5-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* ---------- Leaderboard popup (reuses .popup / .open-popup) ---------- */
#leaderboard-popup {
  padding: 36px 40px 84px;
  box-sizing: border-box;
  font-family: Arial, Helvetica, sans-serif;
  color: black;
  z-index: 10;
}
.lb-title { font-size: 56px; margin: 0; }
.lb-sub { font-size: 18px; color: #333; margin: 8px 0 20px; }
.lb-table { width: 100%; border-collapse: collapse; }
.lb-table th { font-size: 14px; color: #555; text-align: left; padding: 9px 10px; border-bottom: 2px solid black; }
.lb-table td { font-size: 20px; padding: 9px 10px; border-bottom: 1px solid #ddd; text-align: left; }
.lb-table tr:last-child td { border-bottom: 0; }
.lb-table .lb-rank { text-align: center; width: 16%; font-weight: bold; }
.lb-table .lb-score { text-align: right; font-weight: bold; }
.lb-table tr.me { background: #f2fff2; }
.lb-dot { display: inline-block; width: 18px; height: 18px; border-radius: 50%; border: 2px solid black; vertical-align: middle; }
.lb-mine { margin-top: 18px; font-size: 18px; text-align: left; }

.ok-btn {                                   /* same as #close-popup */
  position: absolute; right: 10px; bottom: 10px;
  width: 60px; height: 50px;
  font-size: 16px; font-family: 'Arial'; font-weight: bold;
  color: white; background-color: lime; border: none; cursor: pointer;
}
.ok-btn:hover { opacity: 0.7; }

/* ---------- Sign-in overlay ---------- */
.auth-overlay { position: fixed; inset: 0; z-index: 100; pointer-events: none; }
.auth-overlay.open { pointer-events: auto; }
.auth-backdrop {
  position: absolute; inset: 0; background: rgba(0, 0, 0, 0.55);
  opacity: 0; transition: opacity 0.4s;
}
.auth-overlay.open .auth-backdrop { opacity: 1; }

.auth-card {
  position: absolute; top: 60px; left: 50%;
  width: 500px; max-width: calc(100vw - 32px); box-sizing: border-box;
  max-height: calc(100vh - 80px); overflow-y: auto;
  background: white; border: 0.3vh solid black;
  padding: 36px 40px 40px; text-align: center;
  font-family: Arial, Helvetica, sans-serif; color: black;
  transform: translate(-50%, -130vh);         /* hidden above the screen */
  transition: transform 0.5s ease;
}
.auth-overlay.open .auth-card { transform: translate(-50%, 0); }   /* slides down */

.auth-card h1 { font-size: 52px; }
.auth-sub { font-size: 18px; color: #333; margin: 8px 0 22px; }
.auth-tabs { display: flex; margin-bottom: 20px; }
.auth-tab {
  flex: 1; min-height: 44px; font: bold 18px Arial; color: #555;
  background: white; border: none; border-bottom: 3px solid #ccc; cursor: pointer;
}
.auth-tab.active { color: black; border-bottom-color: black; }
.oauth-btn {
  display: block; width: 100%; min-height: 48px; margin-bottom: 10px;
  font: bold 17px Arial; background: white; color: black;
  border: 2px solid black; cursor: pointer;
}
.auth-or { display: flex; align-items: center; gap: 12px; margin: 10px 0 4px; color: #555; font-size: 14px; }
.auth-or::before, .auth-or::after { content: ""; flex: 1; height: 1px; background: #bbb; }
.auth-field { display: block; text-align: left; font-size: 15px; font-weight: bold; margin-top: 12px; }
.auth-field input {
  display: block; width: 100%; box-sizing: border-box; margin-top: 6px;
  height: 44px; font: 16px Arial; padding: 0 12px; border: 2px solid black;
}
.auth-error { color: #c00000; font-size: 14px; min-height: 18px; margin-top: 8px; text-align: left; }
.auth-go {
  width: 100%; min-height: 50px; margin-top: 10px;
  font: bold 18px Arial; color: black; background: lime; border: none; cursor: pointer;
}
.auth-guest {
  margin-top: 14px; min-height: 44px; font: bold 16px Arial;
  background: none; border: none; text-decoration: underline; cursor: pointer;
}
.oauth-btn:hover, .auth-go:hover, .auth-guest:hover { opacity: 0.7; }

@media (prefers-reduced-motion: reduce) {
  .auth-card, .auth-backdrop { transition: none; }
}
```

The body has `user-select: none` and `touch-action: none`. Inputs still work, but if typing feels odd, add `.auth-card { user-select: text; }`.

---

## 6. Wiring it into `index.js`

### 6a. New file `leaderboard.js`

```js
// leaderboard.js
import { fetchTopScores, fetchMyBest, getSession } from "./supabase.js";

const DOTS = ["darkBlue", "red", "purple"];       // blueberry, cherry, grape for ranks 1-3
const top5List = document.getElementById("top5-list");
const rows = document.getElementById("lb-rows");
const mine = document.getElementById("lb-mine");
const popup = document.getElementById("leaderboard-popup");

document.getElementById("leaderboard-btn").addEventListener("click", () => {
  popup.classList.add("open-popup");
  refreshLeaderboard();
});
document.getElementById("close-leaderboard").addEventListener("click", () => {
  popup.classList.remove("open-popup");
});

// Names come from players: always use textContent, never innerHTML.
function cell(tag, text, cls) {
  const el = document.createElement(tag);
  el.textContent = text;
  if (cls) el.className = cls;
  return el;
}

export async function refreshLeaderboard() {
  let top;
  try {
    top = await fetchTopScores(10);
  } catch {
    top5List.replaceChildren(cell("li", "Leaderboard offline", "top5-empty"));
    return;
  }
  const session = await getSession();
  const myId = session?.user.id;

  // Top 5 box
  top5List.replaceChildren(...(top.length ? top.slice(0, 5).map((r) => {
    const li = document.createElement("li");
    li.append(cell("span", r.player_name, "top5-name"), cell("span", r.score.toLocaleString()));
    return li;
  }) : [cell("li", "No scores yet", "top5-empty")]));

  // Popup table
  rows.replaceChildren(...top.map((r, i) => {
    const tr = document.createElement("tr");
    if (r.user_id === myId) tr.className = "me";
    const rank = document.createElement("td");
    rank.className = "lb-rank";
    if (i < 3) {
      const dot = document.createElement("span");
      dot.className = "lb-dot";
      dot.style.background = DOTS[i];
      dot.setAttribute("aria-label", `Rank ${i + 1}`);
      rank.append(dot);
    } else {
      rank.textContent = i + 1;
    }
    tr.append(rank, cell("td", r.player_name), cell("td", r.score.toLocaleString(), "lb-score"));
    return tr;
  }));

  // "Your best" line
  mine.textContent = "";
  if (myId) {
    const best = await fetchMyBest(myId);
    mine.textContent = best
      ? `Your best: ${best.score.toLocaleString()} · rank #${best.rank}`
      : "Play a game to get on the board!";
  } else {
    mine.textContent = "Sign in to get on the leaderboard.";
  }
}
```

### 6b. New file `auth-overlay.js`

```js
// auth-overlay.js
import { getSession, onAuthChange, signInWithProvider, signInWithEmail, signUpWithEmail } from "./supabase.js";

const overlay = document.getElementById("auth-overlay");
const form = document.getElementById("auth-form");
const errorBox = document.getElementById("auth-error");
const nameField = document.getElementById("name-field");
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
  overlay.classList.remove("open");                  // slides back up
  onDone();
}

document.querySelectorAll(".oauth-btn").forEach((btn) =>
  btn.addEventListener("click", () => signInWithProvider(btn.dataset.provider))
);  // page redirects to Google/GitHub and comes back signed in

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  errorBox.textContent = "";
  const email = document.getElementById("auth-email").value.trim();
  const password = document.getElementById("auth-password").value;
  const { data, error } = mode === "signup"
    ? await signUpWithEmail(email, password, document.getElementById("auth-name").value.trim())
    : await signInWithEmail(email, password);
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
  onAuthChange((session) => {
    if (session && overlay.classList.contains("open")) closeOverlay();
  });
  if (!(await getSession())) openOverlay();
  else onDone();
}
```

### 6c. Changes in `index.js`

```js
// at the top
import { startGame, submitScore } from "./supabase.js";
import { refreshLeaderboard } from "./leaderboard.js";
import { initAuthOverlay } from "./auth-overlay.js";
```

Game over currently runs inside the `for (let ball of balls)` loop and can fire more than once. Guard it and submit once:

```js
      if (!gameState.gameOver && checkIfGameOver(ball)) {
        gameState.gameOver = true;
        openEndGamePopup();
        onGameOver();
        break;
      }
```

```js
async function onGameOver() {
  const result = await submitScore(gameState.score);
  if (result?.error) console.warn("Score not saved", result.error);
  refreshLeaderboard();
}
```

Start a server-timed game whenever a game begins:

```js
function resetGameState() {
  // ...existing code...
  startGame();
}
```

Ignore clicks after game over, so no balls drop behind the popup:

```js
function handleMouseClick() {
  if (gameState.gameOver) return;
  // ...existing code...
}
```

Update `main()`:

```js
function main() {
  loadHighScore();
  initQueue();
  drawCanvas();
  animate();
  refreshLeaderboard();
  initAuthOverlay(() => startGame());   // game clock starts once the overlay is gone
}
```

The local High Score (localStorage) keeps working for guests and signed-in players alike.

---

## 7. Test checklist

- [ ] Open the site signed out: overlay slides down, game dimmed behind it.
- [ ] "Play as guest": overlay slides up, game plays, Game Over doesn't save to the leaderboard.
- [ ] Create account with email: profile row appears in `profiles` with your name.
- [ ] Sign in with GitHub and Google: you return to the game and the overlay doesn't reappear on reload.
- [ ] Finish a game: a row appears in `scores`, the Top 5 box and popup update, the "Your best" line shows your rank.
- [ ] Reload: still signed in, no overlay.
- [ ] Security: in the browser console try
      `supabase.from('scores').insert({score: 999999})` → must fail (RLS).
- [ ] Call the function with a huge score right after start → 422.
- [ ] Submit the same game twice → 409.
- [ ] A player name containing `<b>hi</b>` is rejected by the name rule, and nothing renders as HTML anyway.
- [ ] Leaderboard shows "Leaderboard offline" if Supabase is down (e.g. wrong URL), and the game still plays.

## 8. Later improvements (optional)

- A "Sign out" / "Change name" link under the Top 5 box.
- Weekly leaderboard: add `where created_at > now() - interval '7 days'` in a second view.
- Touch support (the game is mouse-only today) so phone players can join.
- Free Supabase projects pause after a week with no activity; unpause in the dashboard, or upgrade if the game gets regular players.

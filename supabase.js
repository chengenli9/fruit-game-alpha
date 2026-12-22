// supabase.js
// Talks to Supabase: sign in, start/submit games, read the leaderboard.
// Every function fails softly, so the game still plays if Supabase is
// unreachable, the CDN is blocked, or the keys below aren't filled in yet.

// ---- Fill these in from Project Settings -> API keys ----
const SUPABASE_URL = "https://qczrolutkejxckcvaidg.supabase.co";
const SUPABASE_KEY = "sb_publishable_uGKVgQjLZ_O2WWmEHRm8tQ_RR2QZcP6"; // publishable/anon key: safe to commit

const CDN = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

export const configured =
  !SUPABASE_URL.includes("<project-ref>") && !SUPABASE_KEY.endsWith("...");

// Loaded lazily so a CDN failure can't stop index.js from running.
const clientPromise = (async () => {
  if (!configured) {
    console.info("Supabase not configured: leaderboard and sign-in are off.");
    return null;
  }
  try {
    const { createClient } = await import(CDN);
    const client = createClient(SUPABASE_URL, SUPABASE_KEY);
    window.supabase = client; // handy for the security checks in the console
    return client;
  } catch (err) {
    console.warn("Could not load Supabase", err);
    return null;
  }
})();

export function getClient() {
  return clientPromise;
}

// Where OAuth sends the player back to (works on GitHub Pages and localhost).
const REDIRECT = window.location.origin + window.location.pathname;

const OFFLINE = { data: {}, error: new Error("Leaderboard is offline right now.") };

// ---------- Auth ----------
export async function getSession() {
  const supabase = await clientPromise;
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session;
}

export async function onAuthChange(cb) {
  const supabase = await clientPromise;
  if (!supabase) return;
  supabase.auth.onAuthStateChange((_event, session) => {
    // Defer: calling other supabase methods inside this callback can deadlock.
    setTimeout(() => cb(session), 0);
  });
}

export async function signInWithProvider(provider) { // "google" | "github"
  const supabase = await clientPromise;
  if (!supabase) return OFFLINE;
  return supabase.auth.signInWithOAuth({ provider, options: { redirectTo: REDIRECT } });
}

export async function signInWithEmail(email, password) {
  const supabase = await clientPromise;
  if (!supabase) return OFFLINE;
  return supabase.auth.signInWithPassword({ email, password });
}

export async function signUpWithEmail(email, password, playerName) {
  const supabase = await clientPromise;
  if (!supabase) return OFFLINE;
  return supabase.auth.signUp({
    email, password,
    options: { data: { player_name: playerName }, emailRedirectTo: REDIRECT },
  });
}

// Signs out this browser only. Use scope "global" to sign out every device.
export async function signOut() {
  const supabase = await clientPromise;
  if (!supabase) return OFFLINE;
  return supabase.auth.signOut({ scope: "local" });
}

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

// The signed-in player's profile. { data: null, error: null } means they are
// signed in but haven't chosen a name yet; an error means we couldn't check.
export async function fetchMyProfile() {
  const supabase = await clientPromise;
  if (!supabase) return OFFLINE;
  const session = await getSession();
  if (!session) return { data: null, error: new Error("Not signed in.") };
  return supabase.from("profiles")
    .select("player_name").eq("id", session.user.id).maybeSingle();
}

// Saves the name a Google/GitHub player chose. Returns { error, taken }.
export async function createMyProfile(playerName) {
  const supabase = await clientPromise;
  if (!supabase) return OFFLINE;
  const session = await getSession();
  if (!session) return { error: new Error("You're signed out. Sign in again.") };
  const { error } = await supabase.from("profiles")
    .insert({ id: session.user.id, player_name: playerName });
  if (error?.code === "23505") {                       // unique violation
    // Already has a profile (e.g. named in another tab): nothing left to do.
    const { data } = await fetchMyProfile();
    return data ? { error: null } : { error, taken: true };
  }
  return { error };
}

// ---------- Scores ----------
let currentGameId = null;

export async function startGame() {
  currentGameId = null;
  const supabase = await clientPromise;
  if (!supabase || !(await getSession())) return;     // guests: local only
  const { data, error } = await supabase.functions.invoke("score", { body: { action: "start" } });
  if (error) console.warn("Could not start a timed game", error);
  else currentGameId = data.gameId;
}

export async function submitScore(score) {
  if (!currentGameId) return { skipped: true };
  const supabase = await clientPromise;
  if (!supabase) return { skipped: true };
  const gameId = currentGameId;
  currentGameId = null;                                // one submit per game
  const { data, error } = await supabase.functions.invoke("score", {
    body: { action: "submit", gameId, score },
  });
  return error ? { error } : data;
}

export async function fetchTopScores(limit = 10) {
  const supabase = await clientPromise;
  if (!supabase) throw new Error("offline");
  const { data, error } = await supabase
    .from("top_scores").select("player_name, user_id, score").limit(limit);
  if (error) throw error;
  return data;
}

export async function fetchMyBest(userId) {
  const supabase = await clientPromise;
  if (!supabase) return null;
  // rank = number of players with a higher best + 1
  const { data: mine } = await supabase.from("top_scores")
    .select("score").eq("user_id", userId).maybeSingle();
  if (!mine) return null;
  const { count } = await supabase.from("top_scores")
    .select("user_id", { count: "exact", head: true }).gt("score", mine.score);
  return { score: mine.score, rank: (count ?? 0) + 1 };
}

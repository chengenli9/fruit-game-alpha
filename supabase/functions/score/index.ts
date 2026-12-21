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
  "http://127.0.0.1:5500",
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

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { AccessToken } from "npm:livekit-server-sdk@2.21.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

function getMeetingWindowState(startsAt: string, durationMinutes: number, overrideStatus: string | null) {
  if (overrideStatus === "Cancelled") return "Cancelled";
  if (overrideStatus === "Completed") return "Completed";
  const nowMs = Date.now();
  const startMs = new Date(startsAt).getTime();
  const endMs = startMs + (durationMinutes > 0 ? durationMinutes : 30) * 60_000;
  if (Number.isNaN(startMs)) return "Invalid";
  if (nowMs < startMs) return "Upcoming";
  return nowMs < endMs ? "Ongoing" : "Completed";
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return json({ error: "Method not allowed." }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
    const livekitUrl = Deno.env.get("LIVEKIT_URL");
    const apiKey = Deno.env.get("LIVEKIT_API_KEY");
    const apiSecret = Deno.env.get("LIVEKIT_API_SECRET");

    if (!supabaseUrl || !anonKey) {
      return json({ error: "Server configuration missing Supabase credentials." }, 500);
    }
    if (!livekitUrl || !apiKey || !apiSecret) {
      return json({ error: "LiveKit server secrets are not configured." }, 500);
    }

    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) {
      return json({ error: "Missing authorization token." }, 401);
    }
    const jwt = authHeader.slice("Bearer ".length).trim();
    if (!jwt) {
      return json({ error: "Missing authorization token." }, 401);
    }

    // Use the caller's JWT with the anon/publishable key so all database queries
    // strictly obey Postgres Row Level Security (RLS).
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${jwt}` } },
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    });

    const { data: { user: caller }, error: authErr } = await userClient.auth.getUser(jwt);
    if (authErr || !caller) {
      return json({ error: "Invalid or expired session. Please log in again." }, 401);
    }

    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      return json({ error: "Invalid JSON request body." }, 400);
    }

    const meetingId = String(body?.meetingId ?? "").trim();
    if (!UUID_RE.test(meetingId)) {
      return json({ error: "A valid meetingId is required." }, 400);
    }

    // Fetch caller profile under RLS (users can always SELECT their own profile).
    const { data: profile, error: profErr } = await userClient
      .from("profiles")
      .select("id, workspace_id, name, role")
      .eq("id", caller.id)
      .maybeSingle();

    if (profErr || !profile) {
      return json({ error: "Unable to verify your workspace profile." }, 403);
    }

    // Fetch meeting under RLS: Postgres enforces workspace isolation plus
    // admin / organizer / managed-team manager / listed attendee access.
    const { data: meeting, error: meetErr } = await userClient
      .from("meetings")
      .select("id, workspace_id, room_code, title, starts_at, duration_minutes, status")
      .eq("id", meetingId)
      .eq("workspace_id", profile.workspace_id)
      .maybeSingle();

    if (meetErr) {
      return json({ error: "Unable to verify meeting access." }, 500);
    }
    if (!meeting) {
      return json({ error: "You do not have permission to join this meeting." }, 403);
    }

    const state = getMeetingWindowState(meeting.starts_at, meeting.duration_minutes, meeting.status);
    if (state !== "Ongoing") {
      const msg = state === "Upcoming"
        ? "This meeting has not started yet."
        : state === "Cancelled"
          ? "This meeting has been cancelled."
          : "This meeting has already ended.";
      return json({ error: msg, status: state }, 403);
    }

    // Always derive the room name server-side from the database row.
    const roomName = `PromiseTrack-${meeting.room_code || meeting.id}`;

    const nowMs = Date.now();
    const endMs = new Date(meeting.starts_at).getTime() + (meeting.duration_minutes || 30) * 60_000;
    const ttlSeconds = Math.max(900, Math.min(14400, Math.ceil((endMs - nowMs) / 1000) + 300));

    const at = new AccessToken(apiKey, apiSecret, {
      identity: profile.id,
      name: profile.name,
      metadata: JSON.stringify({ role: profile.role }),
      ttl: ttlSeconds,
    });

    at.addGrant({
      roomJoin: true,
      room: roomName,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    });

    const token = await at.toJwt();

    return json({
      token,
      url: livekitUrl,
      roomName,
      meeting: {
        id: meeting.id,
        title: meeting.title,
        roomCode: meeting.room_code,
      },
    });
  } catch (err) {
    return json(
      { error: err instanceof Error ? err.message : "Failed to generate meeting token." },
      500,
    );
  }
});

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const isValidEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

const safeRedirect = (url: unknown): string | undefined => {
  if (typeof url !== "string" || !url) return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") return parsed.toString();
  } catch {
    // ignore invalid URL
  }
  return undefined;
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_SECRET_KEY");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");

    if (!supabaseUrl || !serviceKey) {
      return json({ error: "Server configuration missing Supabase credentials." }, 500);
    }

    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) {
      return json({ error: "Missing authorization token." }, 401);
    }
    const jwt = authHeader.slice("Bearer ".length).trim();

    const adminClient = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    });

    // Verify caller identity
    const userClient = createClient(supabaseUrl, anonKey ?? serviceKey, {
      global: { headers: { Authorization: `Bearer ${jwt}` } },
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    });
    const { data: { user: caller }, error: authErr } = await userClient.auth.getUser(jwt);
    if (authErr || !caller) {
      return json({ error: "Invalid or expired session." }, 401);
    }

    // Verify caller is an Admin and get their workspace_id
    const { data: callerProfile, error: profErr } = await adminClient
      .from("profiles")
      .select("id, workspace_id, role")
      .eq("id", caller.id)
      .single();

    if (profErr || !callerProfile || callerProfile.role !== "admin") {
      return json({ error: "Only workspace administrators can manage users." }, 403);
    }

    const workspaceId = callerProfile.workspace_id;
    const body = await req.json();
    const action = body?.action;

    if (action === "invite") {
      const role = body?.role;
      const name = String(body?.name ?? "").trim();
      const email = String(body?.email ?? "").trim().toLowerCase();
      const title = String(body?.title ?? "").trim();
      const teamId = role === "employee" ? (body?.teamId || null) : null;
      const redirectTo = safeRedirect(body?.redirectTo);

      if (role !== "manager" && role !== "employee") {
        return json({ error: "Role must be manager or employee." }, 400);
      }
      if (name.length < 2) return json({ error: "Enter a full name." }, 400);
      if (!isValidEmail(email)) return json({ error: "Enter a valid email address." }, 400);
      if (!title) return json({ error: "Enter a job title." }, 400);
      if (role === "employee" && !teamId) return json({ error: "Choose a team for the employee." }, 400);

      if (teamId) {
        const { data: team } = await adminClient
          .from("teams")
          .select("id")
          .eq("id", teamId)
          .eq("workspace_id", workspaceId)
          .maybeSingle();
        if (!team) return json({ error: "Selected team does not exist in your workspace." }, 400);
      }

      const { data: dup } = await adminClient
        .from("profiles")
        .select("id")
        .ilike("email", email)
        .maybeSingle();
      if (dup) return json({ error: "This email is already registered." }, 409);

      const { data: inviteData, error: inviteErr } = await adminClient.auth.admin.inviteUserByEmail(
        email,
        {
          data: { full_name: name },
          ...(redirectTo ? { redirectTo } : {}),
        },
      );
      if (inviteErr || !inviteData?.user) {
        return json({ error: inviteErr?.message ?? "Failed to send invitation email." }, 400);
      }

      const { data: inserted, error: insErr } = await adminClient
        .from("profiles")
        .insert({
          id: inviteData.user.id,
          workspace_id: workspaceId,
          name,
          email,
          title,
          role,
          team_id: teamId,
          invite_status: "invited",
        })
        .select("id, workspace_id, name, email, title, role, team_id, invite_status, created_at")
        .single();

      if (insErr) {
        await adminClient.auth.admin.deleteUser(inviteData.user.id);
        return json({ error: insErr.message }, 400);
      }

      return json({ user: inserted }, 201);
    }

    if (action === "resend") {
      const userId = String(body?.userId ?? "");
      const redirectTo = safeRedirect(body?.redirectTo);
      if (!userId) return json({ error: "User ID is required." }, 400);

      const { data: target } = await adminClient
        .from("profiles")
        .select("id, name, email, invite_status, workspace_id")
        .eq("id", userId)
        .eq("workspace_id", workspaceId)
        .maybeSingle();

      if (!target) return json({ error: "User not found in your workspace." }, 404);
      if (target.invite_status !== "invited") {
        return json({ error: "This user has already accepted their invitation." }, 400);
      }

      const { error: resendErr } = await adminClient.auth.admin.inviteUserByEmail(target.email, {
        data: { full_name: target.name },
        ...(redirectTo ? { redirectTo } : {}),
      });
      if (resendErr) return json({ error: resendErr.message }, 400);

      return json({ ok: true });
    }

    if (action === "update") {
      const userId = String(body?.userId ?? "");
      const name = String(body?.name ?? "").trim();
      const email = String(body?.email ?? "").trim().toLowerCase();
      const title = String(body?.title ?? "").trim();

      if (!userId) return json({ error: "User ID is required." }, 400);
      if (name.length < 2) return json({ error: "Enter a full name." }, 400);
      if (!isValidEmail(email)) return json({ error: "Enter a valid email address." }, 400);
      if (!title) return json({ error: "Enter a job title." }, 400);

      const { data: target } = await adminClient
        .from("profiles")
        .select("id, email, role, team_id, workspace_id")
        .eq("id", userId)
        .eq("workspace_id", workspaceId)
        .maybeSingle();

      if (!target) return json({ error: "User not found in your workspace." }, 404);
      if (target.role === "admin" && target.id !== caller.id) {
        return json({ error: "Cannot modify another administrator." }, 403);
      }

      const teamId = target.role === "employee" ? (body?.teamId || target.team_id) : null;
      if (target.role === "employee" && !teamId) {
        return json({ error: "Choose a team for the employee." }, 400);
      }
      if (teamId) {
        const { data: team } = await adminClient
          .from("teams")
          .select("id")
          .eq("id", teamId)
          .eq("workspace_id", workspaceId)
          .maybeSingle();
        if (!team) return json({ error: "Selected team does not exist in your workspace." }, 400);
      }

      if (email !== target.email.toLowerCase()) {
        const { error: emailErr } = await adminClient.auth.admin.updateUserById(userId, { email });
        if (emailErr) return json({ error: emailErr.message }, 400);
      }

      const { data: updated, error: updErr } = await adminClient
        .from("profiles")
        .update({ name, email, title, team_id: teamId })
        .eq("id", userId)
        .eq("workspace_id", workspaceId)
        .select("id, workspace_id, name, email, title, role, team_id, invite_status, created_at")
        .single();

      if (updErr) return json({ error: updErr.message }, 400);
      return json({ user: updated });
    }

    if (action === "delete") {
      const userId = String(body?.userId ?? "");
      if (!userId) return json({ error: "User ID is required." }, 400);
      if (userId === caller.id) return json({ error: "You cannot delete your own admin account." }, 400);

      const { data: target } = await adminClient
        .from("profiles")
        .select("id, name, role, workspace_id")
        .eq("id", userId)
        .eq("workspace_id", workspaceId)
        .maybeSingle();

      if (!target) return json({ error: "User not found in your workspace." }, 404);
      if (target.role === "admin") return json({ error: "Cannot delete an administrator account." }, 403);

      if (target.role === "manager") {
        const { count } = await adminClient
          .from("teams")
          .select("id", { count: "exact", head: true })
          .eq("workspace_id", workspaceId)
          .eq("manager_id", userId);
        if ((count ?? 0) > 0) {
          return json({ error: `Reassign ${target.name}'s teams to another manager first.` }, 409);
        }
      }

      const { error: delErr } = await adminClient.auth.admin.deleteUser(userId);
      if (delErr) return json({ error: delErr.message }, 400);

      return json({ ok: true });
    }

    return json({ error: "Unsupported action." }, 400);
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : "Unexpected server error." }, 500);
  }
});

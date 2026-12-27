import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const { username, password } = await req.json();
    const normalized = String(username ?? "").trim().toLowerCase();
    if (!/^[a-z0-9_]{3,24}$/.test(normalized) || typeof password !== "string" || !password) {
      return json({ error: "Invalid username or password." }, 400);
    }

    const url = Deno.env.get("SUPABASE_URL")!;
    const secretKeys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    const serviceKey = secretKeys.default ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_SECRET_KEY");
    const publishableKeys = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? "{}");
    const anonKey = publishableKeys.default ?? Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
    if (!serviceKey || !anonKey) return json({ error: "Sign-in service is not configured." }, 503);
    const privilegedHeaders: Record<string, string> = { apikey: serviceKey };
    // Legacy service_role keys are JWTs; new sb_secret keys must be sent only as apikey.
    if (serviceKey.startsWith("eyJ")) privilegedHeaders.Authorization = "Bearer " + serviceKey;
    const lookupResponse = await fetch(url + "/rest/v1/lifeuk_profiles?select=user_id&username=eq." + encodeURIComponent(normalized) + "&limit=1", {
      headers: privilegedHeaders,
    });
    if (!lookupResponse.ok) return json({ error: "Invalid username or password." }, 401);
    const profiles = await lookupResponse.json();
    const userId = profiles?.[0]?.user_id;
    if (!userId) return json({ error: "Invalid username or password." }, 401);

    const userResponse = await fetch(url + "/auth/v1/admin/users/" + encodeURIComponent(userId), {
      headers: privilegedHeaders,
    });
    if (!userResponse.ok) return json({ error: "Invalid username or password." }, 401);
    const userData = await userResponse.json();
    const email = userData.user?.email ?? userData.email;
    if (!email) return json({ error: "Invalid username or password." }, 401);

    const signInResponse = await fetch(url + "/auth/v1/token?grant_type=password", {
      method: "POST",
      headers: { apikey: anonKey, "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const session = await signInResponse.json().catch(() => ({}));
    if (!signInResponse.ok || !session.access_token || !session.refresh_token) {
      return json({ error: "Invalid username or password." }, 401);
    }

    return json({
      access_token: session.access_token,
      refresh_token: session.refresh_token,
      token_type: session.token_type,
      expires_in: session.expires_in,
    });
  } catch {
    return json({ error: "Could not sign in. Please try again." }, 400);
  }
});

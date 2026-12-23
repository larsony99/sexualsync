import { mediaRelayEnabled } from "./_media_settings.js";
// GET /api/redgifs?url=<redgifs link>   (or ?id=<gifId>)
//
// Resolves a RedGifs link to its direct video URLs so the Sext composer can
// render the clip in its own muted <video> — the same anonymized treatment the
// shelf uses (see _redgifs.js). A pasted RedGifs link (incl. the Share-button
// format) goes through the SAME candidate extraction the shelf resolver uses, so
// chat GIFs resolve exactly like shelf GIFs. We try each candidate until one
// resolves; resolution must happen server-side because RedGifs CORS-blocks the
// gif endpoint from the browser.
//
// Authenticated + rate-limited. Token, 30-day cache, circuit breaker, and the
// public-page fallback all live in _redgifs.js.

import { streamProviderVideo, streamProviderPoster } from "./_video_stream.js";
import { getAuthenticatedIdentity, jsonResponse } from "./_auth.js";
import { checkRateLimit, rateLimitResponse } from "./_rate_limit.js";
import { redgifsDirectUrl, redgifsCandidatesFromText, redgifsSearch } from "./_redgifs.js";

export async function onRequestGet(context) {
  const identity = await getAuthenticatedIdentity(context);
  if (!identity.ok) return identity.response;

  const { env, request } = context;
  const params = new URL(request.url).searchParams;

  // GIF picker search: ?action=search&q=<terms>. Returns poster + video URLs
  // for the composer's GIF grid. Own rate-limit bucket (each keystroke can
  // search, so it's chattier than single-gif resolves) — the client debounces.
  if ((params.get("action") || "") === "search") {
    const limited = await checkRateLimit(env, {
      bucket: "redgifs-search",
      key: identity.email || "anon",
      limit: 90,
      windowSeconds: 5 * 60,
    });
    if (!limited.ok) return rateLimitResponse(limited.retryAfter);
    const { results, pages } = await redgifsSearch(env, params.get("q") || "", {
      order: params.get("order") || "trending",
      page: Number(params.get("page")) || 1,
    });
    return jsonResponse(200, { ok: true, results, pages });
  }

  // Prefer the full URL (yields several candidates); fall back to a bare id.
  const candidates = redgifsCandidatesFromText(
    `${params.get("url") || ""} ${params.get("id") || ""}`,
  ).slice(0, 5);
  if (!candidates.length) return jsonResponse(400, { error: "No RedGifs id" });

  const asset = ["media", "poster"].includes(params.get("action"));
  const limited = await checkRateLimit(env, {
    bucket: asset ? `redgifs-${params.get("action")}` : "redgifs",
    key: identity.email || "anon",
    limit: asset ? 600 : 120,
    windowSeconds: 5 * 60,
  });
  if (!limited.ok) return rateLimitResponse(limited.retryAfter);

  for (const id of candidates) {
    const direct = await redgifsDirectUrl(env, id, { refresh: params.get("fresh") === "1" });
    if (direct && (direct.hd || direct.sd)) {
      if (asset) {
        const quality = params.get("quality") === "hd" ? "hd" : "sd";
        if (!await mediaRelayEnabled(env)) {
          const source = params.get("action") === "poster" ? direct.poster : quality === "hd" ? direct.hd || direct.sd : direct.sd || direct.hd;
          if (!source) return jsonResponse(404, { error: "Media unavailable" });
          if (!URL.canParse(source)) return jsonResponse(502, { error: "Media unavailable" });
          const url = new URL(source);
          if (url.protocol !== "https:" || url.hostname !== "media.redgifs.com" || url.username || url.password || url.port) return jsonResponse(502, { error: "Media unavailable" });
          return new Response(null, { status: 307, headers: { location: url.href, "cache-control": "private, no-store" } });
        }
        return params.get("action") === "poster" ? streamProviderPoster(request, direct) : streamProviderVideo(request, direct, quality);
      }
      return jsonResponse(200, {
        ok: true,
        hd: direct.hd || "",
        sd: direct.sd || "",
        poster: direct.poster || "",
      });
    }
  }
  // None resolved (gif removed, RedGifs unreachable). The client shows a plain
  // "open the link" affordance rather than a broken embed.
  return jsonResponse(404, { ok: false });
}

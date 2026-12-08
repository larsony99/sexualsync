// POST /api/cute-push — send a public, lock-screen-visible custom cute push
// notification directly to the partner's device(s) so they can read the text
// immediately without opening the app.
//
// Unlike every intimate/private app event (which passes through
// lockscreenSafePushPayload and is scrubbed to generic copy), this endpoint is
// explicitly opt-in for harmless, sweet lock-screen notes. It still respects
// the partner's per-device `cute-push` preference and private quiet hours.

import {
  getAuthenticatedIdentity,
  jsonResponse,
  normalizeEmail,
} from "./_auth.js";
import {
  authorizeWorkspaceAccess,
  workspaceIdFromRequest,
} from "./_workspaces.js";
import { checkRateLimit, rateLimitResponse } from "./_rate_limit.js";
import { pushToWorkspace, readPushSubscriptions } from "./_push.js";

export const MAX_CUTE_TITLE_LEN = 60;
export const MAX_CUTE_BODY_LEN = 200;

export function sanitizeCutePushText(value, maxLength) {
  const cleaned = String(value ?? "")
    .replace(/[\r\n\t]+/g, " ")
    // Strip remaining ASCII control chars while keeping Unicode/emoji intact.
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (!cleaned) return "";
  // Slice by Unicode code points so trailing emoji surrogate pairs are never split.
  return Array.from(cleaned).slice(0, maxLength).join("").trim();
}

function defaultCuteTitle(access) {
  const rawName = String(
    access?.member?.displayName ||
    access?.profile?.displayName ||
    ""
  ).trim();
  const firstName = sanitizeCutePushText(rawName.split(/\s+/)[0] || "", MAX_CUTE_TITLE_LEN);
  return firstName || "💌";
}

export async function onRequest(context) {
  const method = context.request.method.toUpperCase();
  if (method !== "POST") return jsonResponse(405, { error: "Method not allowed." });

  const identity = await getAuthenticatedIdentity(context);
  if (!identity.ok) return identity.response;
  const env = context.env;
  const actorEmail = normalizeEmail(identity.email);

  const limited = await checkRateLimit(env, {
    bucket: "cute-push",
    key: actorEmail,
    limit: 20,
    windowSeconds: 60 * 60,
  });
  if (!limited.ok) return rateLimitResponse(limited.retryAfter);

  let payload = {};
  try {
    payload = await context.request.json();
  } catch {
    return jsonResponse(400, { error: "Invalid JSON." });
  }

  const workspaceId = workspaceIdFromRequest(context.request) || String(payload?.workspaceId || "").trim();
  const access = await authorizeWorkspaceAccess(context, identity, workspaceId);
  if (!access.ok) return access.response;

  const body = sanitizeCutePushText(payload?.body, MAX_CUTE_BODY_LEN);
  if (!body) {
    return jsonResponse(400, { error: "Message text is required." });
  }

  const customTitle = sanitizeCutePushText(payload?.title, MAX_CUTE_TITLE_LEN);
  const title = customTitle || defaultCuteTitle(access);
  const notificationId = crypto.randomUUID().slice(0, 8);

  // Bypass lockscreenSafePushPayload intentionally: the whole point of a cute
  // push is to display the user's custom public text immediately on the lock
  // screen. pushToWorkspace still enforces per-device preferences and quiet hours.
  const results = await pushToWorkspace(env, access.workspace.id, actorEmail, {
    title,
    body,
    tag: "cute-push",
    notificationTag: `cute-push-${notificationId}`,
    url: "/sexboard",
  });

  // Never reveal whether a push was suppressed by quiet hours — both delivered
  // and quiet-hours-suppressed results report as sent.
  if (results.some((result) => result?.ok || result?.suppressed)) {
    return jsonResponse(200, { ok: true, sent: true });
  }

  // Distinguish "partner hasn't enabled notifications on any device" from
  // "partner turned off cute pushes" or transient push-service failure.
  const subs = await readPushSubscriptions(env, access.workspace.id).catch(() => []);
  const partnerSubs = subs.filter((s) => normalizeEmail(s?.email) !== actorEmail);
  if (!partnerSubs.length) {
    return jsonResponse(200, { ok: true, sent: false, reason: "no-partner-devices" });
  }

  const anyAllowsCute = partnerSubs.some((s) => s?.preferences?.["cute-push"] !== false);
  if (!anyAllowsCute) {
    return jsonResponse(200, { ok: true, sent: false, reason: "disabled" });
  }

  return jsonResponse(200, { ok: true, sent: false, reason: "delivery-failed" });
}

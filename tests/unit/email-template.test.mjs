import { test } from "node:test";
import assert from "node:assert/strict";
import * as emailTemplates from "../../functions/api/_email.js";
import { sendSignInCodeEmail } from "../../functions/api/_email.js";

test("sign-in code email renders a premium code block and discreet subject", async () => {
  const originalFetch = globalThis.fetch;
  let payload = null;
  globalThis.fetch = async (_url, init) => {
    payload = JSON.parse(init.body);
    return new Response(JSON.stringify({ id: "email-1" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  try {
    const result = await sendSignInCodeEmail({
      EMAIL_LOCALE: "en",
      RESEND_API_KEY: "test",
      RESEND_FROM: "Notifications <hello@mail.room.example.test>",
    }, {
      to: "person@example.test",
      code: "123456",
    });

    assert.equal(result.ok, true);
    assert.equal(payload.subject, "You have a new notification");
    assert.equal(payload.to[0], "person@example.test");
    assert.match(payload.html, /Your private sign-in code/);
    assert.match(payload.html, /One-time sign-in code/);
    assert.match(payload.html, /123 456/);
    assert.match(payload.html, /border-radius:16px/);
    assert.match(payload.text, /One-time sign-in code: 123456/);
    assert.doesNotMatch(payload.text, /\[object Object\]/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("all transactional templates render in Russian when asked and preserve private dynamic data", async () => {
  const originalFetch = globalThis.fetch;
  const payloads = [];
  globalThis.fetch = async (url, init) => {
    assert.equal(url, "https://api.resend.com/emails");
    payloads.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ id: "mock-email" }), { status: 200 });
  };
  const args = {
    to: "person@example.test",
    fromName: "Аня <private>",
    toName: "Саша & друг",
    workspaceDisplayName: "Наша <комната>",
    reviewUrl: "https://room.example.test/review?token=private&part=1",
    dashboardUrl: "https://room.example.test/sexboard?token=private&part=1",
    inviteUrl: "https://room.example.test/welcome?token=private&part=1",
    requesterEmail: "requester@example.test",
    completeAt: "2027-01-02T03:04:05Z",
    code: "123456",
  };
  try {
    for (const [name, send] of Object.entries(emailTemplates)) {
      if (!name.startsWith("send")) continue;
      for (const hasYes of name === "sendReviewEmail" ? [true, false] : [false]) {
        const result = await send({ RESEND_API_KEY: "mock-only", EMAIL_LOCALE: "ru" }, { ...args, hasYes });
        assert.equal(result.ok, true, name);
        const payload = payloads.at(-1);
        assert.match(payload.html, /<html lang="ru">/);
        assert.match(payload.text, /[А-Яа-яЁё]/);
        assert.match(payload.text, /room\.example\.test|sexualsync\.io|Внутреннее уведомление/);
        assert.doesNotMatch(payload.html + payload.text, /ko-fi|Aiml3ss|\[object Object\]/);
        assert.equal(payload.to[0], args.to);
        if (name !== "sendBetaRequestEmail") assert.equal(payload.subject, "У вас новое уведомление");
        assert.doesNotMatch(payload.subject, /Аня|комната|private|123456/);
        if (!["sendSignInCodeEmail", "sendBetaRequestEmail"].includes(name)) {
          assert.match(payload.text, /token=private&part=1/);
          assert.match(payload.html, /token=private&amp;part=1/);
          assert.match(payload.html, /Аня &lt;private&gt;/);
          assert.doesNotMatch(payload.html, /Аня <private>/);
        }
        if (name === "sendSignInCodeEmail") {
          assert.match(payload.text, /Одноразовый код входа: 123456/);
          assert.match(payload.html, /123 456/);
        }
        if (name === "sendDeletionScheduledEmail") assert.match(payload.text, /2027-01-02T03:04:05Z/);
        if (name === "sendBetaRequestEmail") assert.match(payload.text, /requester@example.test/);
      }
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

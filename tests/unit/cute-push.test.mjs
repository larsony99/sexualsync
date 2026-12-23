import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeStateEnv } from './helpers.mjs';
import { getStore } from '../../functions/api/_kv.js';
import { PLATFORM_STORE, WORKSPACES_KEY, PROFILES_KEY } from '../../functions/api/_workspaces.js';
import {
  onRequest as cutePushHandler,
  sanitizeCutePushText,
  MAX_CUTE_TITLE_LEN,
  MAX_CUTE_BODY_LEN,
} from '../../functions/api/cute-push.js';

function concatBytes(...arrs) {
  let n = 0;
  for (const a of arrs) n += a.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const a of arrs) { out.set(a, o); o += a.length; }
  return out;
}

async function hkdfExtract(ikm, salt) {
  const k = await crypto.subtle.importKey('raw', salt, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, ikm));
}

async function hkdfExpand(prk, info, length) {
  const k = await crypto.subtle.importKey('raw', prk, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', k, concatBytes(info, new Uint8Array([1]))));
  return sig.slice(0, length);
}

// Decrypt RFC 8291 aes128gcm single-record Web Push payload so tests can verify
// the exact JSON payload delivered to the partner's device.
async function decryptWebPushBody(bodyBytes, receiverKeyPair, receiverPubRaw, authSecret) {
  const salt = bodyBytes.slice(0, 16);
  const idlen = bodyBytes[20];
  const senderPubRaw = bodyBytes.slice(21, 21 + idlen);
  const ciphertext = bodyBytes.slice(21 + idlen);
  const senderPub = await crypto.subtle.importKey('raw', senderPubRaw, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: senderPub }, receiverKeyPair.privateKey, 256));
  const keyInfo = concatBytes(new TextEncoder().encode('WebPush: info\0'), receiverPubRaw, senderPubRaw);
  const prkKey = await hkdfExtract(shared, authSecret);
  const ikm = await hkdfExpand(prkKey, keyInfo, 32);
  const prk = await hkdfExtract(ikm, salt);
  const cek = await hkdfExpand(prk, new TextEncoder().encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdfExpand(prk, new TextEncoder().encode('Content-Encoding: nonce\0'), 12);
  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['decrypt']);
  const decrypted = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, aesKey, ciphertext));
  // Strip trailing 0x02 delimiter byte (RFC 8188).
  const trimmed = decrypted[decrypted.length - 1] === 0x02 ? decrypted.slice(0, -1) : decrypted;
  return JSON.parse(new TextDecoder().decode(trimmed));
}

async function setupFixture({
  partnerSubs = true,
  preferences = { 'cute-push': true },
  quietHours = null,
} = {}) {
  const env = makeStateEnv();
  env.ALLOW_LOCAL_PREVIEW = '1';

  const signing = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const signingJwk = await crypto.subtle.exportKey('jwk', signing.privateKey);
  env.VAPID_PRIVATE_KEY = signingJwk.d;
  env.VAPID_PUBLIC_KEY = Buffer.from(await crypto.subtle.exportKey('raw', signing.publicKey)).toString('base64url');
  env.VAPID_SUBJECT = 'mailto:test@example.test';

  const now = new Date().toISOString();
  const platform = getStore(env, PLATFORM_STORE);
  await platform.setJSON(PROFILES_KEY, [
    { id: 'p-1', email: 'local-preview@example.test', displayName: 'Аня Смирнова', createdAt: now, updatedAt: now },
    { id: 'p-2', email: 'partner@example.test', displayName: 'Макс', createdAt: now, updatedAt: now },
  ]);
  await platform.setJSON(WORKSPACES_KEY, [
    {
      id: 'ws-cute',
      name: 'Our Room',
      createdAt: now,
      updatedAt: now,
      members: [
        { email: 'local-preview@example.test', displayName: 'Аня Смирнова', role: 'owner', status: 'active' },
        { email: 'partner@example.test', displayName: 'Макс', role: 'partner', status: 'active' },
      ],
    },
  ]);

  const receiver = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const receiverPubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', receiver.publicKey));
  const authSecret = crypto.getRandomValues(new Uint8Array(16));

  if (partnerSubs) {
    await getStore(env, 'push').setJSON('subscriptions:ws-cute', [
      {
        email: 'partner@example.test',
        endpoint: 'https://web.push.apple.com/partner-device',
        keys: {
          p256dh: Buffer.from(receiverPubRaw).toString('base64url'),
          auth: Buffer.from(authSecret).toString('base64url'),
        },
        preferences,
        quietHours,
      },
    ]);
  }

  return { env, receiver, receiverPubRaw, authSecret };
}

function makePostRequest(body) {
  return new Request('https://localhost/api/cute-push', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('cute push delivers custom title and body un-scrubbed to partner device', async (t) => {
  const { env, receiver, receiverPubRaw, authSecret } = await setupFixture();
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    sent.push({ url, options });
    return new Response('', { status: 201 });
  });

  const res = await cutePushHandler({
    request: makePostRequest({
      workspaceId: 'ws-cute',
      title: 'Скучаю 💛',
      body: 'Просто хотел напомнить, что ты чудо ✨',
    }),
    env,
  });

  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, sent: true });
  assert.equal(sent.length, 1);

  const decrypted = await decryptWebPushBody(sent[0].options.body, receiver, receiverPubRaw, authSecret);
  assert.equal(decrypted.title, 'Скучаю 💛');
  assert.equal(decrypted.body, 'Просто хотел напомнить, что ты чудо ✨');
  assert.equal(decrypted.tag, 'cute-push');
  assert.match(decrypted.notificationTag, /^cute-push-[0-9a-f-]+$/);
  assert.equal(decrypted.url, '/sexboard');
});

test('cute push defaults title to sender first name when omitted', async (t) => {
  const { env, receiver, receiverPubRaw, authSecret } = await setupFixture();
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    sent.push({ url, options });
    return new Response('', { status: 201 });
  });

  const res = await cutePushHandler({
    request: makePostRequest({
      workspaceId: 'ws-cute',
      body: 'Обнимаю крепко 🤍',
    }),
    env,
  });

  assert.equal(res.status, 200);
  const decrypted = await decryptWebPushBody(sent[0].options.body, receiver, receiverPubRaw, authSecret);
  assert.equal(decrypted.title, 'Аня');
  assert.equal(decrypted.body, 'Обнимаю крепко 🤍');
});

test('cute push rejects empty message text', async () => {
  const { env } = await setupFixture();
  const res = await cutePushHandler({
    request: makePostRequest({ workspaceId: 'ws-cute', body: '   \n\t  ' }),
    env,
  });
  assert.equal(res.status, 400);
});

test('cute push stays off until the partner turns it on', async (t) => {
  // A device saved before this feature existed has no cute-push entry at all.
  const { env } = await setupFixture({ preferences: { 'chat-message': true } });
  let sent = 0;
  t.mock.method(globalThis, 'fetch', async () => { sent += 1; return new Response('', { status: 201 }); });

  const res = await cutePushHandler({
    request: makePostRequest({ workspaceId: 'ws-cute', body: 'hello' }),
    env,
  });

  assert.equal(sent, 0);
  assert.deepEqual(await res.json(), { ok: true, sent: false, reason: 'disabled' });
});

test('cute push respects partner cute-push preference', async (t) => {
  const { env } = await setupFixture({ preferences: { 'cute-push': false } });
  let sent = 0;
  t.mock.method(globalThis, 'fetch', async () => { sent += 1; return new Response('', { status: 201 }); });

  const res = await cutePushHandler({
    request: makePostRequest({ workspaceId: 'ws-cute', body: 'Думаю о тебе ✨' }),
    env,
  });

  assert.equal(res.status, 200);
  assert.equal(sent, 0);
  assert.deepEqual(await res.json(), { ok: true, sent: false, reason: 'disabled' });
});

test('cute push respects partner quiet hours without revealing them to sender', async (t) => {
  const hour = new Date().getUTCHours();
  const clock = (h) => `${String((h + 24) % 24).padStart(2, '0')}:00`;
  const { env } = await setupFixture({
    quietHours: { enabled: true, start: clock(hour - 1), end: clock(hour + 1), timeZone: 'UTC' },
  });
  let sent = 0;
  t.mock.method(globalThis, 'fetch', async () => { sent += 1; return new Response('', { status: 201 }); });

  const res = await cutePushHandler({
    request: makePostRequest({ workspaceId: 'ws-cute', body: 'Спокойной ночи 🌙' }),
    env,
  });

  assert.equal(res.status, 200);
  assert.equal(sent, 0);
  assert.deepEqual(await res.json(), { ok: true, sent: true });
});

test('cute push reports no-partner-devices when partner has no subscriptions', async () => {
  const { env } = await setupFixture({ partnerSubs: false });
  const res = await cutePushHandler({
    request: makePostRequest({ workspaceId: 'ws-cute', body: 'Привет 💛' }),
    env,
  });

  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, sent: false, reason: 'no-partner-devices' });
});

test('sanitizeCutePushText strips control chars and clamps by code points without splitting emoji', () => {
  assert.equal(sanitizeCutePushText('  Hello\r\n\t\u0000world  ', 50), 'Hello world');
  const emojis = '💛'.repeat(MAX_CUTE_TITLE_LEN + 5);
  const clampedTitle = sanitizeCutePushText(emojis, MAX_CUTE_TITLE_LEN);
  assert.equal(Array.from(clampedTitle).length, MAX_CUTE_TITLE_LEN);
  assert.ok(!clampedTitle.includes('\uFFFD'));

  const longBody = 'а'.repeat(MAX_CUTE_BODY_LEN + 20);
  assert.equal(Array.from(sanitizeCutePushText(longBody, MAX_CUTE_BODY_LEN)).length, MAX_CUTE_BODY_LEN);
});

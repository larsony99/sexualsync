import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeStateEnv } from './helpers.mjs';
import { getStore } from '../../functions/api/_kv.js';
import { notifyWorkspaceEvent, lockscreenSafePushPayload } from '../../functions/api/_notification_policy.js';

async function pushFixture(preferences = {}, quietHours = null) {
  const env = makeStateEnv();
  const signing = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const signingJwk = await crypto.subtle.exportKey('jwk', signing.privateKey);
  env.VAPID_PRIVATE_KEY = signingJwk.d;
  env.VAPID_PUBLIC_KEY = Buffer.from(await crypto.subtle.exportKey('raw', signing.publicKey)).toString('base64url');
  env.VAPID_SUBJECT = 'mailto:test@example.test';
  const receiver = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  await getStore(env, 'push').setJSON('subscriptions:room', [{
    email: 'recipient@example.test', endpoint: 'https://web.push.apple.com/test-endpoint',
    keys: { p256dh: Buffer.from(await crypto.subtle.exportKey('raw', receiver.publicKey)).toString('base64url'), auth: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url') },
    preferences, quietHours,
  }]);
  await getStore(env, 'sexualsync-presence').setJSON('presence:room', { byEmail: { 'recipient@example.test': new Date().toISOString() } });
  return env;
}
const messagePayload = () => ({ tag: 'chat-message', url: '/chat', onlyEmail: 'recipient@example.test', body: 'Private message must never reach the lock screen' });

test('chat push reaches Apple even while the recipient is active on another device', async (t) => {
  const env = await pushFixture(); const sent = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => { sent.push({ url, options }); return new Response('', { status: 201 }); });
  const results = await notifyWorkspaceEvent(env, 'room', 'sender@example.test', messagePayload());
  assert.equal(sent.length, 1, 'account-wide presence must not suppress a different device');
  assert.equal(results[0].status, 201);
  assert.equal(results[0].ok, true);
  assert.equal(sent[0].options.headers['Content-Encoding'], 'aes128gcm');
  assert.ok(sent[0].options.body instanceof Uint8Array);
});

test('chat push still respects the recipient device notification preference', async (t) => {
  const env = await pushFixture({ 'chat-message': false }); let sent = 0;
  t.mock.method(globalThis, 'fetch', async () => { sent++; return new Response('', { status: 201 }); });
  const results = await notifyWorkspaceEvent(env, 'room', 'sender@example.test', messagePayload());
  assert.equal(sent, 0); assert.deepEqual(results, []);
});

test('chat push still respects recipient quiet hours', async (t) => {
  const hour = new Date().getUTCHours();
  const clock = h => `${String((h + 24) % 24).padStart(2, '0')}:00`;
  const env = await pushFixture({}, { enabled: true, start: clock(hour - 1), end: clock(hour + 1), timeZone: 'UTC' }); let sent = 0;
  t.mock.method(globalThis, 'fetch', async () => { sent++; return new Response('', { status: 201 }); });
  const results = await notifyWorkspaceEvent(env, 'room', 'sender@example.test', messagePayload());
  assert.equal(sent, 0); assert.equal(results[0].reason, 'quiet-hours');
});

test('presence suppression remains for non-message activity events', async (t) => {
  const env = await pushFixture(); let sent = 0;
  t.mock.method(globalThis, 'fetch', async () => { sent++; return new Response('', { status: 201 }); });
  const results = await notifyWorkspaceEvent(env, 'room', 'sender@example.test', { ...messagePayload(), tag: 'mood-match' });
  assert.equal(sent, 0); assert.equal(results[0].reason, 'recipient-active');
});

test('Russian push copy stays generic and preserves notification deep links', () => {
  const output = lockscreenSafePushPayload({ title: 'Private title', body: 'Private message', tag: 'chat-message', url: '/chat', actions: [{ action: 'view', title: 'Secret action', url: '/chat' }] });
  assert.equal(output.title, 'New notification');
  assert.equal(output.body, 'Tap to view.');
  assert.equal(output.actions[0].title, 'Open');
  assert.equal(output.actions[0].url, '/chat');
  assert.equal(output.tag, 'chat-message');
  assert.ok(!JSON.stringify(output).includes('Private'));
});

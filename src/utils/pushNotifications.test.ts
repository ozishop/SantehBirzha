import crypto from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PushEventDeduplicator,
  adjustTimestampForClockOffset,
  areVapidKeysEqual,
  computeServerClockOffsetMs,
  extractPushSubscriptionPayload,
  generateChimeWavDataUrl,
  getClientPushViewerKey,
  isIosNonStandaloneBrowser,
  normalizeBadgeCount,
  urlBase64ToUint8Array,
} from './pushNotifications';
import {
  doVapidKeysMatch,
  extractPushHost,
  formatDbErrorDetail,
  isValidVapidPrivateKey,
  isValidVapidPublicKey,
  normalizePushSubscriptionPayload,
  normalizeVapidSubject,
  parseCompatRow,
  shouldReplaceExistingDeviceSubscription,
  stripInternalMetaFromSubscription,
} from '../../serverWebPush';

test('formatDbErrorDetail surfaces underlying pg cause code and message from Drizzle wrapper', () => {
  const pgErr = Object.assign(new Error('column "push_host" does not exist'), {
    code: '42703',
  });
  const drizzleErr = Object.assign(new Error('Failed query: select "id" from "push_subscriptions"'), {
    cause: pgErr,
  });
  const detail = formatDbErrorDetail(drizzleErr);
  assert.ok(detail.includes('42703'));
  assert.ok(detail.includes('column "push_host" does not exist'));
});

test('parseCompatRow extracts endpoint and _meta from legacy 4-column rows and stripInternalMetaFromSubscription removes _meta before delivery', () => {
  const legacyRawJson = JSON.stringify({
    endpoint: 'https://fcm.googleapis.com/fcm/send/legacy-ep-1',
    expirationTime: null,
    keys: { p256dh: 'pubKey', auth: 'authKey' },
    _meta: {
      userId: 'master-uuid-1',
      email: 'Test@Example.com',
      userAgent: 'Mozilla/5.0 Android',
      pushHost: 'fcm.googleapis.com',
    },
  });

  const parsed = parseCompatRow({
    id: 'row-1',
    viewer_key: 'master:master-uuid-1',
    subscription_json: legacyRawJson,
    created_at: '2026-12-17T00:00:00.000Z',
  });

  assert.ok(parsed);
  assert.equal(parsed.endpoint, 'https://fcm.googleapis.com/fcm/send/legacy-ep-1');
  assert.equal(parsed.userId, 'master-uuid-1');
  assert.equal(parsed.email, 'test@example.com');
  assert.equal(parsed.userAgent, 'Mozilla/5.0 Android');
  assert.equal(parsed.pushHost, 'fcm.googleapis.com');

  const cleanSub = stripInternalMetaFromSubscription(parsed.subscriptionJson);
  assert.equal('_meta' in cleanSub, false);
  assert.equal(cleanSub.endpoint, 'https://fcm.googleapis.com/fcm/send/legacy-ep-1');
  assert.deepEqual(cleanSub.keys, { p256dh: 'pubKey', auth: 'authKey' });
});

test('areVapidKeysEqual compares ArrayBuffer and base64url VAPID public keys byte-by-byte', () => {
  const bytes = new Uint8Array(65);
  bytes[0] = 0x04;
  for (let i = 1; i < 65; i += 1) bytes[i] = i;
  const b64 = Buffer.from(bytes).toString('base64url');

  assert.equal(areVapidKeysEqual(bytes.buffer, b64), true);

  const altered = new Uint8Array(bytes);
  altered[64] = 255;
  assert.equal(areVapidKeysEqual(altered.buffer, b64), false);
  assert.equal(areVapidKeysEqual(null, b64), false);
  assert.equal(areVapidKeysEqual(bytes.buffer, ''), false);
  assert.equal(urlBase64ToUint8Array(b64).length, 65);
});

test('generateChimeWavDataUrl builds a valid PCM WAVE data URL in memory', () => {
  const url = generateChimeWavDataUrl();
  assert.ok(url.startsWith('data:audio/wav;base64,'));
  const raw = Buffer.from(url.slice('data:audio/wav;base64,'.length), 'base64');
  assert.equal(raw.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(raw.subarray(8, 12).toString('ascii'), 'WAVE');
  assert.ok(raw.length > 1000);
});

test('PushEventDeduplicator suppresses duplicate events within TTL and allows after expiry', () => {
  const dedup = new PushEventDeduplicator(5000);
  assert.equal(dedup.shouldProcess('msg-1', 1000), true);
  assert.equal(dedup.shouldProcess('msg-1', 2500), false);
  assert.equal(dedup.shouldProcess('msg-2', 2500), true);
  assert.equal(dedup.shouldProcess('msg-1', 6200), true);
});

test('clock offset helpers normalize skewed device timestamps against server Date header', () => {
  const serverIso = 'Wed, 16 Dec 2026 10:00:00 GMT';
  const serverMs = Date.parse(serverIso);
  const skewedLocalNow = serverMs - 120_000; // phone clock is 2 min behind
  const offset = computeServerClockOffsetMs(serverIso, skewedLocalNow);
  assert.equal(offset, 120_000);
  assert.equal(adjustTimestampForClockOffset(serverMs, offset), skewedLocalNow);
});

test('isIosNonStandaloneBrowser detects Safari/iOS outside standalone PWA mode', () => {
  const iphoneUa =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
  const androidUa =
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';
  assert.equal(isIosNonStandaloneBrowser(iphoneUa, false), true);
  assert.equal(isIosNonStandaloneBrowser(iphoneUa, true), false);
  assert.equal(isIosNonStandaloneBrowser(androidUa, false), false);
});

test('VAPID validation rejects stubs like "1" and validates EC P-256 key lengths', () => {
  assert.equal(isValidVapidPublicKey('1'), false);
  assert.equal(isValidVapidPublicKey(''), false);
  assert.equal(isValidVapidPrivateKey('1'), false);

  const validPub = new Uint8Array(65);
  validPub[0] = 0x04;
  const wrongPrefixPub = new Uint8Array(65);
  wrongPrefixPub[0] = 0x02;
  const validPriv = new Uint8Array(32).fill(7);

  assert.equal(isValidVapidPublicKey(Buffer.from(validPub).toString('base64url')), true);
  assert.equal(isValidVapidPublicKey(Buffer.from(wrongPrefixPub).toString('base64url')), false);
  assert.equal(isValidVapidPrivateKey(Buffer.from(validPriv).toString('base64url')), true);
  assert.equal(normalizeVapidSubject('1'), 'mailto:support@santehbirzha.ru');
  assert.equal(normalizeVapidSubject('https://santehbirzha.ai.studio'), 'https://santehbirzha.ai.studio');
});

test('shouldReplaceExistingDeviceSubscription preserves multi-device subscriptions (phone + PC)', () => {
  const desktopSub = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/desktop-1',
    viewerKey: 'master:m1',
    userId: 'm1',
    email: 'm@example.com',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/124.0',
    pushHost: extractPushHost('https://fcm.googleapis.com/fcm/send/desktop-1'),
  };

  // Same user on iPhone -> MUST NOT overwrite desktop subscription
  assert.equal(
    shouldReplaceExistingDeviceSubscription({
      existing: desktopSub,
      incoming: {
        endpoint: 'https://web.push.apple.com/QBm123',
        viewerKey: 'master:m1',
        userId: 'm1',
        email: 'm@example.com',
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4)',
        pushHost: extractPushHost('https://web.push.apple.com/QBm123'),
      },
    }),
    false
  );

  // Same user, same browser UA & pushHost -> SHOULD replace stale subscription
  assert.equal(
    shouldReplaceExistingDeviceSubscription({
      existing: desktopSub,
      incoming: {
        endpoint: 'https://fcm.googleapis.com/fcm/send/desktop-2',
        viewerKey: 'master:m1',
        userId: 'm1',
        email: 'm@example.com',
        userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/124.0',
        pushHost: extractPushHost('https://fcm.googleapis.com/fcm/send/desktop-2'),
      },
    }),
    true
  );

  // Explicit oldEndpoint match -> SHOULD replace
  assert.equal(
    shouldReplaceExistingDeviceSubscription({
      existing: desktopSub,
      incoming: {
        endpoint: 'https://fcm.googleapis.com/fcm/send/desktop-2',
        oldEndpoint: desktopSub.endpoint,
        viewerKey: 'master:m1',
        userAgent: 'changed-ua',
        pushHost: 'fcm.googleapis.com',
      },
    }),
    true
  );
});

test('doVapidKeysMatch validates EC prime256v1 keypair correspondence', () => {
  const pair1 = crypto.createECDH('prime256v1');
  pair1.generateKeys();
  const pub1 = pair1.getPublicKey().toString('base64url');
  const priv1 = pair1.getPrivateKey().toString('base64url');

  const pair2 = crypto.createECDH('prime256v1');
  pair2.generateKeys();
  const pub2 = pair2.getPublicKey().toString('base64url');

  assert.equal(doVapidKeysMatch(pub1, priv1), true);
  assert.equal(doVapidKeysMatch(pub2, priv1), false);
  assert.equal(doVapidKeysMatch('1', priv1), false);
  assert.equal(doVapidKeysMatch(pub1, ''), false);
});

test('normalizeBadgeCount clamps negative, NaN, float, and oversized badge counts', () => {
  assert.equal(normalizeBadgeCount(-5), 0);
  assert.equal(normalizeBadgeCount(0), 0);
  assert.equal(normalizeBadgeCount(Number.NaN), 0);
  assert.equal(normalizeBadgeCount(3.8), 3);
  assert.equal(normalizeBadgeCount(42), 42);
  assert.equal(normalizeBadgeCount(999999), 9999);
});

test('getClientPushViewerKey normalizes phone digits and extractPushSubscriptionPayload falls back to toJSON keys', () => {
  assert.equal(getClientPushViewerKey('+7 (910) 451-22-18'), 'client-phone:79104512218');
  assert.equal(getClientPushViewerKey('8 910 451-22-18'), 'client-phone:79104512218');

  const fakeSubWithToJsonFallback = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/abc123',
    expirationTime: null,
    getKey: () => null,
    toJSON: () => ({
      endpoint: 'https://fcm.googleapis.com/fcm/send/abc123',
      keys: {
        p256dh: 'p256dh-from-json',
        auth: 'auth-from-json',
      },
    }),
  };

  const extracted = extractPushSubscriptionPayload(fakeSubWithToJsonFallback);
  assert.equal(extracted.endpoint, 'https://fcm.googleapis.com/fcm/send/abc123');
  assert.equal(extracted.keys.p256dh, 'p256dh-from-json');
  assert.equal(extracted.keys.auth, 'auth-from-json');

  const normalized = normalizePushSubscriptionPayload({
    endpoint: 'https://fcm.googleapis.com/fcm/send/xyz',
    keys: { p256dh: 'k1', auth: 'k2' },
  });
  assert.deepEqual(normalized, {
    ok: true,
    subscription: {
      endpoint: 'https://fcm.googleapis.com/fcm/send/xyz',
      expirationTime: null,
      keys: {
        p256dh: 'k1',
        auth: 'k2',
      },
    },
  });
});

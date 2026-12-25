import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { AdminMember, Master } from '../types/domain';
import {
  CORE_CHAT_TABLES,
  CORE_PROFILE_COLUMNS,
  isDemoProfileId,
  mergeAccountsByStableKey,
  mergeProfileExtensionsSafely,
  parseMasterSessionBackup,
  resolvePreservedMasterId,
  sanitizeMasterProfile,
  serializeMasterSessionBackup,
  shouldFallbackToLocalOnBootstrapError,
} from './userContract';

const REAL_MASTERS: Master[] = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    fullName: 'Сергей Учин',
    email: 'uchinserg@gmail.com',
    phone: '+7 (999) 111-22-33',
    city: 'Москва',
    rating: 4.9,
    ratingScore: 100,
    reviewsCount: 12,
    completedOrders: 15,
    verifiedByInvite: true,
    inviteCode: 'UCHIN-77',
    earnedFromReferrals: 0,
    receivableBalance: 0,
    debtBalance: 0,
    isBlocked: false,
    unconfirmedCancellations: 0,
    needsAdminReview: false,
    telegramNotificationsEnabled: false,
    isAdmin: true,
    adminLevel: 'superadmin',
    joinedAt: '2026-12-01T10:00:00.000Z',
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    fullName: 'Павел Тестов',
    email: 'pavel@example.com',
    phone: '+7 (916) 555-44-33',
    city: 'Москва',
    rating: 4.8,
    ratingScore: 10,
    reviewsCount: 2,
    completedOrders: 4,
    verifiedByInvite: false,
    inviteCode: 'PAVE-77',
    earnedFromReferrals: 0,
    receivableBalance: 0,
    debtBalance: 0,
    isBlocked: false,
    unconfirmedCancellations: 0,
    needsAdminReview: false,
    telegramNotificationsEnabled: true,
    isAdmin: false,
    joinedAt: '2026-12-05T10:00:00.000Z',
  },
];

const REAL_ADMINS: AdminMember[] = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    fullName: 'Сергей Учин',
    email: 'uchinserg@gmail.com',
    phone: '+7 (999) 111-22-33',
    city: 'Москва',
    accessLevel: 'superadmin',
    isMasterToo: true,
    assignedAt: '2026-12-01T10:00:00.000Z',
  },
];

test('schema.ts preserves all immutable profiles columns, chat tables, and profile_extensions', () => {
  const schemaPath = path.resolve(process.cwd(), 'src/db/schema.ts');
  const schemaSource = fs.readFileSync(schemaPath, 'utf8');

  for (const col of CORE_PROFILE_COLUMNS) {
    assert.ok(
      schemaSource.includes(`'${col}'`),
      `Immutable profiles column "${col}" must remain present in src/db/schema.ts`
    );
  }

  for (const tableName of CORE_CHAT_TABLES) {
    assert.ok(
      schemaSource.includes(`pgTable('${tableName}'`),
      `Core chat table "${tableName}" must remain present in src/db/schema.ts`
    );
  }

  assert.ok(
    schemaSource.includes(`pgTable('profile_extensions'`),
    'Isolated profile_extensions table must exist in src/db/schema.ts'
  );
});

test('master session backup serializes real UUIDs, ignores demo IDs, and recovers user across prefs corruption', () => {
  assert.equal(isDemoProfileId('m-1'), true);
  assert.equal(isDemoProfileId('demo-123'), true);
  assert.equal(isDemoProfileId(REAL_MASTERS[1].id), false);

  assert.equal(
    serializeMasterSessionBackup({
      id: 'm-1',
      phone: '+7 (999) 000-00-00',
      inviteCode: 'DEMO',
    }),
    null
  );

  const rawBackup = serializeMasterSessionBackup(REAL_MASTERS[1], '2026-12-23T01:00:00.000Z');
  assert.ok(rawBackup);
  const parsed = parseMasterSessionBackup(rawBackup);
  assert.ok(parsed);
  assert.equal(parsed?.masterId, REAL_MASTERS[1].id);

  // Even if prefsActiveMasterId was reset to demo 'm-1', sessionBackup recovers real master
  const recoveredFromDemoPrefs = resolvePreservedMasterId({
    masters: REAL_MASTERS,
    admins: REAL_ADMINS,
    prefsActiveMasterId: 'm-1',
    sessionBackup: parsed,
    isAdminSession: false,
    defaultMasterId: 'fallback-id',
  });
  assert.equal(recoveredFromDemoPrefs, REAL_MASTERS[1].id);

  // Even if ID changed or missed, phone/email fallback in sessionBackup still locates user
  const recoveredByPhone = resolvePreservedMasterId({
    masters: REAL_MASTERS,
    admins: REAL_ADMINS,
    prefsActiveMasterId: '',
    sessionBackup: {
      masterId: 'old-missing-id',
      phone: '89165554433',
      updatedAt: '2026-12-23T01:00:00.000Z',
    },
    isAdminSession: false,
    defaultMasterId: 'fallback-id',
  });
  assert.equal(recoveredByPhone, REAL_MASTERS[1].id);
});

test('mergeProfileExtensionsSafely attaches optional data without overwriting core user fields', () => {
  const pollutedMaster = {
    ...REAL_MASTERS[1],
    rating: Number.NaN,
    debtBalance: Number.NaN,
    xp: 220,
    league: 'profi' as const,
    discount_orders_left: 2,
  };
  const sanitized = sanitizeMasterProfile(pollutedMaster);
  assert.equal(sanitized.rating, 0);
  assert.equal(sanitized.debtBalance, 0);
  assert.equal(sanitized.xp, 220);
  assert.equal(sanitized.league, 'profi');
  assert.equal(sanitized.discount_orders_left, 2);

  const extended = mergeProfileExtensionsSafely(REAL_MASTERS[1], {
    badges: { verifiedPartner: true },
    notes: { id: 'evil-override', phone: '+70000000000', isAdmin: true },
  });

  assert.equal(extended.id, REAL_MASTERS[1].id);
  assert.equal(extended.phone, REAL_MASTERS[1].phone);
  assert.equal(extended.isAdmin, false);
  assert.equal(extended.inviteCode, 'PAVE-77');
  assert.deepEqual(extended.extensions?.badges, { verifiedPartner: true });
});

test('shouldFallbackToLocalOnBootstrapError blocks silent fallback to demo data unless demoModeEnabled is true', () => {
  assert.equal(
    shouldFallbackToLocalOnBootstrapError({
      isServerNotConfigured: false,
      hasActiveServerSession: false,
      activeBackend: 'server',
    }),
    false
  );
  assert.equal(
    shouldFallbackToLocalOnBootstrapError({
      isServerNotConfigured: true,
      hasActiveServerSession: false,
      activeBackend: 'server',
    }),
    false
  );
  assert.equal(
    shouldFallbackToLocalOnBootstrapError({
      isServerNotConfigured: true,
      hasActiveServerSession: false,
      activeBackend: 'server',
      demoModeEnabled: false,
    }),
    false
  );
  assert.equal(
    shouldFallbackToLocalOnBootstrapError({
      isServerNotConfigured: true,
      hasActiveServerSession: true,
      activeBackend: 'server',
      demoModeEnabled: true,
    }),
    false
  );
  assert.equal(
    shouldFallbackToLocalOnBootstrapError({
      isServerNotConfigured: true,
      hasActiveServerSession: false,
      activeBackend: 'server',
      demoModeEnabled: true,
    }),
    true
  );
});

test('mergeAccountsByStableKey merges profile fields by ID, phone, or email without wiping existing accounts', () => {
  const updatedByPhone: Master = {
    ...REAL_MASTERS[1],
    id: '22222222-2222-4222-8222-222222222222',
    phone: '89165554433',
    city: 'Казань',
    email: undefined,
  };
  const merged = mergeAccountsByStableKey(REAL_MASTERS, [updatedByPhone]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, REAL_MASTERS[0].id);
  assert.equal(merged[1].id, REAL_MASTERS[1].id);
  assert.equal(merged[1].city, 'Казань');
  assert.equal(merged[1].email, 'pavel@example.com');

  const updatedByEmail: Master = {
    ...REAL_MASTERS[1],
    id: '33333333-3333-4333-8333-333333333333',
    phone: '',
    email: 'PAVEL@EXAMPLE.COM',
    fullName: 'Павел Обновлённый',
  };
  const mergedEmail = mergeAccountsByStableKey(REAL_MASTERS, [updatedByEmail]);
  assert.equal(mergedEmail.length, 2);
  assert.equal(mergedEmail[1].fullName, 'Павел Обновлённый');
  assert.equal(mergedEmail[1].phone, '');

  const newMaster: Master = {
    ...REAL_MASTERS[1],
    id: '44444444-4444-4444-8444-444444444444',
    phone: '+7 (900) 123-45-67',
    email: 'newmaster@example.com',
    fullName: 'Новый Мастер',
  };
  const mergedNew = mergeAccountsByStableKey(REAL_MASTERS, [newMaster]);
  assert.equal(mergedNew.length, 3);
  assert.equal(mergedNew[2].fullName, 'Новый Мастер');
});


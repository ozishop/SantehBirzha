import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { eq, inArray, or } from 'drizzle-orm';
import { db, isCloudSqlConfigured, pool } from './src/db/index.ts';
import { profiles, pushSubscriptions, pushVapidConfig } from './src/db/schema.ts';
import { normalizePhoneDigits } from './src/utils/exchangeLogic.ts';

const require = createRequire(import.meta.url);
const webpush = require('web-push') as {
  generateVAPIDKeys: () => { publicKey: string; privateKey: string };
  setVapidDetails: (subject: string, publicKey: string, privateKey: string) => void;
  sendNotification: (
    subscription: Record<string, unknown>,
    payload?: string | Buffer | null,
    options?: { TTL?: number; urgency?: 'very-low' | 'low' | 'normal' | 'high'; topic?: string }
  ) => Promise<unknown>;
};

const DEFAULT_VAPID_SUBJECT = 'mailto:support@santehbirzha.ru';
const VAPID_CONFIG_ROW_ID = 'default';
const LOCAL_VAPID_FALLBACK_PATH = path.join(os.tmpdir(), 'santehbirzha-vapid-keys.json');

const STUB_VALUES = new Set(['1', '0', 'null', 'undefined', 'true', 'false', 'MY_VAPID_PUBLIC_KEY', 'MY_VAPID_PRIVATE_KEY']);

export function isValidVapidPublicKey(raw?: string | null): boolean {
  const value = String(raw || '').trim();
  if (!value || STUB_VALUES.has(value)) return false;
  try {
    const decoded = Buffer.from(value, 'base64url');
    return decoded.length === 65 && decoded[0] === 0x04;
  } catch {
    return false;
  }
}

export function isValidVapidPrivateKey(raw?: string | null): boolean {
  const value = String(raw || '').trim();
  if (!value || STUB_VALUES.has(value)) return false;
  try {
    const decoded = Buffer.from(value, 'base64url');
    return decoded.length === 32;
  } catch {
    return false;
  }
}

export function normalizeVapidSubject(raw?: string | null): string {
  const value = String(raw || '').trim();
  if (!value || STUB_VALUES.has(value)) return DEFAULT_VAPID_SUBJECT;
  if (value.startsWith('mailto:') || value.startsWith('https://')) {
    return value;
  }
  return DEFAULT_VAPID_SUBJECT;
}

export function doVapidKeysMatch(publicKeyRaw?: string | null, privateKeyRaw?: string | null): boolean {
  if (!isValidVapidPublicKey(publicKeyRaw) || !isValidVapidPrivateKey(privateKeyRaw)) {
    return false;
  }
  try {
    const pub = Buffer.from(String(publicKeyRaw).trim(), 'base64url');
    const priv = Buffer.from(String(privateKeyRaw).trim(), 'base64url');
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.setPrivateKey(priv);
    return ecdh.getPublicKey().equals(pub);
  } catch {
    return false;
  }
}

export function extractPushHost(endpoint: string): string {
  try {
    return new URL(endpoint).host.toLowerCase();
  } catch {
    return '';
  }
}

export function shouldReplaceExistingDeviceSubscription(params: {
  existing: {
    endpoint: string;
    viewerKey: string;
    userId?: string | null;
    email?: string | null;
    userAgent?: string | null;
    pushHost?: string | null;
  };
  incoming: {
    endpoint: string;
    oldEndpoint?: string | null;
    viewerKey: string;
    userId?: string | null;
    email?: string | null;
    userAgent?: string | null;
    pushHost?: string | null;
  };
}): boolean {
  const { existing, incoming } = params;
  if (existing.endpoint === incoming.endpoint) return true;
  if (incoming.oldEndpoint && existing.endpoint === incoming.oldEndpoint) return true;

  const sameUserId = Boolean(
    incoming.userId && existing.userId && incoming.userId.trim() === existing.userId.trim()
  );
  const sameEmail = Boolean(
    incoming.email &&
      existing.email &&
      incoming.email.trim().toLowerCase() === existing.email.trim().toLowerCase()
  );
  const sameViewerKey = existing.viewerKey === incoming.viewerKey;
  const sameIdentity = sameUserId || sameEmail || sameViewerKey;

  const normIncomingUa = (incoming.userAgent || '').trim();
  const normExistingUa = (existing.userAgent || '').trim();
  const normIncomingHost = (incoming.pushHost || '').trim().toLowerCase();
  const normExistingHost = (existing.pushHost || '').trim().toLowerCase();

  return Boolean(
    sameIdentity &&
      normIncomingUa &&
      normExistingUa &&
      normIncomingUa === normExistingUa &&
      normIncomingHost &&
      normExistingHost &&
      normIncomingHost === normExistingHost
  );
}

interface StoredVapidKeys {
  publicKey: string;
  privateKey: string;
  subject: string;
}

let cachedVapid: StoredVapidKeys | null = null;
let initPromise: Promise<StoredVapidKeys> | null = null;

function readLocalVapidFallback(): StoredVapidKeys | null {
  try {
    if (!fs.existsSync(LOCAL_VAPID_FALLBACK_PATH)) return null;
    const raw = JSON.parse(fs.readFileSync(LOCAL_VAPID_FALLBACK_PATH, 'utf8')) as Partial<StoredVapidKeys>;
    if (doVapidKeysMatch(raw.publicKey, raw.privateKey)) {
      return {
        publicKey: String(raw.publicKey).trim(),
        privateKey: String(raw.privateKey).trim(),
        subject: normalizeVapidSubject(raw.subject),
      };
    }
  } catch {
    // Ignore local file read errors
  }
  return null;
}

function writeLocalVapidFallback(keys: StoredVapidKeys): void {
  try {
    fs.writeFileSync(LOCAL_VAPID_FALLBACK_PATH, JSON.stringify(keys, null, 2), 'utf8');
  } catch {
    // Ignore non-writable tmpdir
  }
}

export function formatDbErrorDetail(err: unknown): string {
  if (!err || typeof err !== 'object') return String(err || '');
  const obj = err as {
    message?: unknown;
    code?: unknown;
    detail?: unknown;
    cause?: { message?: unknown; code?: unknown; detail?: unknown };
  };
  const causeMsg = typeof obj.cause?.message === 'string' ? obj.cause.message.trim() : '';
  const causeCode = typeof obj.cause?.code === 'string' ? obj.cause.code.trim() : '';
  const causeDetail = typeof obj.cause?.detail === 'string' ? obj.cause.detail.trim() : '';
  const topMsg = typeof obj.message === 'string' ? obj.message.trim() : '';
  const topCode = typeof obj.code === 'string' ? obj.code.trim() : '';
  const parts: string[] = [];
  if (causeCode || topCode) parts.push(`[${causeCode || topCode}]`);
  if (causeMsg) parts.push(causeMsg);
  if (causeDetail) parts.push(causeDetail);
  if (topMsg && topMsg !== causeMsg) {
    parts.push(causeMsg ? `(${topMsg.slice(0, 140)})` : topMsg);
  }
  return parts.join(' ').trim() || 'Unknown database error';
}

async function resolveAndPersistVapidKeys(): Promise<StoredVapidKeys> {
  const schemaState = await ensurePushSubscriptionSchemaReady().catch(() => null);
  const canQueryVapidTable = schemaState?.vapidTableExists ?? true;
  const envPublic = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const envPrivate = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const envSubject = normalizeVapidSubject(process.env.VAPID_SUBJECT);

  if (doVapidKeysMatch(envPublic, envPrivate)) {
    const validEnv: StoredVapidKeys = {
      publicKey: envPublic,
      privateKey: envPrivate,
      subject: envSubject,
    };
    if (isCloudSqlConfigured() && canQueryVapidTable) {
      try {
        await db
          .insert(pushVapidConfig)
          .values({
            id: VAPID_CONFIG_ROW_ID,
            publicKey: validEnv.publicKey,
            privateKey: validEnv.privateKey,
            subject: validEnv.subject,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: pushVapidConfig.id,
            set: {
              publicKey: validEnv.publicKey,
              privateKey: validEnv.privateKey,
              subject: validEnv.subject,
              updatedAt: new Date(),
            },
          });
      } catch (err) {
        console.warn('[VAPID] Could not mirror env VAPID keys to Cloud SQL:', err);
      }
    }
    writeLocalVapidFallback(validEnv);
    return validEnv;
  } else if (envPublic || envPrivate) {
    console.warn('[VAPID] Ignoring invalid or mismatched VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY env values.');
  }

  // Try restoring persisted VAPID keys from PostgreSQL
  if (isCloudSqlConfigured() && canQueryVapidTable) {
    try {
      const [existing] = await db
        .select()
        .from(pushVapidConfig)
        .where(eq(pushVapidConfig.id, VAPID_CONFIG_ROW_ID))
        .limit(1);

      if (
        existing &&
        doVapidKeysMatch(existing.publicKey, existing.privateKey)
      ) {
        const restored: StoredVapidKeys = {
          publicKey: existing.publicKey.trim(),
          privateKey: existing.privateKey.trim(),
          subject: normalizeVapidSubject(existing.subject),
        };
        writeLocalVapidFallback(restored);
        console.info('[VAPID] Restored persistent VAPID keypair from Cloud SQL.');
        return restored;
      }
    } catch (err) {
      console.warn('[VAPID] Failed reading VAPID keys from Cloud SQL:', err);
    }
  }

  // Try local file fallback
  const localKeys = readLocalVapidFallback();
  if (localKeys) {
    if (isCloudSqlConfigured() && canQueryVapidTable) {
      try {
        await db
          .insert(pushVapidConfig)
          .values({
            id: VAPID_CONFIG_ROW_ID,
            publicKey: localKeys.publicKey,
            privateKey: localKeys.privateKey,
            subject: localKeys.subject,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: pushVapidConfig.id,
            set: {
              publicKey: localKeys.publicKey,
              privateKey: localKeys.privateKey,
              subject: localKeys.subject,
              updatedAt: new Date(),
            },
          });
      } catch {
        // Ignore
      }
    }
    console.info('[VAPID] Restored persistent VAPID keypair from local cache.');
    return localKeys;
  }

  // Generate fresh valid keypair once and persist permanently
  const generated = webpush.generateVAPIDKeys();
  const created: StoredVapidKeys = {
    publicKey: generated.publicKey,
    privateKey: generated.privateKey,
    subject: envSubject,
  };

  if (isCloudSqlConfigured() && canQueryVapidTable) {
    try {
      await db
        .insert(pushVapidConfig)
        .values({
          id: VAPID_CONFIG_ROW_ID,
          publicKey: created.publicKey,
          privateKey: created.privateKey,
          subject: created.subject,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: pushVapidConfig.id,
          set: {
            publicKey: created.publicKey,
            privateKey: created.privateKey,
            subject: created.subject,
            updatedAt: new Date(),
          },
        });
      console.info('[VAPID] Generated and persisted new VAPID keypair to Cloud SQL.');
    } catch (err) {
      console.error('[VAPID] Failed persisting new VAPID keypair to Cloud SQL:', err);
    }
  }
  writeLocalVapidFallback(created);
  return created;
}

export async function ensureVapidConfigured(): Promise<StoredVapidKeys> {
  if (cachedVapid) return cachedVapid;
  if (!initPromise) {
    initPromise = resolveAndPersistVapidKeys()
      .then((keys) => {
        cachedVapid = keys;
        try {
          webpush.setVapidDetails(keys.subject, keys.publicKey, keys.privateKey);
        } catch (err) {
          console.error('[VAPID] Failed to set vapid details:', err);
        }
        return keys;
      })
      .finally(() => {
        initPromise = null;
      });
  }
  return initPromise;
}

export async function getVapidPublicKey(): Promise<string> {
  const keys = await ensureVapidConfigured();
  return keys.publicKey;
}

export interface SavePushSubscriptionInput {
  viewerKey: string;
  userId?: string | null;
  email?: string | null;
  userAgent?: string | null;
  oldEndpoint?: string | null;
  subscription: {
    endpoint?: string;
    expirationTime?: number | null;
    keys?: {
      p256dh?: string;
      auth?: string;
    };
    p256dh?: string;
    auth?: string;
  };
}

export interface NormalizedPushSubscription {
  endpoint: string;
  expirationTime: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export function normalizePushSubscriptionPayload(
  raw: SavePushSubscriptionInput['subscription'] | null | undefined
):
  | { ok: true; subscription: NormalizedPushSubscription }
  | { ok: false; error: string } {
  const endpoint = String(raw?.endpoint || '').trim();
  if (!endpoint || !endpoint.startsWith('http')) {
    return { ok: false, error: 'Некорректные параметры push-подписки (endpoint)' };
  }
  const p256dh = String(raw?.keys?.p256dh || raw?.p256dh || '').trim();
  const auth = String(raw?.keys?.auth || raw?.auth || '').trim();
  if (!p256dh || !auth) {
    return { ok: false, error: 'Подписка не содержит криптоключей p256dh/auth' };
  }
  const expRaw = raw?.expirationTime;
  const expirationTime =
    typeof expRaw === 'number' && Number.isFinite(expRaw) ? expRaw : null;
  return {
    ok: true,
    subscription: {
      endpoint,
      expirationTime,
      keys: { p256dh, auth },
    },
  };
}

const MODERN_PUSH_COLUMNS = [
  'id',
  'viewer_key',
  'user_id',
  'email',
  'endpoint',
  'user_agent',
  'push_host',
  'subscription_json',
  'created_at',
  'updated_at',
] as const;

export interface PushSchemaState {
  checked: boolean;
  tableExists: boolean;
  vapidTableExists: boolean;
  cols: Set<string>;
  userIdIsUuid: boolean;
  hasEndpointUnique: boolean;
  hasLegacyViewerUnique: boolean;
  modern: boolean;
}

let cachedPushSchemaState: PushSchemaState | null = null;
let pushSchemaPromise: Promise<PushSchemaState> | null = null;
const pushSaveQueues = new Map<string, Promise<unknown>>();

async function inspectPushSchemaReadOnly(): Promise<PushSchemaState> {
  const [colsRes, idxRes, conRes, vapidRes] = await Promise.all([
    pool.query<{ column_name: string; data_type: string }>(`
      SELECT column_name, data_type
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'push_subscriptions'
    `),
    pool.query<{ indexname: string; indexdef: string }>(`
      SELECT indexname, indexdef
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND tablename = 'push_subscriptions'
    `),
    pool.query<{ conname: string; def: string }>(`
      SELECT c.conname, pg_get_constraintdef(c.oid) AS def
      FROM pg_constraint c
      JOIN pg_class t ON c.conrelid = t.oid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public'
        AND t.relname = 'push_subscriptions'
        AND c.contype = 'u'
    `),
    pool.query<{ reg: string | null }>(`SELECT to_regclass('public.push_vapid_config')::text AS reg`),
  ]);

  const cols = new Set(colsRes.rows.map((r) => r.column_name));
  const tableExists = cols.size > 0;
  const userIdType = colsRes.rows.find((r) => r.column_name === 'user_id')?.data_type;
  const allModernCols =
    tableExists &&
    MODERN_PUSH_COLUMNS.every((c) => cols.has(c)) &&
    userIdType === 'text';

  const hasEndpointUnique =
    idxRes.rows.some(
      (r) => /UNIQUE/i.test(r.indexdef) && /\(endpoint\)/i.test(r.indexdef)
    ) ||
    conRes.rows.some((r) => /UNIQUE\s*\(endpoint\)/i.test(r.def));

  const hasLegacyViewerUnique =
    idxRes.rows.some(
      (r) =>
        /UNIQUE/i.test(r.indexdef) &&
        /\((viewer_key|user_id|email)\)/i.test(r.indexdef)
    ) ||
    conRes.rows.some((r) =>
      /\((viewer_key|user_id|email)\)/i.test(r.def)
    );

  return {
    checked: true,
    tableExists,
    vapidTableExists: Boolean(vapidRes.rows[0]?.reg),
    cols,
    userIdIsUuid: userIdType === 'uuid',
    hasEndpointUnique,
    hasLegacyViewerUnique,
    modern: allModernCols && hasEndpointUnique && !hasLegacyViewerUnique,
  };
}

export async function ensurePushSubscriptionSchemaReady(): Promise<PushSchemaState> {
  if (cachedPushSchemaState?.checked) return cachedPushSchemaState;
  if (!isCloudSqlConfigured()) {
    return {
      checked: true,
      tableExists: false,
      vapidTableExists: false,
      cols: new Set(),
      userIdIsUuid: false,
      hasEndpointUnique: false,
      hasLegacyViewerUnique: false,
      modern: false,
    };
  }
  if (!pushSchemaPromise) {
    pushSchemaPromise = (async () => {
      try {
        let state = await inspectPushSchemaReadOnly();
        if (state.modern && state.vapidTableExists) {
          cachedPushSchemaState = state;
          return state;
        }

        // Only attempt DDL if schema actually needs migration; ignore permission-denied gracefully
        // so non-owner app DB roles still work seamlessly in compatibility mode.
        try {
          if (!state.vapidTableExists) {
            await pool.query(`
              CREATE TABLE IF NOT EXISTS push_vapid_config (
                id TEXT PRIMARY KEY,
                public_key TEXT NOT NULL,
                private_key TEXT NOT NULL,
                subject TEXT NOT NULL,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
              )
            `);
          }

          if (!state.tableExists) {
            await pool.query(`
              CREATE TABLE IF NOT EXISTS push_subscriptions (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                viewer_key TEXT NOT NULL,
                user_id TEXT,
                email TEXT,
                endpoint TEXT,
                user_agent TEXT,
                push_host TEXT,
                subscription_json TEXT NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
              )
            `);
          } else {
            await pool.query(`
              ALTER TABLE push_subscriptions
                ADD COLUMN IF NOT EXISTS viewer_key TEXT,
                ADD COLUMN IF NOT EXISTS user_id TEXT,
                ADD COLUMN IF NOT EXISTS email TEXT,
                ADD COLUMN IF NOT EXISTS endpoint TEXT,
                ADD COLUMN IF NOT EXISTS user_agent TEXT,
                ADD COLUMN IF NOT EXISTS push_host TEXT,
                ADD COLUMN IF NOT EXISTS subscription_json TEXT,
                ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            `);

            const userIdCol = await pool.query<{ data_type: string }>(`
              SELECT data_type
              FROM information_schema.columns
              WHERE table_schema = 'public'
                AND table_name = 'push_subscriptions'
                AND column_name = 'user_id'
              LIMIT 1
            `);
            if (userIdCol.rows[0] && userIdCol.rows[0].data_type !== 'text') {
              await pool.query(
                `ALTER TABLE push_subscriptions ALTER COLUMN user_id TYPE TEXT USING user_id::text`
              );
            }
          }

          // Backfill endpoint for legacy rows and drop broken/duplicate rows before creating unique index
          await pool.query(`
            UPDATE push_subscriptions
            SET endpoint = NULLIF(TRIM((subscription_json::jsonb)->>'endpoint'), '')
            WHERE (endpoint IS NULL OR TRIM(endpoint) = '')
              AND subscription_json IS NOT NULL
              AND subscription_json LIKE '{%'
          `);
          await pool.query(`
            DELETE FROM push_subscriptions
            WHERE endpoint IS NULL OR TRIM(endpoint) = ''
          `);
          await pool.query(`
            DELETE FROM push_subscriptions a
            USING push_subscriptions b
            WHERE a.endpoint = b.endpoint
              AND (
                COALESCE(a.updated_at, a.created_at) < COALESCE(b.updated_at, b.created_at)
                OR (COALESCE(a.updated_at, a.created_at) = COALESCE(b.updated_at, b.created_at) AND a.ctid < b.ctid)
              )
          `);

          const legacyConstraints = await pool.query<{ conname: string }>(`
            SELECT c.conname
            FROM pg_constraint c
            JOIN pg_class t ON c.conrelid = t.oid
            JOIN pg_namespace n ON n.oid = t.relnamespace
            WHERE n.nspname = 'public'
              AND t.relname = 'push_subscriptions'
              AND c.contype = 'u'
              AND pg_get_constraintdef(c.oid) ~* '\\((viewer_key|user_id|email)\\)'
          `);
          for (const row of legacyConstraints.rows) {
            const safeName = row.conname.replace(/[^a-zA-Z0-9_]/g, '');
            if (safeName) {
              await pool.query(`ALTER TABLE push_subscriptions DROP CONSTRAINT IF EXISTS "${safeName}"`);
            }
          }
          const legacyIndexes = await pool.query<{ indexname: string }>(`
            SELECT indexname
            FROM pg_indexes
            WHERE schemaname = 'public'
              AND tablename = 'push_subscriptions'
              AND indexdef ILIKE '%UNIQUE%'
              AND indexdef ~* '\\((viewer_key|user_id|email)\\)'
          `);
          for (const row of legacyIndexes.rows) {
            const safeIdx = row.indexname.replace(/[^a-zA-Z0-9_]/g, '');
            if (safeIdx) {
              await pool.query(`DROP INDEX IF EXISTS "${safeIdx}"`);
            }
          }
          await pool.query(
            `CREATE UNIQUE INDEX IF NOT EXISTS push_subscriptions_endpoint_unique ON push_subscriptions (endpoint)`
          );
        } catch (ddlErr) {
          console.warn(
            '[WebPush] Automatic DDL skipped (continuing with schema-compatible SQL mode):',
            formatDbErrorDetail(ddlErr)
          );
        }

        state = await inspectPushSchemaReadOnly();
        cachedPushSchemaState = state;
        return state;
      } finally {
        pushSchemaPromise = null;
      }
    })();
  }
  return pushSchemaPromise;
}

interface PushRowCompat {
  id: string;
  viewerKey: string;
  userId: string | null;
  email: string | null;
  endpoint: string;
  userAgent: string | null;
  pushHost: string | null;
  subscriptionJson: string;
  createdAt: Date;
  updatedAt: Date;
}

interface ParsedSubMeta {
  endpoint?: string;
  _meta?: {
    userId?: string | null;
    email?: string | null;
    userAgent?: string | null;
    pushHost?: string | null;
  };
}

export function parseCompatRow(raw: Record<string, unknown>): PushRowCompat | null {
  const id = String(raw.id || '').trim();
  const viewerKey = String(raw.viewer_key || '').trim();
  const subscriptionJson = String(raw.subscription_json || '').trim();
  if (!id || !viewerKey || !subscriptionJson) return null;

  let parsed: ParsedSubMeta | null = null;
  try {
    parsed = JSON.parse(subscriptionJson) as ParsedSubMeta;
  } catch {
    parsed = null;
  }

  const endpoint = String(raw.endpoint || parsed?.endpoint || '').trim();
  if (!endpoint) return null;

  const userIdRaw = raw.user_id ?? parsed?._meta?.userId ?? null;
  const emailRaw = raw.email ?? parsed?._meta?.email ?? null;
  const userAgentRaw = raw.user_agent ?? parsed?._meta?.userAgent ?? null;
  const pushHostRaw = raw.push_host ?? parsed?._meta?.pushHost ?? extractPushHost(endpoint);

  return {
    id,
    viewerKey,
    userId: userIdRaw ? String(userIdRaw).trim() : null,
    email: emailRaw ? String(emailRaw).trim().toLowerCase() : null,
    endpoint,
    userAgent: userAgentRaw ? String(userAgentRaw).trim() : null,
    pushHost: pushHostRaw ? String(pushHostRaw).trim() : null,
    subscriptionJson,
    createdAt: raw.created_at ? new Date(String(raw.created_at)) : new Date(),
    updatedAt: raw.updated_at
      ? new Date(String(raw.updated_at))
      : raw.created_at
      ? new Date(String(raw.created_at))
      : new Date(),
  };
}

async function loadAllCompatPushRows(schema: PushSchemaState): Promise<PushRowCompat[]> {
  if (!schema.tableExists) return [];
  const selectCols = [
    'id',
    'viewer_key',
    'subscription_json',
    ...(schema.cols.has('created_at') ? ['created_at'] : []),
    ...(schema.cols.has('user_id') ? ['user_id'] : []),
    ...(schema.cols.has('email') ? ['email'] : []),
    ...(schema.cols.has('endpoint') ? ['endpoint'] : []),
    ...(schema.cols.has('user_agent') ? ['user_agent'] : []),
    ...(schema.cols.has('push_host') ? ['push_host'] : []),
    ...(schema.cols.has('updated_at') ? ['updated_at'] : []),
  ];
  const result = await pool.query<Record<string, unknown>>(
    `SELECT ${selectCols.join(', ')} FROM push_subscriptions`
  );
  const rows: PushRowCompat[] = [];
  for (const r of result.rows) {
    const parsed = parseCompatRow(r);
    if (parsed) rows.push(parsed);
  }
  return rows;
}

export function stripInternalMetaFromSubscription(rawJson: string): Record<string, unknown> {
  const parsed = JSON.parse(rawJson) as Record<string, unknown>;
  if ('_meta' in parsed) {
    const { _meta: _ignored, ...clean } = parsed;
    return clean;
  }
  return parsed;
}

function enqueueSerializedPushSave<T>(queueKey: string, task: () => Promise<T>): Promise<T> {
  const prev = pushSaveQueues.get(queueKey) ?? Promise.resolve();
  const next = prev.then(task, task);
  const cleanup = next.then(
    () => {
      if (pushSaveQueues.get(queueKey) === cleanup) {
        pushSaveQueues.delete(queueKey);
      }
    },
    () => {
      if (pushSaveQueues.get(queueKey) === cleanup) {
        pushSaveQueues.delete(queueKey);
      }
    }
  );
  pushSaveQueues.set(queueKey, cleanup);
  return next;
}

export async function savePushSubscription(input: SavePushSubscriptionInput): Promise<{
  ok: boolean;
  endpoint?: string;
  error?: string;
}> {
  const viewerKey = String(input.viewerKey || '').trim();
  if (!viewerKey) {
    return { ok: false, error: 'Не указан идентификатор пользователя для push-подписки' };
  }
  const normalized = normalizePushSubscriptionPayload(input.subscription);
  if (!normalized.ok) {
    return { ok: false, error: normalized.error };
  }
  if (!isCloudSqlConfigured()) {
    return { ok: false, error: 'База данных не настроена' };
  }

  const endpoint = normalized.subscription.endpoint;
  const schema = await ensurePushSubscriptionSchemaReady();
  if (!schema.tableExists) {
    return {
      ok: false,
      error: 'Таблица push_subscriptions отсутствует в БД. Выполните обновление схемы БД.',
    };
  }

  const serializeKey = schema.hasLegacyViewerUnique ? `viewer:${viewerKey}` : endpoint;
  return enqueueSerializedPushSave(serializeKey, async () => {
    let cleanUserId = input.userId ? String(input.userId).trim() : null;
    const cleanEmail = input.email ? String(input.email).trim().toLowerCase() : null;
    if (viewerKey.startsWith('master:') && (!cleanUserId || cleanUserId === 'admin')) {
      cleanUserId = viewerKey.slice('master:'.length) || cleanUserId;
    }
    if ((!cleanUserId || cleanUserId === 'admin') && cleanEmail) {
      try {
        const matchedProfiles = await db
          .select({ id: profiles.id, email: profiles.email })
          .from(profiles);
        const matched = matchedProfiles.find(
          (p) => p.email && p.email.trim().toLowerCase() === cleanEmail
        );
        if (matched?.id) {
          cleanUserId = matched.id;
        }
      } catch {
        // Ignore profile lookup fallback errors
      }
    }

    const cleanUserAgent = input.userAgent ? String(input.userAgent).trim().slice(0, 500) : null;
    const cleanOldEndpoint = input.oldEndpoint ? String(input.oldEndpoint).trim() : null;
    const pushHost = extractPushHost(endpoint);
    const subJsonModern = JSON.stringify(normalized.subscription);
    const now = new Date();

    if (schema.modern) {
      await db.transaction(async (tx) => {
        const filters = [
          eq(pushSubscriptions.viewerKey, viewerKey),
          eq(pushSubscriptions.endpoint, endpoint),
        ];
        if (cleanUserId) filters.push(eq(pushSubscriptions.userId, cleanUserId));
        if (cleanEmail) filters.push(eq(pushSubscriptions.email, cleanEmail));
        if (cleanOldEndpoint) filters.push(eq(pushSubscriptions.endpoint, cleanOldEndpoint));

        const existingRows = await tx
          .select()
          .from(pushSubscriptions)
          .where(or(...filters));

        const idsToRemove: string[] = [];
        for (const row of existingRows) {
          if (
            row.endpoint !== endpoint &&
            shouldReplaceExistingDeviceSubscription({
              existing: {
                endpoint: row.endpoint,
                viewerKey: row.viewerKey,
                userId: row.userId,
                email: row.email,
                userAgent: row.userAgent,
                pushHost: row.pushHost,
              },
              incoming: {
                endpoint,
                oldEndpoint: cleanOldEndpoint,
                viewerKey,
                userId: cleanUserId,
                email: cleanEmail,
                userAgent: cleanUserAgent,
                pushHost,
              },
            })
          ) {
            idsToRemove.push(row.id);
          }
        }

        if (idsToRemove.length > 0) {
          await tx.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, idsToRemove));
        }

        await tx
          .insert(pushSubscriptions)
          .values({
            viewerKey,
            userId: cleanUserId,
            email: cleanEmail,
            endpoint,
            userAgent: cleanUserAgent,
            pushHost: pushHost || null,
            subscriptionJson: subJsonModern,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: pushSubscriptions.endpoint,
            set: {
              viewerKey,
              userId: cleanUserId,
              email: cleanEmail,
              userAgent: cleanUserAgent,
              pushHost: pushHost || null,
              subscriptionJson: subJsonModern,
              updatedAt: now,
            },
          });
      });
    } else {
      // Schema-compatible fallback when remote DB is still on legacy columns
      const allRows = await loadAllCompatPushRows(schema);
      const idsToDelete = new Set<string>();
      for (const row of allRows) {
        if (row.endpoint === endpoint) {
          idsToDelete.add(row.id);
          continue;
        }
        if (schema.hasLegacyViewerUnique && row.viewerKey === viewerKey) {
          idsToDelete.add(row.id);
          continue;
        }
        if (
          shouldReplaceExistingDeviceSubscription({
            existing: {
              endpoint: row.endpoint,
              viewerKey: row.viewerKey,
              userId: row.userId,
              email: row.email,
              userAgent: row.userAgent,
              pushHost: row.pushHost,
            },
            incoming: {
              endpoint,
              oldEndpoint: cleanOldEndpoint,
              viewerKey,
              userId: cleanUserId,
              email: cleanEmail,
              userAgent: cleanUserAgent,
              pushHost,
            },
          })
        ) {
          idsToDelete.add(row.id);
        }
      }

      const subJsonWithMeta = JSON.stringify({
        ...normalized.subscription,
        _meta: {
          userId: cleanUserId,
          email: cleanEmail,
          userAgent: cleanUserAgent,
          pushHost: pushHost || null,
        },
      });

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        if (idsToDelete.size > 0) {
          await client.query(`DELETE FROM push_subscriptions WHERE id::text = ANY($1::text[])`, [
            Array.from(idsToDelete),
          ]);
        }

        const insertCols: string[] = ['viewer_key', 'subscription_json'];
        const insertVals: unknown[] = [viewerKey, subJsonWithMeta];
        if (schema.cols.has('user_id')) {
          const isUuidVal = Boolean(
            cleanUserId &&
              /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
                cleanUserId
              )
          );
          insertCols.push('user_id');
          insertVals.push(schema.userIdIsUuid ? (isUuidVal ? cleanUserId : null) : cleanUserId);
        }
        if (schema.cols.has('email')) {
          insertCols.push('email');
          insertVals.push(cleanEmail);
        }
        if (schema.cols.has('endpoint')) {
          insertCols.push('endpoint');
          insertVals.push(endpoint);
        }
        if (schema.cols.has('user_agent')) {
          insertCols.push('user_agent');
          insertVals.push(cleanUserAgent);
        }
        if (schema.cols.has('push_host')) {
          insertCols.push('push_host');
          insertVals.push(pushHost || null);
        }
        if (schema.cols.has('created_at')) {
          insertCols.push('created_at');
          insertVals.push(now);
        }
        if (schema.cols.has('updated_at')) {
          insertCols.push('updated_at');
          insertVals.push(now);
        }

        const placeholders = insertVals.map((_, idx) => `$${idx + 1}`).join(', ');
        await client.query(
          `INSERT INTO push_subscriptions (${insertCols.join(', ')}) VALUES (${placeholders})`,
          insertVals
        );
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    }

    console.info(
      `[WebPush] Saved subscription viewerKey=${viewerKey} userId=${cleanUserId ?? '-'} host=${pushHost || '-'} modern=${schema.modern}`
    );
    return { ok: true, endpoint };
  });
}

export async function removePushSubscription(params: {
  viewerKey?: string;
  endpoint?: string;
}): Promise<void> {
  if (!isCloudSqlConfigured()) return;
  const schema = await ensurePushSubscriptionSchemaReady();
  if (!schema.tableExists) return;
  const endpoint = String(params.endpoint || '').trim();
  const viewerKey = String(params.viewerKey || '').trim();

  if (schema.modern) {
    if (endpoint) {
      await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint));
      return;
    }
    if (viewerKey) {
      await db.delete(pushSubscriptions).where(eq(pushSubscriptions.viewerKey, viewerKey));
    }
    return;
  }

  const allRows = await loadAllCompatPushRows(schema);
  const ids = allRows
    .filter((r) => (endpoint ? r.endpoint === endpoint : viewerKey ? r.viewerKey === viewerKey : false))
    .map((r) => r.id);
  if (ids.length > 0) {
    await pool.query(`DELETE FROM push_subscriptions WHERE id::text = ANY($1::text[])`, [ids]);
  }
}

export async function verifyPushSubscription(params: {
  viewerKey?: string;
  endpoint?: string;
}): Promise<{ valid: boolean; reason?: string; viewerKey?: string }> {
  if (!isCloudSqlConfigured()) {
    return { valid: false, reason: 'db_unconfigured' };
  }
  const schema = await ensurePushSubscriptionSchemaReady();
  if (!schema.tableExists) {
    return { valid: false, reason: 'table_missing' };
  }
  const endpoint = String(params.endpoint || '').trim();
  const viewerKey = String(params.viewerKey || '').trim();
  if (!endpoint) {
    return { valid: false, reason: 'missing_endpoint' };
  }

  let row: PushRowCompat | null = null;
  if (schema.modern) {
    const [found] = await db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.endpoint, endpoint))
      .limit(1);
    row = found ?? null;
  } else {
    const allRows = await loadAllCompatPushRows(schema);
    row = allRows.find((r) => r.endpoint === endpoint) ?? null;
  }

  if (!row) {
    return { valid: false, reason: 'not_found' };
  }
  if (viewerKey && row.viewerKey !== viewerKey) {
    const isSameDualRoleUser =
      (row.viewerKey === 'admin' && row.userId && viewerKey === `master:${row.userId}`) ||
      (viewerKey === 'admin' && row.userId && row.viewerKey === `master:${row.userId}`);
    const isSameClientUser =
      (viewerKey.startsWith('client-phone:') || viewerKey.startsWith('client:')) &&
      (row.viewerKey.startsWith('client-phone:') || row.viewerKey.startsWith('client:')) &&
      row.userId &&
      (viewerKey === `client:${row.userId}` || row.viewerKey === `client:${row.userId}`);
    if (!isSameDualRoleUser && !isSameClientUser) {
      return { valid: false, reason: 'viewer_mismatch', viewerKey: row.viewerKey };
    }
  }
  return { valid: true, viewerKey: row.viewerKey };
}

export interface WebPushMessagePayload {
  title: string;
  body: string;
  tag?: string;
  threadId?: string;
  orderId?: string;
  url?: string;
  messageId?: string;
  eventId?: string;
  badgeCount?: number;
  incrementBadge?: boolean;
  isTest?: boolean;
}

function extractMasterIdsFromViewerKeys(viewerKeys: string[]): string[] {
  const ids = new Set<string>();
  for (const key of viewerKeys) {
    if (key.startsWith('master:')) {
      const id = key.slice('master:'.length).trim();
      if (id) ids.add(id);
    }
  }
  return Array.from(ids);
}

async function deliverToSubscriptionRows(
  rows: PushRowCompat[],
  payload: WebPushMessagePayload
): Promise<{ sent: number; removed: number; failed: number }> {
  if (rows.length === 0) return { sent: 0, removed: 0, failed: 0 };
  await ensureVapidConfigured();

  const uniqueByEndpoint = new Map<string, PushRowCompat>();
  for (const r of rows) {
    if (!uniqueByEndpoint.has(r.endpoint)) {
      uniqueByEndpoint.set(r.endpoint, r);
    }
  }

  const eventId = payload.eventId || payload.messageId || crypto.randomUUID();
  const resolvedUrl =
    payload.url ||
    (payload.orderId
      ? `/?order=${encodeURIComponent(payload.orderId)}`
      : payload.threadId
      ? `/?openThread=${encodeURIComponent(payload.threadId)}`
      : '/');
  const payloadStr = JSON.stringify({
    ...payload,
    url: resolvedUrl,
    eventId,
    messageId: payload.messageId || eventId,
    timestamp: Date.now(),
  });

  let sent = 0;
  let removed = 0;
  let failed = 0;

  for (const subRow of uniqueByEndpoint.values()) {
    let delivered = false;
    let lastErr: unknown = null;

    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const subObj = stripInternalMetaFromSubscription(subRow.subscriptionJson);
        await webpush.sendNotification(subObj, payloadStr, {
          TTL: 86400,
          urgency: 'high',
          timeout: 15000,
        } as { TTL?: number; urgency?: 'high' });
        delivered = true;
        sent += 1;
        break;
      } catch (err: unknown) {
        lastErr = err;
        const statusCode =
          typeof err === 'object' && err !== null && 'statusCode' in err
            ? Number((err as { statusCode?: number }).statusCode)
            : 0;
        if (statusCode === 410 || statusCode === 404 || statusCode === 401 || statusCode === 403) {
          break;
        }
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 1200));
        }
      }
    }

    if (!delivered && lastErr) {
      failed += 1;
      const statusCode =
        typeof lastErr === 'object' && lastErr !== null && 'statusCode' in lastErr
          ? Number((lastErr as { statusCode?: number }).statusCode)
          : 0;
      const errBody =
        typeof lastErr === 'object' && lastErr !== null && 'body' in lastErr
          ? String((lastErr as { body?: unknown }).body || '').slice(0, 180)
          : lastErr instanceof Error
          ? lastErr.message
          : 'unknown_error';
      console.warn(
        `[WebPush] Delivery failed status=${statusCode} host=${subRow.pushHost || '-'} viewerKey=${subRow.viewerKey} reason=${errBody}`
      );
      if (statusCode === 410 || statusCode === 404 || statusCode === 401 || statusCode === 403) {
        removed += 1;
        await pool
          .query(`DELETE FROM push_subscriptions WHERE id::text = $1`, [subRow.id])
          .catch(() => {});
      }
    }
  }

  if (sent > 0 || failed > 0) {
    console.info(
      `[WebPush] Batch "${payload.title}" -> sent=${sent}, failed=${failed}, removed=${removed}`
    );
  }
  return { sent, removed, failed };
}

async function queryPushRowsForViewers(
  viewerKeys: string[],
  schema: PushSchemaState
): Promise<PushRowCompat[]> {
  if (!schema.tableExists || viewerKeys.length === 0) return [];
  const masterIds = extractMasterIdsFromViewerKeys(viewerKeys);
  if (schema.modern) {
    const whereClause =
      masterIds.length > 0
        ? or(
            inArray(pushSubscriptions.viewerKey, viewerKeys),
            inArray(pushSubscriptions.userId, masterIds)
          )
        : inArray(pushSubscriptions.viewerKey, viewerKeys);
    return await db.select().from(pushSubscriptions).where(whereClause);
  }

  const keySet = new Set(viewerKeys);
  const masterSet = new Set(masterIds);
  const allRows = await loadAllCompatPushRows(schema);
  return allRows.filter(
    (r) => keySet.has(r.viewerKey) || (r.userId ? masterSet.has(r.userId) : false)
  );
}

export async function sendWebPushToViewers(
  viewerKeys: string[],
  payload: WebPushMessagePayload,
  options?: { excludeViewerKeys?: string[]; excludeUserIds?: string[] }
): Promise<{ sent: number; removed: number; failed: number }> {
  const uniqueKeys = Array.from(new Set(viewerKeys.map((k) => String(k || '').trim()).filter(Boolean)));
  if (!uniqueKeys.length || !isCloudSqlConfigured()) {
    return { sent: 0, removed: 0, failed: 0 };
  }
  try {
    const schema = await ensurePushSubscriptionSchemaReady();
    let subs = await queryPushRowsForViewers(uniqueKeys, schema);
    if (options?.excludeViewerKeys && options.excludeViewerKeys.length > 0) {
      const excluded = new Set(options.excludeViewerKeys);
      subs = subs.filter((s) => !excluded.has(s.viewerKey));
    }
    if (options?.excludeUserIds && options.excludeUserIds.length > 0) {
      const excludedUsers = new Set(options.excludeUserIds.map((id) => String(id).trim()).filter(Boolean));
      subs = subs.filter((s) => !s.userId || !excludedUsers.has(s.userId));
    }
    if (subs.length === 0) {
      console.info(
        `[WebPush] No active subscriptions matched for "${payload.title}" keys=${uniqueKeys.join(',')}`
      );
    }
    return await deliverToSubscriptionRows(subs, payload);
  } catch (err) {
    console.error('[WebPush] Error querying subscriptions in sendWebPushToViewers:', formatDbErrorDetail(err));
    return { sent: 0, removed: 0, failed: 0 };
  }
}

export async function sendPushToUser(
  viewerKeyOrMasterId: string,
  payload: WebPushMessagePayload
): Promise<{ sent: number; removed: number; failed: number }> {
  const clean = String(viewerKeyOrMasterId || '').trim();
  if (!clean) return { sent: 0, removed: 0, failed: 0 };
  const keys =
    clean.startsWith('master:') ||
    clean.startsWith('client:') ||
    clean.startsWith('client-phone:') ||
    clean === 'admin'
      ? [clean]
      : [`master:${clean}`];
  return sendWebPushToViewers(keys, payload);
}

export async function sendPushToClient(
  target: { clientId?: string | null; clientPhone?: string | null },
  payload: WebPushMessagePayload
): Promise<{ sent: number; removed: number; failed: number }> {
  const keys = new Set<string>();
  const cleanId = String(target.clientId || '').trim();
  if (cleanId) keys.add(`client:${cleanId}`);
  const digits = normalizePhoneDigits(target.clientPhone || '');
  if (digits.length >= 10) {
    keys.add(`client-phone:${digits}`);
  }
  if (keys.size === 0) return { sent: 0, removed: 0, failed: 0 };
  return sendWebPushToViewers(Array.from(keys), payload);
}

export async function getAdminPushTargetKeys(): Promise<string[]> {
  const keys = new Set<string>(['admin']);
  if (!isCloudSqlConfigured()) return Array.from(keys);
  try {
    const adminProfiles = await db
      .select({ id: profiles.id, role: profiles.role, isAdmin: profiles.isAdmin })
      .from(profiles);
    for (const p of adminProfiles) {
      if (p.role === 'admin' || p.isAdmin) {
        keys.add(`master:${p.id}`);
      }
    }
  } catch {
    // Fallback to ['admin']
  }
  return Array.from(keys);
}

export async function sendPushToAdmins(
  payload: WebPushMessagePayload,
  options?: { excludeViewerKeys?: string[]; excludeUserIds?: string[] }
): Promise<{ sent: number; removed: number; failed: number }> {
  if (!isCloudSqlConfigured()) return { sent: 0, removed: 0, failed: 0 };
  const keys = await getAdminPushTargetKeys();
  return sendWebPushToViewers(keys, payload, options);
}

async function loadTestTargetRows(
  viewerKey: string,
  endpoint: string,
  schema: PushSchemaState
): Promise<PushRowCompat[]> {
  if (endpoint) {
    if (schema.modern) {
      return await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint));
    }
    const allRows = await loadAllCompatPushRows(schema);
    return allRows.filter((r) => r.endpoint === endpoint);
  }
  return queryPushRowsForViewers(viewerKey ? [viewerKey] : [], schema);
}

export async function scheduleDelayedTestPush(params: {
  viewerKey: string;
  endpoint?: string;
  delaySeconds?: number;
  title?: string;
  body?: string;
}): Promise<{ ok: boolean; scheduledInSeconds: number; activeSubscriptions: number; error?: string }> {
  if (!isCloudSqlConfigured()) {
    return {
      ok: false,
      scheduledInSeconds: 0,
      activeSubscriptions: 0,
      error: 'База данных не настроена',
    };
  }
  const schema = await ensurePushSubscriptionSchemaReady();
  const viewerKey = String(params.viewerKey || '').trim();
  const endpoint = String(params.endpoint || '').trim();
  if (!viewerKey && !endpoint) {
    return {
      ok: false,
      scheduledInSeconds: 0,
      activeSubscriptions: 0,
      error: 'Не указана подписка или пользователь',
    };
  }

  const rows = await loadTestTargetRows(viewerKey, endpoint, schema);
  if (rows.length === 0) {
    return {
      ok: false,
      scheduledInSeconds: 0,
      activeSubscriptions: 0,
      error: 'Активная push-подписка для этого устройства не найдена. Включите уведомления заново.',
    };
  }

  const rawDelay = Number(params.delaySeconds ?? 5);
  const delaySeconds = Number.isFinite(rawDelay) ? Math.min(60, Math.max(1, Math.round(rawDelay))) : 5;
  const title = (params.title || '').trim() || 'СантехБиржа — проверка спящего режима';
  const body =
    (params.body || '').trim() ||
    `Тестовый высокий приоритет (спустя ${delaySeconds} сек после запуска). Экран должен проснуться и прозвучать сигнал.`;

  setTimeout(() => {
    void (async () => {
      try {
        const freshRows = await loadTestTargetRows(viewerKey, endpoint, schema);
        await deliverToSubscriptionRows(freshRows, {
          title,
          body,
          tag: `santehbirzha-test-${Date.now()}`,
          url: '/',
          eventId: `test-${crypto.randomUUID()}`,
          incrementBadge: true,
          isTest: true,
        });
      } catch (err) {
        console.error('[WebPush] Error running delayed test push:', formatDbErrorDetail(err));
      }
    })();
  }, delaySeconds * 1000);

  return {
    ok: true,
    scheduledInSeconds: delaySeconds,
    activeSubscriptions: rows.length,
  };
}

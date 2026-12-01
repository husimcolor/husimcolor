import { createHash } from "node:crypto";

const EXPECTED_HOST_SHA256 =
  "e025138e1eed5ec63a100df46ca3cc1a92c81e940340d7a5c1de2c0663c43581";
const EXPECTED_USERNAME_SHA256 =
  "ccb96b685cd24d0b05ed19c398d5b9fa34ea5dcbad0d6d881a3ae38aaea879f0";
const ORIGINAL_SCHEMA_SHA256 =
  "0ed3a6b03d046aa3cc70461e77c32a7b169b41a7bd1912cb402fd6f050511f8a";
const PREVIEW_SCHEMA = "husim_december_guest_20261201_64587bff";
// mysql2 lets query options override the authority/path in its URL parser.
const CONNECTION_OVERRIDE_PARAMETERS = new Set([
  "host", "hostname", "port", "user", "username", "database", "schema",
  "password", "password1", "password2", "password3", "passwordsha1",
  "socketpath", "uri", "stream", "pool",
]);

const PREVIEW_MARKER = Object.freeze({
  buildScope: "december-guest-payment-preview",
  schema: PREVIEW_SCHEMA,
} as const);

export class DecemberPaymentPreviewBootstrapError extends Error {
  readonly code = "HUSIM_DECEMBER_PAYMENT_PREVIEW_BOOTSTRAP_REJECTED";

  constructor() {
    super("December payment preview initialization rejected");
    this.name = "DecemberPaymentPreviewBootstrapError";
  }
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function validateDatabaseUrl(raw: string | undefined) {
  // Never retain the native URL/decoding error: its message may contain secrets.
  try {
    if (!raw) throw new DecemberPaymentPreviewBootstrapError();
    const url = new URL(raw);
    if (
      url.protocol !== "mysql:" ||
      !url.password ||
      !decodeURIComponent(url.password) ||
      !/^\/[^/]+$/.test(url.pathname)
    ) {
      throw new DecemberPaymentPreviewBootstrapError();
    }

    for (const key of url.searchParams.keys()) {
      if (CONNECTION_OVERRIDE_PARAMETERS.has(key.toLowerCase())) {
        throw new DecemberPaymentPreviewBootstrapError();
      }
    }

    const hostFingerprint = sha256(url.hostname.toLowerCase());
    const usernameFingerprint = sha256(decodeURIComponent(url.username));
    const schema = decodeURIComponent(url.pathname.slice(1));
    const schemaFingerprint = sha256(schema);
    if (
      hostFingerprint !== EXPECTED_HOST_SHA256 ||
      usernameFingerprint !== EXPECTED_USERNAME_SHA256 ||
      (schema !== PREVIEW_SCHEMA && schemaFingerprint !== ORIGINAL_SCHEMA_SHA256)
    ) {
      throw new DecemberPaymentPreviewBootstrapError();
    }

    return { url, hostFingerprint, usernameFingerprint, schemaFingerprint };
  } catch {
    throw new DecemberPaymentPreviewBootstrapError();
  }
}

/**
 * Explicit startup-only bootstrap; importing this module has no side effects.
 * Call before importing any module that captures env or creates a DB client.
 * Only the supplied runtime env is changed; no DB or provider I/O is performed.
 */
export function initializeDecemberPaymentPreview(
  env: Record<string, string | undefined> = process.env,
): typeof PREVIEW_MARKER {
  if (env.VERCEL_ENV !== "preview") {
    throw new DecemberPaymentPreviewBootstrapError();
  }

  const database = validateDatabaseUrl(env.DATABASE_URL);
  const drizzle =
    env.DRIZZLE_DATABASE_URL === undefined
      ? undefined
      : validateDatabaseUrl(env.DRIZZLE_DATABASE_URL);

  // Both configured URLs must identify the same resource before either changes.
  if (
    drizzle &&
    (database.hostFingerprint !== drizzle.hostFingerprint ||
      database.usernameFingerprint !== drizzle.usernameFingerprint ||
      database.schemaFingerprint !== drizzle.schemaFingerprint)
  ) {
    throw new DecemberPaymentPreviewBootstrapError();
  }

  database.url.pathname = `/${PREVIEW_SCHEMA}`;
  if (drizzle) drizzle.url.pathname = `/${PREVIEW_SCHEMA}`;

  // Complete validation and serialization before the first env mutation.
  const runtimeOverrides = {
    DATABASE_URL: database.url.toString(),
    DRIZZLE_DATABASE_URL: (drizzle?.url ?? database.url).toString(),
    HUSIM_DECEMBER_PAYMENT_PREVIEW: "1",
    COMMERCE_TEST_MODE: "false",
    COMMERCE_LIVE_PAYMENT_ENABLED: "false",
    COMMERCE_PRODUCTION_TEST_MODE: "false",
    HUSIM_DISABLE_EMAIL_DELIVERY: "1",
    COMMERCE_PREVIEW_ACCOUNT_LINK_OUTBOX_MIGRATION: "false",
    COMMERCE_PREVIEW_SUPPORT_TICKET_MIGRATION: "false",
    COMMERCE_PREVIEW_TELEPHONE_COACHING_TEST_ENABLED: "false",
    COMMERCE_PREVIEW_ORDER_METADATA_MIGRATION: "false",
    TOSS_LIVE_CLIENT_KEY: "",
    TOSS_LIVE_SECRET_KEY: "",
    RESEND_API_KEY: "",
    RESEND_FROM_EMAIL: "",
    HUSIM_E2E_LOCAL_STORAGE_DIR: "",
  };
  Object.assign(env, runtimeOverrides);

  // Toss test keys and existing JWT/crypto material intentionally remain intact.
  return PREVIEW_MARKER;
}

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { fingerprintForTest } = vi.hoisted(() => ({
  fingerprintForTest: vi.fn<(value: string) => string | undefined>(),
}));

// Only this test module substitutes fingerprints. Production has no injection
// parameter, environment override, DB dependency, or real-credential fixture.
vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  return {
    ...actual,
    createHash(algorithm: string) {
      let input = "";
      const hash = {
        update(value: string) {
          input += value;
          return hash;
        },
        digest(encoding: "hex") {
          return fingerprintForTest(input) ?? actual.createHash(algorithm).update(input).digest(encoding);
        },
      };
      return hash;
    },
  };
});

import {
  DecemberPaymentPreviewBootstrapError,
  initializeDecemberPaymentPreview,
} from "../server/commerce/december-payment-preview-bootstrap";

const HOST = "bootstrap-db.invalid";
const USER = "bootstrap-user";
const ORIGINAL_SCHEMA = "bootstrap-original";
const PREVIEW_SCHEMA = "husim_december_guest_20261201_64587bff";
const SOURCE_URL = `mysql://${USER}:fake%3Ap%40ss@${HOST}:4000/${ORIGINAL_SCHEMA}?ssl=%7B%22rejectUnauthorized%22%3Atrue%7D&connectTimeout=12345#fixture`;
const EXPECTED_MARKER = {
  buildScope: "december-guest-payment-preview",
  schema: PREVIEW_SCHEMA,
};
const FORCED_ENV = {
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

function fixture(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    VERCEL_ENV: "preview",
    DATABASE_URL: SOURCE_URL,
    TOSS_TEST_CLIENT_KEY: "test_ck_fake_preserve",
    TOSS_TEST_SECRET_KEY: "test_sk_fake_preserve",
    JWT_SECRET: "fake-jwt-preserve",
    COMMERCE_EMAIL_HASH_SECRET: "fake-hash-preserve",
    COMMERCE_EMAIL_ENCRYPTION_KEY: "fake-encryption-preserve",
    UNRELATED_ENV: "preserve",
    ...overrides,
  };
}

function changedUrl(change: (url: URL) => void): string {
  const url = new URL(SOURCE_URL);
  change(url);
  return url.toString();
}

function expectRejectedUnchanged(env: Record<string, string | undefined>): Error {
  const before = { ...env };
  const writes: PropertyKey[] = [];
  const tracked = new Proxy(env, {
    set(target, key, value) {
      writes.push(key);
      return Reflect.set(target, key, value);
    },
    deleteProperty(target, key) {
      writes.push(key);
      return Reflect.deleteProperty(target, key);
    },
  });
  let caught: unknown;
  try {
    initializeDecemberPaymentPreview(tracked);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(DecemberPaymentPreviewBootstrapError);
  expect(caught).toMatchObject({
    name: "DecemberPaymentPreviewBootstrapError",
    code: "HUSIM_DECEMBER_PAYMENT_PREVIEW_BOOTSTRAP_REJECTED",
    message: "December payment preview initialization rejected",
  });
  expect(caught).not.toHaveProperty("cause");
  expect(writes).toEqual([]);
  expect(env).toEqual(before);
  return caught as Error;
}

function expectOnlyPathChanged(before: string, after: string | undefined) {
  const original = new URL(before);
  const result = new URL(after!);
  expect(result.pathname).toBe(`/${PREVIEW_SCHEMA}`);
  for (const part of ["protocol", "username", "password", "hostname", "port", "search", "hash"] as const) {
    expect(result[part]).toBe(original[part]);
  }
  original.pathname = `/${PREVIEW_SCHEMA}`;
  expect(after).toBe(original.toString());
}

beforeEach(() => {
  fingerprintForTest.mockReset();
  fingerprintForTest.mockImplementation((value) => {
    if (value === HOST) return "e025138e1eed5ec63a100df46ca3cc1a92c81e940340d7a5c1de2c0663c43581";
    if (value === USER) return "ccb96b685cd24d0b05ed19c398d5b9fa34ea5dcbad0d6d881a3ae38aaea879f0";
    if (value === ORIGINAL_SCHEMA) return "0ed3a6b03d046aa3cc70461e77c32a7b169b41a7bd1912cb402fd6f050511f8a";
    return undefined;
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("December payment preview explicit bootstrap", () => {
  it("does not initialize or hash on import", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("DATABASE_URL", "invalid-but-untouched");
    vi.stubEnv("HUSIM_DECEMBER_PAYMENT_PREVIEW", "unchanged");
    vi.resetModules();
    const imported = await import("../server/commerce/december-payment-preview-bootstrap");
    expect(imported.initializeDecemberPaymentPreview).toBeTypeOf("function");
    expect(fingerprintForTest).not.toHaveBeenCalled();
    expect(process.env.VERCEL_ENV).toBe("production");
    expect(process.env.DATABASE_URL).toBe("invalid-but-untouched");
    expect(process.env.HUSIM_DECEMBER_PAYMENT_PREVIEW).toBe("unchanged");
  });

  it.each([undefined, "production", "development", "", "Preview", "preview "])(
    "rejects non-preview VERCEL_ENV=%s before examining the URL",
    (VERCEL_ENV) => {
      let databaseReads = 0;
      const env: Record<string, string | undefined> = { VERCEL_ENV };
      Object.defineProperty(env, "DATABASE_URL", {
        get() { databaseReads += 1; throw new Error("must not read"); },
      });
      expect(() => initializeDecemberPaymentPreview(env)).toThrow(DecemberPaymentPreviewBootstrapError);
      expect(databaseReads).toBe(0);
      expect(fingerprintForTest).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["missing URL", undefined],
    ["empty URL", ""],
    ["malformed URL", "mysql://fake:fake@%not-a-host/secret"],
    ["wrong protocol", SOURCE_URL.replace("mysql:", "postgres:")],
    ["mysqls protocol", SOURCE_URL.replace("mysql:", "mysqls:")],
    ["missing password", changedUrl((u) => { u.password = ""; })],
    ["malformed password encoding", changedUrl((u) => { u.password = "%ZZ"; })],
    ["unknown host", changedUrl((u) => { u.hostname = "other-db.invalid"; })],
    ["unknown username", changedUrl((u) => { u.username = "other-user"; })],
    ["missing username", changedUrl((u) => { u.username = ""; })],
    ["malformed username encoding", changedUrl((u) => { u.username = "%ZZ"; })],
    ["unknown schema", changedUrl((u) => { u.pathname = "/other-schema"; })],
    ["near-match preview schema", changedUrl((u) => { u.pathname = `/${PREVIEW_SCHEMA}_other`; })],
    ["missing schema", changedUrl((u) => { u.pathname = "/"; })],
    ["nested schema path", changedUrl((u) => { u.pathname = `/${ORIGINAL_SCHEMA}/other`; })],
    ["encoded extra slash", changedUrl((u) => { u.pathname = `/${ORIGINAL_SCHEMA}%2Fother`; })],
    ["malformed schema encoding", changedUrl((u) => { u.pathname = "/%ZZ"; })],
  ])("rejects %s without any env mutation", (_label, DATABASE_URL) => {
    expectRejectedUnchanged(fixture({ DATABASE_URL }));
  });

  it("rejects fake credentials against real SHA256 without a production bypass", () => {
    fingerprintForTest.mockReturnValue(undefined);
    expectRejectedUnchanged(fixture({
      EXPECTED_DATABASE_HOST_SHA256: "pretend-override",
      HUSIM_DECEMBER_PAYMENT_PREVIEW: "1",
    }));
  });

  it.each(["host", "user", "database", "port", "password", "socketPath", "uri", "stream", "pool"])(
    "rejects mysql2 query override %s instead of preserving a hidden second target",
    (key) => {
      const DATABASE_URL = changedUrl((u) => { u.searchParams.set(key, "unapproved"); });
      expectRejectedUnchanged(fixture({ DATABASE_URL }));
    },
  );

  it.each([
    ["empty", ""],
    ["malformed", "not-a-url"],
    ["host mismatch", changedUrl((u) => { u.hostname = "other-db.invalid"; })],
    ["user mismatch", changedUrl((u) => { u.username = "other-user"; })],
    ["schema mismatch", changedUrl((u) => { u.pathname = `/${PREVIEW_SCHEMA}`; })],
    ["schema query override", changedUrl((u) => { u.searchParams.set("database", "other-schema"); })],
  ])("rejects a %s DRIZZLE_DATABASE_URL before the first env write", (_label, DRIZZLE_DATABASE_URL) => {
    expectRejectedUnchanged(fixture({ DRIZZLE_DATABASE_URL, COMMERCE_TEST_MODE: "true" }));
  });

  it("also rejects reversed old/new dual-schema mismatch", () => {
    expectRejectedUnchanged(fixture({
      DATABASE_URL: changedUrl((u) => { u.pathname = `/${PREVIEW_SCHEMA}`; }),
      DRIZZLE_DATABASE_URL: SOURCE_URL,
    }));
  });

  it("returns a frozen non-secret static marker and rewrites only the path", () => {
    const env = fixture();
    const result = initializeDecemberPaymentPreview(env);
    expect(result).toEqual(EXPECTED_MARKER);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.keys(result).sort()).toEqual(["buildScope", "schema"]);
    expectOnlyPathChanged(SOURCE_URL, env.DATABASE_URL);
    expect(env.DRIZZLE_DATABASE_URL).toBe(env.DATABASE_URL);
  });

  it("preserves each verified dual URL's password, port, query and fragment", () => {
    const DRIZZLE_DATABASE_URL = changedUrl((u) => {
      u.password = "different%3Afake";
      u.port = "4001";
      u.search = "?ssl=%7B%22rejectUnauthorized%22%3Atrue%7D&connectionLimit=2";
      u.hash = "drizzle-fixture";
    });
    const env = fixture({ DRIZZLE_DATABASE_URL });
    initializeDecemberPaymentPreview(env);
    expectOnlyPathChanged(SOURCE_URL, env.DATABASE_URL);
    expectOnlyPathChanged(DRIZZLE_DATABASE_URL, env.DRIZZLE_DATABASE_URL);
  });

  it("normalizes hostname case and decodes username/schema before fingerprinting", () => {
    const DATABASE_URL = SOURCE_URL
      .replace(HOST, HOST.toUpperCase())
      .replace(USER, "bootstrap%2Duser")
      .replace(ORIGINAL_SCHEMA, "bootstrap%2Doriginal");
    const env = fixture({ DATABASE_URL, DRIZZLE_DATABASE_URL: SOURCE_URL });
    initializeDecemberPaymentPreview(env);
    expect(fingerprintForTest).toHaveBeenCalledWith(HOST);
    expect(fingerprintForTest).toHaveBeenCalledWith(USER);
    expect(fingerprintForTest).toHaveBeenCalledWith(ORIGINAL_SCHEMA);
    expectOnlyPathChanged(DATABASE_URL, env.DATABASE_URL);
  });

  it("accepts the exact new schema on first call and is idempotent", () => {
    const DATABASE_URL = changedUrl((u) => { u.pathname = `/${PREVIEW_SCHEMA}`; });
    const env = fixture({ DATABASE_URL, DRIZZLE_DATABASE_URL: DATABASE_URL });
    const first = initializeDecemberPaymentPreview(env);
    const afterFirst = { ...env };
    const second = initializeDecemberPaymentPreview(env);
    expect(second).toBe(first);
    expect(env).toEqual(afterFirst);
    expectOnlyPathChanged(DATABASE_URL, env.DATABASE_URL);
  });

  it("is idempotent after migrating both URLs from the approved original schema", () => {
    const env = fixture();
    initializeDecemberPaymentPreview(env);
    const afterFirst = { ...env };
    initializeDecemberPaymentPreview(env);
    expect(env).toEqual(afterFirst);
  });

  it("revalidates every invocation instead of trusting the marker", () => {
    const env = fixture();
    initializeDecemberPaymentPreview(env);
    env.DATABASE_URL = changedUrl((u) => { u.hostname = "other-db.invalid"; });
    expectRejectedUnchanged(env);
  });

  it("forces all isolation flags and clears live/email/local-storage keys", () => {
    const unsafe = Object.fromEntries(Object.keys(FORCED_ENV).map((key) => [key, "unsafe-value"]));
    const env = fixture(unsafe);
    initializeDecemberPaymentPreview(env);
    expect(env).toMatchObject(FORCED_ENV);
    expect(env.COMMERCE_TEST_MODE).toBe("false");
  });

  it("preserves Toss test keys and existing JWT/crypto material exactly", () => {
    const env = fixture();
    const before = { ...env };
    initializeDecemberPaymentPreview(env);
    const changed = new Set(["DATABASE_URL", "DRIZZLE_DATABASE_URL", ...Object.keys(FORCED_ENV)]);
    for (const key of Object.keys(before).filter((key) => !changed.has(key))) {
      expect(env[key]).toBe(before[key]);
    }
  });

  it("changes only the supplied runtime env, not process.env", () => {
    vi.stubEnv("DATABASE_URL", "process-db-untouched");
    vi.stubEnv("DRIZZLE_DATABASE_URL", "process-drizzle-untouched");
    vi.stubEnv("HUSIM_DECEMBER_PAYMENT_PREVIEW", "process-marker-untouched");
    initializeDecemberPaymentPreview(fixture());
    expect(process.env.DATABASE_URL).toBe("process-db-untouched");
    expect(process.env.DRIZZLE_DATABASE_URL).toBe("process-drizzle-untouched");
    expect(process.env.HUSIM_DECEMBER_PAYMENT_PREVIEW).toBe("process-marker-untouched");
  });

  it("uses process.env only when no env argument is supplied", () => {
    const values = fixture();
    const keys = new Set([...Object.keys(values), "DRIZZLE_DATABASE_URL", ...Object.keys(FORCED_ENV)]);
    for (const key of keys) vi.stubEnv(key, values[key]);
    expect(initializeDecemberPaymentPreview()).toEqual(EXPECTED_MARKER);
    expectOnlyPathChanged(SOURCE_URL, process.env.DATABASE_URL);
    expect(process.env.DRIZZLE_DATABASE_URL).toBe(process.env.DATABASE_URL);
    for (const [key, value] of Object.entries(FORCED_ENV)) expect(process.env[key]).toBe(value);
    expect(process.env.JWT_SECRET).toBe(values.JWT_SECRET);
  });

  it("does not log credentials or attach the parser error to generic failures", () => {
    const logs = [vi.spyOn(console, "log"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
    const error = expectRejectedUnchanged(fixture({ DATABASE_URL: "mysql://FAKE_USERNAME:FAKE_PASSWORD@%invalid/FAKE_SCHEMA" }));
    const rendered = `${error.name} ${error.message} ${error.stack} ${JSON.stringify(error)}`;
    for (const secret of ["FAKE_USERNAME", "FAKE_PASSWORD", "FAKE_SCHEMA", "%invalid"]) {
      expect(rendered).not.toContain(secret);
    }
    initializeDecemberPaymentPreview(fixture());
    for (const log of logs) expect(log).not.toHaveBeenCalled();
  });
});

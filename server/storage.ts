// Preconfigured storage helpers for Manus WebDev templates
// Uploads via Forge Server presigned URL to S3 (PUT direct).
// Downloads return /manus-storage/{key} paths served via 307 redirect.

import { ENV } from "./_core/env";
import { getCurrentVercelOidcToken } from "./vercel-request-context";

type StorageEnvironment = Record<string, string | undefined>;

export type StorageBackend = "vercel_blob" | "manus_forge" | "local_e2e" | "unconfigured";

// This is a code-level access boundary in a shared store, not an account/ACL
// boundary. Keep it stable so saved PDFs survive redeployments and revisits.
const DECEMBER_PAYMENT_PREVIEW_PREFIX = "private/december-payment-preview/20261201_64587bff/";

function isDecemberPaymentPreviewStorage(): boolean {
  return process.env.HUSIM_DECEMBER_PAYMENT_PREVIEW === "1";
}

function denyDecemberPaymentPreviewStorage(): never {
  // Never include the supplied key, store ID, or credentials in this error.
  throw new Error("DECEMBER_PAYMENT_PREVIEW_STORAGE_DENIED");
}

/**
 * Vercel deployments do not receive Manus WebDev's Forge credentials. A private
 * Vercel Blob store is therefore preferred when its project-scoped credentials
 * are present; local WebDev continues to use the existing Forge storage path.
 */
export function resolveStorageBackend(env: StorageEnvironment = process.env): StorageBackend {
  // 명시적 격리 E2E만 허용한다. Production/Preview에서는 절대로 이 경로를 쓰지 않는다.
  const useLocalE2e = Boolean(env.HUSIM_E2E_LOCAL_STORAGE_DIR && env.HUSIM_DISABLE_EMAIL_DELIVERY === "1");
  // A Vercel Blob connection supplies BLOB_STORE_ID. The request-scoped OIDC
  // header is passed directly to the SDK by this module when it is available.
  const hasVercelOidc = Boolean(env.BLOB_STORE_ID);
  const hasVercelStaticToken = Boolean(env.BLOB_READ_WRITE_TOKEN);
  if (env.HUSIM_DECEMBER_PAYMENT_PREVIEW === "1") {
    if (useLocalE2e || (!hasVercelOidc && !hasVercelStaticToken)) denyDecemberPaymentPreviewStorage();
    return "vercel_blob";
  }
  if (useLocalE2e) return "local_e2e";
  if (hasVercelOidc || hasVercelStaticToken) return "vercel_blob";
  if (env.BUILT_IN_FORGE_API_URL && env.BUILT_IN_FORGE_API_KEY) return "manus_forge";
  return "unconfigured";
}

function isVercelBlobKey(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname.endsWith(".blob.vercel-storage.com");
  } catch {
    return false;
  }
}

function getForgeConfig() {
  const forgeUrl = ENV.forgeApiUrl;
  const forgeKey = ENV.forgeApiKey;

  if (!forgeUrl || !forgeKey) {
    throw new Error(
      "Storage config missing: set BUILT_IN_FORGE_API_URL and BUILT_IN_FORGE_API_KEY",
    );
  }

  return { forgeUrl: forgeUrl.replace(/\/+$/, ""), forgeKey };
}

function normalizeKey(relKey: string): string {
  return relKey.replace(/^\/+/, "");
}

/** Strict normalization only for the opt-in Preview boundary. */
function normalizeDecemberPaymentPreviewKey(value: string): string {
  if (typeof value !== "string" || value.startsWith("//") || /[\\%:?#\u0000-\u0020\u007f]/.test(value)) {
    denyDecemberPaymentPreviewStorage();
  }
  const key = value.startsWith("/") ? value.slice(1) : value;
  if (key.split("/").some(segment => !segment || segment === "." || segment === "..")) {
    denyDecemberPaymentPreviewStorage();
  }
  return key;
}

function requireDecemberPaymentPreviewPrefix(key: string): string {
  if (!key.startsWith(DECEMBER_PAYMENT_PREVIEW_PREFIX) || key.length === DECEMBER_PAYMENT_PREVIEW_PREFIX.length) {
    denyDecemberPaymentPreviewStorage();
  }
  return key;
}

function decemberPaymentPreviewPutKey(relKey: string): string {
  const key = normalizeDecemberPaymentPreviewKey(relKey);
  return key.startsWith(DECEMBER_PAYMENT_PREVIEW_PREFIX) ? key : `${DECEMBER_PAYMENT_PREVIEW_PREFIX}${key}`;
}

/**
 * Validate the original URL path BEFORE URL's dot-segment normalization. Only
 * opaque private Blob URLs or normalized keys in this exact namespace qualify.
 * A single encoding layer is permitted for URL filenames, never for separators
 * or the namespace itself; nested encoding is rejected by strict normalization.
 */
function decemberPaymentPreviewReadTarget(relKey: string): { key: string; pathname: string } {
  if (typeof relKey !== "string") denyDecemberPaymentPreviewStorage();
  if (relKey.startsWith("https://")) {
    const match = /^https:\/\/([a-z0-9-]+\.private\.blob\.vercel-storage\.com)(\/[^?#]*)$/.exec(relKey);
    if (!match || /[\\\u0000-\u0020\u007f]/.test(relKey)) denyDecemberPaymentPreviewStorage();
    const rawPath = match[2];
    if (!rawPath.startsWith(`/${DECEMBER_PAYMENT_PREVIEW_PREFIX}`) || /%2f|%5c/i.test(rawPath)) {
      denyDecemberPaymentPreviewStorage();
    }
    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(rawPath);
    } catch {
      denyDecemberPaymentPreviewStorage();
    }
    const pathname = requireDecemberPaymentPreviewPrefix(normalizeDecemberPaymentPreviewKey(decodedPath));
    return { key: relKey, pathname };
  }
  const pathname = requireDecemberPaymentPreviewPrefix(normalizeDecemberPaymentPreviewKey(relKey));
  return { key: pathname, pathname };
}

function appendHashSuffix(relKey: string): string {
  const hash = crypto.randomUUID().replace(/-/g, "").slice(0, 8);
  const lastDot = relKey.lastIndexOf(".");
  if (lastDot === -1) return `${relKey}_${hash}`;
  return `${relKey.slice(0, lastDot)}_${hash}${relKey.slice(lastDot)}`;
}

function getVercelBlobRequestAuth(): { oidcToken?: string; storeId?: string } {
  const oidcToken = getCurrentVercelOidcToken();
  const storeId = process.env.BLOB_STORE_ID;

  if (oidcToken && storeId) {
    return { oidcToken, storeId };
  }

  // A locally configured BLOB_READ_WRITE_TOKEN remains a supported fallback.
  // Never persist or expose either credential in a response or database row.
  return {};
}

export async function storagePut(
  relKey: string,
  data: Buffer | Uint8Array | string,
  contentType = "application/octet-stream",
): Promise<{ key: string; url: string }> {
  const backend = resolveStorageBackend();
  const preview = isDecemberPaymentPreviewStorage();
  const key = appendHashSuffix(preview ? decemberPaymentPreviewPutKey(relKey) : normalizeKey(relKey));

  if (backend === "local_e2e") {
    const { mkdir, writeFile } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const root = process.env.HUSIM_E2E_LOCAL_STORAGE_DIR!;
    const destination = join(root, key);
    await mkdir(join(destination, ".."), { recursive: true });
    await writeFile(destination, typeof data === "string" ? data : Buffer.from(data));
    return { key, url: `e2e-local://${key}` };
  }

  if (backend === "vercel_blob") {
    const { put } = await import("@vercel/blob");
    const uploadData = typeof data === "string" ? data : Buffer.from(data);
    const stored = await put(key, uploadData, {
      access: "private",
      addRandomSuffix: true,
      contentType,
      ...getVercelBlobRequestAuth(),
    });
    // The private Blob URL is an opaque server-side storage key; clients never
    // receive it without an authenticated, short-lived signed URL.
    if (preview) decemberPaymentPreviewReadTarget(stored.url);
    return { key: stored.url, url: stored.url };
  }

  const { forgeUrl, forgeKey } = getForgeConfig();

  // 1. Get presigned PUT URL from Forge
  const presignUrl = new URL("v1/storage/presign/put", forgeUrl + "/");
  presignUrl.searchParams.set("path", key);

  const presignResp = await fetch(presignUrl, {
    headers: { Authorization: `Bearer ${forgeKey}` },
  });

  if (!presignResp.ok) {
    const msg = await presignResp.text().catch(() => presignResp.statusText);
    throw new Error(`Storage presign failed (${presignResp.status}): ${msg}`);
  }

  const { url: s3Url } = (await presignResp.json()) as { url: string };
  if (!s3Url) throw new Error("Forge returned empty presign URL");

  // 2. PUT file directly to S3
  const blob =
    typeof data === "string"
      ? new Blob([data], { type: contentType })
      : new Blob([data as any], { type: contentType });

  const uploadResp = await fetch(s3Url, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body: blob,
  });

  if (!uploadResp.ok) {
    throw new Error(`Storage upload to S3 failed (${uploadResp.status})`);
  }

  return { key, url: `/manus-storage/${key}` };
}

export async function storageGet(relKey: string): Promise<{ key: string; url: string }> {
  if (isDecemberPaymentPreviewStorage()) {
    resolveStorageBackend();
    decemberPaymentPreviewReadTarget(relKey);
  }
  const key = normalizeKey(relKey);
  return { key, url: `/manus-storage/${key}` };
}

export async function storageGetSignedUrl(relKey: string): Promise<string> {
  let previewTarget: ReturnType<typeof decemberPaymentPreviewReadTarget> | undefined;
  if (isDecemberPaymentPreviewStorage()) {
    resolveStorageBackend();
    previewTarget = decemberPaymentPreviewReadTarget(relKey);
  }
  if (previewTarget || isVercelBlobKey(relKey)) {
    if (resolveStorageBackend() !== "vercel_blob") {
      throw new Error("Private Blob storage is not configured for this runtime");
    }
    const { issueSignedToken, presignUrl } = await import("@vercel/blob");
    const pathname = previewTarget ? previewTarget.pathname : new URL(relKey).pathname.replace(/^\/+/, "");
    const validUntil = Date.now() + 5 * 60 * 1000;
    const signedToken = await issueSignedToken({
      pathname,
      operations: ["get"],
      validUntil,
      ...getVercelBlobRequestAuth(),
    });
    return (await presignUrl(signedToken, {
      operation: "get",
      pathname,
      access: "private",
      validUntil,
    })).presignedUrl;
  }

  const { forgeUrl, forgeKey } = getForgeConfig();
  const key = normalizeKey(relKey);

  const getUrl = new URL("v1/storage/presign/get", forgeUrl + "/");
  getUrl.searchParams.set("path", key);

  const resp = await fetch(getUrl, {
    headers: { Authorization: `Bearer ${forgeKey}` },
  });

  if (!resp.ok) {
    const msg = await resp.text().catch(() => resp.statusText);
    throw new Error(`Storage signed URL failed (${resp.status}): ${msg}`);
  }

  const { url } = (await resp.json()) as { url: string };
  return url;
}

/** Reads either private Blob content or the existing Forge-backed object. */
export async function storageGetBuffer(relKey: string): Promise<Buffer> {
  let previewTarget: ReturnType<typeof decemberPaymentPreviewReadTarget> | undefined;
  if (isDecemberPaymentPreviewStorage()) {
    resolveStorageBackend();
    previewTarget = decemberPaymentPreviewReadTarget(relKey);
  }
  if (resolveStorageBackend() === "local_e2e") {
    const { readFile } = await import("node:fs/promises");
    const { join } = await import("node:path");
    return readFile(join(process.env.HUSIM_E2E_LOCAL_STORAGE_DIR!, normalizeKey(relKey)));
  }
  if (previewTarget || isVercelBlobKey(relKey)) {
    if (resolveStorageBackend() !== "vercel_blob") {
      throw new Error("Private Blob storage is not configured for this runtime");
    }
    const { get } = await import("@vercel/blob");
    const result = await get(previewTarget ? previewTarget.key : relKey, {
      access: "private",
      useCache: false,
      ...getVercelBlobRequestAuth(),
    });
    if (!result || result.statusCode !== 200 || !result.stream) throw new Error("PRIVATE_PDF_READ_FAILED");
    return Buffer.from(await new Response(result.stream).arrayBuffer());
  }

  const signedUrl = await storageGetSignedUrl(relKey);
  const response = await fetch(signedUrl);
  if (!response.ok) throw new Error(`PRIVATE_PDF_READ_FAILED_${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  put: vi.fn(),
  get: vi.fn(),
  issueSignedToken: vi.fn(),
  presignUrl: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn(),
  mkdir: vi.fn(),
  fetch: vi.fn(),
  oidc: vi.fn(),
}));

vi.mock("@vercel/blob", () => ({
  put: mocks.put,
  get: mocks.get,
  issueSignedToken: mocks.issueSignedToken,
  presignUrl: mocks.presignUrl,
}));
vi.mock("node:fs/promises", () => ({
  readFile: mocks.readFile,
  writeFile: mocks.writeFile,
  mkdir: mocks.mkdir,
}));
vi.mock("../server/_core/env", () => ({
  ENV: { forgeApiUrl: "https://forge.example.invalid/", forgeApiKey: "synthetic-forge-key" },
}));
vi.mock("../server/vercel-request-context", () => ({ getCurrentVercelOidcToken: mocks.oidc }));

import {
  resolveStorageBackend,
  storageGet,
  storageGetBuffer,
  storageGetSignedUrl,
  storagePut,
} from "../server/storage";

const PREFIX = "private/december-payment-preview/20261201_64587bff/";
const HOST = "https://synthetic.private.blob.vercel-storage.com/";
const PDF = Buffer.from("%PDF-1.7\nmocked-preview-pdf-bytes\n%%EOF");
const DENIED = "DECEMBER_PAYMENT_PREVIEW_STORAGE_DENIED";
const STORED_KEY = `${PREFIX}private/analysis-results/123/saju_abcd1234-sdk123.pdf`;
const STORED_URL = `${HOST}${STORED_KEY}`;
const reads = [
  { name: "storageGet", run: storageGet },
  { name: "storageGetSignedUrl", run: storageGetSignedUrl },
  { name: "storageGetBuffer", run: storageGetBuffer },
];

function expectNoStorageSideEffects() {
  for (const mock of [mocks.put, mocks.get, mocks.issueSignedToken, mocks.presignUrl,
    mocks.readFile, mocks.writeFile, mocks.mkdir, mocks.fetch, mocks.oidc]) {
    expect(mock).not.toHaveBeenCalled();
  }
}

beforeEach(() => {
  vi.resetAllMocks();
  for (const name of ["HUSIM_E2E_LOCAL_STORAGE_DIR", "HUSIM_DISABLE_EMAIL_DELIVERY",
    "BLOB_READ_WRITE_TOKEN", "BUILT_IN_FORGE_API_URL", "BUILT_IN_FORGE_API_KEY"]) {
    vi.stubEnv(name, undefined);
  }
  vi.stubEnv("HUSIM_DECEMBER_PAYMENT_PREVIEW", "1");
  vi.stubEnv("BLOB_STORE_ID", "synthetic-preview-store");
  vi.stubEnv("VERCEL_ENV", "preview");
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.oidc.mockReturnValue("synthetic-request-oidc");
  mocks.put.mockImplementation(async (pathname: string) => ({
    url: `${HOST}${pathname.replace(/\.pdf$/, "-sdk123.pdf")}`,
  }));
  mocks.get.mockImplementation(async () => ({
    statusCode: 200,
    stream: new ReadableStream({ start(controller) { controller.enqueue(PDF); controller.close(); } }),
  }));
  mocks.issueSignedToken.mockResolvedValue("synthetic-short-lived-token");
  mocks.presignUrl.mockResolvedValue({ presignedUrl: "https://signed.example.invalid/preview-pdf" });
  mocks.readFile.mockResolvedValue(PDF);
  mocks.writeFile.mockResolvedValue(undefined);
  mocks.mkdir.mockResolvedValue(undefined);
  // Any unexpected Forge/network path fails without making a real request.
  mocks.fetch.mockRejectedValue(new Error("Unexpected mocked network call"));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("December payment Preview storage write boundary", () => {
  it("prefixes an unchanged PDF-service relkey, retains both random suffixes and private SDK auth", async () => {
    const result = await storagePut("private/analysis-results/123/saju.pdf", PDF, "application/pdf");
    const [pathname, bytes, options] = mocks.put.mock.calls[0];
    expect(pathname).toMatch(/^private\/december-payment-preview\/20261201_64587bff\/private\/analysis-results\/123\/saju_[a-f0-9]{8}\.pdf$/);
    expect(bytes).toEqual(PDF);
    expect(options).toEqual({ access: "private", addRandomSuffix: true, contentType: "application/pdf",
      oidcToken: "synthetic-request-oidc", storeId: "synthetic-preview-store" });
    expect(result).toEqual({ key: `${HOST}${pathname.replace(/\.pdf$/, "-sdk123.pdf")}`,
      url: `${HOST}${pathname.replace(/\.pdf$/, "-sdk123.pdf")}` });
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.writeFile).not.toHaveBeenCalled();
  });

  it.each([`${PREFIX}nested/result.pdf`, `/${PREFIX}nested/result.pdf`])("does not duplicate an existing fixed prefix: %s", async key => {
    await storagePut(key, PDF, "application/pdf");
    const pathname = mocks.put.mock.calls[0][0] as string;
    expect(pathname.split(PREFIX)).toHaveLength(2);
    expect(pathname).toMatch(new RegExp(`^${PREFIX}nested/result_[a-f0-9]{8}\\.pdf$`));
  });

  it("accepts the prior single-leading-slash normalization and string payload", async () => {
    await storagePut("/private/analysis-results/123/saju.pdf", "mocked pdf", "application/pdf");
    expect(mocks.put.mock.calls[0][0]).toMatch(new RegExp(`^${PREFIX}private/analysis-results/123/`));
    expect(mocks.put.mock.calls[0][1]).toBe("mocked pdf");
  });

  it("retains nondeterministic filenames instead of overwriting a previous PDF", async () => {
    await storagePut("private/analysis-results/123/saju.pdf", PDF);
    await storagePut("private/analysis-results/123/saju.pdf", PDF);
    expect(mocks.put.mock.calls[0][0]).not.toBe(mocks.put.mock.calls[1][0]);
    for (const [pathname, , options] of mocks.put.mock.calls) {
      expect(pathname).toMatch(new RegExp(`^${PREFIX}`));
      expect(options.addRandomSuffix).toBe(true);
    }
  });

  it("fails closed if an SDK result unexpectedly points outside the namespace", async () => {
    mocks.put.mockResolvedValue({ url: `${HOST}private/production/customer.pdf` });
    await expect(storagePut("private/analysis-results/123/saju.pdf", PDF)).rejects.toThrow(DENIED);
    expect(mocks.get).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  const invalidWriteKeys = ["", "/", "//report.pdf", "///report.pdf", ".", "..", "./report.pdf", "../report.pdf",
    "private/../report.pdf", "private/./report.pdf", "private//report.pdf", "private/report.pdf/",
    "private\\report.pdf", "private/%2e%2e/report.pdf", "private/%252e%252e/report.pdf", "private/%2Freport.pdf",
    "private/%5Creport.pdf", "private/%ZZreport.pdf", "private/report.pdf?key=secret", "private/report.pdf#hash",
    "private/\u0000report.pdf", " private/report.pdf", "e2e-local://private/report.pdf", "/manus-storage/../report.pdf",
    "https://synthetic.private.blob.vercel-storage.com/private/report.pdf", `${PREFIX}../report.pdf`, `${PREFIX}/report.pdf`];
  it.each(invalidWriteKeys)("rejects unsafe write key before all external side effects: %j", async key => {
    await expect(storagePut(key, PDF, "application/pdf")).rejects.toThrow(DENIED);
    expectNoStorageSideEffects();
  });
});

describe.each(reads)("$name Preview read boundary", ({ run }) => {
  const deniedKeys = [
    "private/analysis-results/123/saju.pdf",
    `${HOST}private/analysis-results/123/saju.pdf`,
    `${HOST}private/production/customer.pdf`,
    `${HOST}private/december-payment-preview/20261201_different/result.pdf`,
    `private/december-payment-preview/20261201_64587bff-other/result.pdf`,
    `${PREFIX.slice(0, -1)}-other/result.pdf`,
    PREFIX.slice(0, -1), PREFIX,
    `${HOST}${PREFIX}`, `${HOST}${PREFIX}..`, `${HOST}${PREFIX}./report.pdf`,
    `${HOST}${PREFIX}../production.pdf`, `${HOST}${PREFIX}nested/../../production.pdf`,
    `${HOST}${PREFIX}nested//report.pdf`, `${HOST}${PREFIX}report.pdf/`,
    `${HOST}${PREFIX}%2e%2e/production.pdf`, `${HOST}${PREFIX}%2E/production.pdf`,
    `${HOST}${PREFIX}%252e%252e/production.pdf`, `${HOST}${PREFIX}%25252e%25252e/production.pdf`,
    `${HOST}${PREFIX}nested%2f..%2fproduction.pdf`, `${HOST}${PREFIX}nested%5c..%5cproduction.pdf`,
    `${HOST}${PREFIX}%ZZ.pdf`, `${HOST}${PREFIX}report.pdf?secret=do-not-leak`, `${HOST}${PREFIX}report.pdf#hash`,
    `${HOST}${PREFIX}nested\\..\\production.pdf`, `${HOST}${PREFIX}report\n.pdf`,
    `${HOST}private/december-payment-preview/%32%30%32%36%31%32%30%31_64587bff/report.pdf`,
    `${PREFIX}../production.pdf`, `${PREFIX}nested/./report.pdf`, `${PREFIX}nested//report.pdf`,
    `${PREFIX}nested\\report.pdf`, `${PREFIX}%2e%2e/production.pdf`, `${PREFIX}%252e%252e/production.pdf`,
    `${PREFIX}report.pdf?secret=do-not-leak`, `/${PREFIX}../report.pdf`, `//${PREFIX}report.pdf`,
    `//synthetic.private.blob.vercel-storage.com/${PREFIX}report.pdf`,
    `e2e-local://${PREFIX}report.pdf`, `/manus-storage/${PREFIX}report.pdf`,
    `https://forge.example.invalid/${PREFIX}report.pdf`,
    `http://synthetic.private.blob.vercel-storage.com/${PREFIX}report.pdf`,
    `https://synthetic.public.blob.vercel-storage.com/${PREFIX}report.pdf`,
    `https://synthetic.blob.vercel-storage.com/${PREFIX}report.pdf`,
    `https://synthetic.private.blob.vercel-storage.com.evil.invalid/${PREFIX}report.pdf`,
    `https://user:secret@synthetic.private.blob.vercel-storage.com/${PREFIX}report.pdf`,
    `https://synthetic.private.blob.vercel-storage.com:443/${PREFIX}report.pdf`,
    `https://synthetic.private.blob.vercel-storage.com\\@evil.invalid/${PREFIX}report.pdf`,
    `https:////synthetic.private.blob.vercel-storage.com/${PREFIX}report.pdf`, "", "/", ".", "..",
  ];
  it.each(deniedKeys)("rejects unsafe/outside read before SDK, auth, fetch or fs: %j", async key => {
    const error = await run(key).then(() => undefined, (caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(DENIED);
    expectNoStorageSideEffects();
  });

  it.each([STORED_URL, STORED_KEY, `/${STORED_KEY}`])("accepts an existing persisted object in the exact stable prefix: %s", async key => {
    await run(key);
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.readFile).not.toHaveBeenCalled();
    expect(mocks.writeFile).not.toHaveBeenCalled();
  });
});

describe("December Preview allowed private Blob roundtrip", () => {
  it("reads the upload's opaque URL as bytes and issues a short-lived private signed URL", async () => {
    const stored = await storagePut("private/analysis-results/123/saju.pdf", PDF, "application/pdf");
    const pathname = stored.key.slice(HOST.length);
    await expect(storageGetBuffer(stored.key)).resolves.toEqual(PDF);
    expect(mocks.get).toHaveBeenCalledWith(stored.key, { access: "private", useCache: false,
      oidcToken: "synthetic-request-oidc", storeId: "synthetic-preview-store" });
    const before = Date.now();
    await expect(storageGetSignedUrl(stored.key)).resolves.toBe("https://signed.example.invalid/preview-pdf");
    const signedOptions = mocks.issueSignedToken.mock.calls[0][0];
    expect(signedOptions).toMatchObject({ pathname, operations: ["get"],
      oidcToken: "synthetic-request-oidc", storeId: "synthetic-preview-store" });
    expect(signedOptions.validUntil).toBeGreaterThanOrEqual(before + 5 * 60 * 1000);
    expect(signedOptions.validUntil).toBeLessThanOrEqual(Date.now() + 5 * 60 * 1000);
    expect(mocks.presignUrl).toHaveBeenCalledWith("synthetic-short-lived-token", {
      operation: "get", pathname, access: "private", validUntil: signedOptions.validUntil,
    });
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.readFile).not.toHaveBeenCalled();
  });

  it("uses only the SDK for normalized-key reads and signing (never Forge fetch)", async () => {
    await expect(storageGetBuffer(`/${STORED_KEY}`)).resolves.toEqual(PDF);
    expect(mocks.get).toHaveBeenCalledWith(STORED_KEY, expect.objectContaining({ access: "private" }));
    await storageGetSignedUrl(STORED_KEY);
    expect(mocks.issueSignedToken).toHaveBeenCalledWith(expect.objectContaining({ pathname: STORED_KEY }));
    await expect(storageGet(STORED_KEY)).resolves.toEqual({ key: STORED_KEY, url: `/manus-storage/${STORED_KEY}` });
    await expect(storageGet(STORED_URL)).resolves.toEqual({ key: STORED_URL, url: `/manus-storage/${STORED_URL}` });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("uses the same fixed namespace after module reload / deployment revisit", async () => {
    const stored = await storagePut("private/analysis-results/123/saju.pdf", PDF);
    vi.resetModules();
    const revisitedStorage = await import("../server/storage");
    await expect(revisitedStorage.storageGetBuffer(stored.key)).resolves.toEqual(PDF);
    await revisitedStorage.storageGetSignedUrl(stored.key);
    expect(mocks.issueSignedToken).toHaveBeenCalledWith(expect.objectContaining({
      pathname: stored.key.slice(HOST.length),
    }));
  });

  it("supports opaque URL-encoded Unicode filenames without interpreting encoded path separators", async () => {
    const path = `${PREFIX}결과.pdf`;
    const url = `${HOST}${PREFIX}${encodeURIComponent("결과.pdf")}`;
    await storageGetSignedUrl(url);
    expect(mocks.issueSignedToken).toHaveBeenCalledWith(expect.objectContaining({ pathname: path }));
    await expect(storageGetBuffer(url)).resolves.toEqual(PDF);
    expect(mocks.get).toHaveBeenCalledWith(url, expect.any(Object));
  });

  it.each([null, { statusCode: 404 }, { statusCode: 200, stream: null }])("retains private read failure handling: %j", async result => {
    mocks.get.mockResolvedValue(result);
    await expect(storageGetBuffer(STORED_URL)).rejects.toThrow("PRIVATE_PDF_READ_FAILED");
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});

describe("December Preview backend fail-closed behavior", () => {
  const invalidConfigurations = [
    { name: "unconfigured", blob: false, forge: false, local: false },
    { name: "Forge only", blob: false, forge: true, local: false },
    { name: "local E2E only", blob: false, forge: false, local: true },
    { name: "local E2E plus Blob", blob: true, forge: false, local: true },
    { name: "local E2E plus Forge and Blob", blob: true, forge: true, local: true },
  ];
  describe.each(invalidConfigurations)("$name", ({ blob, forge, local }) => {
    beforeEach(() => {
      vi.stubEnv("BLOB_STORE_ID", blob ? "synthetic-preview-store" : undefined);
      vi.stubEnv("BUILT_IN_FORGE_API_URL", forge ? "https://forge.example.invalid/" : undefined);
      vi.stubEnv("BUILT_IN_FORGE_API_KEY", forge ? "synthetic-forge-key" : undefined);
      vi.stubEnv("HUSIM_E2E_LOCAL_STORAGE_DIR", local ? "/must-never-be-accessed" : undefined);
      vi.stubEnv("HUSIM_DISABLE_EMAIL_DELIVERY", local ? "1" : undefined);
    });
    it("does not resolve to a fallback backend", () => {
      expect(() => resolveStorageBackend()).toThrow(DENIED);
      expectNoStorageSideEffects();
    });
    it("rejects write before filesystem or network calls", async () => {
      await expect(storagePut("private/analysis-results/123/saju.pdf", PDF)).rejects.toThrow(DENIED);
      expectNoStorageSideEffects();
    });
    it.each(reads)("rejects $name even for an allowed fixed-prefix object", async ({ run }) => {
      await expect(run(STORED_URL)).rejects.toThrow(DENIED);
      expectNoStorageSideEffects();
    });
  });

  it("still chooses Blob when legacy Forge credentials also exist", () => {
    vi.stubEnv("BUILT_IN_FORGE_API_URL", "https://forge.example.invalid/");
    vi.stubEnv("BUILT_IN_FORGE_API_KEY", "synthetic-forge-key");
    expect(resolveStorageBackend()).toBe("vercel_blob");
    expectNoStorageSideEffects();
  });

  it("accepts configured Blob static-token auth without requiring a request OIDC token", async () => {
    vi.stubEnv("BLOB_STORE_ID", undefined);
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", "synthetic-blob-token");
    mocks.oidc.mockReturnValue(undefined);
    expect(resolveStorageBackend()).toBe("vercel_blob");
    await storagePut("private/analysis-results/123/saju.pdf", PDF);
    expect(mocks.put.mock.calls[0][2]).toEqual({ access: "private", addRandomSuffix: true,
      contentType: "application/octet-stream" });
    await expect(storageGetBuffer(STORED_URL)).resolves.toEqual(PDF);
  });
});

describe("non-Preview behavior and interface preservation", () => {
  beforeEach(() => vi.stubEnv("HUSIM_DECEMBER_PAYMENT_PREVIEW", undefined));

  it.each([undefined, "0", "true", "01"])("does not apply the new namespace without the exact marker=1: %j", async marker => {
    vi.stubEnv("HUSIM_DECEMBER_PAYMENT_PREVIEW", marker);
    await storagePut("/private/analysis-results/123/saju.pdf", PDF, "application/pdf");
    expect(mocks.put.mock.calls[0][0]).toMatch(/^private\/analysis-results\/123\/saju_[a-f0-9]{8}\.pdf$/);
    expect(mocks.put.mock.calls[0][0]).not.toContain(PREFIX);
  });

  it("keeps the old storageGet interface and leading-slash normalization", async () => {
    await expect(storageGet("///legacy/result.pdf")).resolves.toEqual({ key: "legacy/result.pdf", url: "/manus-storage/legacy/result.pdf" });
    expectNoStorageSideEffects();
  });

  it("continues reading and signing a production Blob URL with no Preview restriction", async () => {
    const oldUrl = `${HOST}private/analysis-results/old/customer.pdf`;
    await expect(storageGetBuffer(oldUrl)).resolves.toEqual(PDF);
    await storageGetSignedUrl(oldUrl);
    expect(mocks.get).toHaveBeenCalledWith(oldUrl, expect.objectContaining({ access: "private" }));
    expect(mocks.issueSignedToken).toHaveBeenCalledWith(expect.objectContaining({ pathname: "private/analysis-results/old/customer.pdf" }));
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("retains isolated local E2E upload/read rather than forcing Blob", async () => {
    vi.stubEnv("HUSIM_E2E_LOCAL_STORAGE_DIR", "/mock-e2e");
    vi.stubEnv("HUSIM_DISABLE_EMAIL_DELIVERY", "1");
    expect(resolveStorageBackend()).toBe("local_e2e");
    const stored = await storagePut("/private/old/result.pdf", PDF, "application/pdf");
    expect(stored.key).toMatch(/^private\/old\/result_[a-f0-9]{8}\.pdf$/);
    expect(stored.url).toBe(`e2e-local://${stored.key}`);
    expect(mocks.writeFile).toHaveBeenCalledWith(`/mock-e2e/${stored.key}`, PDF);
    await expect(storageGetBuffer(stored.key)).resolves.toEqual(PDF);
    expect(mocks.readFile).toHaveBeenCalledWith(`/mock-e2e/${stored.key}`);
    expect(mocks.put).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("retains Forge presign/upload/download with entirely mocked fetch calls", async () => {
    vi.stubEnv("BLOB_STORE_ID", undefined);
    vi.stubEnv("BUILT_IN_FORGE_API_URL", "https://forge.example.invalid/");
    vi.stubEnv("BUILT_IN_FORGE_API_KEY", "synthetic-forge-key");
    expect(resolveStorageBackend()).toBe("manus_forge");
    mocks.fetch
      .mockResolvedValueOnce({ ok: true, json: async () => ({ url: "https://s3.example.invalid/upload" }) })
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ url: "https://s3.example.invalid/download" }) })
      .mockResolvedValueOnce({ ok: true, arrayBuffer: async () => PDF });
    const stored = await storagePut("/legacy/result.pdf", PDF, "application/pdf");
    expect(stored.key).toMatch(/^legacy\/result_[a-f0-9]{8}\.pdf$/);
    expect(stored.url).toBe(`/manus-storage/${stored.key}`);
    const presignPut = mocks.fetch.mock.calls[0][0] as URL;
    expect(presignPut.origin).toBe("https://forge.example.invalid");
    expect(presignPut.pathname).toBe("/v1/storage/presign/put");
    expect(presignPut.searchParams.get("path")).toBe(stored.key);
    await expect(storageGetBuffer(stored.key)).resolves.toEqual(PDF);
    const presignGet = mocks.fetch.mock.calls[2][0] as URL;
    expect(presignGet.pathname).toBe("/v1/storage/presign/get");
    expect(presignGet.searchParams.get("path")).toBe(stored.key);
    expect(mocks.fetch.mock.calls[3][0]).toBe("https://s3.example.invalid/download");
    expect(mocks.put).not.toHaveBeenCalled();
    expect(mocks.get).not.toHaveBeenCalled();
    expect(mocks.readFile).not.toHaveBeenCalled();
  });

  it("keeps pure backend resolution for existing environments", () => {
    expect(resolveStorageBackend({})).toBe("unconfigured");
    expect(resolveStorageBackend({ BUILT_IN_FORGE_API_URL: "url", BUILT_IN_FORGE_API_KEY: "key" })).toBe("manus_forge");
    expect(resolveStorageBackend({ BLOB_STORE_ID: "id" })).toBe("vercel_blob");
    expect(resolveStorageBackend({ BLOB_READ_WRITE_TOKEN: "token" })).toBe("vercel_blob");
    expect(resolveStorageBackend({ BLOB_STORE_ID: "id", HUSIM_E2E_LOCAL_STORAGE_DIR: "/mock", HUSIM_DISABLE_EMAIL_DELIVERY: "1" })).toBe("local_e2e");
    expectNoStorageSideEffects();
  });
});

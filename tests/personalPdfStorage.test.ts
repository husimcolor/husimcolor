import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createPersonalPdfStorageGate, requestStoredPersonalPdf } from "../lib/personal-pdf-storage";

describe("개인 PDF 주문별 보관 제어 — 외부 API/DB/PDF 생성 없음", () => {
  it("입력이 부족하면 요청 없이 보관 미완료를 표시한다", async () => {
    const gate = createPersonalPdfStorageGate();
    const buildPayload = vi.fn();
    const store = vi.fn();
    const onStatus = vi.fn();
    expect(await gate({ analysisRunId: 1, hasCompleteInput: false, buildPayload, store, onStatus })).toBe(false);
    expect(onStatus).toHaveBeenCalledWith("incomplete-input");
    expect(buildPayload).not.toHaveBeenCalled();
    expect(store).not.toHaveBeenCalled();
  });

  it("payload 예외도 표시하며 성공으로 잠그지 않는다", async () => {
    const gate = createPersonalPdfStorageGate();
    const onStatus = vi.fn();
    const store = vi.fn().mockResolvedValue({});
    expect(await gate({ analysisRunId: 1, hasCompleteInput: true, buildPayload: () => { throw new Error("private"); }, store, onStatus })).toBe(false);
    expect(onStatus).toHaveBeenLastCalledWith("payload-build-failed");
    expect(store).not.toHaveBeenCalled();
    expect(await gate({ analysisRunId: 1, hasCompleteInput: true, buildPayload: () => ({}), store, onStatus })).toBe(true);
    expect(onStatus).toHaveBeenLastCalledWith("stored");
    expect(JSON.stringify(onStatus.mock.calls)).not.toContain("private");
  });

  it("저장 요청 실패를 표시하고 이후 같은 run의 시도는 막지 않는다", async () => {
    const gate = createPersonalPdfStorageGate();
    const store = vi.fn().mockRejectedValueOnce(new Error("secret")).mockResolvedValueOnce({});
    const onStatus = vi.fn();
    const input = { analysisRunId: 1, hasCompleteInput: true, buildPayload: () => ({}), store, onStatus };
    expect(await gate(input)).toBe(false);
    expect(onStatus).toHaveBeenLastCalledWith("storage-request-failed");
    expect(await gate(input)).toBe(true);
    expect(store).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(onStatus.mock.calls)).not.toContain("secret");
  });

  it("동시에 들어온 같은 run은 한 저장만 진행한다", async () => {
    const gate = createPersonalPdfStorageGate();
    let finish!: () => void;
    const store = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    const input = { analysisRunId: 1, hasCompleteInput: true, buildPayload: () => ({}), store, onStatus: vi.fn() };
    const first = gate(input);
    expect(await gate(input)).toBe(false);
    finish();
    expect(await first).toBe(true);
    expect(store).toHaveBeenCalledTimes(1);
  });

  it("성공은 run별로 보존하여 재렌더 요청을 중복하지 않는다", async () => {
    const gate = createPersonalPdfStorageGate();
    const store = vi.fn().mockResolvedValue({});
    const input = { analysisRunId: 1, hasCompleteInput: true, buildPayload: () => ({}), store, onStatus: vi.fn() };
    expect(await gate(input)).toBe(true);
    expect(await gate(input)).toBe(false);
    expect(await gate({ ...input, analysisRunId: 2 })).toBe(true);
    expect(await gate(input)).toBe(false);
    expect(store).toHaveBeenCalledTimes(2);
  });

  it("Chrome도 HEAD 성공 후 기존 저장 URL만 요청한다", async () => {
    const head = vi.fn().mockResolvedValue(true);
    const requestDownload = vi.fn().mockReturnValue(true);
    expect(await requestStoredPersonalPdf({ url: "/private-existing", head, requestDownload })).toBe(true);
    expect(head).toHaveBeenCalledWith("/private-existing");
    expect(requestDownload).toHaveBeenCalledWith("/private-existing");
  });

  it.each([false, "throw"])("저장본 없음/HEAD 오류에서는 재생성이나 다운로드를 하지 않는다: %s", async (result) => {
    const head = result === "throw" ? vi.fn().mockRejectedValue(new Error("private")) : vi.fn().mockResolvedValue(false);
    const requestDownload = vi.fn();
    expect(await requestStoredPersonalPdf({ url: "/private-existing", head, requestDownload })).toBe(false);
    expect(requestDownload).not.toHaveBeenCalled();
  });

  it("브라우저 다운로드 요청 실패를 완료로 표시하지 않는다", async () => {
    expect(await requestStoredPersonalPdf({ url: "/private-existing", head: async () => true, requestDownload: () => false })).toBe(false);
  });

  it("유료 결과 재열람은 payload 생성·POST 이전에 종료하고 무표시 catch가 없다", () => {
    const source = readFileSync(resolve(process.cwd(), "app/(tabs)/premium-result.tsx"), "utf8");
    const download = source.slice(source.indexOf("const handlePdfDownload"), source.indexOf("const handleShare"));
    const paidBlock = download.slice(download.indexOf("if (isPaidResult)"), download.indexOf("const colorFlowDescription"));
    expect(paidBlock).toContain("requestStoredPersonalPdf");
    expect(paidBlock).toContain("return;");
    expect(paidBlock).not.toContain("submitServerPdfDownload");
    expect(paidBlock).not.toContain("mutateAsync");
    expect(paidBlock).not.toContain("buildPremiumPdfDownloadPayload");
    expect(source).not.toContain("automaticPdfDeliveryStartedRef");
    expect(source).not.toContain("queuePaidResultPdf().catch(() => undefined)");
    expect(source).toContain("personalPdfStorageMessage");
  });
});

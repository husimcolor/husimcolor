export type PersonalPdfStorageStatus =
  | "incomplete-input"
  | "payload-build-failed"
  | "storage-request-failed"
  | "stored";

/** Tracks only storage attempts, not payment, analysis, email, or PDF generation. */
export function createPersonalPdfStorageGate() {
  const inFlightRuns = new Set<number>();
  const storedRuns = new Set<number>();

  return async <Payload>(input: {
    analysisRunId: number;
    hasCompleteInput: boolean;
    buildPayload: () => Payload;
    store: (payload: Payload) => Promise<unknown>;
    onStatus: (status: PersonalPdfStorageStatus) => void;
  }): Promise<boolean> => {
    const runId = input.analysisRunId;
    if (storedRuns.has(runId) || inFlightRuns.has(runId)) return false;
    if (!input.hasCompleteInput) {
      input.onStatus("incomplete-input");
      return false;
    }
    inFlightRuns.add(runId);
    let stage: PersonalPdfStorageStatus = "payload-build-failed";
    try {
      const payload = input.buildPayload();
      stage = "storage-request-failed";
      await input.store(payload);
      storedRuns.add(runId);
      input.onStatus("stored");
      return true;
    } catch {
      // Never publish a raw exception: it can contain a token or report content.
      input.onStatus(stage);
      return false;
    } finally {
      inFlightRuns.delete(runId);
    }
  };
}

/** Read an already stored PDF only. This function has no generation or storage fallback. */
export async function requestStoredPersonalPdf(input: {
  url: string;
  head: (url: string) => Promise<boolean>;
  requestDownload: (url: string) => boolean;
}): Promise<boolean> {
  try {
    if (!(await input.head(input.url))) return false;
    return input.requestDownload(input.url);
  } catch {
    return false;
  }
}

/** Server-only safety switch: never depend on VERCEL_ENV for this deny gate. */
export function isDecemberPaymentPreview(): boolean {
  return process.env.HUSIM_DECEMBER_PAYMENT_PREVIEW === "1";
}

export class DecemberPaymentPreviewEmailDisabledError extends Error {
  readonly code = "HUSIM_DECEMBER_PAYMENT_PREVIEW_EMAIL_DISABLED";

  constructor() {
    super("HUSIM_DECEMBER_PAYMENT_PREVIEW_EMAIL_DISABLED");
    this.name = "DecemberPaymentPreviewEmailDisabledError";
  }
}

export function assertDecemberPaymentPreviewEmailAllowed(): void {
  if (isDecemberPaymentPreview()) {
    throw new DecemberPaymentPreviewEmailDisabledError();
  }
}

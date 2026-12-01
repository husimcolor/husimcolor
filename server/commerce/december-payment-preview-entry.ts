import { createHash } from "node:crypto";
import { initializeDecemberPaymentPreview, DecemberPaymentPreviewBootstrapError } from "./december-payment-preview-bootstrap";

// This entire branch is Preview-only; never merge or promote this entry to Production.
// Execute before dotenv, env snapshots, DB clients, or any application modules.
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
if (
  process.env.VERCEL_ENV !== "preview" ||
  process.env.VERCEL_REGION !== "icn1" ||
  sha256(process.env.TOSS_TEST_CLIENT_KEY || "") !== "8570041ed35eddc6e1990d5248368598a19bac2fbabe4999e6ffbbb18e7e688c" ||
  sha256(process.env.TOSS_TEST_SECRET_KEY || "") !== "4a04674ce1a418ec510d552436c0459f6d63482169a9e00a3885402372564abe" ||
  sha256(process.env.BLOB_STORE_ID || "") !== "40f02332a02e3a016e61e53ac5fe2de9f35abe6159066e44ecbdd85d44f9f303"
) {
  throw new DecemberPaymentPreviewBootstrapError();
}
initializeDecemberPaymentPreview();
process.env.COMMERCE_PUBLIC_PAID_ANALYSIS_ENABLED = "true";
process.env.HUSIM_DECEMBER_TOSS_TEST_ONLY = "1";
process.env.HUSIM_E2E_LOCAL_DB = "";

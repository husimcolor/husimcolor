import { afterEach, describe, expect, it, vi } from 'vitest';
import { getTossTestClientConfig, isTossTestPaymentEnabled } from '../server/commerce/toss-test-provider';
import { isExplicitTestPaymentRuntime } from '../server/commerce/test-runtime';

function setup() {
  for (const [key,value] of Object.entries({ NODE_ENV:'production', VERCEL_ENV:'preview', VERCEL_REGION:'icn1', HUSIM_DECEMBER_PAYMENT_PREVIEW:'1', HUSIM_DECEMBER_TOSS_TEST_ONLY:'1', COMMERCE_TEST_MODE:'false', COMMERCE_PRODUCTION_TEST_MODE:'false', TOSS_TEST_CLIENT_KEY:'test_ck_synthetic', TOSS_TEST_SECRET_KEY:'test_sk_synthetic' })) vi.stubEnv(key,value);
}
afterEach(() => vi.unstubAllEnvs());
describe('dedicated December Preview real Toss sandbox only', () => {
  it('enables real provider without enabling simulator runtime', () => {
    setup(); expect(isTossTestPaymentEnabled()).toBe(true); expect(isExplicitTestPaymentRuntime()).toBe(false);
    expect(getTossTestClientConfig()).toEqual({clientKey:'test_ck_synthetic'});
  });
  it.each([
    ['VERCEL_ENV','production'], ['VERCEL_ENV','development'], ['VERCEL_REGION','iad1'],
    ['HUSIM_DECEMBER_PAYMENT_PREVIEW',''], ['HUSIM_DECEMBER_TOSS_TEST_ONLY',''],
    ['TOSS_TEST_CLIENT_KEY',''], ['TOSS_TEST_SECRET_KEY',''],
  ])('rejects missing or wrong dedicated guard %s=%s', (key,value) => {
    setup(); vi.stubEnv(key,value); expect(isTossTestPaymentEnabled()).toBe(false); expect(isExplicitTestPaymentRuntime()).toBe(false);
  });
  it('preserves preexisting explicitly enabled non-dedicated Preview provider', () => {
    setup(); vi.stubEnv('HUSIM_DECEMBER_PAYMENT_PREVIEW',''); vi.stubEnv('HUSIM_DECEMBER_TOSS_TEST_ONLY',''); vi.stubEnv('COMMERCE_TEST_MODE','true');
    expect(isTossTestPaymentEnabled()).toBe(true);
  });
});

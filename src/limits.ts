/** Limits from https://shopify.dev/docs/api/functions/2026-10, checked 2026-12-26. */
export const LIMITS = {
  /** These three grow with the cart. See `scaleFactor`. */
  instructions: 11_000_000,
  inputBytes: 128_000,
  outputBytes: 40_000,

  memoryKiB: 10 * 1024,
  moduleBytes: 256 * 1024,
  /** Longer logs are truncated. They don't fail the function. */
  logBytes: 1_000,

  queryCost: 30,
  queryBytes: 3_000,
  listItems: 100,
} as const;

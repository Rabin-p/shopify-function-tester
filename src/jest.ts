import type {} from "expect";

import { matchers } from "./matchers.js";
import type { FunctionMatchers } from "./matchers.js";

const jestExpect = (
  globalThis as { expect?: { extend?: (matchers: object) => void } }
).expect;

if (typeof jestExpect?.extend !== "function") {
  throw new Error(
    'Import "shopify-function-tester/jest" from a test or from setupFilesAfterEnv. With injectGlobals off, call expect.extend(matchers) instead.',
  );
}
jestExpect.extend(matchers);

// For `import { expect } from "@jest/globals"`.
declare module "expect" {
  interface Matchers<R extends void | Promise<void>, T = unknown>
    extends FunctionMatchers<R> {}
}

// For the global `expect` from @types/jest.
declare global {
  namespace jest {
    interface Matchers<R, T = {}> extends FunctionMatchers<R> {}
  }
}

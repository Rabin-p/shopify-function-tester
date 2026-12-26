import { expect } from "vitest";

import { matchers } from "./matchers.js";
import type { FunctionMatchers } from "./matchers.js";

expect.extend(matchers);

declare global {
  namespace Chai {
    // Vitest's `Matchers` type changes between majors, but this one is stable.
    interface Assertion extends FunctionMatchers {}
  }
}

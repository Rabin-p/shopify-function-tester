// Compiled by `npm run typecheck`, never run.
import { expect } from "@jest/globals";

import type { FunctionRun } from "../../src/index.js";
import "../../src/jest.js";

declare const run: FunctionRun;
expect(run).toBeWithinLimits();
expect(run).not.toUseLessThan("80%");
// @ts-expect-error A budget is a number or a percentage.
expect(run).toUseLessThan("eighty");

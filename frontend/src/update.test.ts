import { test } from "node:test";
import assert from "node:assert/strict";
import { newerVersion } from "./update.ts";

test("only notify for newer stable releases", () => {
  assert.equal(newerVersion("0.3.9", "v0.3.10"), "0.3.10");
  assert.equal(newerVersion("0.3.10", "v0.3.10"), null);
  assert.equal(newerVersion("1.0.0", "v0.9.99"), null);
  assert.equal(newerVersion("0.3.9", "v0.4.0-beta"), null);
  assert.equal(newerVersion("0.3.9", undefined), null);
});

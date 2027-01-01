import assert from "node:assert/strict";
import test from "node:test";
import { mapAcpStatus } from "./acpStatus.ts";

test("completed tool updates with an error message are failures", () => {
  assert.equal(
    mapAcpStatus(
      "completed",
      "Error: Failed to edit, could not find the string to replace."
    ),
    "failed"
  );
  assert.equal(mapAcpStatus("completed", "Edited successfully"), "completed");
});

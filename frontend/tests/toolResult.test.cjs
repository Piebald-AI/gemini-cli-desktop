const test = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("./support/uiHarness.cjs");

test("default renderer displays every MCP text block in order", () => {
  const { DefaultRenderer } = harness().load(
    "components/renderers/DefaultRenderer"
  );
  const content = [
    { type: "text", text: "<div>Analysis</div>".repeat(5) },
    { type: "text", text: "Final paragraph" },
  ];
  const result = DefaultRenderer({
    toolCall: { name: "pp_structurev3", result: { content } },
  });
  assert.equal(
    result.props.children[1].props.children,
    content[0].text + "\nFinal paragraph"
  );
});

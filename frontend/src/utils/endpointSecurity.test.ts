import assert from "node:assert/strict";
import test from "node:test";

import {
  insecureEndpointWarning,
  isInsecureEndpoint,
} from "./endpointSecurity.ts";

test("endpoint is insecure only over non-HTTPS to a non-loopback host", () => {
  for (const url of [
    "https://llm.corp",
    "https://10.0.0.5:4000",
    "http://localhost:4000",
    " http://LOCALHOST/v1 ",
    "http://proxy.localhost:4000",
    "http://127.0.0.1:4000",
    "http://127.8.9.10",
    "http://[::1]:4000",
    "not a url",
  ]) {
    assert.equal(isInsecureEndpoint(url), false, url);
  }
  for (const url of [
    "http://llm.corp",
    "http://10.0.0.5:4000",
    "http://localhost.evil.com",
    "http://127.0.0.1.nip.io",
    "http://0.0.0.0:4000",
  ]) {
    assert.equal(isInsecureEndpoint(url), true, url);
  }
});

test("scheme-relative endpoints inherit the page transport", () => {
  const url = "//llm.corp/v1";
  assert.equal(isInsecureEndpoint(url, "http://app.corp/"), true);
  assert.equal(isInsecureEndpoint(url, "https://app.corp/"), false);
  assert.equal(isInsecureEndpoint("//localhost/v1", "http://app.corp/"), false);
});

test("insecure endpoint warning names the provider", () => {
  assert.match(insecureEndpointWarning("LiteLLM"), /^Your LiteLLM API key /);
});

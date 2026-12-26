/**
 * Whether a credential sent to this URL would cross the network in clear
 * text: any non-HTTPS scheme to a host that is not loopback. An unparseable
 * URL is not flagged; the request fails on its own.
 */
export function isInsecureEndpoint(url: string, pageBase?: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url.trim(), pageBase);
  } catch {
    return false;
  }
  if (parsed.protocol === "https:") return false;
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const loopback =
    host === "localhost" ||
    host.endsWith(".localhost") ||
    /^127(\.\d{1,3}){3}$/.test(host) ||
    host === "::1";
  return !loopback;
}

/** The warning shown when an API key is about to go to an insecure endpoint. */
export function insecureEndpointWarning(providerLabel: string): string {
  return `Your ${providerLabel} API key is being sent over unencrypted HTTP. Use HTTPS unless the server is on a trusted network.`;
}

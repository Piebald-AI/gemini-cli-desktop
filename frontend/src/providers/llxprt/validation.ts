/**
 * What may reach the LLxprt command line.
 *
 * The model and base URL are passed to the CLI as arguments, through
 * `cmd.exe` on Windows and `sh` elsewhere. The backend quotes both and
 * enforces these same rules (`crates/backend/src/session/llxprt.rs`); checking here too lets the
 * UI explain the problem and keeps unusable catalogue ids out of the picker.
 *
 * Both sides are allowlists rather than lists of dangerous characters, and
 * both run `validation-cases.json`.
 */

export const MAX_MODEL_ID_LENGTH = 256;
export const MAX_BASE_URL_LENGTH = 2048;

/**
 * ASCII letters and digits first, so an id can never be read as a flag
 * (`--yolo`) or a path; then only characters seen in real model ids. None
 * of them means anything to `sh` inside single quotes or to `cmd.exe`
 * inside double quotes.
 */
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/@+=,~![\]-]*$/;

/**
 * URL characters without query, fragment or credentials (`? # & @`) and
 * without anything a shell would interpret. `%` stays for percent-encoding;
 * `[ ]` for IPv6 hosts.
 */
const BASE_URL_CHARS = /^[A-Za-z0-9._~:/%[\]+=,-]+$/;

/** Why a model id is rejected, or undefined if it is acceptable. */
export function modelIdError(model: string): string | undefined {
  if (model.length > MAX_MODEL_ID_LENGTH) {
    return `Model ids can be at most ${MAX_MODEL_ID_LENGTH} characters.`;
  }
  if (!MODEL_ID.test(model)) {
    return "Model ids must start with a letter or digit and may only contain letters, digits and . _ - : / @ + = , ~ ! [ ]";
  }
  return undefined;
}

export function isValidModelId(model: string): boolean {
  return modelIdError(model) === undefined;
}

/** Why a base URL is rejected, or undefined if it is acceptable. */
export function baseUrlError(baseUrl: string): string | undefined {
  if (baseUrl.length > MAX_BASE_URL_LENGTH) {
    return `Base URLs can be at most ${MAX_BASE_URL_LENGTH} characters.`;
  }
  if (!BASE_URL_CHARS.test(baseUrl)) {
    return "Base URLs may not contain spaces, credentials, a query (?), a fragment (#) or shell characters.";
  }
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return `"${baseUrl}" is not a valid URL.`;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return "Base URLs must start with http:// or https://";
  }
  if (!url.hostname) {
    return "Base URLs must name a host.";
  }
  return undefined;
}

export function isValidBaseUrl(baseUrl: string): boolean {
  return baseUrlError(baseUrl) === undefined;
}

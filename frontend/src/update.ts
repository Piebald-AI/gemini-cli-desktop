export function newerVersion(current: string, tag: unknown): string | null {
  if (typeof tag !== "string") return null;
  const version = tag.replace(/^v/, "");
  const stable = /^\d+\.\d+\.\d+$/;
  if (!stable.test(version) || !stable.test(current)) return null;

  const installed = current.split(".").map(Number);
  for (const [index, part] of version.split(".").entries()) {
    const difference = Number(part) - installed[index];
    if (difference !== 0) return difference > 0 ? version : null;
  }
  return null;
}

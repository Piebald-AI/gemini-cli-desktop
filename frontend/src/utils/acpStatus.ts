import type { ToolCall } from "./toolCallParser";

export function mapAcpStatus(
  acpStatus: string | undefined,
  result?: unknown
): ToolCall["status"] {
  if (!acpStatus) {
    return "pending";
  }
  switch (acpStatus) {
    case "pending":
      return "pending";
    case "in_progress":
      return "running";
    case "completed":
      return typeof result === "string" &&
        result.trimStart().startsWith("Error:")
        ? "failed"
        : "completed";
    case "failed":
      return "failed";
    default:
      return "pending";
  }
}

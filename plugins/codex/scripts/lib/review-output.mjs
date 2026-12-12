// Validate at the job boundary so JSON, stored results and text agree.
const nonempty = value => typeof value === "string" && value.trim().length > 0;

export function validateReviewResultShape(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return "Expected a top-level JSON object.";
  if (!["approve", "needs-attention", "inconclusive"].includes(data.verdict)) return "Invalid review verdict.";
  if (!nonempty(data.summary)) return "Missing review summary.";
  if (!Array.isArray(data.findings)) return "Missing array `findings`.";
  if (!Array.isArray(data.next_steps) || !data.next_steps.every(nonempty)) return "Invalid next steps.";
  if (Object.keys(data).length !== 4) return "Unexpected review fields.";
  if ((data.verdict === "needs-attention") !== (data.findings.length > 0)) {
    return "The verdict must be needs-attention exactly when findings are present.";
  }
  if (data.verdict === "inconclusive" && !data.next_steps.length) return "Missing verification step.";
  for (const [index, finding] of data.findings.entries()) {
    if (!finding || Object.keys(finding).length !== 8 ||
        !["critical", "high", "medium", "low"].includes(finding.severity) ||
        ![finding.title, finding.body, finding.file].every(nonempty) ||
        typeof finding.recommendation !== "string" ||
        !Number.isSafeInteger(finding.line_start) || finding.line_start < 1 ||
        !Number.isSafeInteger(finding.line_end) || finding.line_end < finding.line_start ||
        !Number.isFinite(finding.confidence) || finding.confidence < 0 || finding.confidence > 1) {
      return `Invalid finding at index ${index}.`;
    }
  }
  return null;
}

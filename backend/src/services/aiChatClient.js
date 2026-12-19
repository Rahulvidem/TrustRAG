import { config } from "../config/env.js";

const requestTimeoutMs = 120_000;

function serviceError(message, status = 503) {
  const error = new Error(message);
  error.status = status;
  return error;
}

export async function askAiQuestion(
  {
    organizationId,
    authorizedDocumentIds,
    question,
  },
  { fetchImpl = fetch } = {},
) {
  const key = config.aiServiceApiKey;
  if (Buffer.byteLength(key, "utf8") < 32) {
    throw serviceError("AI_SERVICE_API_KEY must be configured with at least 32 bytes.");
  }

  let response;
  try {
    response = await fetchImpl(`${config.aiServiceUrl}/internal/v1/chat/ask`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Internal-Service-Key": key,
      },
      body: JSON.stringify({
        organization_id: organizationId,
        authorized_document_ids: authorizedDocumentIds,
        question,
      }),
      signal: AbortSignal.timeout(requestTimeoutMs),
    });
  } catch {
    throw serviceError("The AI chat service could not be reached.");
  }

  if (!response.ok) {
    throw serviceError(
      response.status >= 500
        ? "The AI chat service is temporarily unavailable."
        : "The AI chat service rejected the request.",
      response.status >= 500 ? 503 : 502,
    );
  }

  let result;
  try {
    result = await response.json();
  } catch {
    throw serviceError("The AI chat service returned an invalid response.", 502);
  }

  if (
    !result
    || typeof result !== "object"
    || Array.isArray(result)
    || typeof result.answer !== "string"
    || !result.answer.trim()
    || !Array.isArray(result.evidence)
    || result.evidence.length > 20
    || new Set(
      result.evidence.map((item) => item?.evidence_id),
    ).size !== result.evidence.length
    || !["supported", "unsupported", "contradictory", "no_evidence"].includes(
      result.evidence_status,
    )
    || result.evidence.some((item) => (
      !item
      || typeof item.evidence_id !== "string"
      || !/^E[1-9]\d*$/.test(item.evidence_id)
      || typeof item.document_id !== "string"
      || !authorizedDocumentIds.includes(item.document_id)
      || (item.page_number !== null && (
        !Number.isInteger(item.page_number) || item.page_number < 1
      ))
      || !Number.isInteger(item.chunk_index)
      || item.chunk_index < 0
      || typeof item.text !== "string"
      || !item.text.trim()
      || item.text.length > 12_000
    ))
    || (result.evidence_status === "no_evidence" && result.evidence.length > 0)
    || (result.evidence_status === "supported" && result.evidence.length === 0)
    || (result.evidence_status === "contradictory" && result.evidence.length === 0)
  ) {
    throw serviceError("The AI chat service returned an invalid response.", 502);
  }

  return result;
}

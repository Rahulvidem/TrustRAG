import fs from "node:fs/promises";
import { config } from "../config/env.js";
import { getStoredFilePath } from "./documentStorage.js";

const requestTimeoutMs = 120_000;

function getServiceKeyError() {
  const error = new Error("AI_SERVICE_API_KEY is not configured on the backend.");
  error.status = 503;
  return error;
}

async function postJson(fetchImpl, url, key, payload) {
  let response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Internal-Service-Key": key,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(requestTimeoutMs),
    });
  } catch (error) {
    throw new Error("The AI service could not be reached.", { cause: error });
  }

  if (!response.ok) {
    throw new Error(`The AI service returned HTTP ${response.status}.`);
  }

  try {
    return await response.json();
  } catch (error) {
    throw new Error("The AI service returned an invalid response.", { cause: error });
  }
}

export async function processStoredDocument(
  document,
  { fetchImpl = fetch } = {},
) {
  const key = config.aiServiceApiKey;
  if (Buffer.byteLength(key, "utf8") < 32) {
    throw getServiceKeyError();
  }

  const filePath = getStoredFilePath(document.storageKey);
  const contents = await fs.readFile(filePath);
  const form = new FormData();
  form.append(
    "file",
    new Blob([contents]),
    document.originalName,
  );

  let extractionResponse;
  try {
    extractionResponse = await fetchImpl(
      `${config.aiServiceUrl}/internal/v1/documents/extract`,
      {
        method: "POST",
        headers: { "X-Internal-Service-Key": key },
        body: form,
        signal: AbortSignal.timeout(requestTimeoutMs),
      },
    );
  } catch (error) {
    throw new Error("The AI extraction service could not be reached.", { cause: error });
  }

  if (!extractionResponse.ok) {
    throw new Error(`The AI extraction service returned HTTP ${extractionResponse.status}.`);
  }

  let extraction;
  try {
    extraction = await extractionResponse.json();
  } catch (error) {
    throw new Error("The AI extraction service returned an invalid response.", { cause: error });
  }

  if (!Array.isArray(extraction.chunks) || extraction.chunks.length === 0) {
    throw new Error("The AI extraction service returned no indexable text chunks.");
  }

  const indexed = await postJson(
    fetchImpl,
    `${config.aiServiceUrl}/internal/v1/documents/index`,
    key,
    {
      organization_id: document.organizationId.toString(),
      document_id: document._id.toString(),
      chunks: extraction.chunks,
    },
  );

  if (indexed.document_id !== document._id.toString()) {
    throw new Error("The AI service indexed a different document than requested.");
  }
  if (indexed.indexed_chunks !== extraction.chunks.length) {
    throw new Error("The AI service indexed an unexpected number of chunks.");
  }

  return {
    chunkCount: indexed.indexed_chunks,
    pageCount: extraction.page_count ?? null,
  };
}

export async function removeIndexedDocument(
  document,
  { fetchImpl = fetch } = {},
) {
  const key = config.aiServiceApiKey;
  if (Buffer.byteLength(key, "utf8") < 32) {
    throw getServiceKeyError();
  }

  let result;
  try {
    result = await postJson(
      fetchImpl,
      `${config.aiServiceUrl}/internal/v1/documents/delete`,
      key,
      {
        organization_id: document.organizationId.toString(),
        document_id: document._id.toString(),
      },
    );
  } catch (error) {
    const serviceError = new Error(
      "The AI document index could not be updated; the document was not deleted.",
      { cause: error },
    );
    serviceError.status = 503;
    throw serviceError;
  }

  if (
    !result
    || typeof result !== "object"
    || result.document_id !== document._id.toString()
    || result.removed !== true
  ) {
    const error = new Error("The AI service did not confirm document vector removal.");
    error.status = 503;
    throw error;
  }
}

import axios from "axios";

const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || "/api",
  withCredentials: true,
  headers: { Accept: "application/json" },
});

export function getPayload(response) {
  return response?.data?.data ?? response?.data ?? {};
}

export function getApiError(error) {
  if (error.response?.data?.message) {
    return error.response.data.message;
  }

  const statusMessages = {
    401: "Please sign in to continue.",
    403: "Your account does not have permission to perform this action.",
    404: "The requested API route or item was not found.",
    413: "The uploaded file exceeds the server's size limit.",
    429: "Too many requests. Please wait a moment and try again.",
  };
  if (statusMessages[error.response?.status]) {
    return statusMessages[error.response.status];
  }

  if (error.code === "ERR_NETWORK") {
    return "Could not connect to the TrustRAG API. Start the backend and try again.";
  }

  return error.message || "Something went wrong. Please try again.";
}

export default api;

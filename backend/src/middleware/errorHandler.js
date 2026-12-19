function errorHandler(error, _request, response, _next) {
  const multerStatus = error.name === "MulterError"
    ? error.code === "LIMIT_FILE_SIZE" ? 413 : 400
    : null;
  const status = multerStatus || (
    Number.isInteger(error.status) && error.status >= 400 && error.status < 600
      ? error.status
      : 500
  );
  const message = error.name === "MulterError"
    ? error.code === "LIMIT_FILE_SIZE"
      ? "Each file must be 20 MB or smaller."
      : error.code === "LIMIT_FILE_COUNT"
        ? "Upload at most 10 files at a time."
        : "The uploaded files could not be accepted."
    : status === 500
      ? "An unexpected server error occurred."
      : error.message;

  if (status === 500) {
    console.error("Unhandled API error.", error.name || "Error");
  }

  response.status(status).json({
    success: false,
    message,
  });
}

export default errorHandler;

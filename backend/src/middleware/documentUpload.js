import { randomUUID } from "node:crypto";
import multer from "multer";
import path from "node:path";
import { ensurePrivateStorage } from "../services/documentStorage.js";

const maximumFileSize = 20 * 1024 * 1024;
const maximumFiles = 10;

const storage = multer.diskStorage({
  destination(_request, _file, callback) {
    ensurePrivateStorage()
      .then((directory) => callback(null, directory))
      .catch(callback);
  },
  filename(_request, file, callback) {
    const extension = path.extname(file.originalname).toLowerCase();
    callback(null, `${randomUUID()}${extension}`);
  },
});

function fileFilter(_request, file, callback) {
  const extension = path.extname(file.originalname).toLowerCase();
  if (extension !== ".pdf" && extension !== ".docx") {
    const error = new Error("Only PDF and DOCX documents are supported.");
    error.status = 400;
    callback(error);
    return;
  }

  callback(null, true);
}

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: maximumFileSize,
    files: maximumFiles,
    fields: 10,
    parts: maximumFiles + 10,
  },
});

export function uploadDocuments(request, response, next) {
  upload.array("files", maximumFiles)(request, response, (error) => {
    if (error) {
      next(error);
      return;
    }

    next();
  });
}

export { maximumFileSize, maximumFiles };

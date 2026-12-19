import { fileTypeFromFile } from "file-type";
import fs from "node:fs/promises";
import path from "node:path";
import yauzl from "yauzl";
import { config } from "../config/env.js";

const maximumDocxEntries = 10000;

function invalidDocument(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

function hasDocxParts(filePath) {
  return new Promise((resolve, reject) => {
    yauzl.open(filePath, { lazyEntries: true, autoClose: true }, (openError, zipFile) => {
      if (openError) {
        reject(invalidDocument("The DOCX file is not a valid Office document."));
        return;
      }

      let entriesRead = 0;
      let hasContentTypes = false;
      let hasDocumentXml = false;
      let settled = false;

      function finish(result) {
        if (settled) return;
        settled = true;
        resolve(result);
      }

      zipFile.on("error", () => {
        if (settled) return;
        settled = true;
        reject(invalidDocument("The DOCX file is not a valid Office document."));
      });

      zipFile.on("end", () => finish(hasContentTypes && hasDocumentXml));
      zipFile.on("entry", (entry) => {
        entriesRead += 1;
        if (entriesRead > maximumDocxEntries) {
          zipFile.close();
          finish(false);
          return;
        }

        const entryName = entry.fileName.replaceAll("\\", "/");
        hasContentTypes ||= entryName === "[Content_Types].xml";
        hasDocumentXml ||= entryName === "word/document.xml";

        if (hasContentTypes && hasDocumentXml) {
          zipFile.close();
          finish(true);
          return;
        }

        zipFile.readEntry();
      });

      zipFile.readEntry();
    });
  });
}

export async function inspectDocumentFile(file) {
  const extension = path.extname(file.originalname).toLowerCase();
  const detectedType = await fileTypeFromFile(file.path);

  if (extension === ".pdf" && detectedType?.mime === "application/pdf") {
    return { fileType: "pdf" };
  }

  if (extension === ".docx" && detectedType?.mime === "application/zip") {
    if (await hasDocxParts(file.path)) {
      return { fileType: "docx" };
    }
  }

  throw invalidDocument(`"${path.basename(file.originalname)}" is not a valid PDF or DOCX file.`);
}

export async function ensurePrivateStorage(storageDirectory = config.storageDirectory) {
  const resolvedDirectory = path.resolve(storageDirectory);
  if (resolvedDirectory === path.parse(resolvedDirectory).root) {
    throw new Error("Private document storage cannot use the filesystem root.");
  }

  await fs.mkdir(resolvedDirectory, { recursive: true, mode: 0o700 });
  const directoryInfo = await fs.lstat(resolvedDirectory);
  if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink()) {
    throw new Error("Private document storage must be a real directory, not a symbolic link.");
  }
  await fs.chmod(resolvedDirectory, 0o700);

  const temporaryDirectory = path.join(resolvedDirectory, ".tmp");
  await fs.mkdir(temporaryDirectory, { recursive: true, mode: 0o700 });
  const temporaryDirectoryInfo = await fs.lstat(temporaryDirectory);
  if (!temporaryDirectoryInfo.isDirectory() || temporaryDirectoryInfo.isSymbolicLink()) {
    throw new Error("Temporary document storage must be a real directory, not a symbolic link.");
  }
  await fs.chmod(temporaryDirectory, 0o700);
  return temporaryDirectory;
}

export function getStoredFilePath(storageKey) {
  if (
    typeof storageKey !== "string"
    || storageKey.length === 0
    || path.basename(storageKey) !== storageKey
  ) {
    throw new Error("Stored document key is invalid.");
  }

  return path.join(config.storageDirectory, storageKey);
}

export async function removeUploadFiles(files) {
  const paths = files.flatMap((file) => [
    file.path,
    file.storagePath,
  ]).filter(Boolean);

  await Promise.all(paths.map(async (filePath) => {
    try {
      await fs.rm(filePath, { force: true });
    } catch (error) {
      console.error("Could not clean up a private document file.", error.code || error.name);
    }
  }));
}

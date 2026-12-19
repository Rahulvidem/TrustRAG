import assert from "node:assert/strict";
import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import yazl from "yazl";
import { after, before, test } from "node:test";
import {
  ensurePrivateStorage,
  getStoredFilePath,
  inspectDocumentFile,
} from "../src/services/documentStorage.js";
import { getReadableDocumentFilter } from "../src/services/documentAccess.js";
import { parsePagination, safeOriginalName } from "../src/controllers/documents.controller.js";

let fixtureDirectory;

before(async () => {
  fixtureDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "trustrag-upload-test-"));
});

after(async () => {
  if (fixtureDirectory) {
    await fs.rm(fixtureDirectory, { recursive: true, force: true });
  }
});

async function writeDocx(filePath, entries) {
  const zipFile = new yazl.ZipFile();
  const writeComplete = pipeline(zipFile.outputStream, createWriteStream(filePath));
  for (const [name, content] of entries) {
    zipFile.addBuffer(Buffer.from(content), name);
  }
  zipFile.end();
  await writeComplete;
}

test("validates a PDF using its file signature instead of its name alone", async () => {
  const filePath = path.join(fixtureDirectory, "policy.pdf");
  await fs.writeFile(filePath, Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n"));

  assert.deepEqual(
    await inspectDocumentFile({ path: filePath, originalname: "policy.pdf" }),
    { fileType: "pdf" },
  );
  await assert.rejects(
    inspectDocumentFile({ path: filePath, originalname: "renamed.docx" }),
    /not a valid PDF or DOCX/,
  );
});

test("accepts a DOCX only when its archive contains required Office parts", async () => {
  const validDocx = path.join(fixtureDirectory, "valid.docx");
  const invalidDocx = path.join(fixtureDirectory, "invalid.docx");
  await writeDocx(validDocx, [
    ["[Content_Types].xml", "<Types/>"],
    ["word/document.xml", "<document/>"],
  ]);
  await writeDocx(invalidDocx, [["readme.txt", "not a Word document"]]);

  assert.deepEqual(
    await inspectDocumentFile({ path: validDocx, originalname: "valid.docx" }),
    { fileType: "docx" },
  );
  await assert.rejects(
    inspectDocumentFile({ path: invalidDocx, originalname: "invalid.docx" }),
    /not a valid PDF or DOCX/,
  );
});

test("stored keys reject paths and keep generated filenames inside private storage", () => {
  assert.throws(() => getStoredFilePath("../outside.pdf"), /key is invalid/);
  assert.equal(path.basename(getStoredFilePath("random-id.pdf")), "random-id.pdf");
});

test("private storage creates owner-only directories for repeated upload requests", async () => {
  const storageDirectory = path.join(fixtureDirectory, "private-storage");
  const temporaryDirectory = await ensurePrivateStorage(storageDirectory);
  await ensurePrivateStorage(storageDirectory);

  assert.equal((await fs.stat(storageDirectory)).mode & 0o777, 0o700);
  assert.equal((await fs.stat(temporaryDirectory)).mode & 0o777, 0o700);
});

test("private storage refuses a symbolic-link root", async () => {
  const targetDirectory = path.join(fixtureDirectory, "storage-target");
  const linkDirectory = path.join(fixtureDirectory, "storage-link");
  await fs.mkdir(targetDirectory);
  await fs.symlink(targetDirectory, linkDirectory);

  await assert.rejects(ensurePrivateStorage(linkDirectory), /real directory/);
});

test("document visibility filters always include the authenticated organization", () => {
  const employeeFilter = getReadableDocumentFilter({
    id: "user-1",
    organizationId: "org-1",
    role: "employee",
  });
  const adminFilter = getReadableDocumentFilter({
    id: "admin-1",
    organizationId: "org-2",
    role: "organization_admin",
  });

  assert.equal(employeeFilter.organizationId, "org-1");
  assert.equal(employeeFilter.$or.length, 3);
  assert.equal(adminFilter.organizationId, "org-2");
  assert.equal("$or" in adminFilter, false);
});

test("document pagination and original file names are bounded and normalized", () => {
  assert.equal(parsePagination({ page: "2", limit: "10" }).skip, 10);
  assert.equal(parsePagination({ limit: "1000" }), null);
  assert.equal(parsePagination({ page: "9007199254740991" }), null);
  assert.equal(safeOriginalName("../../private.pdf"), "private.pdf");
});

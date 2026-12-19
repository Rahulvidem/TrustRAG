import assert from "node:assert/strict";
import { after, test } from "node:test";
import app from "../src/app.js";
import { config } from "../src/config/env.js";

const server = app.listen(0);
const address = server.address();
const baseUrl = `http://127.0.0.1:${address.port}`;

after(() => new Promise((resolve, reject) => {
  server.close((error) => error ? reject(error) : resolve());
}));

test("health endpoint returns a successful service status", async () => {
  const originalMongoUri = config.mongoUri;
  config.mongoUri = "";
  try {
    const response = await fetch(`${baseUrl}/api/health`);
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.success, true);
    assert.equal(body.data.status, "ok");
    assert.equal(body.data.service, "trustrag-api");
    assert.equal(body.data.dependencies.database, "not_configured");
    assert.ok(Number.isNaN(Date.parse(body.data.timestamp)) === false);
  } finally {
    config.mongoUri = originalMongoUri;
  }
});

test("unknown API routes return a consistent not-found response", async () => {
  const response = await fetch(`${baseUrl}/api/missing`);
  const body = await response.json();

  assert.equal(response.status, 404);
  assert.equal(body.success, false);
  assert.equal(body.message, "API route not found.");
});

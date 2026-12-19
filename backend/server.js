import app from "./src/app.js";
import { config } from "./src/config/env.js";
import mongoose, { connectDatabase } from "./src/config/database.js";

let server;

async function startServer() {
  if (config.mongoUri) {
    await connectDatabase(config.mongoUri);
    console.log("MongoDB connected.");
  } else {
    console.warn("MONGODB_URI is not configured; database features are unavailable.");
  }

  server = app.listen(config.port, () => {
    console.log(`TrustRAG API listening on port ${config.port}`);
  });

  server.on("error", (error) => {
    console.error("Could not start TrustRAG API.", error.code || error.name);
    process.exitCode = 1;
  });
}

async function shutdown() {
  try {
    if (server) {
      await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    }
    await mongoose.disconnect();
  } catch (error) {
    console.error("API shutdown failed.", error.code || error.name);
    process.exitCode = 1;
  }
}

startServer().catch((error) => {
  console.error("Could not initialize TrustRAG API.", error.name || "Error");
  process.exitCode = 1;
});

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

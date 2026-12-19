import mongoose from "mongoose";

export async function connectDatabase(uri) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
}

export function getDatabaseStatus() {
  if (mongoose.connection.readyState === 1) return "connected";
  return "disconnected";
}

export default mongoose;

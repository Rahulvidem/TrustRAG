import mongoose from "mongoose";

const citationSchema = new mongoose.Schema({
  documentId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Document",
    required: true,
  },
  documentName: {
    type: String,
    required: true,
    maxlength: 255,
  },
  pageNumber: {
    type: Number,
    min: 1,
    default: null,
  },
  excerpt: {
    type: String,
    maxlength: 2000,
    default: "",
  },
}, { _id: false });

const messageSchema = new mongoose.Schema({
  conversationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Conversation",
    required: true,
  },
  role: {
    type: String,
    enum: ["user", "assistant"],
    required: true,
  },
  content: {
    type: String,
    required: true,
    maxlength: 20000,
  },
  citations: {
    type: [citationSchema],
    default: [],
  },
  evidenceStatus: {
    type: String,
    enum: [
      "supported",
      "unsupported",
      "no_evidence",
      "insufficient",
      "contradictory",
      "unverified",
    ],
    default: "unverified",
  },
}, { timestamps: true });

messageSchema.index({ conversationId: 1, createdAt: 1 });

const Message = mongoose.models.Message || mongoose.model("Message", messageSchema);

export default Message;

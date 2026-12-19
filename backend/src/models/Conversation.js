import mongoose from "mongoose";

const conversationSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
    index: true,
  },
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Organization",
    required: true,
    index: true,
  },
  title: {
    type: String,
    trim: true,
    maxlength: 200,
    default: "New conversation",
  },
}, { timestamps: true });

conversationSchema.index({ organizationId: 1, userId: 1, updatedAt: -1 });

const Conversation = mongoose.models.Conversation
  || mongoose.model("Conversation", conversationSchema);

export default Conversation;

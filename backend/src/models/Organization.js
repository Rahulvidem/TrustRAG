import mongoose from "mongoose";

const organizationSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true,
    maxlength: 160,
  },
  description: {
    type: String,
    trim: true,
    maxlength: 1000,
    default: "",
  },
  accessControlVersion: {
    type: Number,
    default: 0,
    select: false,
  },
}, { timestamps: true });

const Organization = mongoose.models.Organization
  || mongoose.model("Organization", organizationSchema);

export default Organization;

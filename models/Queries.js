import mongoose from "mongoose";

const querySchema = new mongoose.Schema({
  user: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'User', 
    required: true 
  },
  subject: { type: String, required: true },
  category: { type: String, default: 'General' },
  status: { type: String, enum: ['open', 'closed'], default: 'open' },
  messages: [{
    sender: { type: String, enum: ['user', 'admin'], required: true },
    text: { type: String, required: true },
    timestamp: { type: Date, default: Date.now }
  }]
}, { timestamps: true });

querySchema.index({ user: 1, updatedAt: -1 });
querySchema.index({ updatedAt: -1 });

export default mongoose.models.Query || mongoose.model("Query", querySchema);
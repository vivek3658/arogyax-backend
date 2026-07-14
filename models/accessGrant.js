import mongoose from 'mongoose';

const accessGrantSchema = new mongoose.Schema({
  granterId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  granteeId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  permissions: {
    type: [String],
    required: true,
    enum: ['read_own_records', 'write_prescription', 'read_emergency_location', 'trigger_break_glass']
  },
  expiresAt: {
    type: Date,
    required: true
  }
}, {
  timestamps: true
});

// TTL index on expiresAt. Documents expire exactly at the expiresAt timestamp.
accessGrantSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const AccessGrant = mongoose.model('AccessGrant', accessGrantSchema);

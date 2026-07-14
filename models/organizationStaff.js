import mongoose from 'mongoose';

const organizationStaffSchema = new mongoose.Schema({
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    required: true
  },
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  staffRole: {
    type: String,
    required: true
  }
}, {
  timestamps: true
});

// Compound index on organizationId and staffRole as requested
organizationStaffSchema.index({ organizationId: 1, staffRole: 1 });

// Also ensure unique staff assignments
organizationStaffSchema.index({ organizationId: 1, userId: 1 }, { unique: true });

export const OrganizationStaff = mongoose.model('OrganizationStaff', organizationStaffSchema);

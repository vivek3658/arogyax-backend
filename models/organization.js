import mongoose from 'mongoose';

const organizationSchema = new mongoose.Schema({
  orgType: {
    type: String,
    enum: ['hospital', 'clinic'],
    required: true
  },
  email: {
    type: String,
    required: true,
    unique: true,
    lowercase: true,
    trim: true,
    index: true
  },
  passwordHash: {
    type: String,
    required: true
  },
  orgDetails: {
    name: { type: String, required: true },
    phone: { type: String },
    address: { type: String }
  },
  location: {
    geo: {
      type: {
        type: String,
        enum: ['Point'],
        required: true,
        default: 'Point'
      },
      coordinates: {
        type: [Number], // [longitude, latitude]
        required: true,
        validate: {
          validator: function(val) {
            return val.length === 2 && 
                   val[0] >= -180 && val[0] <= 180 && // longitude
                   val[1] >= -90 && val[1] <= 90;     // latitude
          },
          message: 'Coordinates must be [longitude, latitude] within standard bounds.'
        }
      }
    }
  }
}, {
  timestamps: true,
  toJSON: {
    transform: (doc, ret) => {
      delete ret.passwordHash;
      return ret;
    }
  }
});

// Geospatial index for organization location
organizationSchema.index({ 'location.geo': '2dsphere' });

export const Organization = mongoose.model('Organization', organizationSchema);

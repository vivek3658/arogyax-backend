import mongoose from 'mongoose';

const locationSchema = new mongoose.Schema({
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
  },
  digipin: { type: String, required: true },
  city: { type: String, required: true },
  state: { type: String, required: true },
  pincode: { type: String, required: true }
}, { _id: false });

const patientProfileSchema = new mongoose.Schema({
  managedPatients: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }]
}, { _id: false });

const doctorProfileSchema = new mongoose.Schema({
  specialty: { type: String, required: true },
  licenseNumber: { type: String, required: true }
}, { _id: false });

const driverProfileSchema = new mongoose.Schema({
  licenseNumber: { type: String, required: true },
  vehicleNumber: { type: String, required: true }
}, { _id: false });

const userSchema = new mongoose.Schema({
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
  roles: {
    type: [String],
    enum: ['patient', 'doctor', 'driver'],
    required: true,
    validate: {
      validator: function(v) {
        return Array.isArray(v) && v.length > 0;
      },
      message: 'At least one role must be assigned.'
    }
  },
  basicInfo: {
    name: { type: String, required: true },
    phone: { type: String, required: true }
  },
  staticLocation: {
    type: locationSchema,
    required: true
  },
  patientProfile: {
    type: patientProfileSchema,
    default: null,
    validate: {
      validator: function(v) {
        if (!v) return true; // null/undefined is allowed
        return this.roles && this.roles.includes('patient');
      },
      message: 'patientProfile is only allowed if user has role "patient".'
    }
  },
  doctorProfile: {
    type: doctorProfileSchema,
    default: null,
    validate: {
      validator: function(v) {
        if (!v) return true; // null/undefined is allowed
        return this.roles && this.roles.includes('doctor');
      },
      message: 'doctorProfile is only allowed if user has role "doctor".'
    }
  },
  driverProfile: {
    type: driverProfileSchema,
    default: null,
    validate: {
      validator: function(v) {
        if (!v) return true; // null/undefined is allowed
        return this.roles && this.roles.includes('driver');
      },
      message: 'driverProfile is only allowed if user has role "driver".'
    }
  }
}, {
  timestamps: true,
  toJSON: {
    virtuals: true,
    transform: (doc, ret) => {
      delete ret.passwordHash;
      return ret;
    }
  }
});

// Create 2dsphere index on the geo object
userSchema.index({ 'staticLocation.geo': '2dsphere' });

// Add pre-save hook to enforce profiles are null if their roles are missing
userSchema.pre('save', function(next) {
  if (this.roles) {
    if (!this.roles.includes('patient')) {
      this.patientProfile = null;
    }
    if (!this.roles.includes('doctor')) {
      this.doctorProfile = null;
    }
    if (!this.roles.includes('driver')) {
      this.driverProfile = null;
    }
  }
  next();
});

export const User = mongoose.model('User', userSchema);

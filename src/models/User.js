const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const providerDocumentSchema = new mongoose.Schema(
  {
    label: { type: String, required: true, trim: true },
    url: { type: String, required: true },
    storageType: { type: String, enum: ['local', 'cloudinary'], default: 'local' },
    resourceType: { type: String, enum: ['image', 'raw', 'video'] },
    publicId: { type: String },
    originalName: { type: String },
    uploadedAt: { type: Date, default: Date.now }
  },
  { _id: true }
);

const availabilitySchema = new mongoose.Schema(
  {
    days: {
      type: [String],
      default: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
    },
    slots: {
      type: [String],
      default: ['09:00-11:00', '11:00-13:00', '14:00-16:00', '16:00-18:00']
    },
    blockedDates: {
      type: [String],
      default: []
    }
  },
  { _id: false }
);

const providerProfileSchema = new mongoose.Schema(
  {
    verificationStatus: {
      type: String,
      enum: ['unsubmitted', 'pending', 'verified', 'rejected'],
      default: 'unsubmitted'
    },
    isVerified: { type: Boolean, default: false },
    rejectionReason: { type: String, default: '' },
    categories: { type: [String], default: [] },
    serviceAreas: { type: [String], default: [] },
    bio: { type: String, default: '', maxlength: 600 },
    experienceYears: { type: Number, default: 0, min: 0 },
    cnicNumber: { type: String, default: '', trim: true },
    documents: { type: [providerDocumentSchema], default: [] },
    availability: { type: availabilitySchema, default: () => ({}) },
    averageRating: { type: Number, default: 0 },
    totalReviews: { type: Number, default: 0 },
    submittedAt: { type: Date },
    verifiedAt: { type: Date },
    verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
  },
  { _id: false }
);

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    password: { type: String, required: true, minlength: 6, select: false },
    role: {
      type: String,
      enum: ['customer', 'provider', 'admin'],
      required: true,
      default: 'customer'
    },
    phone: { type: String, trim: true, default: '' },
    area: { type: String, trim: true, default: 'Gulshan-e-Iqbal' },
    address: { type: String, trim: true, default: '' },
    walletBalance: { type: Number, default: 0, min: 0 },
    providerProfile: {
      type: providerProfileSchema,
      default: undefined
    }
  },
  { timestamps: true }
);

userSchema.pre('save', async function hashPassword(next) {
  if (!this.isModified('password')) return next();
  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
  next();
});

userSchema.methods.comparePassword = function comparePassword(candidatePassword) {
  return bcrypt.compare(candidatePassword, this.password);
};

module.exports = mongoose.model('User', userSchema);

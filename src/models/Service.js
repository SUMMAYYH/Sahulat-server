const mongoose = require('mongoose');

const serviceSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    titleUrdu: { type: String, trim: true, default: '' },
    category: {
      type: String,
      enum: ['Home Services', 'Health Appointments', 'Bills & Utilities', 'Tutoring'],
      required: true
    },
    description: { type: String, required: true, trim: true },
    descriptionUrdu: { type: String, trim: true, default: '' },
    basePrice: { type: Number, required: true, min: 100 },
    durationMinutes: { type: Number, default: 60, min: 15 },
    areas: { type: [String], default: [] },
    provider: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    isActive: { type: Boolean, default: true }
  },
  { timestamps: true }
);

module.exports = mongoose.model('Service', serviceSchema);

const mongoose = require('mongoose');

const BOOKING_STATUSES = [
  'Requested',
  'Accepted',
  'On the way',
  'In Progress',
  'Completed',
  'Cancelled'
];

const statusHistoryEntrySchema = new mongoose.Schema(
  {
    status: { type: String, enum: BOOKING_STATUSES, required: true },
    changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    changedByRole: { type: String, enum: ['customer', 'provider', 'admin'], required: true },
    note: { type: String, trim: true, default: '' },
    timestamp: { type: Date, default: Date.now, immutable: true }
  },
  { _id: true }
);

const bookingSchema = new mongoose.Schema(
  {
    trackingNumber: { type: String, required: true, unique: true, index: true },
    customer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    provider: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    service: { type: mongoose.Schema.Types.ObjectId, ref: 'Service', required: true },
    serviceSnapshot: {
      title: { type: String, required: true },
      titleUrdu: { type: String, default: '' },
      category: { type: String, required: true },
      basePrice: { type: Number, required: true },
      durationMinutes: { type: Number, default: 60 }
    },
    area: { type: String, required: true, trim: true, index: true },
    address: { type: String, required: true, trim: true },
    scheduledDate: { type: String, required: true },
    scheduledSlot: { type: String, required: true },
    notes: { type: String, trim: true, default: '' },
    amount: { type: Number, required: true, min: 0 },
    status: {
      type: String,
      enum: BOOKING_STATUSES,
      default: 'Requested',
      index: true
    },
    statusHistory: {
      type: [statusHistoryEntrySchema],
      default: []
    },
    paymentStatus: {
      type: String,
        enum: ['unpaid', 'processing', 'paid', 'refunded'],
      default: 'unpaid'
    },
    paidAt: { type: Date },
    paymentReference: { type: String, default: '' },
    reviewSubmitted: { type: Boolean, default: false }
  },
  { timestamps: true }
);

// Enforce append-only immutability on statusHistory so existing entries can never be edited or removed.
bookingSchema.pre('save', async function enforceAppendOnlyHistory(next) {
  if (this.isNew) return next();
  if (!this.isModified('statusHistory')) return next();

  const existing = await this.constructor.findById(this._id).select('statusHistory').lean();
  if (!existing) return next();

  const prevLen = existing.statusHistory.length;
  if (this.statusHistory.length < prevLen) {
    return next(new Error('Booking statusHistory is immutable and cannot be shortened.'));
  }

  for (let i = 0; i < prevLen; i += 1) {
    const prev = existing.statusHistory[i];
    const curr = this.statusHistory[i];
    if (
      String(prev._id) !== String(curr._id) ||
      prev.status !== curr.status ||
      String(prev.changedBy) !== String(curr.changedBy) ||
      prev.changedByRole !== curr.changedByRole ||
      prev.note !== curr.note ||
      new Date(prev.timestamp).getTime() !== new Date(curr.timestamp).getTime()
    ) {
      return next(new Error('Existing booking statusHistory entries are immutable and never editable.'));
    }
  }
  next();
});

module.exports = mongoose.model('Booking', bookingSchema);
module.exports.BOOKING_STATUSES = BOOKING_STATUSES;

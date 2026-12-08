const mongoose = require('mongoose');

const slotReservationSchema = new mongoose.Schema(
  {
    provider: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    scheduledDate: { type: String, required: true },
    scheduledSlot: { type: String, required: true },
    booking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', required: true, unique: true }
  },
  { timestamps: true }
);

slotReservationSchema.index(
  { provider: 1, scheduledDate: 1, scheduledSlot: 1 },
  { unique: true }
);

module.exports = mongoose.model('SlotReservation', slotReservationSchema);
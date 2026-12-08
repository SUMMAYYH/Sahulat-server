const mongoose = require('mongoose');

const counterSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  seq: { type: Number, default: 0 }
});

counterSchema.statics.getNextTrackingNumber = async function getNextTrackingNumber() {
  const year = 2026;
  const counter = await this.findOneAndUpdate(
    { _id: `booking_${year}` },
    { $inc: { seq: 1 } },
    { new: true, upsert: true }
  );
  return `SH-${year}-${String(counter.seq).padStart(4, '0')}`;
};

module.exports = mongoose.model('Counter', counterSchema);

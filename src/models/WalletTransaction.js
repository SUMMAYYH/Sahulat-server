const mongoose = require('mongoose');

const walletTransactionSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    booking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', default: null },
    type: { type: String, enum: ['credit', 'debit'], required: true },
    purpose: {
      type: String,
      enum: ['topup', 'booking_payment', 'provider_payout', 'refund'],
      required: true
    },
    amount: { type: Number, required: true, min: 1 },
    balanceBefore: { type: Number, required: true },
    balanceAfter: { type: Number, required: true },
    status: { type: String, enum: ['processing', 'completed'], default: 'completed' },
    idempotencyKey: { type: String, unique: true, sparse: true },
    reference: { type: String, required: true },
    description: { type: String, default: '' }
  },
  { timestamps: true }
);

module.exports = mongoose.model('WalletTransaction', walletTransactionSchema);

const express = require('express');
const crypto = require('crypto');
const User = require('../models/User');
const Booking = require('../models/Booking');
const WalletTransaction = require('../models/WalletTransaction');
const { authenticate, authorizeRoles } = require('../middleware/auth');
const { createAndEmitNotification } = require('../utils/notify');
const { getIO } = require('../sockets');

const router = express.Router();

// GET /api/wallet (own balance + transaction ledger)
router.get('/', authenticate, async (req, res, next) => {
  try {
    const transactions = await WalletTransaction.find({ user: req.user._id })
      .populate('booking', 'trackingNumber serviceSnapshot.title status')
      .sort({ createdAt: -1 })
      .limit(50);

    res.json({
      walletBalance: req.user.walletBalance,
      transactions
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/wallet/topup (simulated wallet top-up with optional idempotency)
router.post('/topup', authenticate, authorizeRoles('customer', 'admin'), async (req, res, next) => {
  try {
    const amount = Number(req.body.amount);
    if (!Number.isFinite(amount) || amount < 100 || amount > 100000) {
      return res.status(400).json({ message: 'Top-up amount must be between PKR 100 and PKR 100,000.' });
    }

    const idempotencyKey =
      (req.headers['idempotency-key'] || req.body.idempotencyKey || '').toString().trim() ||
      `topup-${req.user._id}-${crypto.randomUUID()}`;

    const existingTx = await WalletTransaction.findOne({ idempotencyKey });
    if (existingTx) {
      if (
        String(existingTx.user) !== String(req.user._id) ||
        existingTx.purpose !== 'topup' ||
        existingTx.amount !== amount
      ) {
        return res.status(409).json({ message: 'Idempotency key was already used for a different operation.' });
      }
      if (existingTx.status === 'processing') {
        return res.status(409).json({ message: 'This wallet top-up is still being processed.' });
      }
      return res.json({
        idempotentReplay: true,
        walletBalance: req.user.walletBalance,
        transaction: existingTx
      });
    }

    let tx;
    try {
      tx = await WalletTransaction.create({
        user: req.user._id,
        type: 'credit',
        purpose: 'topup',
        amount,
        balanceBefore: 0,
        balanceAfter: 0,
        status: 'processing',
        idempotencyKey,
        reference: `TOP-${Date.now().toString().slice(-6)}`,
        description: 'Simulated Sahulat Wallet top-up'
      });
    } catch (claimErr) {
      if (claimErr.code !== 11000) throw claimErr;
      const claimedTx = await WalletTransaction.findOne({ idempotencyKey });
      if (
        !claimedTx ||
        String(claimedTx.user) !== String(req.user._id) ||
        claimedTx.purpose !== 'topup' ||
        claimedTx.amount !== amount
      ) {
        return res.status(409).json({ message: 'Idempotency key was already used for a different operation.' });
      }
      if (claimedTx.status === 'processing') {
        return res.status(409).json({ message: 'This wallet top-up is still being processed.' });
      }
      const freshUser = await User.findById(req.user._id).select('walletBalance');
      return res.json({
        idempotentReplay: true,
        walletBalance: freshUser.walletBalance,
        transaction: claimedTx
      });
    }

    let updatedUser;
    try {
      updatedUser = await User.findByIdAndUpdate(
        req.user._id,
        { $inc: { walletBalance: amount } },
        { new: true }
      );
      if (!updatedUser) {
        await WalletTransaction.deleteOne({ _id: tx._id, status: 'processing' });
        return res.status(404).json({ message: 'Wallet owner not found.' });
      }

      tx.balanceBefore = updatedUser.walletBalance - amount;
      tx.balanceAfter = updatedUser.walletBalance;
      tx.status = 'completed';
      await tx.save();
    } catch (creditErr) {
      if (updatedUser) {
        await User.findByIdAndUpdate(req.user._id, { $inc: { walletBalance: -amount } });
      }
      await WalletTransaction.deleteOne({ _id: tx._id, status: 'processing' });
      throw creditErr;
    }

    res.status(201).json({
      idempotentReplay: false,
      walletBalance: updatedUser.walletBalance,
      transaction: tx
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/wallet/pay/:bookingId (idempotent booking payment from Sahulat Wallet)
router.post('/pay/:bookingId', authenticate, authorizeRoles('customer'), async (req, res, next) => {
  try {
    const rawKey = (req.headers['idempotency-key'] || req.body.idempotencyKey || '').toString().trim();
    if (!rawKey) {
      return res.status(400).json({
        message: 'Idempotency-Key header or idempotencyKey body field is required to prevent double charges.'
      });
    }

    let booking = await Booking.findById(req.params.bookingId);
    if (!booking) {
      return res.status(404).json({ message: 'Booking not found.' });
    }

    if (String(booking.customer) !== String(req.user._id)) {
      return res.status(403).json({ message: 'You can only pay for your own bookings.' });
    }

    // 1. Check idempotency key FIRST before touching any balance
    const existingTx = await WalletTransaction.findOne({ idempotencyKey: rawKey });
    if (existingTx) {
      if (
        String(existingTx.user) !== String(req.user._id) ||
        String(existingTx.booking) !== String(booking._id)
      ) {
        return res.status(409).json({
          message: 'Idempotency key was already used for a different payment.'
        });
      }
      const freshBooking = await Booking.findById(booking._id)
        .populate('customer', 'name email phone area')
        .populate('provider', 'name email phone area providerProfile.isVerified');
      const freshUser = await User.findById(req.user._id).select('walletBalance');
      return res.json({
        idempotentReplay: true,
        message: 'Idempotent replay: payment already processed without double charge.',
        booking: freshBooking,
        transaction: existingTx,
        walletBalance: freshUser.walletBalance
      });
    }

    if (booking.status === 'Cancelled') {
      return res.status(400).json({ message: 'Cannot pay for a cancelled booking.' });
    }

    if (booking.paymentStatus === 'paid') {
      return res.status(409).json({ message: 'This booking has already been paid.' });
    }

    if (booking.paymentStatus === 'processing') {
      return res.status(409).json({ message: 'A payment for this booking is already being processed.' });
    }

    // Atomically claim this booking so different idempotency keys cannot charge it twice.
    booking = await Booking.findOneAndUpdate(
      {
        _id: booking._id,
        customer: req.user._id,
        status: { $ne: 'Cancelled' },
        paymentStatus: 'unpaid'
      },
      { $set: { paymentStatus: 'processing' } },
      { new: true }
    );

    if (!booking) {
      const currentBooking = await Booking.findById(req.params.bookingId).select('status paymentStatus');
      if (currentBooking?.paymentStatus === 'paid') {
        return res.status(409).json({ message: 'This booking has already been paid.' });
      }
      if (currentBooking?.paymentStatus === 'processing') {
        return res.status(409).json({ message: 'A payment for this booking is already being processed.' });
      }
      if (currentBooking?.status === 'Cancelled') {
        return res.status(400).json({ message: 'Cannot pay for a cancelled booking.' });
      }
      return res.status(409).json({ message: 'Booking payment state changed. Please refresh and try again.' });
    }

    // 2. Atomic conditional debit (prevents negative balance or race conditions)
    const debitedUser = await User.findOneAndUpdate(
      { _id: req.user._id, walletBalance: { $gte: booking.amount } },
      { $inc: { walletBalance: -booking.amount } },
      { new: true }
    );

    if (!debitedUser) {
      await Booking.updateOne(
        { _id: booking._id, paymentStatus: 'processing' },
        { $set: { paymentStatus: 'unpaid' } }
      );
      return res.status(400).json({
        message: `Insufficient Sahulat Wallet balance. Required: PKR ${booking.amount}, Available: PKR ${req.user.walletBalance}.`
      });
    }

    const paymentReference = `PAY-${booking.trackingNumber}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    let tx;
    try {
      tx = await WalletTransaction.create({
        user: req.user._id,
        booking: booking._id,
        type: 'debit',
        purpose: 'booking_payment',
        amount: booking.amount,
        balanceBefore: debitedUser.walletBalance + booking.amount,
        balanceAfter: debitedUser.walletBalance,
        idempotencyKey: rawKey,
        reference: paymentReference,
        description: `Payment for ${booking.trackingNumber} (${booking.serviceSnapshot.title})`
      });
    } catch (txErr) {
      // Roll back the reservation and debit if ledger creation failed.
      await User.findByIdAndUpdate(req.user._id, { $inc: { walletBalance: booking.amount } });
      await Booking.updateOne(
        { _id: booking._id, paymentStatus: 'processing' },
        { $set: { paymentStatus: 'unpaid' } }
      );
      if (txErr.code === 11000) {
        const replayTx = await WalletTransaction.findOne({ idempotencyKey: rawKey });
        if (
          !replayTx ||
          String(replayTx.user) !== String(req.user._id) ||
          String(replayTx.booking) !== String(booking._id)
        ) {
          return res.status(409).json({
            message: 'Idempotency key was already used for a different payment.'
          });
        }
        const freshBooking = await Booking.findById(booking._id);
        const freshUser = await User.findById(req.user._id).select('walletBalance');
        return res.json({
          idempotentReplay: true,
          message: 'Idempotent replay: payment already processed without double charge.',
          booking: freshBooking,
          transaction: replayTx,
          walletBalance: freshUser.walletBalance
        });
      }
      throw txErr;
    }

    booking.paymentStatus = 'paid';
    booking.paidAt = new Date();
    booking.paymentReference = paymentReference;
    try {
      await booking.save();
    } catch (bookingErr) {
      await Promise.all([
        User.findByIdAndUpdate(req.user._id, { $inc: { walletBalance: booking.amount } }),
        WalletTransaction.deleteOne({ _id: tx._id }),
        Booking.updateOne(
          { _id: booking._id, paymentStatus: 'processing' },
          { $set: { paymentStatus: 'unpaid' }, $unset: { paidAt: 1, paymentReference: 1 } }
        )
      ]);
      throw bookingErr;
    }

    // Credit simulated provider payout (90% after 10% platform fee) if provider is assigned
    if (booking.provider) {
      const payoutAmount = Math.round(booking.amount * 0.9);
      const updatedProvider = await User.findByIdAndUpdate(
        booking.provider,
        { $inc: { walletBalance: payoutAmount } },
        { new: true }
      );
      if (updatedProvider) {
        await WalletTransaction.create({
          user: booking.provider,
          booking: booking._id,
          type: 'credit',
          purpose: 'provider_payout',
          amount: payoutAmount,
          balanceBefore: updatedProvider.walletBalance - payoutAmount,
          balanceAfter: updatedProvider.walletBalance,
          idempotencyKey: `payout-${rawKey}`,
          reference: `OUT-${booking.trackingNumber}`,
          description: `Provider earnings (90%) for ${booking.trackingNumber}`
        });

        await createAndEmitNotification({
          userId: booking.provider,
          title: `Payment Received for ${booking.trackingNumber}`,
          message: `Customer paid PKR ${booking.amount}. PKR ${payoutAmount} credited to your wallet.`,
          type: 'payment',
          relatedBooking: booking._id,
          trackingNumber: booking.trackingNumber
        });
      }
    }

    await createAndEmitNotification({
      userId: req.user._id,
      title: `Payment Successful: ${booking.trackingNumber}`,
      message: `PKR ${booking.amount} paid from Sahulat Wallet. Ref: ${paymentReference}`,
      type: 'payment',
      relatedBooking: booking._id,
      trackingNumber: booking.trackingNumber
    });

    const populated = await Booking.findById(booking._id)
      .populate('customer', 'name email phone area')
      .populate(
        'provider',
        'name email phone area providerProfile.isVerified providerProfile.averageRating providerProfile.totalReviews'
      );

    const io = getIO();
    if (io) {
      io.to(`user:${String(booking.customer)}`).emit('booking:updated', { booking: populated });
      if (booking.provider) {
        io.to(`user:${String(booking.provider)}`).emit('booking:updated', { booking: populated });
      }
      io.to('role:admin').emit('booking:updated', { booking: populated });
    }

    res.json({
      idempotentReplay: false,
      message: 'Payment completed successfully.',
      booking: populated,
      transaction: tx,
      walletBalance: debitedUser.walletBalance
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;

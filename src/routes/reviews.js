const express = require('express');
const Review = require('../models/Review');
const Booking = require('../models/Booking');
const User = require('../models/User');
const { authenticate, authorizeRoles } = require('../middleware/auth');
const { createAndEmitNotification } = require('../utils/notify');

const router = express.Router();

// GET /api/reviews/provider/:providerId (public provider reviews)
router.get('/provider/:providerId', async (req, res, next) => {
  try {
    const reviews = await Review.find({ provider: req.params.providerId })
      .populate('customer', 'name area')
      .sort({ createdAt: -1 });
    res.json({ reviews });
  } catch (err) {
    next(err);
  }
});

// POST /api/reviews (customer rates a completed booking once; aggregates provider rating)
router.post('/', authenticate, authorizeRoles('customer'), async (req, res, next) => {
  try {
    const { bookingId, rating, comment = '' } = req.body;
    const numericRating = Number(rating);

    if (!bookingId || !Number.isFinite(numericRating) || numericRating < 1 || numericRating > 5) {
      return res.status(400).json({ message: 'Valid bookingId and rating (1-5) are required.' });
    }

    const booking = await Booking.findById(bookingId);
    if (!booking) {
      return res.status(404).json({ message: 'Booking not found.' });
    }
    if (String(booking.customer) !== String(req.user._id)) {
      return res.status(403).json({ message: 'You can only review your own bookings.' });
    }
    if (booking.status !== 'Completed') {
      return res.status(400).json({ message: 'You can only review Completed bookings.' });
    }
    if (!booking.provider) {
      return res.status(400).json({ message: 'This booking has no assigned provider to review.' });
    }
    if (booking.reviewSubmitted) {
      return res.status(409).json({ message: 'You have already reviewed this booking.' });
    }

    const review = await Review.create({
      booking: booking._id,
      customer: req.user._id,
      provider: booking.provider,
      rating: numericRating,
      comment: comment.trim()
    });

    booking.reviewSubmitted = true;
    await booking.save();

    // Aggregate average rating & total reviews onto Provider profile
    const stats = await Review.aggregate([
      { $match: { provider: booking.provider } },
      {
        $group: {
          _id: '$provider',
          avgRating: { $avg: '$rating' },
          totalReviews: { $sum: 1 }
        }
      }
    ]);

    if (stats.length > 0) {
      await User.findByIdAndUpdate(booking.provider, {
        $set: {
          'providerProfile.averageRating': Math.round(stats[0].avgRating * 10) / 10,
          'providerProfile.totalReviews': stats[0].totalReviews
        }
      });
    }

    await createAndEmitNotification({
      userId: booking.provider,
      title: `New ${numericRating}★ Review on ${booking.trackingNumber}`,
      message: `${req.user.name} left a ${numericRating}-star review${comment ? `: "${comment.trim()}"` : '.'}`,
      type: 'review',
      relatedBooking: booking._id,
      trackingNumber: booking.trackingNumber
    });

    res.status(201).json({ review });
  } catch (err) {
    next(err);
  }
});

module.exports = router;

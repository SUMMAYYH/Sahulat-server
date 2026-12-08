const express = require('express');
const Booking = require('../models/Booking');
const User = require('../models/User');
const { authenticate, authorizeRoles } = require('../middleware/auth');
const { createAndEmitNotification } = require('../utils/notify');
const { getIO } = require('../sockets');

const router = express.Router();

// Every admin route enforces JWT authentication + Admin role
router.use(authenticate, authorizeRoles('admin'));

function buildBookingFilter(queryParams) {
  const { status, category, area, paymentStatus, search } = queryParams;
  const filter = {};
  if (status && status !== 'All') filter.status = status;
  if (category && category !== 'All') filter['serviceSnapshot.category'] = category;
  if (area && area !== 'All') filter.area = area;
  if (paymentStatus && paymentStatus !== 'All') filter.paymentStatus = paymentStatus;

  if (search && search.trim()) {
    const rx = new RegExp(search.trim(), 'i');
    filter.$or = [{ trackingNumber: rx }, { 'serviceSnapshot.title': rx }, { area: rx }];
  }
  return filter;
}

// GET /api/admin/overview (aggregations by status, category, area, and simulated revenue)
router.get('/overview', async (_req, res, next) => {
  try {
    const [
      totalBookings,
      totalCustomers,
      totalProviders,
      verifiedProviders,
      pendingProviders,
      bookingsByStatus,
      bookingsByCategory,
      bookingsByArea,
      revenueStats
    ] = await Promise.all([
      Booking.countDocuments(),
      User.countDocuments({ role: 'customer' }),
      User.countDocuments({ role: 'provider' }),
      User.countDocuments({ role: 'provider', 'providerProfile.isVerified': true }),
      User.countDocuments({ role: 'provider', 'providerProfile.verificationStatus': 'pending' }),
      Booking.aggregate([
        { $group: { _id: '$status', count: { $sum: 1 }, amount: { $sum: '$amount' } } },
        { $sort: { count: -1 } }
      ]),
      Booking.aggregate([
        {
          $group: {
            _id: '$serviceSnapshot.category',
            count: { $sum: 1 },
            revenue: {
              $sum: { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, '$amount', 0] }
            }
          }
        },
        { $sort: { count: -1 } }
      ]),
      Booking.aggregate([
        {
          $group: {
            _id: '$area',
            count: { $sum: 1 },
            revenue: {
              $sum: { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, '$amount', 0] }
            }
          }
        },
        { $sort: { count: -1 } }
      ]),
      Booking.aggregate([
        {
          $group: {
            _id: null,
            totalGrossVolume: {
              $sum: { $cond: [{ $ne: ['$status', 'Cancelled'] }, '$amount', 0] }
            },
            paidRevenue: {
              $sum: { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, '$amount', 0] }
            },
            unpaidActiveValue: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ['$paymentStatus', 'unpaid'] },
                      { $ne: ['$status', 'Cancelled'] }
                    ]
                  },
                  '$amount',
                  0
                ]
              }
            }
          }
        }
      ])
    ]);

    const rev = revenueStats[0] || {
      totalGrossVolume: 0,
      paidRevenue: 0,
      unpaidActiveValue: 0
    };

    res.json({
      summary: {
        totalBookings,
        totalCustomers,
        totalProviders,
        verifiedProviders,
        pendingProviders
      },
      revenue: {
        totalGrossVolume: rev.totalGrossVolume,
        paidRevenue: rev.paidRevenue,
        platformCommission: Math.round(rev.paidRevenue * 0.1),
        unpaidActiveValue: rev.unpaidActiveValue
      },
      bookingsByStatus,
      bookingsByCategory,
      bookingsByArea
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/providers
router.get('/providers', async (req, res, next) => {
  try {
    const { status } = req.query;
    const filter = { role: 'provider' };
    if (status && status !== 'All') {
      filter['providerProfile.verificationStatus'] = status;
    }

    const providers = await User.find(filter).sort({ 'providerProfile.submittedAt': -1, createdAt: -1 });
    res.json({ providers });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/admin/providers/:id/verify
router.patch('/providers/:id/verify', async (req, res, next) => {
  try {
    const { action, rejectionReason = '' } = req.body;
    if (!['verify', 'reject'].includes(action)) {
      return res.status(400).json({ message: 'Action must be either "verify" or "reject".' });
    }

    const provider = await User.findOne({ _id: req.params.id, role: 'provider' });
    if (!provider) {
      return res.status(404).json({ message: 'Provider account not found.' });
    }

    if (action === 'verify' && !(provider.providerProfile?.documents || []).length) {
      return res.status(400).json({ message: 'Provider must submit verification documents before approval.' });
    }

    const isApprove = action === 'verify';
    provider.providerProfile = {
      ...(provider.providerProfile ? provider.providerProfile.toObject() : {}),
      verificationStatus: isApprove ? 'verified' : 'rejected',
      isVerified: isApprove,
      rejectionReason: isApprove ? '' : rejectionReason.trim() || 'Documents did not meet verification criteria.',
      verifiedAt: isApprove ? new Date() : undefined,
      verifiedBy: req.user._id
    };

    await provider.save();

    await createAndEmitNotification({
      userId: provider._id,
      title: isApprove ? 'Provider Profile Verified!' : 'Verification Update',
      message: isApprove
        ? 'Congratulations! Your Sahulat Verified badge is now active and you can accept jobs.'
        : `Your provider application was rejected: ${provider.providerProfile.rejectionReason}`,
      type: 'provider_verification'
    });

    const io = getIO();
    if (io) {
      io.to(`user:${String(provider._id)}`).emit('provider:verified', {
        isVerified: isApprove,
        verificationStatus: provider.providerProfile.verificationStatus
      });
    }

    res.json({
      message: isApprove ? 'Provider verified successfully.' : 'Provider rejected.',
      provider
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/bookings (search + filters)
router.get('/bookings', async (req, res, next) => {
  try {
    const filter = buildBookingFilter(req.query);
    let bookings = await Booking.find(filter)
      .populate('customer', 'name email phone area')
      .populate('provider', 'name email phone area providerProfile.isVerified')
      .sort({ createdAt: -1 });

    // Also allow searching by populated customer/provider name
    if (req.query.nameSearch && req.query.nameSearch.trim()) {
      const needle = req.query.nameSearch.trim().toLowerCase();
      bookings = bookings.filter(
        (b) =>
          b.trackingNumber.toLowerCase().includes(needle) ||
          b.customer?.name?.toLowerCase().includes(needle) ||
          b.provider?.name?.toLowerCase().includes(needle) ||
          b.serviceSnapshot?.title?.toLowerCase().includes(needle)
      );
    }

    res.json({ bookings });
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/bookings/export.csv (CSV report export stretch goal)
router.get('/bookings/export.csv', async (req, res, next) => {
  try {
    const filter = buildBookingFilter(req.query);
    const bookings = await Booking.find(filter)
      .populate('customer', 'name email')
      .populate('provider', 'name')
      .sort({ createdAt: -1 });

    const escapeCsv = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const headers = [
      'TrackingNumber',
      'Service',
      'Category',
      'Customer',
      'Provider',
      'Area',
      'ScheduledDate',
      'ScheduledSlot',
      'Status',
      'PaymentStatus',
      'AmountPKR',
      'CreatedAt'
    ];

    const rows = bookings.map((b) =>
      [
        b.trackingNumber,
        b.serviceSnapshot?.title,
        b.serviceSnapshot?.category,
        b.customer?.name || 'N/A',
        b.provider?.name || 'Unassigned',
        b.area,
        b.scheduledDate,
        b.scheduledSlot,
        b.status,
        b.paymentStatus,
        b.amount,
        new Date(b.createdAt).toISOString()
      ]
        .map(escapeCsv)
        .join(',')
    );

    const csv = [headers.join(','), ...rows].join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="sahulat-bookings-report.csv"');
    res.send(csv);
  } catch (err) {
    next(err);
  }
});

module.exports = router;

const express = require('express');
const Booking = require('../models/Booking');
const Service = require('../models/Service');
const User = require('../models/User');
const Counter = require('../models/Counter');
const SlotReservation = require('../models/SlotReservation');
const { authenticate, authorizeRoles } = require('../middleware/auth');
const { canTransitionStatus } = require('../utils/bookingTransitions');
const { createAndEmitNotification } = require('../utils/notify');
const { getIO } = require('../sockets');

const router = express.Router();

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ACTIVE_SLOT_STATUSES = ['Requested', 'Accepted', 'On the way', 'In Progress'];

async function checkProviderSlotAvailability(providerUser, scheduledDate, scheduledSlot, excludeBookingId = null) {
  const avail = providerUser.providerProfile?.availability || {
    days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    slots: ['09:00-11:00', '11:00-13:00', '14:00-16:00', '16:00-18:00'],
    blockedDates: []
  };

  if ((avail.blockedDates || []).includes(scheduledDate)) {
    return { ok: false, message: `Provider is unavailable on ${scheduledDate} (blocked date).` };
  }

  const parsed = new Date(`${scheduledDate}T00:00:00`);
  if (!Number.isNaN(parsed.getTime())) {
    const dayName = DAY_NAMES[parsed.getDay()];
    if (avail.days && avail.days.length > 0 && !avail.days.includes(dayName)) {
      return { ok: false, message: `Provider does not work on ${dayName}.` };
    }
  }

  if (avail.slots && avail.slots.length > 0 && !avail.slots.includes(scheduledSlot)) {
    return { ok: false, message: `Time slot ${scheduledSlot} is outside provider availability.` };
  }

  const conflictQuery = {
    provider: providerUser._id,
    scheduledDate,
    scheduledSlot,
    status: { $in: ACTIVE_SLOT_STATUSES }
  };
  if (excludeBookingId) {
    conflictQuery._id = { $ne: excludeBookingId };
  }

  const reservationQuery = {
    provider: providerUser._id,
    scheduledDate,
    scheduledSlot
  };
  if (excludeBookingId) {
    reservationQuery.booking = { $ne: excludeBookingId };
  }

  const [reservation, conflict] = await Promise.all([
    SlotReservation.findOne(reservationQuery).populate('booking', 'trackingNumber'),
    Booking.findOne(conflictQuery).select('trackingNumber')
  ]);
  if (reservation || conflict) {
    const conflictingBooking = reservation?.booking || conflict;
    return {
      ok: false,
      message: `Slot conflict: provider already has booking ${conflictingBooking?.trackingNumber || 'in progress'} on ${scheduledDate} (${scheduledSlot}).`
    };
  }

  return { ok: true };
}

function canViewBooking(booking, user) {
  if (user.role === 'admin') return true;
  if (user.role === 'customer') {
    return String(booking.customer?._id || booking.customer) === String(user._id);
  }
  if (user.role === 'provider') {
    if (String(booking.provider?._id || booking.provider) === String(user._id)) return true;
    // Verified providers may also inspect unassigned Requested jobs matching their category
    if (
      user.providerProfile?.isVerified &&
      !booking.provider &&
      booking.status === 'Requested' &&
      (user.providerProfile.categories || []).includes(booking.serviceSnapshot?.category)
    ) {
      return true;
    }
  }
  return false;
}

// GET /api/bookings/track/:trackingNumber (PUBLIC limited-info tracking for QR code)
router.get('/track/:trackingNumber', async (req, res, next) => {
  try {
    const trackingNumber = String(req.params.trackingNumber || '').trim().toUpperCase();
    const booking = await Booking.findOne({ trackingNumber })
      .populate('provider', 'name providerProfile.isVerified providerProfile.averageRating providerProfile.totalReviews')
      .select(
        'trackingNumber serviceSnapshot area scheduledDate scheduledSlot status statusHistory paymentStatus createdAt provider'
      );

    if (!booking) {
      return res.status(404).json({ message: 'Tracking number not found.' });
    }

    res.json({
      tracking: {
        trackingNumber: booking.trackingNumber,
        serviceTitle: booking.serviceSnapshot.title,
        serviceTitleUrdu: booking.serviceSnapshot.titleUrdu,
        category: booking.serviceSnapshot.category,
        area: booking.area,
        scheduledDate: booking.scheduledDate,
        scheduledSlot: booking.scheduledSlot,
        status: booking.status,
        paymentStatus: booking.paymentStatus,
        createdAt: booking.createdAt,
        provider: booking.provider
          ? {
              name: booking.provider.name,
              isVerified: Boolean(booking.provider.providerProfile?.isVerified),
              averageRating: booking.provider.providerProfile?.averageRating || 0
            }
          : null,
        statusHistory: booking.statusHistory.map((entry) => ({
          status: entry.status,
          timestamp: entry.timestamp,
          note: entry.note
        }))
      }
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/bookings (role-scoped listing)
router.get('/', authenticate, async (req, res, next) => {
  try {
    const { status, search } = req.query;
    const query = {};

    if (req.user.role === 'customer') {
      query.customer = req.user._id;
    } else if (req.user.role === 'provider') {
      const categories = req.user.providerProfile?.categories || [];
      if (req.user.providerProfile?.isVerified) {
        query.$or = [
          { provider: req.user._id },
          {
            provider: null,
            status: 'Requested',
            'serviceSnapshot.category': { $in: categories }
          }
        ];
      } else {
        query.provider = req.user._id;
      }
    }

    if (status && status !== 'All') {
      query.status = status;
    }

    if (search && search.trim()) {
      const rx = new RegExp(search.trim(), 'i');
      query.$and = [
        ...(query.$and || []),
        {
          $or: [{ trackingNumber: rx }, { 'serviceSnapshot.title': rx }, { area: rx }]
        }
      ];
    }

    const bookings = await Booking.find(query)
      .populate('customer', 'name email phone area')
      .populate(
        'provider',
        'name email phone area providerProfile.isVerified providerProfile.averageRating providerProfile.totalReviews'
      )
      .sort({ createdAt: -1 });

    res.json({ bookings });
  } catch (err) {
    next(err);
  }
});

// POST /api/bookings (customer creates a booking)
router.post('/', authenticate, authorizeRoles('customer'), async (req, res, next) => {
  try {
    const { serviceId, providerId, area, address, scheduledDate, scheduledSlot, notes = '' } = req.body;

    if (!serviceId || !area || !address || !scheduledDate || !scheduledSlot) {
      return res.status(400).json({
        message: 'Service, area, address, scheduledDate, and scheduledSlot are required.'
      });
    }

    const service = await Service.findById(serviceId);
    if (!service || !service.isActive) {
      return res.status(404).json({ message: 'Selected service is unavailable.' });
    }

    let targetProvider = null;
    const resolvedProviderId = providerId || service.provider;
    if (resolvedProviderId) {
      targetProvider = await User.findOne({ _id: resolvedProviderId, role: 'provider' });
      if (!targetProvider || !targetProvider.providerProfile?.isVerified) {
        return res.status(400).json({ message: 'Selected provider is not verified or unavailable.' });
      }
      if (!(targetProvider.providerProfile.categories || []).includes(service.category)) {
        return res.status(400).json({ message: 'Selected provider is not verified for this service category.' });
      }
      const providerAreas = targetProvider.providerProfile.serviceAreas || [];
      if (providerAreas.length > 0 && !providerAreas.includes(area.trim())) {
        return res.status(400).json({ message: 'Selected provider does not serve this area.' });
      }
      const slotCheck = await checkProviderSlotAvailability(targetProvider, scheduledDate, scheduledSlot);
      if (!slotCheck.ok) {
        return res.status(409).json({ message: slotCheck.message });
      }
    }

    const trackingNumber = await Counter.getNextTrackingNumber();

    const booking = new Booking({
      trackingNumber,
      customer: req.user._id,
      provider: targetProvider ? targetProvider._id : null,
      service: service._id,
      serviceSnapshot: {
        title: service.title,
        titleUrdu: service.titleUrdu,
        category: service.category,
        basePrice: service.basePrice,
        durationMinutes: service.durationMinutes
      },
      area: area.trim(),
      address: address.trim(),
      scheduledDate,
      scheduledSlot,
      notes: notes.trim(),
      amount: service.basePrice,
      status: 'Requested',
      statusHistory: [
        {
          status: 'Requested',
          changedBy: req.user._id,
          changedByRole: 'customer',
          note: targetProvider
            ? `Requested with verified provider ${targetProvider.name}`
            : 'Booking requested in marketplace queue',
          timestamp: new Date()
        }
      ]
    });

    if (targetProvider) {
      try {
        await SlotReservation.create({
          provider: targetProvider._id,
          scheduledDate,
          scheduledSlot,
          booking: booking._id
        });
      } catch (reservationErr) {
        if (reservationErr.code === 11000) {
          return res.status(409).json({
            message: 'That provider slot was just booked. Please choose another slot.'
          });
        }
        throw reservationErr;
      }
    }

    try {
      await booking.save();
    } catch (bookingErr) {
      if (targetProvider) {
        await SlotReservation.deleteOne({ booking: booking._id });
      }
      throw bookingErr;
    }

    const populated = await Booking.findById(booking._id)
      .populate('customer', 'name email phone area')
      .populate(
        'provider',
        'name email phone area providerProfile.isVerified providerProfile.averageRating providerProfile.totalReviews'
      );

    const io = getIO();

    // Notify targeted provider or all verified providers in the category
    if (targetProvider) {
      await createAndEmitNotification({
        userId: targetProvider._id,
        title: `New Job Alert: ${booking.trackingNumber}`,
        message: `${req.user.name} booked "${service.title}" in ${booking.area} (${scheduledDate} ${scheduledSlot}).`,
        type: 'booking_new',
        relatedBooking: booking._id,
        trackingNumber: booking.trackingNumber
      });
      if (io) {
        io.to(`user:${String(targetProvider._id)}`).emit('booking:new', { booking: populated });
      }
    } else {
      const matchingProviders = await User.find({
        role: 'provider',
        'providerProfile.isVerified': true,
        'providerProfile.categories': service.category
      }).select('_id');

      await Promise.all(
        matchingProviders.map(async (prov) => {
          await createAndEmitNotification({
            userId: prov._id,
            title: `Open Job Alert: ${booking.trackingNumber}`,
            message: `New "${service.title}" request in ${booking.area} for ${scheduledDate} (${scheduledSlot}).`,
            type: 'booking_new',
            relatedBooking: booking._id,
            trackingNumber: booking.trackingNumber
          });
          if (io) {
            io.to(`user:${String(prov._id)}`).emit('booking:new', { booking: populated });
          }
        })
      );
    }

    if (io) {
      io.to('role:admin').emit('booking:new', { booking: populated });
    }

    res.status(201).json({ booking: populated });
  } catch (err) {
    next(err);
  }
});

// GET /api/bookings/:id (ownership checked)
router.get('/:id', authenticate, async (req, res, next) => {
  try {
    const booking = await Booking.findById(req.params.id)
      .populate('customer', 'name email phone area address')
      .populate(
        'provider',
        'name email phone area providerProfile.isVerified providerProfile.averageRating providerProfile.totalReviews'
      )
      .populate('statusHistory.changedBy', 'name role');

    if (!booking) {
      return res.status(404).json({ message: 'Booking not found.' });
    }

    if (!canViewBooking(booking, req.user)) {
      return res.status(403).json({ message: 'Access denied to this booking.' });
    }

    res.json({ booking });
  } catch (err) {
    next(err);
  }
});

// GET /api/bookings/:id/receipt
router.get('/:id/receipt', authenticate, async (req, res, next) => {
  try {
    const booking = await Booking.findById(req.params.id)
      .populate('customer', 'name email phone area address')
      .populate('provider', 'name phone area providerProfile.isVerified providerProfile.averageRating');

    if (!booking) {
      return res.status(404).json({ message: 'Booking not found.' });
    }

    if (!canViewBooking(booking, req.user)) {
      return res.status(403).json({ message: 'Access denied to this receipt.' });
    }

    const platformFee = Math.round(booking.amount * 0.1);
    const providerPayout = booking.amount - platformFee;

    res.json({
      receipt: {
        trackingNumber: booking.trackingNumber,
        bookingId: booking._id,
        service: booking.serviceSnapshot,
        area: booking.area,
        address: booking.address,
        scheduledDate: booking.scheduledDate,
        scheduledSlot: booking.scheduledSlot,
        customer: booking.customer,
        provider: booking.provider,
        amount: booking.amount,
        platformFee,
        providerPayout,
        paymentStatus: booking.paymentStatus,
        paymentReference: booking.paymentReference,
        paidAt: booking.paidAt,
        status: booking.status,
        createdAt: booking.createdAt,
        publicTrackingPath: `/track/${booking.trackingNumber}`
      }
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/bookings/:id/status (strict RBAC, ownership, transition validation, append-only history)
router.patch('/:id/status', authenticate, async (req, res, next) => {
  try {
    const { status: nextStatus, note = '' } = req.body;
    if (!nextStatus) {
      return res.status(400).json({ message: 'Target status is required.' });
    }

    const booking = await Booking.findById(req.params.id);
    if (!booking) {
      return res.status(404).json({ message: 'Booking not found.' });
    }

    let shouldReserveProviderSlot = false;

    // Check role & ownership
    if (req.user.role === 'customer') {
      if (String(booking.customer) !== String(req.user._id)) {
        return res.status(403).json({ message: 'You can only update your own bookings.' });
      }
      if (nextStatus !== 'Cancelled') {
        return res.status(403).json({ message: 'Customers can only cancel eligible bookings.' });
      }
    } else if (req.user.role === 'provider') {
      if (!req.user.providerProfile?.isVerified) {
        return res.status(403).json({ message: 'Verified provider status required to update bookings.' });
      }

      if (nextStatus === 'Accepted' && !booking.provider) {
        const categories = req.user.providerProfile.categories || [];
        if (!categories.includes(booking.serviceSnapshot.category)) {
          return res.status(403).json({ message: 'Booking category does not match your verified profile.' });
        }
        const serviceAreas = req.user.providerProfile.serviceAreas || [];
        if (serviceAreas.length > 0 && !serviceAreas.includes(booking.area)) {
          return res.status(403).json({ message: 'Booking area does not match your verified service areas.' });
        }
        const slotCheck = await checkProviderSlotAvailability(
          req.user,
          booking.scheduledDate,
          booking.scheduledSlot,
          booking._id
        );
        if (!slotCheck.ok) {
          return res.status(409).json({ message: slotCheck.message });
        }
        shouldReserveProviderSlot = true;
      } else if (String(booking.provider) !== String(req.user._id)) {
        return res.status(403).json({ message: 'You are not the assigned provider for this booking.' });
      }
    } else if (req.user.role !== 'admin') {
      return res.status(403).json({ message: 'Unauthorized role.' });
    }

    const transition = canTransitionStatus(booking.status, nextStatus, req.user.role);
    if (!transition.ok) {
      return res.status(400).json({ message: transition.reason });
    }

    if (shouldReserveProviderSlot) {
      try {
        await SlotReservation.create({
          provider: req.user._id,
          scheduledDate: booking.scheduledDate,
          scheduledSlot: booking.scheduledSlot,
          booking: booking._id
        });
      } catch (reservationErr) {
        if (reservationErr.code === 11000) {
          return res.status(409).json({
            message: 'That provider slot was just booked. Please choose another job.'
          });
        }
        throw reservationErr;
      }
      booking.provider = req.user._id;
    }

    booking.status = nextStatus;
    booking.statusHistory.push({
      status: nextStatus,
      changedBy: req.user._id,
      changedByRole: req.user.role,
      note: note.trim() || `Status updated to ${nextStatus} by ${req.user.name}`,
      timestamp: new Date()
    });

    try {
      await booking.save();
    } catch (bookingErr) {
      if (shouldReserveProviderSlot) {
        await SlotReservation.deleteOne({ booking: booking._id });
      }
      throw bookingErr;
    }

    if (['Completed', 'Cancelled'].includes(nextStatus)) {
      await SlotReservation.deleteOne({ booking: booking._id });
    }

    const populated = await Booking.findById(booking._id)
      .populate('customer', 'name email phone area')
      .populate(
        'provider',
        'name email phone area providerProfile.isVerified providerProfile.averageRating providerProfile.totalReviews'
      )
      .populate('statusHistory.changedBy', 'name role');

    const io = getIO();

    // Notify customer on every status update
    if (String(booking.customer) !== String(req.user._id)) {
      await createAndEmitNotification({
        userId: booking.customer,
        title: `${booking.trackingNumber} is now ${nextStatus}`,
        message: `Your "${booking.serviceSnapshot.title}" booking status changed to ${nextStatus}.`,
        type: 'booking_status',
        relatedBooking: booking._id,
        trackingNumber: booking.trackingNumber
      });
    }

    // Notify provider if customer or admin changed status
    if (booking.provider && String(booking.provider) !== String(req.user._id)) {
      await createAndEmitNotification({
        userId: booking.provider,
        title: `${booking.trackingNumber} updated to ${nextStatus}`,
        message: `${req.user.name} updated "${booking.serviceSnapshot.title}" to ${nextStatus}.`,
        type: 'booking_status',
        relatedBooking: booking._id,
        trackingNumber: booking.trackingNumber
      });
    }

    if (io) {
      io.to(`user:${String(booking.customer)}`).emit('booking:updated', { booking: populated });
      if (booking.provider) {
        io.to(`user:${String(booking.provider)}`).emit('booking:updated', { booking: populated });
      }
      io.to('role:admin').emit('booking:updated', { booking: populated });
    }

    res.json({ booking: populated });
  } catch (err) {
    next(err);
  }
});

module.exports = router;

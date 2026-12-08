const express = require('express');
const fs = require('fs');
const path = require('path');
const User = require('../models/User');
const Booking = require('../models/Booking');
const { authenticate, authorizeRoles } = require('../middleware/auth');
const { upload, persistUploadedFile, createPrivateDownloadUrl, uploadDir } = require('../config/upload');
const { createAndEmitNotification } = require('../utils/notify');
const { getIO } = require('../sockets');

const router = express.Router();

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// GET /api/providers (public verified providers directory)
router.get('/', async (req, res, next) => {
  try {
    const { category, area } = req.query;
    const filter = {
      role: 'provider',
      'providerProfile.isVerified': true
    };

    if (category && category !== 'All') {
      filter['providerProfile.categories'] = category;
    }
    if (area && area !== 'All') {
      filter['providerProfile.serviceAreas'] = area;
    }

    const providers = await User.find(filter)
      .select(
        'name area phone providerProfile.isVerified providerProfile.verificationStatus providerProfile.categories providerProfile.serviceAreas providerProfile.bio providerProfile.experienceYears providerProfile.averageRating providerProfile.totalReviews providerProfile.availability'
      )
      .sort({ 'providerProfile.averageRating': -1, name: 1 });

    res.json({ providers });
  } catch (err) {
    next(err);
  }
});

// GET /api/providers/me/profile (authenticated provider own profile)
router.get('/me/profile', authenticate, authorizeRoles('provider'), async (req, res) => {
  res.json({ user: req.user });
});

// GET /api/providers/documents/:providerId/:documentId (owner/admin only)
router.get('/documents/:providerId/:documentId', authenticate, async (req, res, next) => {
  try {
    const provider = await User.findOne({ _id: req.params.providerId, role: 'provider' }).select(
      'providerProfile.documents'
    );
    if (!provider) {
      return res.status(404).json({ message: 'Provider not found.' });
    }
    if (req.user.role !== 'admin' && String(provider._id) !== String(req.user._id)) {
      return res.status(403).json({ message: 'You cannot access another provider’s documents.' });
    }

    const document = provider.providerProfile?.documents.id(req.params.documentId);
    if (!document) {
      return res.status(404).json({ message: 'Verification document not found.' });
    }

    if (document.storageType === 'cloudinary') {
      return res.redirect(createPrivateDownloadUrl(document));
    }

    const directory = path.resolve(uploadDir);
    const filename = path.basename(document.publicId || '');
    const filePath = path.resolve(directory, filename);
    if (!filename || !filePath.startsWith(`${directory}${path.sep}`) || !fs.existsSync(filePath)) {
      return res.status(404).json({ message: 'Verification document file not found.' });
    }

    const downloadName = path.basename(document.originalName || filename);
    return res.download(filePath, downloadName);
  } catch (err) {
    next(err);
  }
});

// POST /api/providers/apply (provider uploads documents via Multer for verification)
router.post(
  '/apply',
  authenticate,
  authorizeRoles('provider'),
  upload.array('documents', 5),
  async (req, res, next) => {
    try {
      const { bio = '', experienceYears = 0, cnicNumber = '', categories, serviceAreas } = req.body;

      const parsedCategories = Array.isArray(categories)
        ? categories
        : typeof categories === 'string' && categories.trim()
        ? categories.split(',').map((s) => s.trim()).filter(Boolean)
        : [];

      const parsedAreas = Array.isArray(serviceAreas)
        ? serviceAreas
        : typeof serviceAreas === 'string' && serviceAreas.trim()
        ? serviceAreas.split(',').map((s) => s.trim()).filter(Boolean)
        : [req.user.area];

      if (parsedCategories.length === 0) {
        return res.status(400).json({ message: 'Select at least one service category.' });
      }
      if (!cnicNumber.trim()) {
        return res.status(400).json({ message: 'CNIC number is required for verification.' });
      }

      const files = req.files || [];
      const existingDocs = req.user.providerProfile?.documents || [];
      if (files.length === 0 && existingDocs.length === 0) {
        return res.status(400).json({
          message: 'Please upload at least one verification document (CNIC / Certificate / License).'
        });
      }

      let labels = [];
      if (req.body.documentLabels) {
        labels = Array.isArray(req.body.documentLabels)
          ? req.body.documentLabels
          : String(req.body.documentLabels)
              .split(',')
              .map((s) => s.trim());
      }

      const uploadedDocs = [];
      for (let i = 0; i < files.length; i += 1) {
        const persisted = await persistUploadedFile(files[i]);
        uploadedDocs.push({
          label: labels[i] || files[i].originalname || `Document ${i + 1}`,
          ...persisted
        });
      }

      const nextDocuments = uploadedDocs.length > 0 ? [...existingDocs, ...uploadedDocs] : existingDocs;

      req.user.providerProfile = {
        ...(req.user.providerProfile ? req.user.providerProfile.toObject() : {}),
        verificationStatus: 'pending',
        isVerified: false,
        rejectionReason: '',
        categories: parsedCategories,
        serviceAreas: parsedAreas,
        bio: bio.trim(),
        experienceYears: Number(experienceYears) || 0,
        cnicNumber: cnicNumber.trim(),
        documents: nextDocuments,
        submittedAt: new Date()
      };

      await req.user.save();

      // Notify all admins of new verification application
      const admins = await User.find({ role: 'admin' }).select('_id');
      await Promise.all(
        admins.map((admin) =>
          createAndEmitNotification({
            userId: admin._id,
            title: 'New Provider Verification Request',
            message: `${req.user.name} submitted documents for ${parsedCategories.join(', ')} verification.`,
            type: 'provider_verification'
          })
        )
      );

      const io = getIO();
      if (io) {
        io.to('role:admin').emit('provider:applied', {
          providerId: req.user._id,
          name: req.user.name
        });
      }

      res.json({
        message: 'Application submitted successfully. Pending admin review.',
        user: req.user
      });
    } catch (err) {
      next(err);
    }
  }
);

// PUT /api/providers/availability (provider updates calendar days, slots, and blocked dates)
router.put('/availability', authenticate, authorizeRoles('provider'), async (req, res, next) => {
  try {
    const { days, slots, blockedDates } = req.body;
    const currentAvail = req.user.providerProfile?.availability?.toObject?.() || {
      days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
      slots: ['09:00-11:00', '11:00-13:00', '14:00-16:00', '16:00-18:00'],
      blockedDates: []
    };

    req.user.providerProfile = {
      ...(req.user.providerProfile ? req.user.providerProfile.toObject() : {}),
      availability: {
        days: Array.isArray(days) ? days : currentAvail.days,
        slots: Array.isArray(slots) ? slots : currentAvail.slots,
        blockedDates: Array.isArray(blockedDates) ? blockedDates : currentAvail.blockedDates
      }
    };

    await req.user.save();
    res.json({
      message: 'Availability calendar updated.',
      availability: req.user.providerProfile.availability
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/providers/:id/availability?date=YYYY-MM-DD (returns open vs booked slots to prevent conflicts)
router.get('/:id/availability', async (req, res, next) => {
  try {
    const { date } = req.query;
    const provider = await User.findOne({ _id: req.params.id, role: 'provider' }).select(
      'name providerProfile.isVerified providerProfile.availability'
    );
    if (!provider) {
      return res.status(404).json({ message: 'Provider not found.' });
    }

    const avail = provider.providerProfile?.availability || {
      days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
      slots: ['09:00-11:00', '11:00-13:00', '14:00-16:00', '16:00-18:00'],
      blockedDates: []
    };

    let isDateBlocked = false;
    let isDayWorking = true;
    let bookedSlots = [];

    if (date) {
      isDateBlocked = (avail.blockedDates || []).includes(date);
      const parsed = new Date(`${date}T00:00:00`);
      if (!Number.isNaN(parsed.getTime())) {
        const dayName = DAY_NAMES[parsed.getDay()];
        isDayWorking = (avail.days || []).includes(dayName);
      }

      const activeBookings = await Booking.find({
        provider: provider._id,
        scheduledDate: date,
        status: { $in: ['Requested', 'Accepted', 'On the way', 'In Progress'] }
      }).select('scheduledSlot');

      bookedSlots = activeBookings.map((b) => b.scheduledSlot);
    }

    const availableSlots =
      isDateBlocked || !isDayWorking
        ? []
        : (avail.slots || []).filter((slot) => !bookedSlots.includes(slot));

    res.json({
      providerId: provider._id,
      providerName: provider.name,
      date: date || null,
      workingDays: avail.days || [],
      allSlots: avail.slots || [],
      blockedDates: avail.blockedDates || [],
      isDateBlocked,
      isDayWorking,
      bookedSlots,
      availableSlots
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;

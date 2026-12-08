const express = require('express');
const Service = require('../models/Service');
const User = require('../models/User');
const { authenticate, authorizeRoles } = require('../middleware/auth');

const router = express.Router();

// GET /api/services (public catalog with filters)
router.get('/', async (req, res, next) => {
  try {
    const { category, area, search } = req.query;
    const filter = { isActive: true };

    if (category && category !== 'All') {
      filter.category = category;
    }
    if (area && area !== 'All') {
      filter.areas = area;
    }
    if (search && search.trim()) {
      const rx = new RegExp(search.trim(), 'i');
      filter.$or = [{ title: rx }, { titleUrdu: rx }, { description: rx }, { category: rx }];
    }

    const services = await Service.find(filter)
      .populate(
        'provider',
        'name area providerProfile.isVerified providerProfile.averageRating providerProfile.totalReviews providerProfile.experienceYears providerProfile.availability'
      )
      .sort({ category: 1, basePrice: 1 });

    res.json({ services });
  } catch (err) {
    next(err);
  }
});

// GET /api/services/:id
router.get('/:id', async (req, res, next) => {
  try {
    const service = await Service.findOne({ _id: req.params.id, isActive: true }).populate(
      'provider',
      'name area providerProfile.isVerified providerProfile.averageRating providerProfile.totalReviews providerProfile.bio providerProfile.experienceYears providerProfile.availability'
    );
    if (!service) {
      return res.status(404).json({ message: 'Service not found.' });
    }
    res.json({ service });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/services/:id (admin-only soft delete; keeps booking history intact)
router.delete('/:id', authenticate, authorizeRoles('admin'), async (req, res, next) => {
  try {
    const service = await Service.findOneAndUpdate(
      { _id: req.params.id, isActive: true },
      { $set: { isActive: false } },
      { new: true }
    );

    if (!service) {
      return res.status(404).json({ message: 'Active service not found.' });
    }

    res.json({ message: 'Service removed from the marketplace.', service });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/services/:id (admin-only catalog update)
router.patch('/:id', authenticate, authorizeRoles('admin'), async (req, res, next) => {
  try {
    const {
      title,
      titleUrdu = '',
      category,
      description,
      descriptionUrdu = '',
      basePrice,
      durationMinutes,
      areas
    } = req.body;

    if (
      typeof title !== 'string' ||
      !title.trim() ||
      typeof category !== 'string' ||
      typeof description !== 'string' ||
      !description.trim()
    ) {
      return res.status(400).json({ message: 'Title, category, description, and basePrice are required.' });
    }
    if (typeof titleUrdu !== 'string' || typeof descriptionUrdu !== 'string') {
      return res.status(400).json({ message: 'Urdu title and description must be text.' });
    }

    const numericPrice = Number(basePrice);
    const numericDuration = Number(durationMinutes);
    if (!Number.isFinite(numericPrice) || numericPrice < 100) {
      return res.status(400).json({ message: 'Base price must be at least PKR 100.' });
    }
    if (!Number.isFinite(numericDuration) || numericDuration < 15) {
      return res.status(400).json({ message: 'Duration must be at least 15 minutes.' });
    }

    const normalizedAreas = Array.isArray(areas)
      ? [...new Set(areas.filter((area) => typeof area === 'string').map((area) => area.trim()).filter(Boolean))]
      : [];
    if (normalizedAreas.length === 0) {
      return res.status(400).json({ message: 'Select at least one service area.' });
    }

    const service = await Service.findOne({ _id: req.params.id, isActive: true });
    if (!service) {
      return res.status(404).json({ message: 'Active service not found.' });
    }

    if (service.provider) {
      const assignedProvider = await User.findOne({
        _id: service.provider,
        role: 'provider',
        'providerProfile.isVerified': true
      });
      if (!assignedProvider) {
        return res.status(400).json({ message: 'The assigned provider must be verified to edit this service.' });
      }
      if (!(assignedProvider.providerProfile.categories || []).includes(category)) {
        return res.status(400).json({ message: 'Assigned provider is not verified for this service category.' });
      }
      const providerAreas = assignedProvider.providerProfile.serviceAreas || [];
      if (normalizedAreas.some((area) => !providerAreas.includes(area))) {
        return res.status(400).json({ message: 'Assigned provider does not serve every selected area.' });
      }
    }

    service.title = title.trim();
    service.titleUrdu = titleUrdu.trim();
    service.category = category;
    service.description = description.trim();
    service.descriptionUrdu = descriptionUrdu.trim();
    service.basePrice = numericPrice;
    service.durationMinutes = numericDuration;
    service.areas = normalizedAreas;
    await service.save();

    res.json({ message: 'Service updated successfully.', service });
  } catch (err) {
    next(err);
  }
});

// POST /api/services (admin or verified provider)
router.post('/', authenticate, authorizeRoles('admin', 'provider'), async (req, res, next) => {
  try {
    if (req.user.role === 'provider' && !req.user.providerProfile?.isVerified) {
      return res.status(403).json({ message: 'Only verified providers can publish services.' });
    }

    const {
      title,
      titleUrdu = '',
      category,
      description,
      descriptionUrdu = '',
      basePrice,
      durationMinutes = 60,
      areas
    } = req.body;

    if (
      typeof title !== 'string' ||
      !title.trim() ||
      typeof category !== 'string' ||
      typeof description !== 'string' ||
      !description.trim()
    ) {
      return res.status(400).json({ message: 'Title, category, description, and basePrice are required.' });
    }

    if (typeof titleUrdu !== 'string' || typeof descriptionUrdu !== 'string') {
      return res.status(400).json({ message: 'Urdu title and description must be text.' });
    }

    const numericPrice = Number(basePrice);
    const numericDuration = Number(durationMinutes);
    if (!Number.isFinite(numericPrice) || numericPrice < 100) {
      return res.status(400).json({ message: 'Base price must be at least PKR 100.' });
    }
    if (!Number.isFinite(numericDuration) || numericDuration < 15) {
      return res.status(400).json({ message: 'Duration must be at least 15 minutes.' });
    }

    const normalizedAreas = Array.isArray(areas)
      ? [...new Set(areas.filter((area) => typeof area === 'string').map((area) => area.trim()).filter(Boolean))]
      : [req.user.area || 'Gulshan-e-Iqbal'];
    if (normalizedAreas.length === 0) {
      return res.status(400).json({ message: 'Select at least one service area.' });
    }

    let assignedProvider = null;
    if (req.user.role === 'provider') {
      assignedProvider = req.user;
    } else if (req.body.provider) {
      assignedProvider = await User.findOne({
        _id: req.body.provider,
        role: 'provider',
        'providerProfile.isVerified': true
      });
      if (!assignedProvider) {
        return res.status(400).json({ message: 'Assigned provider must be verified.' });
      }
    }

    if (assignedProvider) {
      const profile = assignedProvider.providerProfile;
      if (!(profile.categories || []).includes(category)) {
        return res.status(400).json({ message: 'Assigned provider is not verified for this service category.' });
      }
      const providerAreas = profile.serviceAreas || [];
      if (normalizedAreas.some((area) => !providerAreas.includes(area))) {
        return res.status(400).json({ message: 'Assigned provider does not serve every selected area.' });
      }
    }

    const service = await Service.create({
      title: title.trim(),
      titleUrdu: titleUrdu.trim(),
      category,
      description: description.trim(),
      descriptionUrdu: descriptionUrdu.trim(),
      basePrice: numericPrice,
      durationMinutes: numericDuration,
      areas: normalizedAreas,
      provider: assignedProvider?._id || null
    });

    res.status(201).json({ service });
  } catch (err) {
    next(err);
  }
});

module.exports = router;

const express = require('express');
const User = require('../models/User');
const { authenticate, signToken } = require('../middleware/auth');

const router = express.Router();

function sanitizeUser(user) {
  const obj = user.toObject ? user.toObject() : { ...user };
  delete obj.password;
  return obj;
}

// POST /api/auth/register
router.post('/register', async (req, res, next) => {
  try {
    const {
      name,
      email,
      password,
      role = 'customer',
      phone = '',
      area = 'Gulshan-e-Iqbal',
      address = '',
      inviteCode = ''
    } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({ message: 'Name, email, and password are required.' });
    }

    if (password.length < 6) {
      return res.status(400).json({ message: 'Password must be at least 6 characters long.' });
    }

    const normalizedRole = String(role).toLowerCase().trim();
    if (!['customer', 'provider', 'admin'].includes(normalizedRole)) {
      return res.status(400).json({ message: 'Invalid role selected.' });
    }

    if (normalizedRole === 'admin') {
      const expectedCode = process.env.ADMIN_INVITE_CODE;
      if (
        !expectedCode ||
        typeof inviteCode !== 'string' ||
        inviteCode.trim() !== expectedCode.trim()
      ) {
        return res.status(403).json({
          message: 'Invalid or missing Admin invite code. Admin registration is restricted.'
        });
      }
    }

    const existing = await User.findOne({ email: email.toLowerCase().trim() });
    if (existing) {
      return res.status(409).json({ message: 'An account with this email already exists.' });
    }

    const userData = {
      name: name.trim(),
      email: email.toLowerCase().trim(),
      password,
      role: normalizedRole,
      phone: phone.trim(),
      area: area.trim() || 'Gulshan-e-Iqbal',
      address: address.trim(),
      walletBalance: normalizedRole === 'customer' ? 15000 : 0
    };

    if (normalizedRole === 'provider') {
      userData.providerProfile = {
        verificationStatus: 'unsubmitted',
        isVerified: false,
        serviceAreas: [userData.area],
        categories: []
      };
    }

    const user = await User.create(userData);
    const token = signToken(user);

    res.status(201).json({
      token,
      user: sanitizeUser(user)
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/login
router.post('/login', async (req, res, next) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ message: 'Email and password are required.' });
    }

    const user = await User.findOne({ email: email.toLowerCase().trim() }).select('+password');
    if (!user) {
      return res.status(401).json({ message: 'Invalid email or password.' });
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      return res.status(401).json({ message: 'Invalid email or password.' });
    }

    const token = signToken(user);
    res.json({
      token,
      user: sanitizeUser(user)
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/auth/me
router.get('/me', authenticate, async (req, res) => {
  res.json({ user: sanitizeUser(req.user) });
});

module.exports = router;

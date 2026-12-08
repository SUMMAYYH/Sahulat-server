require('dotenv').config();
const fs = require('fs');
const mongoose = require('mongoose');
const path = require('path');
const connectDB = require('./config/db');
const User = require('./models/User');
const Service = require('./models/Service');
const Booking = require('./models/Booking');
const WalletTransaction = require('./models/WalletTransaction');
const Notification = require('./models/Notification');
const Review = require('./models/Review');
const Counter = require('./models/Counter');
const SlotReservation = require('./models/SlotReservation');

function escapePdfText(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function createSyntheticPdf(lines) {
  const content = [
    'BT',
    '/F1 18 Tf',
    '50 730 Td',
    '24 TL',
    `(${escapePdfText(lines[0])}) Tj`,
    '/F1 12 Tf',
    ...lines.slice(1).map((line) => `T* (${escapePdfText(line)}) Tj`),
    'ET'
  ].join('\n');
  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj',
    '4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
    `5 0 obj << /Length ${Buffer.byteLength(content, 'ascii')} >> stream\n${content}\nendstream endobj`
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf, 'ascii'));
    pdf += `${object}\n`;
  });
  const xrefOffset = Buffer.byteLength(pdf, 'ascii');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  offsets.slice(1).forEach((offset) => {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return pdf;
}

function writeSyntheticDocument(filename, subject) {
  const uploadDir = path.join(__dirname, '..', 'uploads');
  fs.mkdirSync(uploadDir, { recursive: true });
  fs.writeFileSync(
    path.join(uploadDir, filename),
    createSyntheticPdf([
      'SYNTHETIC DEMO DOCUMENT',
      subject,
      'NOT A REAL CNIC, LICENSE, OR CERTIFICATE',
      'Generated only for the Sahulat demo workflow.'
    ]),
    'ascii'
  );
}

async function seed() {
  await connectDB();
  writeSyntheticDocument('sample-cnic-kamran.pdf', 'Kamran sample provider file');
  writeSyntheticDocument('sample-cert-kamran.pdf', 'Kamran sample training file');
  writeSyntheticDocument('sample-pmdc-sana.pdf', 'Sana sample provider file');
  writeSyntheticDocument('sample-degree-hira.pdf', 'Hira sample provider file');
  writeSyntheticDocument('sample-cnic-bilal.pdf', 'Bilal sample provider file');
  console.log('Clearing existing Sahulat collections...');
  await Promise.all([
    User.deleteMany({}),
    Service.deleteMany({}),
    Booking.deleteMany({}),
    WalletTransaction.deleteMany({}),
    Notification.deleteMany({}),
    Review.deleteMany({}),
    SlotReservation.deleteMany({}),
    Counter.deleteMany({})
  ]);

  // 1. Seed Admin, Customers, Verified Providers, and Pending Provider
  const admin = await User.create({
    name: 'Ayesha Siddiqui (Admin)',
    email: 'admin@sahulat.pk',
    password: 'Password123!',
    role: 'admin',
    phone: '+92-300-1112233',
    area: 'Clifton',
    address: 'Sahulat HQ, Block 4 Clifton, Karachi',
    walletBalance: 0
  });

  const customer1 = await User.create({
    name: 'Zainab Tariq',
    email: 'customer@sahulat.pk',
    password: 'Password123!',
    role: 'customer',
    phone: '+92-321-4455667',
    area: 'Gulshan-e-Iqbal',
    address: 'House B-14, Block 13-D, Gulshan-e-Iqbal, Karachi',
    walletBalance: 25000
  });

  const customer2 = await User.create({
    name: 'Hamza Raza',
    email: 'hamza@sahulat.pk',
    password: 'Password123!',
    role: 'customer',
    phone: '+92-333-8899001',
    area: 'DHA Phase 6',
    address: 'Street 12, Khayaban-e-Ittehad, DHA Phase 6, Karachi',
    walletBalance: 18500
  });

  const provider1 = await User.create({
    name: 'Ustad Kamran Electric & AC',
    email: 'provider@sahulat.pk',
    password: 'Password123!',
    role: 'provider',
    phone: '+92-301-7766554',
    area: 'Gulshan-e-Iqbal',
    address: 'Shop 7, Rashid Minhas Road, Karachi',
    walletBalance: 4500,
    providerProfile: {
      verificationStatus: 'verified',
      isVerified: true,
      categories: ['Home Services', 'Bills & Utilities'],
      serviceAreas: ['Gulshan-e-Iqbal', 'Bahadurabad', 'PECHS', 'Nazimabad'],
      bio: '8+ years fixing inverter ACs, UPS wiring, and residential electrical panels across Karachi.',
      experienceYears: 8,
      cnicNumber: '42201-7845123-1',
      documents: [
        {
          label: 'Synthetic demo file (not an identity document)',
          url: '/uploads/sample-cnic-kamran.pdf',
          storageType: 'local',
          publicId: 'sample-cnic-kamran.pdf',
          originalName: 'cnic-kamran.pdf'
        },
        {
          label: 'Synthetic demo file (not a certificate)',
          url: '/uploads/sample-cert-kamran.pdf',
          storageType: 'local',
          publicId: 'sample-cert-kamran.pdf',
          originalName: 'saylani-hvac-cert.pdf'
        }
      ],
      availability: {
        days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
        slots: ['09:00-11:00', '11:00-13:00', '14:00-16:00', '16:00-18:00'],
        blockedDates: []
      },
      averageRating: 4.9,
      totalReviews: 1,
      submittedAt: new Date(Date.now() - 86400000 * 5),
      verifiedAt: new Date(Date.now() - 86400000 * 4),
      verifiedBy: admin._id
    }
  });

  const provider2 = await User.create({
    name: 'Dr. Sana Mahmood (Home Care)',
    email: 'sana.health@sahulat.pk',
    password: 'Password123!',
    role: 'provider',
    phone: '+92-345-2233445',
    area: 'DHA Phase 6',
    address: 'Clifton Medical Plaza, Block 2, Karachi',
    walletBalance: 7200,
    providerProfile: {
      verificationStatus: 'verified',
      isVerified: true,
      categories: ['Health Appointments'],
      serviceAreas: ['DHA Phase 6', 'Clifton', 'PECHS', 'Bahadurabad'],
      bio: 'PMDC-registered family physician & home nurse coordinator offering home checkups and diagnostics.',
      experienceYears: 6,
      cnicNumber: '42301-9912345-2',
      documents: [
        {
          label: 'Synthetic demo file (not a license)',
          url: '/uploads/sample-pmdc-sana.pdf',
          storageType: 'local',
          publicId: 'sample-pmdc-sana.pdf',
          originalName: 'pmdc-sana.pdf'
        }
      ],
      availability: {
        days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
        slots: ['09:00-11:00', '11:00-13:00', '14:00-16:00', '18:00-20:00'],
        blockedDates: []
      },
      averageRating: 5.0,
      totalReviews: 1,
      submittedAt: new Date(Date.now() - 86400000 * 6),
      verifiedAt: new Date(Date.now() - 86400000 * 5),
      verifiedBy: admin._id
    }
  });

  const provider3 = await User.create({
    name: 'Ms. Hira Khan (STEM Tutor)',
    email: 'hira.tutor@sahulat.pk',
    password: 'Password123!',
    role: 'provider',
    phone: '+92-312-9988776',
    area: 'PECHS',
    address: 'Block 6, PECHS, Karachi',
    walletBalance: 2700,
    providerProfile: {
      verificationStatus: 'verified',
      isVerified: true,
      categories: ['Tutoring'],
      serviceAreas: ['PECHS', 'Bahadurabad', 'Gulshan-e-Iqbal', 'DHA Phase 6'],
      bio: 'NED CS graduate tutoring Matric, O/A-Levels Mathematics, Physics & Coding.',
      experienceYears: 5,
      cnicNumber: '42201-3344556-8',
      documents: [
        {
          label: 'Synthetic demo file (not a degree)',
          url: '/uploads/sample-degree-hira.pdf',
          storageType: 'local',
          publicId: 'sample-degree-hira.pdf',
          originalName: 'ned-degree.pdf'
        }
      ],
      availability: {
        days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
        slots: ['14:00-16:00', '16:00-18:00', '18:00-20:00'],
        blockedDates: []
      },
      averageRating: 4.8,
      totalReviews: 0,
      submittedAt: new Date(Date.now() - 86400000 * 3),
      verifiedAt: new Date(Date.now() - 86400000 * 2),
      verifiedBy: admin._id
    }
  });

  const pendingProvider = await User.create({
    name: 'Bilal Plumbing & Water Tank Care',
    email: 'pending.provider@sahulat.pk',
    password: 'Password123!',
    role: 'provider',
    phone: '+92-302-5544332',
    area: 'Nazimabad',
    address: 'Block J, North Nazimabad, Karachi',
    walletBalance: 0,
    providerProfile: {
      verificationStatus: 'pending',
      isVerified: false,
      categories: ['Home Services'],
      serviceAreas: ['Nazimabad', 'Gulshan-e-Iqbal'],
      bio: 'Motor pump installation, geyser repair, and overhead water tank cleaning specialist.',
      experienceYears: 4,
      cnicNumber: '42101-6655443-9',
      documents: [
        {
          label: 'Synthetic demo file (not an identity document)',
          url: '/uploads/sample-cnic-bilal.pdf',
          storageType: 'local',
          publicId: 'sample-cnic-bilal.pdf',
          originalName: 'cnic-bilal.pdf'
        }
      ],
      submittedAt: new Date(Date.now() - 3600000 * 3)
    }
  });

  // 2. Seed Services across all 4 Sahulat categories
  const services = await Service.insertMany([
    {
      title: 'Split AC Master Service & Gas Check',
      titleUrdu: 'اسپلٹ اے سی ماسٹر سروس اور گیس چیک',
      category: 'Home Services',
      description: 'Complete indoor/outdoor coil jet wash, drain line flush, and cooling pressure check.',
      descriptionUrdu: 'انڈور اور آؤٹ ڈور یونٹ کی مکمل صفائی اور گیس پریشر چیک۔',
      basePrice: 2500,
      durationMinutes: 90,
      areas: ['Gulshan-e-Iqbal', 'Bahadurabad', 'PECHS', 'Nazimabad', 'DHA Phase 6', 'Clifton'],
      provider: provider1._id
    },
    {
      title: 'UPS & Home Electrical Fault Repair',
      titleUrdu: 'یو پی ایس اور گھریلو الیکٹریکل مرمت',
      category: 'Home Services',
      description: 'Breaker panel diagnostics, UPS changeover wiring, and short-circuit safety inspection.',
      descriptionUrdu: 'بریکر پینل کی جانچ، یو پی ایس وائرنگ اور شارٹ سرکٹ کی مرمت۔',
      basePrice: 1500,
      durationMinutes: 60,
      areas: ['Gulshan-e-Iqbal', 'Bahadurabad', 'PECHS', 'Nazimabad'],
      provider: provider1._id
    },
    {
      title: 'Plumbing Leak & Motor Pump Fix',
      titleUrdu: 'پلمبنگ لیکیج اور واٹر پمپ مرمت',
      category: 'Home Services',
      description: 'Tap/mixer replacement, concealed pipe leak inspection, and water motor repair.',
      descriptionUrdu: 'نل اور پائپ لیکیج کی مرمت اور واٹر موٹر کی سروس۔',
      basePrice: 1800,
      durationMinutes: 60,
      areas: ['Gulshan-e-Iqbal', 'Nazimabad', 'DHA Phase 6', 'Clifton', 'PECHS'],
      provider: null
    },
    {
      title: 'Doctor Home Visit & Vitals Checkup',
      titleUrdu: 'ڈاکٹر ہوم وزٹ اور مکمل طبی معائنہ',
      category: 'Health Appointments',
      description: 'Licensed physician home consultation with BP, blood sugar, SpO2, and prescription.',
      descriptionUrdu: 'گھر پر مستند ڈاکٹر کا معائنہ، بلڈ پریشر، شوگر اور نسخہ۔',
      basePrice: 3500,
      durationMinutes: 45,
      areas: ['DHA Phase 6', 'Clifton', 'PECHS', 'Bahadurabad'],
      provider: provider2._id
    },
    {
      title: 'Home Lab Sample Collection (CBC + Lipid)',
      titleUrdu: 'گھر پر لیب ٹیسٹ سیمپل کلیکشن',
      category: 'Health Appointments',
      description: 'Certified phlebotomist visits your doorstep for fasting blood draw & digital report.',
      descriptionUrdu: 'گھر بیٹھے بلڈ سیمپل کلیکشن اور ڈیجیٹل لیب رپورٹ۔',
      basePrice: 2200,
      durationMinutes: 30,
      areas: ['DHA Phase 6', 'Clifton', 'PECHS', 'Bahadurabad', 'Gulshan-e-Iqbal'],
      provider: provider2._id
    },
    {
      title: 'K-Electric / SSGC Bill & Solar Net-Meter Audit',
      titleUrdu: 'بجلی، گیس بل اور سولر نیٹ میٹرنگ سروس',
      category: 'Bills & Utilities',
      description: 'On-site meter load audit, tariff review, and utility bill/complaint filing assistance.',
      descriptionUrdu: 'میٹر لوڈ آڈٹ، بل کی جانچ اور یوٹیلیٹی شکایات میں معاونت۔',
      basePrice: 1200,
      durationMinutes: 45,
      areas: ['Gulshan-e-Iqbal', 'Bahadurabad', 'PECHS', 'DHA Phase 6', 'Clifton'],
      provider: provider1._id
    },
    {
      title: 'O-Level / Matric Math & Physics Home Tutoring',
      titleUrdu: 'میٹرک اور او لیول ریاضی و فزکس ہوم ٹیوشن',
      category: 'Tutoring',
      description: '90-minute 1-on-1 concept session with past-paper practice and progress summary.',
      descriptionUrdu: 'نوے منٹ کا ون آن ون لیکچر اور ماضی کے امتحانی پرچوں کی مشق۔',
      basePrice: 3000,
      durationMinutes: 90,
      areas: ['PECHS', 'Bahadurabad', 'Gulshan-e-Iqbal', 'DHA Phase 6'],
      provider: provider3._id
    }
  ]);

  // 3. Seed realistic bookings with sequential tracking numbers SH-2026-0001..0004
  const today = new Date().toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);

  const b1 = await Booking.create({
    trackingNumber: await Counter.getNextTrackingNumber(),
    customer: customer1._id,
    provider: provider1._id,
    service: services[0]._id,
    serviceSnapshot: {
      title: services[0].title,
      titleUrdu: services[0].titleUrdu,
      category: services[0].category,
      basePrice: services[0].basePrice,
      durationMinutes: services[0].durationMinutes
    },
    area: 'Gulshan-e-Iqbal',
    address: 'House B-14, Block 13-D, Gulshan-e-Iqbal, Karachi',
    scheduledDate: today,
    scheduledSlot: '09:00-11:00',
    notes: 'Drawing room 1.5 ton inverter AC needs jet wash.',
    amount: services[0].basePrice,
    status: 'Completed',
    paymentStatus: 'paid',
    paidAt: new Date(Date.now() - 3600000 * 12),
    paymentReference: 'PAY-SH-2026-0001-9A2F',
    reviewSubmitted: true,
    statusHistory: [
      {
        status: 'Requested',
        changedBy: customer1._id,
        changedByRole: 'customer',
        note: 'Requested Split AC service',
        timestamp: new Date(Date.now() - 3600000 * 20)
      },
      {
        status: 'Accepted',
        changedBy: provider1._id,
        changedByRole: 'provider',
        note: 'Accepted job for morning slot',
        timestamp: new Date(Date.now() - 3600000 * 19)
      },
      {
        status: 'On the way',
        changedBy: provider1._id,
        changedByRole: 'provider',
        note: 'Technician left Gulshan depot',
        timestamp: new Date(Date.now() - 3600000 * 17)
      },
      {
        status: 'In Progress',
        changedBy: provider1._id,
        changedByRole: 'provider',
        note: 'Coil washing and gas check started',
        timestamp: new Date(Date.now() - 3600000 * 16)
      },
      {
        status: 'Completed',
        changedBy: provider1._id,
        changedByRole: 'provider',
        note: 'Cooling verified at 11°C vent temp',
        timestamp: new Date(Date.now() - 3600000 * 14)
      }
    ]
  });

  const b2 = await Booking.create({
    trackingNumber: await Counter.getNextTrackingNumber(),
    customer: customer2._id,
    provider: provider2._id,
    service: services[3]._id,
    serviceSnapshot: {
      title: services[3].title,
      titleUrdu: services[3].titleUrdu,
      category: services[3].category,
      basePrice: services[3].basePrice,
      durationMinutes: services[3].durationMinutes
    },
    area: 'DHA Phase 6',
    address: 'Street 12, Khayaban-e-Ittehad, DHA Phase 6, Karachi',
    scheduledDate: today,
    scheduledSlot: '11:00-13:00',
    notes: 'Elderly parent routine BP & sugar checkup.',
    amount: services[3].basePrice,
    status: 'Completed',
    paymentStatus: 'paid',
    paidAt: new Date(Date.now() - 3600000 * 6),
    paymentReference: 'PAY-SH-2026-0002-7C1D',
    reviewSubmitted: true,
    statusHistory: [
      {
        status: 'Requested',
        changedBy: customer2._id,
        changedByRole: 'customer',
        note: 'Home doctor visit requested',
        timestamp: new Date(Date.now() - 3600000 * 10)
      },
      {
        status: 'Accepted',
        changedBy: provider2._id,
        changedByRole: 'provider',
        note: 'Confirmed visit for 11:00 AM',
        timestamp: new Date(Date.now() - 3600000 * 9)
      },
      {
        status: 'On the way',
        changedBy: provider2._id,
        changedByRole: 'provider',
        note: 'En route to DHA Phase 6',
        timestamp: new Date(Date.now() - 3600000 * 8)
      },
      {
        status: 'In Progress',
        changedBy: provider2._id,
        changedByRole: 'provider',
        note: 'Consultation & vitals check underway',
        timestamp: new Date(Date.now() - 3600000 * 7)
      },
      {
        status: 'Completed',
        changedBy: provider2._id,
        changedByRole: 'provider',
        note: 'Prescription shared with family',
        timestamp: new Date(Date.now() - 3600000 * 6)
      }
    ]
  });

  const b3 = await Booking.create({
    trackingNumber: await Counter.getNextTrackingNumber(),
    customer: customer1._id,
    provider: provider3._id,
    service: services[6]._id,
    serviceSnapshot: {
      title: services[6].title,
      titleUrdu: services[6].titleUrdu,
      category: services[6].category,
      basePrice: services[6].basePrice,
      durationMinutes: services[6].durationMinutes
    },
    area: 'Gulshan-e-Iqbal',
    address: 'House B-14, Block 13-D, Gulshan-e-Iqbal, Karachi',
    scheduledDate: tomorrow,
    scheduledSlot: '16:00-18:00',
    notes: 'O-Level Kinematics & Quadratics revision.',
    amount: services[6].basePrice,
    status: 'On the way',
    paymentStatus: 'unpaid',
    statusHistory: [
      {
        status: 'Requested',
        changedBy: customer1._id,
        changedByRole: 'customer',
        note: 'Booked STEM tutoring session',
        timestamp: new Date(Date.now() - 3600000 * 4)
      },
      {
        status: 'Accepted',
        changedBy: provider3._id,
        changedByRole: 'provider',
        note: 'Session confirmed with worksheet prep',
        timestamp: new Date(Date.now() - 3600000 * 2)
      },
      {
        status: 'On the way',
        changedBy: provider3._id,
        changedByRole: 'provider',
        note: 'Tutor on the way to Gulshan-e-Iqbal',
        timestamp: new Date(Date.now() - 1800000)
      }
    ]
  });

  const b4 = await Booking.create({
    trackingNumber: await Counter.getNextTrackingNumber(),
    customer: customer2._id,
    provider: null,
    service: services[2]._id,
    serviceSnapshot: {
      title: services[2].title,
      titleUrdu: services[2].titleUrdu,
      category: services[2].category,
      basePrice: services[2].basePrice,
      durationMinutes: services[2].durationMinutes
    },
    area: 'Clifton',
    address: 'Apartment 4B, Sea Breeze Plaza, Clifton Block 2, Karachi',
    scheduledDate: tomorrow,
    scheduledSlot: '14:00-16:00',
    notes: 'Kitchen sink mixer tap dripping continuously.',
    amount: services[2].basePrice,
    status: 'Requested',
    paymentStatus: 'unpaid',
    statusHistory: [
      {
        status: 'Requested',
        changedBy: customer2._id,
        changedByRole: 'customer',
        note: 'Open marketplace request created',
        timestamp: new Date(Date.now() - 900000)
      }
    ]
  });

  const activeBookings = await Booking.find({
    provider: { $ne: null },
    status: { $in: ['Requested', 'Accepted', 'On the way', 'In Progress'] }
  }).select('provider scheduledDate scheduledSlot');
  if (activeBookings.length > 0) {
    await SlotReservation.insertMany(
      activeBookings.map((booking) => ({
        provider: booking.provider,
        scheduledDate: booking.scheduledDate,
        scheduledSlot: booking.scheduledSlot,
        booking: booking._id
      }))
    );
  }

  // 4. Seed Reviews
  await Review.insertMany([
    {
      booking: b1._id,
      customer: customer1._id,
      provider: provider1._id,
      rating: 5,
      comment: 'Very punctual and thorough AC service. Zero mess left behind!'
    },
    {
      booking: b2._id,
      customer: customer2._id,
      provider: provider2._id,
      rating: 5,
      comment: 'Dr. Sana was compassionate and explained all test readings clearly.'
    }
  ]);

  // 5. Seed Wallet Transactions
  await WalletTransaction.insertMany([
    {
      user: customer1._id,
      type: 'credit',
      purpose: 'topup',
      amount: 27500,
      balanceBefore: 0,
      balanceAfter: 27500,
      idempotencyKey: 'seed-topup-c1',
      reference: 'TOP-SEED01',
      description: 'Initial Sahulat Wallet deposit'
    },
    {
      user: customer1._id,
      booking: b1._id,
      type: 'debit',
      purpose: 'booking_payment',
      amount: b1.amount,
      balanceBefore: 27500,
      balanceAfter: 25000,
      idempotencyKey: 'seed-pay-b1',
      reference: b1.paymentReference,
      description: `Payment for ${b1.trackingNumber} (${b1.serviceSnapshot.title})`
    },
    {
      user: provider1._id,
      booking: b1._id,
      type: 'credit',
      purpose: 'provider_payout',
      amount: 2250,
      balanceBefore: 2250,
      balanceAfter: 4500,
      idempotencyKey: 'seed-payout-b1',
      reference: `OUT-${b1.trackingNumber}`,
      description: `Provider earnings (90%) for ${b1.trackingNumber}`
    },
    {
      user: customer2._id,
      booking: b2._id,
      type: 'debit',
      purpose: 'booking_payment',
      amount: b2.amount,
      balanceBefore: 22000,
      balanceAfter: 18500,
      idempotencyKey: 'seed-pay-b2',
      reference: b2.paymentReference,
      description: `Payment for ${b2.trackingNumber} (${b2.serviceSnapshot.title})`
    }
  ]);

  // 6. Seed Notifications
  await Notification.insertMany([
    {
      user: customer1._id,
      title: `${b3.trackingNumber} is now On the way`,
      message: `${provider3.name} is on the way for your tutoring session.`,
      type: 'booking_status',
      relatedBooking: b3._id,
      trackingNumber: b3.trackingNumber,
      isRead: false
    },
    {
      user: provider1._id,
      title: `Open Job Alert: ${b4.trackingNumber}`,
      message: `New "Plumbing Leak & Motor Pump Fix" request in Clifton for ${tomorrow}.`,
      type: 'booking_new',
      relatedBooking: b4._id,
      trackingNumber: b4.trackingNumber,
      isRead: false
    },
    {
      user: admin._id,
      title: 'Pending Provider Verification',
      message: `${pendingProvider.name} submitted CNIC documents for Home Services approval.`,
      type: 'provider_verification',
      isRead: false
    }
  ]);

  console.log('Seed completed successfully!');
  console.log('--- Seeded Demo Accounts (Password: Password123!) ---');
  console.log('Customer 1:', customer1.email);
  console.log('Customer 2:', customer2.email);
  console.log('Verified Provider 1:', provider1.email);
  console.log('Verified Provider 2:', provider2.email);
  console.log('Verified Provider 3:', provider3.email);
  console.log('Pending Provider:', pendingProvider.email);
  console.log('Admin:', admin.email, `(Invite code configured: ${Boolean(process.env.ADMIN_INVITE_CODE)})`);

  await mongoose.disconnect();
}

seed().catch((err) => {
  console.error('Seed error:', err);
  process.exit(1);
});

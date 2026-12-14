'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'appointments.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const SLOTS = ['10:00 AM', '11:30 AM', '02:00 PM', '04:00 PM', '05:30 PM'];
const PRICES = {
  'Teeth Whitening': 180,
  'Invisible Aligners': 450,
  HydraFacial: 220,
  'Laser Skin Rejuvenation': 320,
  'Dental Implants': 450,
  Consultation: 120
};
const TREATMENT_MINUTES = {
  'Teeth Whitening': 60,
  'Invisible Aligners': 45,
  HydraFacial: 60,
  'Laser Skin Rejuvenation': 45,
  'Dental Implants': 90,
  Consultation: 30
};
const LOCATIONS = ['London', 'Dubai'];
const LOCATION_TIME_ZONES = {
  London: 'Europe/London',
  Dubai: 'Asia/Dubai'
};
const PRIORITIES = ['Standard', 'Express Same-Day'];
const STATUSES = ['Pending', 'Confirmed', 'Checked-In', 'Completed', 'Cancelled'];
const EXPRESS_FEE = 50;

app.disable('x-powered-by');
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'", 'https://cdn.tailwindcss.com', 'https://cdnjs.cloudflare.com'],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com'],
      imgSrc: ["'self'", 'data:', 'https://images.unsplash.com'],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      upgradeInsecureRequests: null
    }
  }
}));
app.use(express.json({ limit: '20kb' }));
app.use(express.static(PUBLIC_DIR, { extensions: ['html'], maxAge: '1h' }));

const bookingLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many booking attempts. Please try again shortly.' }
});
const patientBookingLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 12,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many booking lookups. Please try again shortly.' }
});

function localDateString(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function dateStringInTimeZone(date, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date)
    .filter((part) => part.type !== 'literal')
    .map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function sampleBookings() {
  const today = new Date();
  const dateAtOffset = (offset) => {
    const date = new Date(today);
    date.setDate(date.getDate() + offset);
    return localDateString(date);
  };
  return [
    {
      id: 'LUM-4821',
      name: 'Amelia Hart',
      phone: '+1 555 019 2834',
      email: 'amelia.hart@example.com',
      treatment: 'Teeth Whitening',
      date: dateAtOffset(0),
      time: '10:00 AM',
      status: 'Confirmed',
      createdAt: new Date().toISOString()
    },
    {
      id: 'LUM-4822',
      name: 'Oliver James',
      phone: '+44 7700 900123',
      email: 'oliver.james@example.com',
      treatment: 'Invisible Aligners',
      date: dateAtOffset(1),
      time: '02:00 PM',
      status: 'Pending',
      createdAt: new Date().toISOString()
    },
    {
      id: 'LUM-4823',
      name: 'Sofia Bennett',
      phone: '+971 50 123 4567',
      email: 'sofia.bennett@example.com',
      treatment: 'HydraFacial',
      date: dateAtOffset(2),
      time: '11:30 AM',
      status: 'Completed',
      createdAt: new Date().toISOString()
    }
  ];
}

let writeQueue = Promise.resolve();

async function ensureDataFile() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    await fs.access(DATA_FILE);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await writeBookings(sampleBookings());
  }
}

async function readBookings() {
  const contents = await fs.readFile(DATA_FILE, 'utf8');
  const bookings = JSON.parse(contents);
  if (!Array.isArray(bookings)) {
    throw new Error('Appointments data must be a JSON array.');
  }
  return bookings;
}

function writeBookings(bookings) {
  const operation = writeQueue.then(async () => {
    await fs.mkdir(DATA_DIR, { recursive: true });
    const temporaryFile = `${DATA_FILE}.${process.pid}.${crypto.randomUUID()}.tmp`;
    await fs.writeFile(temporaryFile, `${JSON.stringify(bookings, null, 2)}\n`, { flag: 'wx' });
    await fs.rename(temporaryFile, DATA_FILE);
  });
  writeQueue = operation.catch(() => {});
  return operation;
}

function updateBookings(mutator) {
  const operation = writeQueue.then(async () => {
    const bookings = await readBookings();
    const result = await mutator(bookings);
    if (result?.changed) {
      const temporaryFile = `${DATA_FILE}.${process.pid}.${crypto.randomUUID()}.tmp`;
      await fs.writeFile(temporaryFile, `${JSON.stringify(bookings, null, 2)}\n`, { flag: 'wx' });
      await fs.rename(temporaryFile, DATA_FILE);
    }
    return result;
  });
  writeQueue = operation.catch(() => {});
  return operation;
}

function validDate(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

function isValidEmail(email) {
  return typeof email === 'string' && email.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function adminOnly(req, res, next) {
  const supplied = req.get('x-admin-password') || '';
  const expectedBuffer = Buffer.from(ADMIN_PASSWORD);
  const suppliedBuffer = Buffer.from(supplied);
  const authorized = suppliedBuffer.length === expectedBuffer.length &&
    crypto.timingSafeEqual(suppliedBuffer, expectedBuffer);
  if (!authorized) return res.status(401).json({ error: 'Invalid admin password.' });
  next();
}

function bookingSummary(bookings) {
  const active = bookings.filter((booking) => booking.status !== 'Cancelled');
  return {
    total: bookings.length,
    confirmed: bookings.filter((booking) => booking.status === 'Confirmed').length,
    pending: bookings.filter((booking) => booking.status === 'Pending').length,
    estimatedRevenue: active.reduce((sum, booking) => sum + bookingRevenue(booking), 0)
  };
}

function bookingTreatments(booking) {
  return Array.isArray(booking.treatments) && booking.treatments.length
    ? booking.treatments
    : [booking.treatment];
}

function bookingRevenue(booking) {
  const treatmentTotal = bookingTreatments(booking)
    .reduce((sum, treatment) => sum + (PRICES[treatment] || 0), 0);
  const expressFee = Number.isFinite(booking.expressFee)
    ? booking.expressFee
    : booking.priority === 'Express Same-Day' ? EXPRESS_FEE : 0;
  return treatmentTotal + expressFee;
}

app.get('/api/slots', async (req, res, next) => {
  try {
    const { date, location } = req.query;
    if (!validDate(date)) {
      return res.status(400).json({ error: 'Provide a valid date in YYYY-MM-DD format.' });
    }
    if (location !== undefined && !LOCATIONS.includes(location)) {
      return res.status(400).json({ error: 'Select a valid clinic location.' });
    }
    await ensureDataFile();
    const bookings = await readBookings();
    const booked = bookings
      .filter((booking) => booking.date === date && booking.status !== 'Cancelled' &&
        (location === undefined || !booking.location || booking.location === location))
      .map((booking) => booking.time);
    res.json({ date, bookedSlots: [...new Set(booked)] });
  } catch (error) {
    next(error);
  }
});

app.post('/api/bookings', bookingLimiter, async (req, res, next) => {
  try {
    const body = req.body || {};
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const { date, time } = body;
    const treatments = Array.isArray(body.treatments)
      ? body.treatments
      : [body.treatment];
    const location = body.location === undefined ? 'London' : body.location;
    const priority = body.priority === undefined ? 'Standard' : body.priority;
    const notes = typeof body.notes === 'string' ? body.notes.trim() : '';

    if (name.length < 2 || name.length > 100) {
      return res.status(400).json({ error: 'Enter a name between 2 and 100 characters.' });
    }
    if (phone.length < 7 || phone.length > 30 || !/^[+\d\s().-]+$/.test(phone)) {
      return res.status(400).json({ error: 'Enter a valid phone or WhatsApp number.' });
    }
    if (!isValidEmail(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    if (!Array.isArray(treatments) || treatments.length < 1 || treatments.length > Object.keys(PRICES).length ||
      treatments.some((treatment) => typeof treatment !== 'string' || !Object.hasOwn(PRICES, treatment)) ||
      new Set(treatments).size !== treatments.length) {
      return res.status(400).json({ error: 'Select one or more valid treatments.' });
    }
    if (!LOCATIONS.includes(location)) return res.status(400).json({ error: 'Select a valid clinic location.' });
    if (!PRIORITIES.includes(priority)) return res.status(400).json({ error: 'Select a valid appointment priority.' });
    const clinicToday = dateStringInTimeZone(new Date(), LOCATION_TIME_ZONES[location]);
    if (!validDate(date) || date < clinicToday) {
      return res.status(400).json({ error: 'Choose a valid date that is not in the past.' });
    }
    if (priority === 'Express Same-Day' && date !== clinicToday) {
      return res.status(400).json({ error: 'Express Same-Day requests must use today’s date.' });
    }
    if (notes.length > 500) return res.status(400).json({ error: 'Appointment notes must be 500 characters or fewer.' });
    if (!SLOTS.includes(time)) return res.status(400).json({ error: 'Select a valid time slot.' });

    await ensureDataFile();
    const result = await updateBookings((bookings) => {
      const alreadyBooked = bookings.some((booking) =>
        booking.date === date && booking.time === time && booking.status !== 'Cancelled' &&
        (!booking.location || booking.location === location)
      );
      if (alreadyBooked) return { changed: false, conflict: true };

      let id;
      do {
        id = `LUM-${crypto.randomInt(1000, 10000)}`;
      } while (bookings.some((booking) => booking.id === id));

      const booking = {
        id,
        name,
        phone,
        email,
        treatment: treatments.join(', '),
        treatments,
        date,
        time,
        location,
        priority,
        expressFee: priority === 'Express Same-Day' ? EXPRESS_FEE : 0,
        estimatedChairMinutes: treatments.reduce((sum, treatment) => sum + TREATMENT_MINUTES[treatment], 0),
        notes,
        status: 'Pending',
        createdAt: new Date().toISOString()
      };
      bookings.unshift(booking);
      return { changed: true, booking };
    });

    if (result.conflict) {
      return res.status(409).json({ error: 'That time was just booked. Please choose another slot.' });
    }
    res.status(201).json({ booking: result.booking });
  } catch (error) {
    next(error);
  }
});

app.get('/api/bookings/:id', patientBookingLimiter, async (req, res, next) => {
  try {
    const email = typeof req.get('x-booking-email') === 'string'
      ? req.get('x-booking-email').trim().toLowerCase()
      : '';
    if (!isValidEmail(email)) return res.status(400).json({ error: 'Enter the email address used for this booking.' });
    await ensureDataFile();
    const bookings = await readBookings();
    const booking = bookings.find((item) =>
      item.id === req.params.id && item.email.toLowerCase() === email
    );
    if (!booking) return res.status(404).json({ error: 'Booking not found or verification failed.' });
    res.set('Cache-Control', 'no-store');
    res.json({
      booking: {
        id: booking.id,
        name: booking.name,
        treatment: booking.treatment,
        treatments: bookingTreatments(booking),
        date: booking.date,
        time: booking.time,
        location: booking.location || 'London',
        priority: booking.priority || 'Standard',
        status: booking.status
      }
    });
  } catch (error) {
    next(error);
  }
});

app.patch('/api/bookings/:id/cancel', patientBookingLimiter, async (req, res, next) => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!isValidEmail(email)) return res.status(400).json({ error: 'Enter the email address used for this booking.' });
    await ensureDataFile();
    const result = await updateBookings((bookings) => {
      const booking = bookings.find((item) =>
        item.id === req.params.id && item.email.toLowerCase() === email
      );
      if (!booking) return { changed: false, notFound: true };
      if (booking.status === 'Cancelled') return { changed: false, alreadyCancelled: true };
      if (booking.status === 'Completed' || booking.status === 'Checked-In') {
        return { changed: false, notCancellable: true };
      }
      booking.status = 'Cancelled';
      return { changed: true, booking };
    });
    if (result.notFound) return res.status(404).json({ error: 'Booking not found or verification failed.' });
    if (result.alreadyCancelled) return res.status(409).json({ error: 'This booking is already cancelled.' });
    if (result.notCancellable) {
      return res.status(409).json({ error: 'This appointment can no longer be cancelled online. Please contact the clinic.' });
    }
    res.set('Cache-Control', 'no-store');
    res.json({ booking: { id: result.booking.id, status: result.booking.status } });
  } catch (error) {
    next(error);
  }
});

app.get('/api/admin/bookings', adminOnly, async (req, res, next) => {
  try {
    await ensureDataFile();
    const bookings = await readBookings();
    res.json({ bookings, stats: bookingSummary(bookings) });
  } catch (error) {
    next(error);
  }
});

app.patch('/api/admin/bookings/:id', adminOnly, async (req, res, next) => {
  try {
    const { status } = req.body || {};
    if (!STATUSES.includes(status)) {
      return res.status(400).json({ error: `Status must be one of: ${STATUSES.join(', ')}.` });
    }
    await ensureDataFile();
    const result = await updateBookings((bookings) => {
      const booking = bookings.find((item) => item.id === req.params.id);
      if (!booking) return { changed: false, notFound: true };
      if (status !== 'Cancelled' && bookings.some((item) =>
        item.id !== booking.id && item.date === booking.date && item.time === booking.time &&
        item.status !== 'Cancelled' &&
        (!item.location || !booking.location || item.location === booking.location)
      )) {
        return { changed: false, conflict: true };
      }
      booking.status = status;
      return { changed: true, booking };
    });
    if (result.notFound) return res.status(404).json({ error: 'Booking not found.' });
    if (result.conflict) return res.status(409).json({ error: 'That slot is occupied by another active booking.' });
    res.json({ booking: result.booking });
  } catch (error) {
    next(error);
  }
});

app.delete('/api/admin/bookings/:id', adminOnly, async (req, res, next) => {
  try {
    await ensureDataFile();
    const result = await updateBookings((bookings) => {
      const index = bookings.findIndex((booking) => booking.id === req.params.id);
      if (index === -1) return { changed: false, notFound: true };
      const [booking] = bookings.splice(index, 1);
      return { changed: true, booking };
    });
    if (result.notFound) return res.status(404).json({ error: 'Booking not found.' });
    res.json({ deleted: result.booking.id });
  } catch (error) {
    next(error);
  }
});

app.get('/admin', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'admin.html')));

app.use((error, req, res, next) => {
  console.error(error);
  if (res.headersSent) return next(error);
  res.status(500).json({ error: 'An unexpected server error occurred.' });
});

ensureDataFile()
  .then(() => app.listen(PORT, () => {
    console.log(`Lumière Clinic is running at http://localhost:${PORT}`);
  }))
  .catch((error) => {
    console.error('Unable to initialize appointment storage:', error);
    process.exitCode = 1;
  });

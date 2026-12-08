const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
require('dotenv').config();

const authRoutes = require('./routes/auth');
const userRoutes = require('./routes/users');
const dashboardRoutes = require('./routes/dashboard');
const houseRoutes = require('./routes/houses');
const roomRoutes = require('./routes/rooms');
const invoiceRoutes = require('./routes/invoices');
const notificationRoutes = require('./routes/notifications');
const feedbackRoutes = require('./routes/feedbacks');
const statisticsRoutes = require('./routes/statistics');

const app = express();

app.use(cors());
app.use(express.json());

app.use((req, res, next) => {
  res.on('finish', () => {
    console.log(
      `${req.method} ${req.originalUrl.split('?')[0]} → ${res.statusCode}`
    );
  });

  next();
});

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/houses', houseRoutes);
app.use('/api/rooms', roomRoutes);
app.use('/api/invoices', invoiceRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/feedbacks', feedbackRoutes);
app.use('/api/statistics', statisticsRoutes);

const PORT = process.env.PORT || 5000;

async function startServer() {
  const requiredVars = [
    'MONGO_URI',
    'JWT_SECRET',
    'EMAIL_USER',
    'EMAIL_PASS'
  ];

  const missingVars = requiredVars.filter(
    (name) => !process.env[name]?.trim()
  );

  if (missingVars.length > 0) {
    console.error(
      `Thiếu biến môi trường: ${missingVars.join(', ')}`
    );
    process.exit(1);
  }

  try {
    await mongoose.connect(process.env.MONGO_URI);
    console.log('Kết nối MongoDB Atlas thành công!');

    const server = app.listen(PORT, '0.0.0.0', () => {
      console.log(`Server đang chạy tại port ${PORT}`);
    });

    server.on('error', (err) => {
      console.error('Không thể mở cổng server:', err.code);
      process.exit(1);
    });
  } catch (err) {
    console.error('Không thể kết nối MongoDB:', err.name);
    process.exit(1);
  }
}

startServer();
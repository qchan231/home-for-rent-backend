const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
require('dotenv').config();

const authRoutes = require('./routes/auth');
const userRoutes = require('./routes/users');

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
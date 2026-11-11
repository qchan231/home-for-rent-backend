const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
require('dotenv').config();

const authRoutes = require('./routes/auth');
const userRoutes = require('./routes/users');

const app = express();
app.use(cors());
app.use(express.json());

// API Routes
app.use((req, res, next) => {
  console.log(req.method, req.url, req.body);
  next();
});
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
// Kết nối MongoDB Atlas
mongoose.connect(process.env.MONGO_URI)
  .then(() => console.log('✅ Kết nối MongoDB Atlas thành công!'))
  .catch((err) => console.error('❌ Lỗi kết nối Database:', err));

const PORT = process.env.PORT || 5000;
app.listen(PORT,'0.0.0.0', () => {
  console.log(` Server đang chạy tại port ${PORT}`);
});
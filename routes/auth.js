const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const User = require('../models/User');
const { sendOtpMail } = require('../utils/mailer');

// ===== ĐĂNG KÝ =====
router.post('/register', async (req, res) => {
  try {
    const { email, password, fullName, phone, role } = req.body;

    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return res.status(400).json({ success: false, message: 'Email này đã được sử dụng!' });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    const newUser = new User({
      email,
      password: hashedPassword,
      fullName,
      phone,
      role: role || 'user'
    });

    await newUser.save();
    res.status(201).json({ success: true, message: 'Đăng ký tài khoản thành công!' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ===== ĐĂNG NHẬP =====
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const user = await User.findOne({ email });
    if (!user) {
      return res.status(400).json({ success: false, message: 'Email hoặc mật khẩu không đúng!' });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(400).json({ success: false, message: 'Email hoặc mật khẩu không đúng!' });
    }

    const token = jwt.sign(
      { id: user._id, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.status(200).json({
      success: true,
      message: 'Đăng nhập thành công!',
      token,
      user: {
        id: user._id,
        email: user.email,
        fullName: user.fullName,
        phone: user.phone,
        role: user.role
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ===== QUÊN MẬT KHẨU =====

// Kiểm tra OTP: trả về chuỗi lỗi, hoặc null nếu hợp lệ
async function checkOtp(user, otp) {
  if (!user || !user.resetOtp || !user.resetOtpExpires) {
    return 'Bạn chưa yêu cầu mã OTP!';
  }
  if (user.resetOtpExpires < new Date()) {
    return 'Mã OTP đã hết hạn!';
  }
  if (user.resetOtpAttempts >= 5) {
    return 'Bạn nhập sai quá nhiều lần, hãy yêu cầu mã mới!';
  }
  const ok = await bcrypt.compare(String(otp || ''), user.resetOtp);
  if (!ok) {
    user.resetOtpAttempts += 1;
    await user.save();
    return 'Mã OTP không đúng!';
  }
  return null;
}

// Bước 1: gửi OTP (chỉ khi email tồn tại trong MongoDB)
router.post('/forgot-password', async (req, res) => {
  try {
    const email = (req.body.email || '').trim();
    const user = await User.findOne({ email });
    if (!user) {
      return res.status(404).json({ success: false, message: 'Email chưa được đăng ký!' });
    }

    // Chống spam: 60 giây mới được gửi lại
    if (user.resetOtpSentAt && Date.now() - user.resetOtpSentAt.getTime() < 60 * 1000) {
      return res.status(429).json({ success: false, message: 'Vui lòng đợi 60 giây rồi gửi lại mã!' });
    }

    const otp = String(crypto.randomInt(100000, 1000000)); // 6 chữ số
    user.resetOtp = await bcrypt.hash(otp, 10);            // lưu dạng băm
    user.resetOtpExpires = new Date(Date.now() + 5 * 60 * 1000);
    user.resetOtpSentAt = new Date();
    user.resetOtpAttempts = 0;
    await user.save();

    await sendOtpMail(user.email, otp);
    res.json({ success: true, message: 'Đã gửi mã OTP về email của bạn!' });
  } catch (error) {
    console.error('forgot-password:', error);
    res.status(500).json({ success: false, message: 'Không gửi được email: ' + error.message });
  }
});

// Bước 2: kiểm tra OTP
router.post('/verify-otp', async (req, res) => {
  try {
    const { email, otp } = req.body;
    const user = await User.findOne({ email: (email || '').trim() });
    const err = await checkOtp(user, otp);
    if (err) return res.status(400).json({ success: false, message: err });
    res.json({ success: true, message: 'OTP hợp lệ!' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Bước 3: đặt mật khẩu mới
router.post('/reset-password', async (req, res) => {
  try {
    const { email, otp, newPassword } = req.body;
    if (!newPassword || newPassword.length < 6) {
      return res.status(400).json({ success: false, message: 'Mật khẩu phải có ít nhất 6 ký tự!' });
    }
    const user = await User.findOne({ email: (email || '').trim() });
    const err = await checkOtp(user, otp);
    if (err) return res.status(400).json({ success: false, message: err });

    const salt = await bcrypt.genSalt(10);
    user.password = await bcrypt.hash(newPassword, salt);
    user.resetOtp = undefined;          // dùng xong thì xóa
    user.resetOtpExpires = undefined;
    user.resetOtpSentAt = undefined;
    user.resetOtpAttempts = 0;
    await user.save();

    res.json({ success: true, message: 'Đặt lại mật khẩu thành công!' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = router;
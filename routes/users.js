const express = require('express');
const User = require('../models/User');
const authMiddleware = require('../middleware/authMiddleware');

const router = express.Router();

const bcrypt = require('bcryptjs');

// Tất cả API bên dưới đều yêu cầu token hợp lệ.
router.use(authMiddleware);

function buildProfile(user) {
  const requiredFields = {
    fullName: 'Họ tên',
    email: 'Email',
    phone: 'Số điện thoại',
    dateOfBirth: 'Ngày sinh',
    hometown: 'Quê quán',
    currentAddress: 'Nơi ở hiện tại',
    citizenId: 'CCCD'
  };

  const missingFields = Object.keys(requiredFields)
    .filter(key => {
      const value = user[key];

      return value == null
        || (typeof value === 'string' && !value.trim());
    })
    .map(key => requiredFields[key]);

  return {
    success: true,
    profileComplete: missingFields.length === 0,
    missingFields,
    user: {
      id: user._id.toString(),
      fullName: user.fullName,
      email: user.email,
      phone: user.phone || '',
      role: user.role,
      avatarUrl: user.avatarUrl || '',
      dateOfBirth: user.dateOfBirth
        ? user.dateOfBirth.toISOString().slice(0, 10)
        : null,
      hometown: user.hometown || '',
      currentAddress: user.currentAddress || '',
      citizenId: user.citizenId || ''
    }
  };
}

// GET /api/users/me
router.get('/me', async (req, res) => {
  try {
    const user = await User.findById(req.userId);

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Tài khoản không còn tồn tại!'
      });
    }

    return res.json(buildProfile(user));
  } catch (error) {
    console.error('get-profile:', error);

    return res.status(500).json({
      success: false,
      message: 'Không lấy được hồ sơ!'
    });
  }
});

// PATCH /api/users/me
router.patch('/me', async (req, res) => {
  try {
    const body = req.body;

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({
        success: false,
        message: 'Dữ liệu không hợp lệ!'
      });
    }

    // Không cho sửa email, role, password hoặc OTP qua API này.
    const allowedFields = [
      'fullName',
      'phone',
      'dateOfBirth',
      'hometown',
      'currentAddress',
      'citizenId'
    ];

    const updates = {};

    for (const key of Object.keys(body)) {
      if (!allowedFields.includes(key)) {
        return res.status(400).json({
          success: false,
          message: `Không được cập nhật trường: ${key}`
        });
      }

      if (typeof body[key] !== 'string') {
        return res.status(400).json({
          success: false,
          message: `Trường ${key} phải là chuỗi!`
        });
      }

      const value = body[key].trim();

      if (!value) {
        return res.status(400).json({
          success: false,
          message: `Trường ${key} không được để trống!`
        });
      }

      updates[key] = value;
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Chưa có thông tin cần cập nhật!'
      });
    }

    if (updates.phone && !/^[0-9]{10,15}$/.test(updates.phone)) {
      return res.status(400).json({
        success: false,
        message: 'Số điện thoại phải gồm 10–15 chữ số!'
      });
    }

    if (updates.citizenId && !/^[0-9]{12}$/.test(updates.citizenId)) {
      return res.status(400).json({
        success: false,
        message: 'CCCD phải gồm 12 chữ số!'
      });
    }

    if (updates.dateOfBirth) {
      const value = updates.dateOfBirth;

      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return res.status(400).json({
          success: false,
          message: 'Ngày sinh phải có dạng yyyy-MM-dd!'
        });
      }

      const date = new Date(`${value}T00:00:00.000Z`);

      // Kiểm tra cả những ngày không tồn tại như 2025-02-30.
      if (
        Number.isNaN(date.getTime())
        || date.toISOString().slice(0, 10) !== value
      ) {
        return res.status(400).json({
          success: false,
          message: 'Ngày sinh không hợp lệ!'
        });
      }

      if (date.getTime() > Date.now()) {
        return res.status(400).json({
          success: false,
          message: 'Ngày sinh không được ở tương lai!'
        });
      }

      updates.dateOfBirth = date;
    }

    const user = await User.findByIdAndUpdate(
      req.userId,
      { $set: updates },
      {
        returnDocument: 'after',
        runValidators: true
      }
    );

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Tài khoản không còn tồn tại!'
      });
    }

    return res.json({
      ...buildProfile(user),
      message: 'Cập nhật hồ sơ thành công!'
    });
  } catch (error) {
    if (error.name === 'ValidationError' || error.name === 'CastError') {
      return res.status(400).json({
        success: false,
        message: 'Thông tin hồ sơ không hợp lệ!'
      });
    }

    console.error('update-profile:', error);

    return res.status(500).json({
      success: false,
      message: 'Không cập nhật được hồ sơ!'
    });
  }
});
// PATCH /api/users/me/password
router.patch('/me/password', async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body || {};

    if (
      typeof currentPassword !== 'string'
      || typeof newPassword !== 'string'
      || !currentPassword
      || newPassword.length < 6
    ) {
      return res.status(400).json({
        success: false,
        message: 'Nhập mật khẩu hiện tại và mật khẩu mới ít nhất 6 ký tự!'
      });
    }

    // bcrypt chỉ xử lý tối đa 72 byte.
    if (Buffer.byteLength(newPassword, 'utf8') > 72) {
      return res.status(400).json({
        success: false,
        message: 'Mật khẩu mới quá dài, tối đa 72 byte UTF-8!'
      });
    }

    const user = await User.findById(req.userId);

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Tài khoản không còn tồn tại!'
      });
    }

    const isCorrect = await bcrypt.compare(
      currentPassword,
      user.password
    );

    if (!isCorrect) {
      return res.status(400).json({
        success: false,
        message: 'Mật khẩu hiện tại không đúng!'
      });
    }

    const isSamePassword = await bcrypt.compare(
      newPassword,
      user.password
    );

    if (isSamePassword) {
      return res.status(400).json({
        success: false,
        message: 'Mật khẩu mới phải khác mật khẩu hiện tại!'
      });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);

    // Tránh ghi đè nếu một request khác vừa đổi mật khẩu.
    const result = await User.updateOne(
      {
        _id: user._id,
        password: user.password
      },
      {
        $set: {
          password: hashedPassword,
          resetOtpAttempts: 0
        },
        $unset: {
          resetOtp: '',
          resetOtpExpires: '',
          resetOtpSentAt: ''
        }
      }
    );

    if (result.matchedCount !== 1) {
      return res.status(409).json({
        success: false,
        message: 'Mật khẩu đã thay đổi. Vui lòng thử lại!'
      });
    }

    return res.json({
      success: true,
      message: 'Đổi mật khẩu thành công!'
    });
  } catch (error) {
    console.error('change-password:', error);

    return res.status(500).json({
      success: false,
      message: 'Không đổi được mật khẩu!'
    });
  }
});
module.exports = router;
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

function authMiddleware(req, res, next) {
  const authorization = req.get('Authorization') || '';
  const match = authorization.match(/^Bearer\s+(\S+)$/i);

  if (!match) {
    return res.status(401).json({
      success: false,
      message: 'Vui lòng đăng nhập!'
    });
  }

  let decoded;

  try {
    decoded = jwt.verify(match[1], process.env.JWT_SECRET, {
      algorithms: ['HS256']
    });
  } catch (error) {
    if (
      error.name === 'TokenExpiredError'
      || error.name === 'JsonWebTokenError'
      || error.name === 'NotBeforeError'
    ) {
      return res.status(401).json({
        success: false,
        message: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn!'
      });
    }

    console.error('auth-middleware:', error);

    return res.status(500).json({
      success: false,
      message: 'Không thể xác thực phiên đăng nhập!'
    });
  }

  if (
    !decoded
    || typeof decoded.id !== 'string'
    || !mongoose.isObjectIdOrHexString(decoded.id)
  ) {
    return res.status(401).json({
      success: false,
      message: 'Token không hợp lệ!'
    });
  }

  // users.js dùng giá trị này để lấy đúng tài khoản.
  req.userId = decoded.id;
  next();
}

module.exports = authMiddleware;
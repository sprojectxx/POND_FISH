const { isValidIndianMobile } = require('../validators/common');
const { sanitizeMobile } = require('../db/repositories/customerRepository');

function getDemoLogin() {
  const mobile = process.env.DEMO_LOGIN_MOBILE?.trim();
  const otp = process.env.DEMO_LOGIN_OTP?.trim();
  if (!isValidIndianMobile(mobile) || !/^\d{6}$/.test(otp || '')) return null;
  return { mobileNumber: sanitizeMobile(mobile), otp };
}

module.exports = { getDemoLogin };

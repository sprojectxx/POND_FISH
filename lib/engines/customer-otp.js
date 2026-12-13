const { createHmac, randomInt } = require('node:crypto');
const { isIP } = require('node:net');
const { isValidIndianMobile } = require('../validators/common');
const { sanitizeMobile } = require('../db/repositories/customerRepository');
const { getDemoLogin } = require('../auth/customer-demo');
const otpRepository = require('../db/repositories/otpRepository');
const { getWhatsAppConfig, sendWhatsAppOtp } = require('../adapters/whatsapp/cloud-api');
const { authenticateCustomer, getJwtSecret } = require('./customer');

function getRequestSource(request) {
  const ip = process.env.VERCEL === '1' ? request.headers.get('x-vercel-forwarded-for')?.split(',')[0].trim() : null;
  return isIP(ip || '') ? ip : 'local';
}

function error(code, message, status, retryAfterSeconds) {
  return Object.assign(new Error(message), { code, status, retryAfterSeconds });
}

function cleanMobile(mobileNumber) {
  if (!isValidIndianMobile(mobileNumber)) {
    throw error('INVALID_MOBILE_NUMBER', 'Enter a valid 10-digit Indian mobile number.', 400);
  }
  return sanitizeMobile(mobileNumber);
}

function hashOtp(mobile, otp, demo) {
  return createHmac('sha256', getJwtSecret())
    .update(JSON.stringify(['pondfish-customer-otp', demo, mobile, otp]))
    .digest('hex');
}

function reject(result) {
  if (result.retryAfterSeconds) {
    throw error(result.code, 'Please wait before trying again.', 429, result.retryAfterSeconds);
  }
  if (result.code === 'OTP_EXPIRED') {
    throw error(result.code, 'This code has expired or was already used. Request another code.', 401);
  }
  throw error('INVALID_OTP', 'The verification code is incorrect.', 401);
}

async function requestCustomerOtp({ mobileNumber, source }) {
  const mobile = cleanMobile(mobileNumber);
  const demo = getDemoLogin();
  const isDemo = demo?.mobileNumber === mobile;
  const config = getWhatsAppConfig();
  const localDelivery = !config && process.env.NODE_ENV === 'development' && process.env.WHATSAPP_DEV_CONSOLE === 'true';
  if (!isDemo && !config && !localDelivery) {
    throw error('WHATSAPP_UNAVAILABLE', 'WhatsApp sign-in is unavailable right now.', 503);
  }

  const otp = isDemo ? demo.otp : String(randomInt(1000000)).padStart(6, '0');
  const result = await otpRepository.issueOtp({
    mobileNumber: mobile, source, otpHash: hashOtp(mobile, otp, isDemo),
  });
  if (!result.challengeId) reject(result);

  if (!isDemo) {
    try {
      if (localDelivery) console.info('[Local customer OTP]', otp);
      else await sendWhatsAppOtp(config, mobile, otp);
    } catch {
      await otpRepository.discardOtp(mobile, result.challengeId);
      throw error('WHATSAPP_DELIVERY_FAILED', 'Could not send the WhatsApp code. Try again in a minute.', 503, result.cooldownSeconds);
    }
  }
  return {
    cooldownSeconds: result.cooldownSeconds,
    expiresInSeconds: result.expiresInSeconds,
    delivery: isDemo ? 'demo' : localDelivery ? 'local' : 'whatsapp',
  };
}

async function verifyCustomerOtp({ mobileNumber, otp, source }) {
  const mobile = cleanMobile(mobileNumber);
  if (typeof otp !== 'string' || !/^\d{6}$/.test(otp)) {
    throw error('INVALID_OTP_FORMAT', 'Enter the six-digit verification code.', 400);
  }
  const isDemo = getDemoLogin()?.mobileNumber === mobile;
  const result = await otpRepository.verifyAndConsumeOtp({
    mobileNumber: mobile, source, otpHash: hashOtp(mobile, otp, isDemo),
  });
  if (!result.valid) reject(result);
  return authenticateCustomer({ mobileNumber: mobile, isDemo });
}

module.exports = { requestCustomerOtp, verifyCustomerOtp, getRequestSource };

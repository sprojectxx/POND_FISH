/**
 * Customer Authentication & Profile Business Engine
 * Traceability: PondFish Core Business Engines Spec (Section 5) & Integration Spec (Section 6)
 * Handles customer identification, confirmed phone sign-in, session token issuance,
 * and profile completeness state machine.
 */

const jwt = require('jsonwebtoken');
const customerRepository = require('../db/repositories/customerRepository');
const { getDemoLogin } = require('../auth/customer-demo');
const { isValidIndianMobile } = require('../validators/common');

// Server-only JWT Secret for PondFish session tokens
function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('FATAL SECURITY ERROR: JWT_SECRET environment variable is missing in production.');
    }
    return 'pondfish-dev-only-secret-do-not-use-in-production';
  }
  return secret;
}

const TOKEN_EXPIRY = '30d';
const DEMO_TOKEN_EXPIRY = process.env.DEMO_TOKEN_EXPIRY || '7d';
const REFRESH_TOKEN_EXPIRY = '90d';

/**
 * Checks if a customer profile contains required information
 * @param {object} customer
 * @returns {boolean}
 */
function isProfileComplete(customer) {
  if (!customer) return false;
  const hasName = Boolean(customer.name && customer.name.trim().length >= 2);
  const hasArea = Boolean(customer.area && customer.area.trim().length >= 2);
  const hasAge = customer.age !== null && customer.age !== undefined && customer.age >= 18;
  return Boolean(hasName && hasArea && hasAge);
}

/**
 * Signs a PondFish application session token
 * @param {object} customer
 * @returns {string}
 */
function generateSessionToken(customer) {
  return jwt.sign(
    {
      customerId: customer.id,
      mobileNumber: customer.mobile_number,
      role: 'CUSTOMER',
      ...(customer.is_demo ? { demo: true } : {}),
    },
    getJwtSecret(),
    { expiresIn: customer.is_demo ? DEMO_TOKEN_EXPIRY : TOKEN_EXPIRY }
  );
}

/**
 * Signs a long-lived refresh token for seamless session renewal
 * @param {object} customer
 * @returns {string}
 */
function generateRefreshToken(customer) {
  return jwt.sign(
    {
      customerId: customer.id,
      mobileNumber: customer.mobile_number,
      role: 'CUSTOMER',
      tokenType: 'REFRESH',
      ...(customer.is_demo ? { demo: true } : {}),
    },
    getJwtSecret(),
    { expiresIn: customer.is_demo ? DEMO_TOKEN_EXPIRY : REFRESH_TOKEN_EXPIRY }
  );
}

/**
 * Verifies a PondFish application session token
 * @param {string} token
 * @returns {object} Decoded payload
 */
function verifySessionToken(token) {
  try {
    const decoded = jwt.verify(token, getJwtSecret());
    if (!decoded || decoded.role !== 'CUSTOMER' || !decoded.customerId) {
      const err = new Error('INVALID_SESSION_TOKEN');
      err.code = 'FORBIDDEN';
      err.status = 403;
      throw err;
    }
    if (decoded.demo && getDemoLogin()?.mobileNumber !== decoded.mobileNumber) {
      throw new Error('DEMO_SESSION_DISABLED');
    }
    return decoded;
  } catch (err) {
    if (err.message === 'INVALID_SESSION_TOKEN') throw err;
    const authErr = new Error('INVALID_SESSION_TOKEN');
    authErr.code = 'UNAUTHORIZED';
    authErr.status = 401;
    throw authErr;
  }
}

/** Establish a session after the customer OTP service verifies the mobile number. */
async function authenticateCustomer({ mobileNumber, isDemo = false }) {
  if (!isValidIndianMobile(mobileNumber)) {
    throw Object.assign(new Error('Enter a valid mobile number.'), { code: 'INVALID_MOBILE_NUMBER', status: 400 });
  }
  const cleanedMobile = customerRepository.sanitizeMobile(mobileNumber);
  let customer = await customerRepository.findCustomerByMobile(cleanedMobile);
  if (!customer) {
    customer = await customerRepository.createCustomer({
      mobileNumber: cleanedMobile,
      isDemo,
      ...(isDemo ? { name: 'PondFish Demo', age: 25, area: 'Demo Store' } : {}),
    });
  }
  if (!customer || Boolean(customer.is_demo) !== isDemo) {
    throw Object.assign(new Error('This sign-in is unavailable.'), { code: 'SIGN_IN_UNAVAILABLE', status: 409 });
  }
  const complete = isProfileComplete(customer);
  const sessionToken = generateSessionToken(customer);
  const refreshToken = generateRefreshToken(customer);

  return {
    token: sessionToken,
    refreshToken,
    customer: {
      id: customer.id,
      mobileNumber: customer.mobile_number,
      isDemo: Boolean(customer.is_demo),
      name: customer.name,
      age: customer.age,
      area: customer.area,
      createdAt: customer.created_at,
    },
    isProfileComplete: complete,
  };
}

/**
 * Issues a new access and refresh token pair from a valid refresh token.
 * @param {string} refreshToken
 */
async function refreshCustomerSession(refreshToken) {
  if (!refreshToken || typeof refreshToken !== 'string') {
    throw Object.assign(new Error('Refresh token is required.'), { code: 'INVALID_REFRESH_TOKEN', status: 401 });
  }
  let decoded;
  try {
    decoded = jwt.verify(refreshToken, getJwtSecret());
  } catch {
    throw Object.assign(new Error('Session refresh expired. Please sign in again.'), { code: 'REFRESH_TOKEN_EXPIRED', status: 401 });
  }

  if (!decoded || decoded.role !== 'CUSTOMER' || decoded.tokenType !== 'REFRESH' || !decoded.customerId) {
    throw Object.assign(new Error('Invalid refresh token.'), { code: 'INVALID_REFRESH_TOKEN', status: 401 });
  }
  if (decoded.demo && getDemoLogin()?.mobileNumber !== decoded.mobileNumber) {
    throw Object.assign(new Error('DEMO_SESSION_DISABLED'), { code: 'UNAUTHORIZED', status: 401 });
  }

  const customer = await customerRepository.findCustomerById(decoded.customerId);
  if (!customer || customer.is_blocked) {
    throw Object.assign(new Error('Customer account is unavailable.'), { code: 'ACCOUNT_UNAVAILABLE', status: 401 });
  }

  const complete = isProfileComplete(customer);
  return {
    token: generateSessionToken(customer),
    refreshToken: generateRefreshToken(customer),
    customer: {
      id: customer.id,
      mobileNumber: customer.mobile_number,
      isDemo: Boolean(customer.is_demo),
      name: customer.name,
      age: customer.age,
      area: customer.area,
      createdAt: customer.created_at,
      isProfileComplete: complete,
    },
    isProfileComplete: complete,
  };
}

/**
 * Retrieve customer profile by ID
 * @param {string} customerId
 * @returns {Promise<object|null>}
 */
async function getCustomerProfile(customerId) {
  const customer = await customerRepository.findCustomerById(customerId);
  if (!customer) return null;

  return {
    id: customer.id,
    mobileNumber: customer.mobile_number,
    name: customer.name,
    age: customer.age,
    area: customer.area,
    createdAt: customer.created_at,
    isProfileComplete: isProfileComplete(customer),
  };
}

/**
 * Update customer profile details
 * @param {string} customerId
 * @param {object} profileData
 * @param {string} profileData.name
 * @param {number} profileData.age
 * @param {string} profileData.area
 * @returns {Promise<object>}
 */
async function updateCustomerProfile(customerId, { name, age, area }) {
  if (name !== undefined && (typeof name !== 'string' || name.trim().length < 2)) {
    throw new Error('INVALID_NAME');
  }

  if (age !== undefined) {
    const numAge = Number(age);
    if (isNaN(numAge) || numAge < 18 || numAge > 120) {
      throw new Error('INVALID_AGE');
    }
  }

  if (area !== undefined && (typeof area !== 'string' || area.trim().length < 2)) {
    throw new Error('INVALID_AREA');
  }

  const updated = await customerRepository.updateCustomerProfile(customerId, {
    name: name ? name.trim() : undefined,
    age: age !== undefined ? Number(age) : undefined,
    area: area ? area.trim() : undefined,
  });

  if (!updated) {
    throw new Error('CUSTOMER_NOT_FOUND');
  }

  return {
    id: updated.id,
    mobileNumber: updated.mobile_number,
    name: updated.name,
    age: updated.age,
    area: updated.area,
    updatedAt: updated.updated_at,
    isProfileComplete: isProfileComplete(updated),
  };
}

/**
 * List customers for Admin management with search, subscription status, and blocked state
 * @param {object} filters
 * @returns {Promise<Array>}
 */
async function listCustomersForAdmin(filters = {}) {
  const customers = await customerRepository.listAdminCustomers(filters);
  const blockedSet = await customerRepository.getBlockedCustomerIds();

  return customers.map((c) => ({
    ...c,
    isBlocked: blockedSet.has(c.id),
    status: blockedSet.has(c.id) ? 'BLOCKED' : 'ACTIVE',
  }));
}

/**
 * Get comprehensive customer profile with subscriptions, bookings, and transactions
 * @param {string} id
 * @returns {Promise<object>}
 */
async function getCustomerDetailsForAdmin(id) {
  const profile = await customerRepository.getCustomerDetailedProfile(id);
  const blockedSet = await customerRepository.getBlockedCustomerIds();

  if (!profile) {
    const err = new Error('Customer not found.');
    err.code = 'CUSTOMER_NOT_FOUND';
    err.status = 404;
    throw err;
  }

  return {
    ...profile,
    isBlocked: blockedSet.has(profile.customer.id),
    status: blockedSet.has(profile.customer.id) ? 'BLOCKED' : 'ACTIVE',
  };
}

/**
 * Update customer blocked/active status with audit logging
 * @param {string} id
 * @param {object} params
 * @param {boolean} params.blocked
 * @param {object} [context]
 * @returns {Promise<object>}
 */
async function setCustomerStatus(id, { blocked }, { actorId = 'system', ip = 'unknown' } = {}) {
  const auditEngine = require('./audit');
  const customer = await customerRepository.findCustomerById(id);
  if (!customer) {
    const err = new Error('Customer not found.');
    err.code = 'CUSTOMER_NOT_FOUND';
    err.status = 404;
    throw err;
  }

  const isBlocked = await customerRepository.setCustomerBlockedState(id, Boolean(blocked));

  await auditEngine.recordAuditLog({
    actorType: 'ADMIN',
    actorId,
    action: isBlocked ? 'CUSTOMER_BLOCKED' : 'CUSTOMER_UNBLOCKED',
    entityType: 'CUSTOMER',
    entityId: id,
    payload: {
      customerId: id,
      mobileNumber: customer.mobile_number,
      isBlocked,
      ip,
    },
  });

  return {
    id,
    isBlocked,
    status: isBlocked ? 'BLOCKED' : 'ACTIVE',
    message: isBlocked ? 'Customer account has been blocked.' : 'Customer account has been reactivated.',
  };
}

module.exports = {
  getJwtSecret,
  name: 'CustomerEngine',
  isProfileComplete,
  generateSessionToken,
  generateRefreshToken,
  verifySessionToken,
  authenticateCustomer,
  refreshCustomerSession,
  getCustomerProfile,
  updateCustomerProfile,
  listCustomersForAdmin,
  getCustomerDetailsForAdmin,
  setCustomerStatus,
};

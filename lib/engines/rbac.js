/**
 * Engine 22: Multi-Portal RBAC Authentication & Session Engine
 * Traceability: 
 * - PondFish Core Business Engines Specification v1 (Sections 5 & 22)
 * - PondFish Master PRD v2 (Section 26: Security & Privacy)
 * - PondFish Page-By-Page UI Specification Admin Portal (ADMIN-01, ADMIN-21, ADMIN-22, ADMIN-23)
 * Full orchestration for Admin authentication, cryptographic JWT issuance,
 * persistent session lifecycle registry in PostgreSQL settings table,
 * rate limiting / brute-force lockout, current-password re-authentication,
 * and security audit logging.
 */

const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const adminRepository = require('../db/repositories/adminRepository');
const auditEngine = require('./audit');
const db = require('../db/pool');
const { runStaffLoginAttempt } = require('../auth/login-rate-limit');

/**
 * Retrieves authoritative JWT secret, enforcing fail-closed semantics in production
 * @returns {string}
 */
function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === 'production') {
      const err = new Error('FATAL SECURITY ERROR: JWT_SECRET environment variable is missing in production.');
      err.code = 'MISSING_AUTH_CONFIG';
      throw err;
    }
    return 'pondfish-dev-only-secret-do-not-use-in-production';
  }
  return secret;
}

const ADMIN_TOKEN_EXPIRY = '12h';
const ADMIN_TOKEN_EXPIRY_MS = 12 * 60 * 60 * 1000;
const SESSION_SETTING_KEY = 'admin_active_sessions';

function registryUnavailable(dbErr) {
  console.error('[RBAC Engine] Failed to query session registry from database:', dbErr.message);
  const err = new Error('Session registry is temporarily unavailable.');
  err.code = 'SESSION_REGISTRY_UNAVAILABLE';
  err.status = 503;
  err.cause = dbErr;
  return err;
}

function parseSessionRegistry(value) {
  if (!value) return {};
  let registry;
  try {
    registry = JSON.parse(value);
    if (!registry || typeof registry !== 'object' || Array.isArray(registry)) {
      throw new Error('Invalid session registry shape');
    }
  } catch (parseErr) {
    console.error('[RBAC Engine] Session registry JSON is corrupted:', parseErr.message);
    const err = new Error('Session registry data is corrupted.');
    err.code = 'SESSION_REGISTRY_CORRUPTED';
    err.status = 500;
    err.cause = parseErr;
    throw err;
  }

  const now = Date.now();
  return Object.fromEntries(Object.entries(registry).filter(
    ([, session]) => session && session.expiresAt && session.expiresAt > now
  ));
}

/**
 * Load persistent admin session registry from PostgreSQL settings table (read-only, non-blocking)
 * @returns {Promise<Record<string, object>>}
 */
async function loadSessionRegistry() {
  let res;
  try {
    res = await db.query('SELECT value FROM settings WHERE key = $1 LIMIT 1;', [SESSION_SETTING_KEY]);
  } catch (dbErr) {
    throw registryUnavailable(dbErr);
  }
  return parseSessionRegistry(res?.rows?.[0]?.value);
}

// A single fresh PostgreSQL snapshot verifies both the session registry and
// account. No cached authorization, no password hash, no schema migration.
async function loadAdminSessionSnapshot(adminId) {
  let res;
  try {
    res = await db.query(`
      SELECT (SELECT value FROM settings WHERE key = $1 LIMIT 1) AS registry_value,
             a.id, a.name, a.email, a.is_super_admin, a.created_at, a.updated_at
      FROM (SELECT 1) seed
      LEFT JOIN LATERAL (
        SELECT id, name, email, is_super_admin, created_at, updated_at
        FROM admins WHERE id = $2 AND active LIMIT 1
      ) a ON TRUE
    `, [SESSION_SETTING_KEY, adminId || null]);
  } catch (error) {
    if (error.isConnectionError || db.isDatabaseConnectionError(error)) {
      throw registryUnavailable(error);
    }
    // Preserve unavailable registry (503) versus unexpected account/query
    // error (500). Never authorize from this diagnostic retry.
    await loadSessionRegistry();
    throw error;
  }
  const row = res?.rows?.[0];
  if (!row) throw new Error('Admin authorization query returned no snapshot');
  return { registry: parseSessionRegistry(row.registry_value), admin: row.id == null ? null : row };
}

/**
 * Atomically mutate the admin session registry inside a PostgreSQL transaction
 * with row-level locking (SELECT ... FOR UPDATE).
 * Completely eliminates race conditions and lost updates across concurrent requests.
 * @param {Function} mutatorFn - (registry: Record<string, object>) => any
 * @returns {Promise<any>}
 */
async function mutateSessionRegistry(mutatorFn) {
  return await db.withTransaction(async (client) => {
    // 1. Ensure the setting row exists atomically
    await client.query(`
      INSERT INTO settings (id, key, value, updated_at)
      VALUES (gen_random_uuid(), $1, '{}', NOW())
      ON CONFLICT (key) DO NOTHING;
    `, [SESSION_SETTING_KEY]);

    // 2. Lock the row exclusively for this transaction
    const res = await client.query(`
      SELECT value FROM settings WHERE key = $1 FOR UPDATE;
    `, [SESSION_SETTING_KEY]);

    let registry = {};
    if (res.rows.length > 0 && res.rows[0].value) {
      try {
        registry = JSON.parse(res.rows[0].value);
      } catch (err) {
        console.error('[RBAC Engine] Failed to parse session registry in transaction:', err.message);
        const parseErr = new Error('Session registry data is corrupted.');
        parseErr.code = 'SESSION_REGISTRY_CORRUPTED';
        parseErr.status = 500;
        parseErr.cause = err;
        throw parseErr;
      }
    }

    // 3. Prune expired sessions
    const now = Date.now();
    const activeRegistry = {};
    for (const [sid, sess] of Object.entries(registry)) {
      if (sess.expiresAt && sess.expiresAt > now) {
        activeRegistry[sid] = sess;
      }
    }

    // 4. Apply caller's mutation synchronously
    const result = await mutatorFn(activeRegistry);

    // 5. Update row within the same locked transaction
    const serialized = JSON.stringify(activeRegistry);
    await client.query(`
      UPDATE settings
      SET value = $2, updated_at = NOW()
      WHERE key = $1;
    `, [SESSION_SETTING_KEY, serialized]);

    return result;
  });
}

/**
 * Authenticate admin with email and password
 * Enforces rate limiting, bcrypt verification, session registry, and audit logging.
 * @param {object} params
 * @param {string} params.email
 * @param {string} params.password
 * @param {string} [params.ip]
 * @param {string} [params.userAgent]
 * @returns {Promise<{ token: string, admin: object, sessionId: string }>}
 */
async function loginAdmin({ email, password, ip = 'unknown', userAgent = 'unknown' }) {
  if (!email || !password) {
    const err = new Error('Email and password are required.');
    err.code = 'INVALID_INPUT';
    err.status = 400;
    throw err;
  }

  const cleanedEmail = String(email).trim().toLowerCase();
  const cleanedIp = String(ip || 'unknown').split(',')[0].trim();
  const rateLimitKey = `${cleanedIp}:${cleanedEmail}`;

  const { admin, valid } = await runStaffLoginAttempt('admin', rateLimitKey, async (client) => {
    const admin = await adminRepository.findAdminByEmail(cleanedEmail, client);
    return { admin, valid: Boolean(admin && adminRepository.verifyPassword(password, admin.password_hash)) };
  });
  if (!admin) {
    await auditEngine.recordAuditLog({
      actorType: 'SYSTEM',
      actorId: 'system',
      action: 'ADMIN_LOGIN_FAILURE',
      entityType: 'ADMIN',
      entityId: cleanedEmail,
      payload: { reason: 'ACCOUNT_NOT_FOUND', ip: cleanedIp, userAgent: userAgent.substring(0, 150) },
    }).catch(() => {});

    const err = new Error('Invalid email or password.');
    err.code = 'INVALID_CREDENTIALS';
    err.status = 401;
    throw err;
  }

  if (!valid) {
    await auditEngine.recordAuditLog({
      actorType: 'ADMIN',
      actorId: admin.id,
      action: 'ADMIN_LOGIN_FAILURE',
      entityType: 'ADMIN',
      entityId: admin.id,
      payload: { reason: 'PASSWORD_MISMATCH', ip: cleanedIp, userAgent: userAgent.substring(0, 150) },
    }).catch(() => {});

    const err = new Error('Invalid email or password.');
    err.code = 'INVALID_CREDENTIALS';
    err.status = 401;
    throw err;
  }

  // Generate the session after committing the login attempt.
  const sessionId = crypto.randomUUID();
  const now = Date.now();
  const expiresAt = now + ADMIN_TOKEN_EXPIRY_MS;

  const payload = {
    adminId: admin.id,
    email: admin.email,
    name: admin.name,
    role: 'ADMIN',
    is_super_admin: Boolean(admin.is_super_admin),
    sessionId,
  };

  const token = jwt.sign(payload, getJwtSecret(), { expiresIn: ADMIN_TOKEN_EXPIRY });

  // Register session atomically in the PostgreSQL settings registry.
  await mutateSessionRegistry((registry) => {
    registry[sessionId] = {
      sessionId,
      adminId: admin.id,
      email: admin.email,
      name: admin.name,
      role: 'ADMIN',
      is_super_admin: Boolean(admin.is_super_admin),
      ip,
      userAgent: userAgent.substring(0, 150),
      createdAt: now,
      expiresAt,
      lastSeenAt: now,
    };
  });

  // Update the last login timestamp.
  await adminRepository.touchAdminUpdated(admin.id).catch(() => {});

  // Record the successful login.
  await auditEngine.recordAuditLog({
    actorType: 'ADMIN',
    actorId: admin.id,
    action: 'ADMIN_LOGIN_SUCCESS',
    entityType: 'ADMIN',
    entityId: admin.id,
    payload: { sessionId, ip, userAgent: userAgent.substring(0, 150) },
  }).catch(() => {});

  return {
    token,
    sessionId,
    admin: {
      id: admin.id,
      name: admin.name,
      email: admin.email,
      role: 'ADMIN',
      is_super_admin: Boolean(admin.is_super_admin),
      createdAt: admin.created_at,
      updatedAt: admin.updated_at,
    },
  };
}

/**
 * Verify admin session token with cryptographic and registry validation
 * @param {string} token
 * @returns {Promise<object>} Decoded token payload
 */
async function verifyAdminSession(token) {
  if (!token || typeof token !== 'string') {
    const err = new Error('Admin session token is required.');
    err.code = 'UNAUTHORIZED';
    err.status = 401;
    throw err;
  }

  let decoded;
  try {
    decoded = jwt.verify(token, getJwtSecret());
  } catch (jwtErr) {
    const err = new Error(jwtErr.name === 'TokenExpiredError' ? 'Your session has expired. Please sign in again.' : 'Invalid session token.');
    err.code = jwtErr.name === 'TokenExpiredError' ? 'SESSION_EXPIRED' : 'UNAUTHORIZED';
    err.status = 401;
    throw err;
  }

  if (!decoded || (decoded.role !== 'ADMIN' && !decoded.is_super_admin)) {
    const err = new Error('Forbidden: Administrative privileges required.');
    err.code = 'FORBIDDEN';
    err.status = 403;
    throw err;
  }

  const adminId = decoded.adminId || decoded.id;
  const sessionId = decoded.sessionId;

  let admin;
  if (sessionId) {
    const snapshot = await loadAdminSessionSnapshot(adminId);
    const session = Object.hasOwn(snapshot.registry, sessionId) ? snapshot.registry[sessionId] : null;
    if (!session || (session.adminId != null && String(session.adminId) !== String(adminId))) {
      const err = new Error('Session has been invalidated or logged out. Please sign in again.');
      err.code = 'SESSION_EXPIRED';
      err.status = 401;
      throw err;
    }
    admin = snapshot.admin;
  } else {
    // Preserve the pre-existing compatibility path for older signed tokens.
    admin = await adminRepository.findAdminById(adminId);
  }

  // Verify admin account is still valid in database.
  if (!admin) {
    const err = new Error('Administrator account no longer exists.');
    err.code = 'UNAUTHORIZED';
    err.status = 401;
    throw err;
  }

  // Invalidate tokens issued prior to a password change
  if (admin.updated_at && decoded.iat) {
    const adminUpdatedSec = Math.floor(new Date(admin.updated_at).getTime() / 1000);
    if (decoded.iat < adminUpdatedSec - 10) { // 10s leeway for clock skew
      const err = new Error('Security credentials recently updated. Please sign in again.');
      err.code = 'SESSION_EXPIRED';
      err.status = 401;
      throw err;
    }
  }

  return {
    id: admin.id,
    adminId: admin.id,
    name: admin.name,
    email: admin.email,
    role: 'ADMIN',
    is_super_admin: Boolean(admin.is_super_admin),
    sessionId,
    iat: decoded.iat,
    exp: decoded.exp,
    createdAt: admin.created_at,
    updatedAt: admin.updated_at,
  };
}

/**
 * Invalidate admin session on logout
 * @param {string} token
 * @param {object} [context]
 */
async function logoutAdmin(token, { ip = 'unknown', userAgent = 'unknown' } = {}) {
  const secret = getJwtSecret();
  let decoded;
  try {
    decoded = jwt.verify(token, secret, { algorithms: ['HS256'] });
  } catch {
    return { success: true, message: 'No active admin session to revoke.' };
  }

  if (decoded?.role !== 'ADMIN' && decoded?.is_super_admin !== true) {
    return { success: true, message: 'No active admin session to revoke.' };
  }

  const adminId = decoded ? (decoded.adminId || decoded.id) : null;
  const sessionId = decoded ? decoded.sessionId : null;

  if (typeof sessionId === 'string' && typeof adminId === 'string') {
    const revoked = await mutateSessionRegistry((registry) => {
      if (registry[sessionId]?.adminId !== adminId) return false;
      delete registry[sessionId];
      return true;
    });
    if (!revoked) return { success: true, message: 'No active admin session to revoke.' };
  }

  if (adminId) {
    await auditEngine.recordAuditLog({
      actorType: 'ADMIN',
      actorId: adminId,
      action: 'ADMIN_LOGOUT',
      entityType: 'ADMIN',
      entityId: adminId,
      payload: { sessionId, ip, userAgent: userAgent.substring(0, 150) },
    }).catch(() => {});
  }

  return { success: true, message: 'Logged out successfully.' };
}

/**
 * Retrieve admin profile details along with recent security footprint
 * @param {string} adminId
 * @returns {Promise<object>}
 */
async function getAdminProfile(adminId, { verifiedIdentity = null, includeSecurityFootprint = true } = {}) {
  // /auth/me already performed authoritative verification in this request.
  // Reuse only that verified identity, not client input or persistent cache.
  const verified = verifiedIdentity && verifiedIdentity.id === adminId &&
    verifiedIdentity.authMethod === 'JWT_REGISTRY_VERIFIED';
  const admin = verified ? verifiedIdentity : await adminRepository.findAdminById(adminId);
  if (!admin) {
    const err = new Error('Admin profile not found.');
    err.code = 'NOT_FOUND';
    err.status = 404;
    throw err;
  }

  const profile = {
    id: admin.id,
    name: admin.name,
    email: admin.email,
    role: 'ADMIN',
    is_super_admin: Boolean(admin.is_super_admin),
    status: 'ACTIVE',
    createdAt: verified ? admin.createdAt : admin.created_at,
    updatedAt: verified ? admin.updatedAt : admin.updated_at,
  };
  if (!includeSecurityFootprint) return profile;

  // Retain the full profile endpoint's existing audit footprint and fallback.
  let recentAudit = [];
  try {
    const auditRes = await db.query(`
      SELECT id, action, entity_type, entity_id, payload, timestamp
      FROM audit_logs
      WHERE actor_id = $1 OR action LIKE 'ADMIN_%'
      ORDER BY timestamp DESC
      LIMIT 10;
    `, [adminId]);
    recentAudit = auditRes.rows;
  } catch (err) {
    console.warn('[RBAC Engine] Failed to fetch audit footprint:', err.message);
  }

  return { ...profile, securityFootprint: recentAudit };
}

/**
 * Change administrator password
 * Enforces current-password verification, strength checks, hash generation,
 * session invalidation, and audit logging.
 * @param {string} adminId
 * @param {object} params
 * @param {string} params.currentPassword
 * @param {string} params.newPassword
 * @param {string} params.confirmPassword
 * @param {string} [params.currentSessionId]
 * @param {string} [params.ip]
 * @param {string} [params.userAgent]
 */
async function changeAdminPassword(adminId, { currentPassword, newPassword, confirmPassword, currentSessionId, ip = 'unknown', userAgent = 'unknown' }) {
  if (!currentPassword || !newPassword || !confirmPassword) {
    const err = new Error('All password fields are required.');
    err.code = 'INVALID_INPUT';
    err.status = 400;
    throw err;
  }

  if (newPassword !== confirmPassword) {
    const err = new Error('New password and confirmation do not match.');
    err.code = 'PASSWORD_MISMATCH';
    err.status = 400;
    throw err;
  }

  if (newPassword.length < 8) {
    const err = new Error('New password must be at least 8 characters long.');
    err.code = 'WEAK_PASSWORD';
    err.status = 400;
    throw err;
  }

  const admin = await adminRepository.findAdminById(adminId);
  if (!admin) {
    const err = new Error('Administrator not found.');
    err.code = 'NOT_FOUND';
    err.status = 404;
    throw err;
  }

  // Verify current password
  const isCurrentValid = adminRepository.verifyPassword(currentPassword, admin.password_hash);
  if (!isCurrentValid) {
    await auditEngine.recordAuditLog({
      actorType: 'ADMIN',
      actorId: admin.id,
      action: 'ADMIN_PASSWORD_CHANGE_FAILED',
      entityType: 'ADMIN',
      entityId: admin.id,
      payload: { reason: 'CURRENT_PASSWORD_MISMATCH', ip, userAgent: userAgent.substring(0, 150) },
    }).catch(() => {});

    const err = new Error('Current password is incorrect.');
    err.code = 'INVALID_CURRENT_PASSWORD';
    err.status = 401;
    throw err;
  }

  // Hash new password using bcrypt
  const newHash = await adminRepository.hashPassword(newPassword);

  // Update in database
  const updatedAdmin = await adminRepository.updateAdminPassword(adminId, newHash);

  // Invalidate all other sessions in registry atomically with row lock
  await mutateSessionRegistry((registry) => {
    for (const [sid, sess] of Object.entries(registry)) {
      if (sess.adminId === adminId && sid !== currentSessionId) {
        delete registry[sid];
      }
    }
  });

  // Record audit log
  await auditEngine.recordAuditLog({
    actorType: 'ADMIN',
    actorId: admin.id,
    action: 'ADMIN_PASSWORD_CHANGED',
    entityType: 'ADMIN',
    entityId: admin.id,
    payload: { ip, userAgent: userAgent.substring(0, 150) },
  }).catch(() => {});

  return {
    success: true,
    message: 'Password updated successfully.',
    updatedAt: updatedAdmin.updated_at,
  };
}

/**
 * Retrieve active sessions list for administrator
 * @param {string} adminId
 * @param {string} currentSessionId
 */
async function getActiveSessions(adminId, currentSessionId) {
  const registry = await loadSessionRegistry();
  const sessions = [];

  for (const [sid, sess] of Object.entries(registry)) {
    if (sess.adminId === adminId) {
      sessions.push({
        sessionId: sid,
        email: sess.email,
        name: sess.name,
        ip: sess.ip,
        userAgent: sess.userAgent,
        createdAt: sess.createdAt,
        expiresAt: sess.expiresAt,
        isCurrent: sid === currentSessionId,
      });
    }
  }

  // Sort: current session first, then newest
  sessions.sort((a, b) => (b.isCurrent ? 1 : 0) - (a.isCurrent ? 1 : 0) || b.createdAt - a.createdAt);

  return sessions;
}

/**
 * Terminate all sessions except the current active session
 * @param {string} adminId
 * @param {string} currentSessionId
 * @param {object} [context]
 */
async function terminateOtherSessions(adminId, currentSessionId, { ip = 'unknown', userAgent = 'unknown' } = {}) {
  let terminatedCount = 0;

  await mutateSessionRegistry((registry) => {
    for (const [sid, sess] of Object.entries(registry)) {
      if (sess.adminId === adminId && sid !== currentSessionId) {
        delete registry[sid];
        terminatedCount += 1;
      }
    }
  });

  await auditEngine.recordAuditLog({
    actorType: 'ADMIN',
    actorId: adminId,
    action: 'ADMIN_SESSIONS_REVOKED',
    entityType: 'ADMIN',
    entityId: adminId,
    payload: { currentSessionId, terminatedCount, ip, userAgent: userAgent.substring(0, 150) },
  }).catch(() => {});

  return {
    success: true,
    terminatedCount,
    message: `Terminated ${terminatedCount} other active session(s).`,
  };
}

module.exports = {
  name: 'RBACEngine',
  loginAdmin,
  verifyAdminSession,
  logoutAdmin,
  getAdminProfile,
  changeAdminPassword,
  getActiveSessions,
  terminateOtherSessions,
  loadSessionRegistry,
  mutateSessionRegistry,
};

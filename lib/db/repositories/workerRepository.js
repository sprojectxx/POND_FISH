/**
 * Worker Persistence Repository
 * Traceability: PondFish Database ERD (Section 4.2) & Worker Portal Spec (Section 9)
 * Handles worker authentication, profile retrieval, and credential verification using native pg.
 */

const crypto = require('crypto');
const { query } = require('../pool');

/**
 * Sanitize 10-digit Indian mobile number
 * @param {string|number} mobile
 * @returns {string}
 */
function sanitizeMobile(mobile) {
  if (!mobile) return '';
  return String(mobile).replace(/\D/g, '').slice(-10);
}

/**
 * Hash password securely using native pbkdf2
 * @param {string} password
 * @param {string} [salt]
 * @returns {string} format: salt:hash
 */
function hashPassword(password, salt = null) {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, actualSalt, 10000, 64, 'sha512').toString('hex');
  return `${actualSalt}:${hash}`;
}

/**
 * Verify plaintext password against stored password hash
 * Supports salt:hash (PBKDF2) and legacy SHA-256 hex.
 * @param {string} plainPassword
 * @param {string} storedHash
 * @returns {boolean}
 */
function verifyPassword(plainPassword, storedHash) {
  if (typeof plainPassword !== 'string' || !plainPassword || typeof storedHash !== 'string' || !storedHash) return false;

  // Format 1: salt:hash (pbkdf2)
  if (storedHash.includes(':')) {
    const [salt, expectedHash] = storedHash.split(':');
    const computedHash = crypto.pbkdf2Sync(plainPassword, salt, 10000, 64, 'sha512').toString('hex');
    try {
      return crypto.timingSafeEqual(Buffer.from(computedHash, 'hex'), Buffer.from(expectedHash, 'hex'));
    } catch {
      return false;
    }
  }

  // Format 2: Standard SHA-256 hash (64 hex characters)
  if (storedHash.length === 64) {
    const computedSha256 = crypto.createHash('sha256').update(plainPassword).digest('hex');
    try {
      return crypto.timingSafeEqual(Buffer.from(computedSha256, 'hex'), Buffer.from(storedHash, 'hex'));
    } catch {
      return false;
    }
  }

  return false;
}

/** Upgrade a legacy plaintext credential before issuing a session. */
async function upgradeLegacyPassword(workerId, password, storedHash, db = { query }) {
  if (typeof password !== 'string' || !password || typeof storedHash !== 'string' || !storedHash ||
      storedHash.includes(':') || storedHash.length === 64 || storedHash.startsWith('$2')) return false;

  const candidate = crypto.createHash('sha256').update(password).digest();
  const legacy = crypto.createHash('sha256').update(storedHash).digest();
  if (!crypto.timingSafeEqual(candidate, legacy)) return false;

  // Do not overwrite a concurrent administrator reset or upgrade.
  const result = await db.query(
    'UPDATE workers SET password_hash = $1, updated_at = NOW() WHERE id = $2 AND password_hash = $3 AND active = true',
    [hashPassword(password), workerId, storedHash]
  );
  return result.rowCount === 1;
}

/**
 * Find an active worker by mobile number
 * @param {string} mobileNumber
 * @returns {Promise<object|null>}
 */
async function findWorkerByMobile(mobileNumber, db = { query }) {
  const cleaned = sanitizeMobile(mobileNumber);
  if (!cleaned) return null;

  const sql = `
    SELECT 
      id,
      name,
      mobile_number,
      password_hash,
      store_id,
      active,
      created_at,
      updated_at
    FROM workers
    WHERE mobile_number = $1
    LIMIT 1;
  `;
  const res = await db.query(sql, [cleaned]);
  return res.rows[0] || null;
}

/**
 * Find worker by ID
 * @param {string} workerId
 * @returns {Promise<object|null>}
 */
async function findWorkerById(workerId) {
  if (!workerId) return null;

  const sql = `
    SELECT 
      id,
      name,
      mobile_number,
      store_id,
      active,
      created_at,
      updated_at
    FROM workers
    WHERE id = $1
    LIMIT 1;
  `;
  const res = await query(sql, [workerId]);
  return res.rows[0] || null;
}

/**
 * List all workers for Admin management with order performance metrics
 * @returns {Promise<Array>}
 */
async function listAdminWorkers() {
  const sql = `
    SELECT 
      w.id,
      w.name,
      w.mobile_number,
      w.store_id,
      w.active,
      w.created_at,
      w.updated_at,
      COUNT(DISTINCT b.id) FILTER (WHERE t.created_at >= periods.today_utc)::int AS today_orders,
      COUNT(DISTINCT b.id) FILTER (WHERE t.created_at >= periods.month_utc)::int AS month_orders,
      COUNT(DISTINCT t.id) FILTER (WHERE t.booking_id IS NULL AND t.bill_id IS NOT NULL AND t.created_at >= periods.month_utc)::int AS month_counter_sales
    FROM workers w
    CROSS JOIN (
      SELECT
        (date_trunc('day', NOW() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'UTC' AS today_utc,
        (date_trunc('month', NOW() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'UTC' AS month_utc
    ) periods
    LEFT JOIN transactions t ON w.id = t.worker_id
      AND t.created_at >= periods.month_utc
      AND t.created_at <= (NOW() AT TIME ZONE 'UTC')
      AND t.status = 'COMPLETED'
    LEFT JOIN bookings b ON b.id = t.booking_id AND b.status = 'COMPLETED' AND b.is_demo IS NOT TRUE
    GROUP BY w.id, w.name, w.mobile_number, w.store_id, w.active, w.created_at, w.updated_at
    ORDER BY w.name ASC;
  `;
  const res = await query(sql);
  return res.rows;
}

/**
 * Create a new worker
 * @param {object} data
 * @returns {Promise<object>}
 */
async function createWorker({ name, mobile_number, password, store_id = null, storeId = null, active = true }) {
  const crypto = require('crypto');
  const id = crypto.randomUUID();
  const cleanedMobile = sanitizeMobile(mobile_number);
  const passHash = hashPassword(password);
  const rawStore = store_id !== null && store_id !== undefined ? store_id : storeId;
  const cleanStore = typeof rawStore === 'string' && rawStore.trim() ? rawStore.trim() : null;

  const sql = `
    INSERT INTO workers (
      id,
      name,
      mobile_number,
      password_hash,
      store_id,
      active,
      created_at,
      updated_at
    )
    VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW())
    RETURNING id, name, mobile_number, store_id, active, created_at, updated_at;
  `;

  const res = await query(sql, [id, name.trim(), cleanedMobile, passHash, cleanStore, Boolean(active)]);
  return res.rows[0];
}

/**
 * Update worker details
 * @param {string} id
 * @param {object} updates
 * @returns {Promise<object|null>}
 */
async function updateWorker(id, updates) {
  const fields = [];
  const params = [id];

  if (updates.name !== undefined) {
    params.push(updates.name.trim());
    fields.push(`name = $${params.length}`);
  }
  if (updates.mobile_number !== undefined) {
    params.push(sanitizeMobile(updates.mobile_number));
    fields.push(`mobile_number = $${params.length}`);
  }
  if (updates.store_id !== undefined || updates.storeId !== undefined) {
    const rawStore = updates.store_id !== undefined ? updates.store_id : updates.storeId;
    const cleanStore = typeof rawStore === 'string' && rawStore.trim() ? rawStore.trim() : null;
    params.push(cleanStore);
    fields.push(`store_id = $${params.length}`);
  }
  if (updates.active !== undefined) {
    params.push(Boolean(updates.active));
    fields.push(`active = $${params.length}`);
  }

  if (fields.length === 0) {
    return findWorkerById(id);
  }

  fields.push('updated_at = NOW()');

  const sql = `
    UPDATE workers
    SET ${fields.join(', ')}
    WHERE id = $1
    RETURNING id, name, mobile_number, store_id, active, created_at, updated_at;
  `;

  const res = await query(sql, params);
  return res.rows[0] || null;
}

/**
 * Update worker password
 * @param {string} id
 * @param {string} newPassword
 * @returns {Promise<boolean>}
 */
async function updateWorkerPassword(id, newPassword) {
  const passHash = hashPassword(newPassword);
  const sql = `
    UPDATE workers
    SET password_hash = $2, updated_at = NOW()
    WHERE id = $1
    RETURNING id;
  `;
  const res = await query(sql, [id, passHash]);
  return res.rows.length > 0;
}

module.exports = {
  sanitizeMobile,
  hashPassword,
  verifyPassword,
  upgradeLegacyPassword,
  findWorkerByMobile,
  findWorkerById,
  listAdminWorkers,
  createWorker,
  updateWorker,
  updateWorkerPassword,
};

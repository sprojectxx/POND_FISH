const db = require('../db/pool');
const { recordAuditLog } = require('./audit');

function fail(code, message, status = 409) {
  throw Object.assign(new Error(message), { code, status });
}

async function requireStoreWorker(client, workerId, storeId) {
  if (!workerId || !storeId) fail('STORE_MISMATCH', 'Store assignment required.', 403);
  const { rows } = await client.query(
    'SELECT id FROM workers WHERE id = $1 AND store_id = $2 AND active FOR SHARE', [workerId, storeId]);
  if (!rows.length) fail('STORE_MISMATCH', 'Choose an active worker from this store.', 403);
}

function requireOwner(booking, workerId) {
  if (!workerId || booking.claimed_by !== workerId) {
    fail('CLAIM_REQUIRED', 'Only the assigned worker can prepare or complete this order.', 403);
  }
}

async function lockedOrder(client, bookingId, actor) {
  const { rows: [order] } = await client.query(
    'SELECT *, expires_at <= NOW() AS expired FROM bookings WHERE id = $1 FOR UPDATE', [bookingId]);
  if (!order) fail('BOOKING_NOT_FOUND', 'Order not found.', 404);
  if (!order.store_id || (actor.type !== 'ADMIN' && actor.storeId !== order.store_id)) {
    fail('STORE_MISMATCH', 'Order belongs to another store.', 403);
  }
  if (actor.type !== 'ADMIN') await requireStoreWorker(client, actor.id, order.store_id);
  if (order.expired || !['CONFIRMED', 'PENDING_COLLECTION'].includes(order.status)) {
    fail('INVALID_BOOKING_STATUS', 'Order is no longer active.');
  }
  return order;
}

async function assignmentOptions(bookingId, actor) {
  return db.withTransaction(async client => {
    const order = await lockedOrder(client, bookingId, actor);
    if (actor.type !== 'ADMIN') requireOwner(order, actor.id);
    const { rows } = await client.query(
      'SELECT id, name FROM workers WHERE store_id = $1 AND active AND id IS DISTINCT FROM $2 ORDER BY name, id',
      [order.store_id, order.claimed_by]);
    return rows;
  });
}

async function assignOrder(bookingId, actor, { action, targetId, expectedOwner }) {
  return db.withTransaction(async client => {
    const order = await lockedOrder(client, bookingId, actor);
    const manager = actor.type === 'ADMIN';
    if (action === 'claim' && !manager) {
      if (order.claimed_by === actor.id) return { id: order.id, claimed_by: actor.id };
      if (order.claimed_by) fail('ALREADY_CLAIMED', 'Another worker has claimed this order.');
      targetId = actor.id;
    } else if (action === (manager ? 'reassign' : 'handoff')) {
      if (!manager) requireOwner(order, actor.id);
      if (order.claimed_by !== expectedOwner) fail('STALE_OWNER', 'Assignment changed. Reload the order.');
      if (!targetId || targetId === order.claimed_by) fail('INVALID_TARGET', 'Choose a different worker.', 400);
      await requireStoreWorker(client, targetId, order.store_id);
    } else {
      fail('INVALID_ACTION', 'Invalid assignment action.', 400);
    }
    const { rows: [updated] } = await client.query(
      'UPDATE bookings SET claimed_by = $2, updated_at = NOW() WHERE id = $1 RETURNING id, claimed_by',
      [bookingId, targetId]);
    await recordAuditLog({
      actorType: actor.type, actorId: actor.id, entityType: 'BOOKING', entityId: bookingId,
      action: 'BOOKING_' + action.toUpperCase(),
      payload: { from: order.claimed_by, to: targetId, storeId: order.store_id, status: order.status },
    }, client);
    return updated;
  });
}

module.exports = { requireStoreWorker, requireOwner, lockedOrder, assignOrder, assignmentOptions };

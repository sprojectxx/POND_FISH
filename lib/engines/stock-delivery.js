const db = require('../db/pool');
const { resolveAuthoritativeBookingStore } = require('./booking');
const { requireStoreWorker } = require('./order-assignment');
const { recordAuditLog } = require('./audit');

function invalid(message, status = 400) {
  throw Object.assign(new Error(message), { code: 'STOCK_REQUEST_REJECTED', status });
}

async function activeStore(client, actor) {
  if (!actor.id || !['WORKER', 'ADMIN'].includes(actor.type)) invalid('Staff access required.', 403);
  const storeId = await resolveAuthoritativeBookingStore(client);
  if (actor.type === 'WORKER') {
    if (actor.storeId !== storeId) invalid('Active store assignment required.', 403);
    await requireStoreWorker(client, actor.id, storeId);
  }
  return storeId;
}

function listStock(actor) {
  return db.withTransaction(async client => {
    const storeId = await activeStore(client, actor);
    const { rows } = await client.query(`
      SELECT f.id, f.name, f.unit_price, i.physical_quantity, i.available_quantity, i.reserved_quantity
      FROM fish f JOIN inventory i ON i.fish_id = f.id ORDER BY f.name, f.id`);
    return { storeId, fish: rows };
  });
}

function applyDelivery(actor, input) {
  return db.withTransaction(async client => {
    const store = await activeStore(client, actor);
    const { key, kind, items, storeId } = input;
    if (storeId !== store) invalid('Store changed. Reload the stock list.', 403);
    if (!['RECEIVING', 'REMOVAL', 'ADJUSTMENT'].includes(kind)) invalid('Choose a stock operation.');
    const removal = kind === 'REMOVAL';
    const correction = kind === 'ADJUSTMENT';
    if (correction && actor.type !== 'ADMIN') invalid('Only administrators may correct stock.', 403);
    const reason = (correction || removal) && typeof input.reason === 'string' ? input.reason.trim() : '';
    if ((correction || removal) && (!reason || reason.length > 300)) {
      invalid(removal ? 'Enter a removal reason.' : 'Enter a correction reason.');
    }
    if (!key || !Array.isArray(items) || !items.length || items.length > 250) invalid('Provide a delivery key and fish.');
    const lines = items.map(item => {
      const quantity = String(item?.kg);
      if (!item?.fishId || !/^-?\d{1,7}(?:\.\d{1,3})?$/.test(quantity) ||
          Number(quantity) === 0 || (!correction && Number(quantity) < 0)) {
        invalid('Use positive kg for deliveries and removals, up to three decimal places.');
      }
      return { fishId: String(item.fishId).toLowerCase(), kg: removal ? -Number(quantity) : Number(quantity) };
    }).sort((a, b) => a.fishId.localeCompare(b.fishId));
    if (new Set(lines.map(line => line.fishId)).size !== lines.length) invalid('Choose each fish once.');

    const payload = JSON.stringify({ kind, reason, lines });
    const inserted = await client.query(`
      INSERT INTO stock_deliveries (id, store_id, actor_type, actor_id, request)
      VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING`, [key, store, actor.type, actor.id, payload]);
    if (!inserted.rowCount) {
      const { rows } = await client.query(`
        SELECT result FROM stock_deliveries WHERE id=$1 AND store_id=$2 AND actor_type=$3
          AND actor_id=$4 AND request=$5::jsonb`, [key, store, actor.type, actor.id, payload]);
      if (!rows[0]?.result) invalid('Delivery key was already used for a different request.', 409);
      return rows[0].result;
    }

    const result = [];
    for (const { fishId, kg } of lines) {
      const { rows: [before] } = await client.query(
        'SELECT * FROM inventory WHERE fish_id=$1 FOR UPDATE', [fishId]);
      if (!before) invalid('Unknown inventory item.');
      const { rows: [after] } = await client.query(`
        UPDATE inventory SET physical_quantity=physical_quantity+$1::numeric,
          available_quantity=available_quantity+$1::numeric, updated_at=NOW()
        WHERE fish_id=$2 AND available_quantity+$1::numeric >= 0
          AND physical_quantity+$1::numeric >= reserved_quantity
        RETURNING *, physical_quantity-$3::numeric=$1::numeric AND available_quantity-$4::numeric=$1::numeric AS exact`,
      [kg, fishId, before.physical_quantity, before.available_quantity]);
      if (!after) invalid('Not enough available stock. Reserved stock is protected.', 409);
      if (!after.exact) invalid('The inventory cannot store that weight exactly.');
      const ledger = await client.query(`
        INSERT INTO inventory_ledger (id,fish_id,change_type,quantity_change,resulting_qty,reference_id,
          delivery_id,actor_type,actor_id,created_at)
        VALUES (gen_random_uuid(),$1,$2,$3,$4,$5,$6,$7,$8,NOW())
        RETURNING quantity_change, resulting_qty`,
      [fishId, removal ? 'ADJUSTMENT' : kind, kg, after.physical_quantity, key, key, actor.type, actor.id]);
      if (Number(ledger.rows[0].quantity_change) !== kg ||
          Number(ledger.rows[0].resulting_qty) !== Number(after.physical_quantity)) invalid('Ledger precision exceeded.');
      result.push({ fishId, before: before.physical_quantity, after: after.physical_quantity });
    }
    await client.query('UPDATE stock_deliveries SET result=$1 WHERE id=$2', [JSON.stringify(result), key]);
    await recordAuditLog({ actorType: actor.type, actorId: actor.id, action: kind,
      entityType: 'INVENTORY', entityId: key, payload: { store, reason, lines } }, client);
    return result;
  });
}

module.exports = { listStock, applyDelivery, activeStore };

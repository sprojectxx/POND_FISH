/**
 * One snapshot/round trip for a paginated admin list and its global counters.
 * SQL fragments are repository-owned SELECTs only; request values are bound
 * through pg. Keep page columns typed (NUMERIC/date/timestamptz, nested JSON).
 * LEFT JOIN preserves real totals for empty and past-the-end pages.
 */
const statement = sql => sql.trim().replace(/;$/, '');

async function readAdminListPage(query, { countsSql, countSql, listSql, dataParams,
  filtered, sort = 'newest' }) {
  // Keep the final ordering explicit outside the page subquery as well.
  const order = sort === 'expiry' ? 'p.expires_at ASC, p.id ASC' : 'p.created_at DESC';
  const total = filtered ? '(' + statement(countSql) + ')' : 's.total_count';
  const result = await query(`
    WITH stats AS (${statement(countsSql)}), page_rows AS (${statement(listSql)})
    SELECT p.*, row_to_json(s) AS __pf_counts, ${total} AS __pf_total
    FROM stats s LEFT JOIN page_rows p ON true
    ORDER BY ${order}`, dataParams);
  const { __pf_counts: counts, __pf_total: matching } = result.rows[0];
  const rows = result.rows.filter(row => row.id != null).map(({ __pf_counts, __pf_total, ...row }) => row);
  return { counts, total: matching, rows };
}

module.exports = { readAdminListPage };

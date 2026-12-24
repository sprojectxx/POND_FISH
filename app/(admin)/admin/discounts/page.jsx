'use client';

/**
 * ADMIN-07 — Discounts
 * Traceability: PondFish Page-by-Page UI Specification Admin Portal (Section 59-66)
 */

import RefreshIcon from '@/components/ui/RefreshIcon';
import React, { useState, useEffect, useMemo } from 'react';
import { previewDiscountPrice } from '@/lib/admin-inventory';
import { AdminSubNav, AdminPagination, AdminSelect, AdminTableSkeleton, AdminPageHeader } from '@/components/ui';

export default function AdminDiscountsPage() {
  const [discounts, setDiscounts] = useState([]);
  const [fishOptions, setFishOptions] = useState(null);
  const [fishAttempt, setFishAttempt] = useState(0);
  const fishList = fishOptions?.rows || [];
  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);
  const [actionLoading, setActionLoading] = useState(false);
  const [togglingId, setTogglingId] = useState(null);
  const [errorMsg, setErrorMsg] = useState(null);
  const [successMsg, setSuccessMsg] = useState(null);

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingDiscount, setEditingDiscount] = useState(null);
  const [formData, setFormData] = useState({
    discount_code: '',
    fish_id: '',
    discount_type: 'PERCENTAGE',
    discount_value: '',
    starts_at: '',
    expires_at: '',
    active: true,
  });

  // Delete modal state
  const [deleteTarget, setDeleteTarget] = useState(null);

  const fetchData = async () => {
    try {
      setLoading(true);
      setErrorMsg(null);
      const discRes = await fetch('/api/v1/admin/discounts');
      const discData = await discRes.json();

      if (discData.success) {
        setDiscounts(discData.discounts || []);
        setHasLoaded(true);
      } else {
        setErrorMsg(discData.error?.message || 'Failed to load discounts.');
      }
    } catch (err) {
      setErrorMsg(err.message || 'Network error fetching discounts.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  // The list does not render fish details. Fetch fresh options only for an editor.
  useEffect(() => {
    if (!isModalOpen) return;
    const request = new AbortController();
    async function loadEditorFish() {
      try {
        const res = await fetch('/api/v1/admin/fish', { signal: request.signal });
        const data = await res.json();
        if (!res.ok || !data.success || !Array.isArray(data.fish)) throw Error('Fish options could not be loaded.');
        if (!request.signal.aborted) setFishOptions({ rows: data.fish });
      } catch {
        if (!request.signal.aborted) setFishOptions({ error: 'Could not load fish options.' });
      }
    }
    loadEditorFish();
    return () => request.abort();
  }, [isModalOpen, fishAttempt]);

  // Lock body scroll and handle Escape key when modals are open
  useEffect(() => {
    const isAnyOpen = Boolean(isModalOpen || deleteTarget);
    if (!isAnyOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setIsModalOpen(false);
        setDeleteTarget(null);
      }
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isModalOpen, deleteTarget]);

  const openCreateModal = () => {
    setEditingDiscount(null);
    const now = new Date();
    const nextWeek = new Date(Date.now() + 7 * 86400000);

    setFormData({
      discount_code: '',
      fish_id: '',
      discount_type: 'PERCENTAGE',
      discount_value: '10',
      starts_at: now.toISOString().slice(0, 16),
      expires_at: nextWeek.toISOString().slice(0, 16),
      active: true,
    });
    setFishOptions(null);
    setIsModalOpen(true);
  };

  const openEditModal = (d) => {
    setEditingDiscount(d);
    setFormData({
      discount_code: d.discount_code,
      fish_id: d.fish_id || '',
      discount_type: d.discount_percent ? 'PERCENTAGE' : 'FLAT',
      discount_value: d.discount_percent || d.flat_discount_amount || '',
      starts_at: d.starts_at ? new Date(d.starts_at).toISOString().slice(0, 16) : '',
      expires_at: d.expires_at ? new Date(d.expires_at).toISOString().slice(0, 16) : '',
      active: d.active !== false,
    });
    setFishOptions(null);
    setIsModalOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setActionLoading(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const url = editingDiscount
        ? `/api/v1/admin/discounts/${editingDiscount.id}`
        : '/api/v1/admin/discounts';
      const method = editingDiscount ? 'PATCH' : 'POST';

      const payload = {
        discount_code: formData.discount_code.trim().toUpperCase(),
        fish_id: formData.fish_id ? formData.fish_id : null,
        discount_percent: formData.discount_type === 'PERCENTAGE' ? Number(formData.discount_value) : null,
        flat_discount_amount: formData.discount_type === 'FLAT' ? Number(formData.discount_value) : null,
        starts_at: formData.starts_at ? new Date(formData.starts_at).toISOString() : null,
        expires_at: formData.expires_at ? new Date(formData.expires_at).toISOString() : null,
        active: Boolean(formData.active),
      };

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const resData = await res.json();
      if (!res.ok || !resData.success) {
        throw new Error(resData.error?.message || 'Failed to save discount campaign.');
      }

      setSuccessMsg(editingDiscount ? 'Discount campaign updated.' : 'New discount created.');
      setIsModalOpen(false);
      await fetchData();
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setActionLoading(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setActionLoading(true);
    try {
      const res = await fetch(`/api/v1/admin/discounts/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error?.message || 'Delete operation failed.');
      }
      setSuccessMsg(`Discount "${deleteTarget.discount_code}" deleted.`);
      setDeleteTarget(null);
      await fetchData();
    } catch (err) {
      setErrorMsg(err.message);
      setDeleteTarget(null);
    } finally {
      setActionLoading(false);
    }
  };

  const handleToggleActive = async (d) => {
    const prevActive = d.active !== false;
    const nextActive = !prevActive;

    // Instant Optimistic UI Update
    setDiscounts((prev) =>
      prev.map((item) => (item.id === d.id ? { ...item, active: nextActive } : item))
    );
    setTogglingId(d.id);

    try {
      const res = await fetch(`/api/v1/admin/discounts/${d.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active: nextActive }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        // Rollback
        setDiscounts((prev) =>
          prev.map((item) => (item.id === d.id ? { ...item, active: prevActive } : item))
        );
        alert(data.error?.message || 'Toggle failed');
      }
    } catch (err) {
      // Rollback
      setDiscounts((prev) =>
        prev.map((item) => (item.id === d.id ? { ...item, active: prevActive } : item))
      );
      alert(err.message || 'Network error updating discount status');
    } finally {
      setTogglingId(null);
    }
  };

  const computedStatus = (d) => {
    if (d.active === false) return { label: 'DISABLED', color: '#64748B', bg: '#F1F5F9' };
    const now = new Date();
    if (d.starts_at && new Date(d.starts_at) > now) {
      return { label: 'SCHEDULED', color: '#1E56A0', bg: 'rgba(56, 189, 248, 0.15)' };
    }
    if (d.expires_at && new Date(d.expires_at) < now) {
      return { label: 'EXPIRED', color: '#EF4444', bg: 'rgba(239, 68, 68, 0.15)' };
    }
    return { label: 'ACTIVE', color: '#10B981', bg: 'rgba(16, 185, 129, 0.15)' };
  };

  const filteredDiscounts = useMemo(() => {
    return discounts.filter((d) => {
      const matchSearch =
        !search ||
        d.discount_code.toLowerCase().includes(search.toLowerCase()) ||
        (d.fish_name && d.fish_name.toLowerCase().includes(search.toLowerCase()));

      const status = computedStatus(d).label;
      const matchStatus = statusFilter === 'ALL' || status === statusFilter;

      return matchSearch && matchStatus;
    });
  }, [discounts, search, statusFilter]);

  // Reset to page 1 on filter changes
  useEffect(() => {
    setPage(1);
  }, [search, statusFilter]);

  const totalPages = Math.ceil(filteredDiscounts.length / limit) || 1;
  const paginatedDiscounts = useMemo(() => {
    const start = (page - 1) * limit;
    return filteredDiscounts.slice(start, start + limit);
  }, [filteredDiscounts, page, limit]);

  const activeCount = discounts.filter((d) => computedStatus(d).label === 'ACTIVE').length;

  const showKpiSkeleton = loading && !hasLoaded;
  const kpiValue = (value) => showKpiSkeleton ? (
    <span className="pf-admin-shimmer pf-inventory-kpi-placeholder" role="status" aria-label="Loading total" />
  ) : hasLoaded ? value : '—';
  const preview = formData.discount_value === '' ? [] : fishList
    .filter((fish) => !formData.fish_id || fish.id === formData.fish_id)
    .map((fish) => ({
      id: fish.id,
      name: fish.name,
      before: Number(fish.unit_price),
      after: previewDiscountPrice(fish.unit_price, formData.discount_type, formData.discount_value),
    }))
    .filter((fish) => fish.after !== null);
  const rupees = (amount) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(amount);

  return (
    <div className="pf-admin-page-shell pf-inventory-shell">
      <AdminSubNav
        tabs={[
          { label: 'Fish Varieties & Stock', href: '/admin/fish', exact: true },
          { label: 'Categories', href: '/admin/categories' },
          { label: 'Discounts & Coupons', href: '/admin/discounts' },
        ]}
      />

      <AdminPageHeader
        title="Discounts & Promotions"
        actions={
          <>
            <button
              onClick={fetchData}
              className="pf-admin-btn pf-admin-btn-secondary pf-admin-btn-refresh"
            >
              <RefreshIcon />
              <span>Refresh</span>
            </button>
            <button
              id="btn-create-discount"
              onClick={openCreateModal}
              className="pf-admin-btn pf-admin-btn-primary pf-admin-btn-sibling-cta"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
              <span>Create Discount</span>
            </button>
          </>
        }
      />

      {/* Alerts */}
      {errorMsg && (
        <div style={{
          background: 'rgba(239, 68, 68, 0.1)',
          border: '1px solid #EF4444',
          color: '#FCA5A5',
          padding: '12px 16px',
          borderRadius: '8px',
          marginBottom: '20px',
          fontSize: '14px',
          display: 'flex',
          justifyContent: 'space-between',
        }}>
          <span>{errorMsg}</span>
          <button onClick={() => setErrorMsg(null)} style={{ background: 'none', border: 'none', color: '#FCA5A5', cursor: 'pointer' }}>&times;</button>
        </div>
      )}

      {successMsg && (
        <div style={{
          background: 'rgba(16, 185, 129, 0.1)',
          border: '1px solid #10B981',
          color: '#6EE7B7',
          padding: '12px 16px',
          borderRadius: '8px',
          marginBottom: '20px',
          fontSize: '14px',
          display: 'flex',
          justifyContent: 'space-between',
        }}>
          <span>{successMsg}</span>
          <button onClick={() => setSuccessMsg(null)} style={{ background: 'none', border: 'none', color: '#6EE7B7', cursor: 'pointer' }}>&times;</button>
        </div>
      )}

      {/* KPI Cards */}
      <div
        className="pf-admin-metrics-grid pf-admin-kpi-row"
        style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}
      >
        <div className="pf-admin-kpi-card">
          <div className="pf-admin-kpi-label">TOTAL CAMPAIGNS</div>
          <div className="pf-admin-kpi-value" style={{ color: '#0F2C59' }}>{kpiValue(discounts.length)}</div>
        </div>
        <div className="pf-admin-kpi-card">
          <div className="pf-admin-kpi-label">LIVE ACTIVE CODES</div>
          <div className="pf-admin-kpi-value" style={{ color: '#10B981' }}>{kpiValue(activeCount)}</div>
        </div>
        <div className="pf-admin-kpi-card">
          <div className="pf-admin-kpi-label">STOREWIDE DISCOUNTS</div>
          <div className="pf-admin-kpi-value" style={{ color: '#1E56A0' }}>
            {kpiValue(discounts.filter((d) => !d.fish_id).length)}
          </div>
        </div>
      </div>

      {/* Search & Filter Bar */}
      <div style={{
        background: '#FFFFFF',
        padding: '16px 20px',
        borderRadius: '10px',
        border: '1px solid #E2E8F0',
        marginBottom: '24px',
        display: 'flex',
        gap: '16px',
        alignItems: 'center',
      }}>
        <div style={{ flex: 1 }}>
          <input
            type="text"
            placeholder="Search coupon code or fish name..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{
              width: '100%',
              background: '#F8FAFC',
              border: '1px solid #E2E8F0',
              borderRadius: '6px',
              padding: '10px 14px',
              color: '#0F2C59', fontSize: '13px', boxSizing: 'border-box', background: '#F8FAFC', border: '1px solid #CBD5E1',
            }}
          />
        </div>

        <AdminSelect
          value={statusFilter}
          onChange={(val) => setStatusFilter(val)}
          options={[
            { value: 'ALL', label: 'All Statuses' },
            { value: 'ACTIVE', label: 'Active Now' },
            { value: 'SCHEDULED', label: 'Scheduled' },
            { value: 'EXPIRED', label: 'Expired' },
            { value: 'DISABLED', label: 'Disabled' },
          ]}
          style={{ minWidth: '170px' }}
        />
      </div>

      {/* Discounts Table */}
      <div style={{ background: '#FFFFFF', borderRadius: '10px', border: '1px solid #E2E8F0', overflow: 'hidden', position: 'relative', minHeight: '400px' }}>
        {/* Subtle Top Loading Line */}
        {loading && (
          <div
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              height: '3px',
              background: '#E2E8F0',
              overflow: 'hidden',
              zIndex: 10,
            }}
          >
            <div
              className="pf-animate-indeterminate"
              style={{
                width: '45%',
                height: '100%',
                background: 'linear-gradient(90deg, #1E56A0, #38BDF8, #1E56A0)',
                borderRadius: '2px',
              }}
            />
          </div>
        )}
        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
          <thead>
            <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', color: '#64748B' }}>
              <th style={{ padding: '14px 18px', fontWeight: '600' }}>Promo Code</th>
              <th style={{ padding: '14px 18px', fontWeight: '600' }}>Applies To</th>
              <th style={{ padding: '14px 18px', fontWeight: '600' }}>Discount Amount</th>
              <th style={{ padding: '14px 18px', fontWeight: '600' }}>Validity Window</th>
              <th style={{ padding: '14px 18px', fontWeight: '600' }}>Campaign status</th>
              <th style={{ padding: '14px 18px', fontWeight: '600', textAlign: 'right' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <AdminTableSkeleton columns={6} rows={5} />
            ) : filteredDiscounts.length === 0 ? (
              <tr>
                <td colSpan="6" style={{ padding: '36px', textAlign: 'center', color: '#64748B' }}>
                  No promotional discounts found.
                </td>
              </tr>
            ) : (
              paginatedDiscounts.map((d) => {
                const status = computedStatus(d);
                const isPercentage = Boolean(d.discount_percent);
                const displayValue = isPercentage
                  ? `${d.discount_percent}% OFF`
                  : `₹${Number(d.flat_discount_amount).toFixed(2)} FLAT`;

                return (
                  <tr key={d.id} style={{ borderBottom: '1px solid #E2E8F0' }}>
                    <td style={{ padding: '14px 18px' }}>
                      <span style={{
                        fontFamily: 'monospace',
                        fontWeight: '700',
                        fontSize: '14px',
                        color: '#1E56A0',
                        background: '#F8FAFC',
                        padding: '4px 8px',
                        borderRadius: '4px',
                        border: '1px solid #E2E8F0'
                      }}>
                        {d.discount_code}
                      </span>
                    </td>

                    <td style={{ padding: '14px 18px', color: '#425B73' }}>
                      {d.fish_id ? (
                        <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <span></span> {d.fish_name || 'Specific Fish'}
                        </span>
                      ) : (
                        <span style={{ color: '#10B981', fontWeight: '600' }}>All Catalog Fish (Storewide)</span>
                      )}
                    </td>

                    <td style={{ padding: '14px 18px', fontWeight: '700', color: '#0F2C59' }}>
                      {displayValue}
                    </td>

                    <td style={{ padding: '14px 18px', color: '#64748B', fontSize: '12px' }}>
                      <div>
                        {d.starts_at ? new Date(d.starts_at).toLocaleDateString() : 'Immediate'} →{' '}
                        {d.expires_at ? new Date(d.expires_at).toLocaleDateString() : 'No Expiry'}
                      </div>
                    </td>

                    <td style={{ padding: '14px 18px' }}>
                      <span style={{
                        background: status.bg,
                        color: status.color,
                        padding: '3px 8px',
                        borderRadius: '4px',
                        fontSize: '11px',
                        fontWeight: '700',
                      }}>
                        {status.label}
                      </span>
                    </td>

                    <td style={{ padding: '14px 18px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'inline-flex', gap: '8px', alignItems: 'center' }}>
                        <button
                          type="button"
                          onClick={() => handleToggleActive(d)}
                          disabled={togglingId === d.id}
                          style={{
                            background: d.active !== false ? '#ECFDF5' : '#F1F5F9',
                            border: `1px solid ${d.active !== false ? '#A7F3D0' : '#CBD5E1'}`,
                            color: d.active !== false ? '#065F46' : '#334155',
                            padding: '5px 12px',
                            borderRadius: '20px',
                            fontSize: '11.5px',
                            fontWeight: '700',
                            cursor: togglingId === d.id ? 'wait' : 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            transition: 'all 0.15s ease',
                            opacity: togglingId === d.id ? 0.75 : 1,
                          }}
                          title="Enable or disable this campaign independently of its dates"
                          aria-label={d.active !== false ? "Disable campaign" : "Enable campaign"}
                        >
                          {togglingId === d.id ? (
                            <svg className="pf-animate-spin" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                              <circle cx="12" cy="12" r="10" strokeOpacity="0.25" />
                              <path d="M12 2a10 10 0 0 1 10 10" />
                            </svg>
                          ) : (
                            <span
                              style={{
                                width: '6px',
                                height: '6px',
                                borderRadius: '50%',
                                background: d.active !== false ? '#10B981' : '#64748B',
                              }}
                            />
                          )}
                          <span>{togglingId === d.id ? 'Updating...' : d.active !== false ? 'Enabled' : 'Disabled'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditModal(d)}
                          style={{
                            background: '#EFF6FF',
                            border: '1px solid #DBEAFE',
                            color: '#1E56A0',
                            padding: '6px 12px',
                            borderRadius: '7px',
                            fontSize: '12px',
                            cursor: 'pointer',
                            fontWeight: '600',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            transition: 'all 0.15s ease',
                          }}
                          onMouseEnter={(e) => { e.currentTarget.style.background = '#DBEAFE'; }}
                          onMouseLeave={(e) => { e.currentTarget.style.background = '#EFF6FF'; }}
                        >
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                          </svg>
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(d)}
                          style={{
                            background: '#FEF2F2',
                            border: '1px solid #FEE2E2',
                            color: '#DC2626',
                            padding: '6px 10px',
                            borderRadius: '7px',
                            fontSize: '12px',
                            cursor: 'pointer',
                            fontWeight: '600',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            transition: 'all 0.15s ease',
                          }}
                          onMouseEnter={(e) => { e.currentTarget.style.background = '#FEE2E2'; e.currentTarget.style.borderColor = '#FECACA'; }}
                          onMouseLeave={(e) => { e.currentTarget.style.background = '#FEF2F2'; e.currentTarget.style.borderColor = '#FEE2E2'; }}
                        >
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="3 6 5 6 21 6" />
                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                          </svg>
                          <span>Delete</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
        <AdminPagination
          page={page}
          totalPages={totalPages}
          total={filteredDiscounts.length}
          limit={limit}
          onPageChange={(p) => setPage(p)}
          onLimitChange={(l) => {
            setLimit(l);
            setPage(1);
          }}
          itemName="discounts"
          loading={loading}
        />
      </div>

      {/* Create / Edit Modal */}
      {isModalOpen && (
        <div
          onClick={() => setIsModalOpen(false)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 44, 89, 0.45)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 100,
            padding: '20px',
            overscrollBehavior: 'contain',
          }}
        >
          <div
            className="pf-admin-modal-card"
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#FFFFFF',
              border: '1px solid #E2E8F0',
              borderRadius: '12px',
              width: '100%',
              maxWidth: '520px',
              padding: '24px',
              boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.5)',
              overscrollBehavior: 'contain',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
              <h2 style={{ fontSize: '18px', fontWeight: '700', margin: 0 }}>
                {editingDiscount ? `Edit: ${editingDiscount.discount_code}` : 'Create Discount Campaign'}
              </h2>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                aria-label="Close modal"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: '32px',
                  height: '32px',
                  borderRadius: '50%',
                  background: 'transparent',
                  border: 'none',
                  color: '#64748B',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                }}
                onMouseEnter={(e) => { e.currentTarget.style.background = '#E2E8F0'; e.currentTarget.style.color = '#0F2C59'; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = '#64748B'; }}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>

            <form onSubmit={handleSave}>
              <div style={{ marginBottom: '14px' }}>
                <label style={{ display: 'block', fontSize: '12px', color: '#64748B', marginBottom: '4px' }}>
                  Discount Code (Uppercase Alphanumeric) *
                </label>
                <input
                  type="text"
                  required
                  value={formData.discount_code}
                  onChange={(e) => setFormData({ ...formData, discount_code: e.target.value.toUpperCase() })}
                  placeholder="e.g. MONSOON15, FIRSTCATCH"
                  style={{
                    width: '100%',
                    background: '#F8FAFC',
                    border: '1px solid #E2E8F0',
                    borderRadius: '6px',
                    padding: '8px 12px',
                    color: '#1E56A0',
                    fontFamily: 'monospace',
                    fontWeight: '700',
                    fontSize: '14px',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              <div style={{ marginBottom: '14px' }}>
                <label style={{ display: 'block', fontSize: '12px', color: '#64748B', marginBottom: '4px' }}>
                  Target Product
                </label>
                <AdminSelect
                  id="select-discount-fish"
                  disabled={!fishOptions?.rows}
                  value={formData.fish_id}
                  onChange={(val) => setFormData({ ...formData, fish_id: val })}
                  options={[
                    { value: '', label: 'Storewide (Applies to all varieties)' },
                    ...(!fishOptions?.rows && editingDiscount?.fish_id ? [{ value: editingDiscount.fish_id, label: editingDiscount.fish_name || 'Current fish' }] : []),
                    ...fishList.map((f) => ({ value: f.id, label: f.name })),
                  ]}
                  style={{ width: '100%' }}
                />
                {!fishOptions && <small role="status">Loading fish options...</small>}
                {fishOptions?.error && <p role="alert">{fishOptions.error}{' '}
                  <button type="button" onClick={() => { setFishOptions(null); setFishAttempt(n => n + 1); }}>Retry</button>
                </p>}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px', marginBottom: '14px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', color: '#64748B', marginBottom: '4px' }}>
                    Discount Type *
                  </label>
                  <AdminSelect
                    value={formData.discount_type}
                    onChange={(val) => setFormData({ ...formData, discount_type: val })}
                    options={[
                      { value: 'PERCENTAGE', label: 'Percentage (%)' },
                      { value: 'FLAT', label: 'Flat Amount (₹)' },
                    ]}
                    style={{ width: '100%' }}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '12px', color: '#64748B', marginBottom: '4px' }}>
                    Value {formData.discount_type === 'PERCENTAGE' ? '(1 - 100 %)' : '(₹)'} *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="1"
                    max={formData.discount_type === 'PERCENTAGE' ? 100 : 10000}
                    required
                    value={formData.discount_value}
                    onChange={(e) => setFormData({ ...formData, discount_value: e.target.value })}
                    placeholder={formData.discount_type === 'PERCENTAGE' ? '15' : '50.00'}
                    style={{
                      width: '100%',
                      background: '#F8FAFC',
                      border: '1px solid #E2E8F0',
                      borderRadius: '6px',
                      padding: '8px 12px',
                      color: '#0F2C59', fontSize: '13px', boxSizing: 'border-box', background: '#F8FAFC', border: '1px solid #CBD5E1',
                    }}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px', marginBottom: '14px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', color: '#64748B', marginBottom: '4px' }}>
                    Starts At
                  </label>
                  <input
                    type="datetime-local"
                    value={formData.starts_at}
                    onChange={(e) => setFormData({ ...formData, starts_at: e.target.value })}
                    style={{
                      width: '100%',
                      background: '#F8FAFC',
                      border: '1px solid #E2E8F0',
                      borderRadius: '6px',
                      padding: '8px 12px',
                      color: '#0F2C59', fontSize: '13px', boxSizing: 'border-box', background: '#F8FAFC', border: '1px solid #CBD5E1',
                    }}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '12px', color: '#64748B', marginBottom: '4px' }}>
                    Expires At
                  </label>
                  <input
                    type="datetime-local"
                    value={formData.expires_at}
                    onChange={(e) => setFormData({ ...formData, expires_at: e.target.value })}
                    style={{
                      width: '100%',
                      background: '#F8FAFC',
                      border: '1px solid #E2E8F0',
                      borderRadius: '6px',
                      padding: '8px 12px',
                      color: '#0F2C59', fontSize: '13px', boxSizing: 'border-box', background: '#F8FAFC', border: '1px solid #CBD5E1',
                    }}
                  />
                </div>
              </div>

              <div style={{
                background: '#F8FAFC',
                border: '1px solid #E2E8F0',
                borderRadius: '8px',
                padding: '12px 14px',
                marginBottom: '20px',
              }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '13px' }}>
                  <input
                    type="checkbox"
                    checked={formData.active}
                    onChange={(e) => setFormData({ ...formData, active: e.target.checked })}
                  />
                  <span>Enable campaign during its validity window</span>
                </label>
              </div>

              {preview.length > 0 && (
                <details className="pf-inventory-price-preview" open={Boolean(formData.fish_id)}>
                  <summary>Price preview per kg ({preview.length} {preview.length === 1 ? "variety" : "varieties"})</summary>
                  <p>Estimate for this campaign only, before other offers or checkout adjustments.</p>
                  <ul>
                    {preview.map((fish) => (
                      <li key={fish.id}><strong>{fish.name}</strong>: {rupees(fish.before)} to {rupees(fish.after)}</li>
                    ))}
                  </ul>
                </details>
              )}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  style={{
                    background: '#FFFFFF',
                    border: '1px solid #CBD5E1',
                    color: '#334155',
                    padding: '9px 18px',
                    borderRadius: '8px',
                    fontSize: '13px',
                    fontWeight: '600',
                    cursor: 'pointer',
                    transition: 'all 0.15s ease',
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading || !fishOptions?.rows}
                  style={{
                    background: '#1E56A0',
                    border: 'none',
                    color: '#FFFFFF',
                    padding: '9px 20px',
                    borderRadius: '8px',
                    fontSize: '13px',
                    fontWeight: '700',
                    cursor: actionLoading ? 'not-allowed' : 'pointer',
                    boxShadow: '0 2px 6px rgba(30, 86, 160, 0.25)',
                    transition: 'all 0.15s ease',
                  }}
                >
                  {actionLoading ? 'Saving...' : editingDiscount ? 'Update Campaign' : 'Create Campaign'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modern, Friendly Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          onClick={() => setDeleteTarget(null)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 44, 89, 0.45)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 100,
            padding: '20px',
            overscrollBehavior: 'contain',
          }}
        >
          <div
            className="pf-admin-modal-card"
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#FFFFFF',
              border: '1px solid #E2E8F0',
              borderRadius: '14px',
              width: '100%',
              maxWidth: '460px',
              padding: '24px',
              boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.25)',
              textAlign: 'center',
              overscrollBehavior: 'contain',
            }}
          >
            {/* Warning Icon Badge */}
            <div style={{
              width: '54px',
              height: '54px',
              borderRadius: '50%',
              background: '#FEE2E2',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 16px',
              color: '#DC2626',
            }}>
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="3 6 5 6 21 6" />
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                <line x1="10" y1="11" x2="10" y2="17" />
                <line x1="14" y1="11" x2="14" y2="17" />
              </svg>
            </div>

            <h3 style={{ margin: '0 0 6px', fontSize: '18px', color: '#0F2C59', fontWeight: '800' }}>
              Do you really want to delete this discount campaign?
            </h3>
            <p style={{ margin: '0 0 16px', fontSize: '13px', color: '#64748B', lineHeight: '1.5' }}>
              Are you sure you want to delete promo code <strong style={{ color: '#0F2C59' }}>{deleteTarget.discount_code}</strong>? Customers will immediately lose eligibility for this promotional discount.
            </p>

            {/* Target Item Summary Card */}
            <div style={{
              background: '#F8FAFC',
              border: '1px solid #E2E8F0',
              borderRadius: '10px',
              padding: '12px 16px',
              marginBottom: '20px',
              display: 'flex',
              alignItems: 'center',
              gap: '12px',
              textAlign: 'left',
            }}>
              <div style={{
                padding: '6px 12px',
                borderRadius: '6px',
                background: '#EFF6FF',
                border: '1px solid #DBEAFE',
                color: '#1E56A0',
                fontFamily: 'monospace',
                fontWeight: '800',
                fontSize: '13px',
                flexShrink: 0,
              }}>
                {deleteTarget.discount_code}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: '700', color: '#0F2C59', fontSize: '13px' }}>
                  {deleteTarget.discount_percent ? `${deleteTarget.discount_percent}% OFF` : `₹${Number(deleteTarget.flat_discount_amount || 0).toFixed(2)} FLAT`}
                </div>
                <div style={{ fontSize: '11.5px', color: '#64748B' }}>
                  {deleteTarget.fish_name ? `Applies to: ${deleteTarget.fish_name}` : 'Entire Store / All Fish'}
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'center', gap: '10px' }}>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                style={{
                  flex: 1,
                  background: '#FFFFFF',
                  border: '1px solid #CBD5E1',
                  color: '#334155',
                  padding: '10px 18px',
                  borderRadius: '8px',
                  fontSize: '13px',
                  fontWeight: '600',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                }}
              >
                No, Keep It
              </button>
              <button
                type="button"
                onClick={handleDelete}
                disabled={actionLoading}
                style={{
                  flex: 1,
                  background: '#DC2626',
                  border: 'none',
                  color: '#FFFFFF',
                  padding: '10px 18px',
                  borderRadius: '8px',
                  fontSize: '13px',
                  fontWeight: '700',
                  cursor: actionLoading ? 'not-allowed' : 'pointer',
                  boxShadow: '0 2px 6px rgba(220, 38, 38, 0.25)',
                  transition: 'all 0.15s ease',
                }}
              >
                {actionLoading ? 'Deleting...' : 'Yes, Delete Campaign'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

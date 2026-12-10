'use client';

import React from 'react';

/**
 * Shared Admin Page Header
 * Enforces consistent title typography, line-height, subtitle slot,
 * action-row alignment, and bottom spacing across all admin portal views.
 */
export default function AdminPageHeader({
  title,
  subtitle = null,
  reserveSubtitleSpace = false,
  variant = 'default',
  actions = null,
  className = '',
}) {
  const isDashboard = variant === 'dashboard';
  const showSubtitleSlot = Boolean(subtitle) || reserveSubtitleSpace;

  return (
    <div className={`pf-admin-page-header${className ? ` ${className}` : ''}`}>
      <div className="pf-admin-page-header-text">
        <h1 className={isDashboard ? 'pf-admin-page-title pf-admin-page-title--dashboard' : 'pf-admin-page-title'}>
          {title}
        </h1>
        {showSubtitleSlot && (
          <div
            className="pf-admin-page-subtitle"
            aria-hidden={!subtitle ? 'true' : undefined}
          >
            {subtitle || '\u00A0'}
          </div>
        )}
      </div>

      {actions && (
        <div className="pf-admin-page-header-actions">
          {actions}
        </div>
      )}
    </div>
  );
}

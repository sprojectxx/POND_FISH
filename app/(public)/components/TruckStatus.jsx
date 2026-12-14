'use client';

/**
 * Truck Replenishment Status Component
 * Traceability: PondFish Master PRD v2 (Section 22)
 * Binds to authoritative backend delivery status (/api/v1/public/truck/status).
 * Strictly removes fabricated sample ETAs, fake temperatures, and hardcoded truck location.
 */

import React, { useState, useEffect } from 'react';
import { Truck } from './Icons';

export default function TruckStatus() {
  const [truckData, setTruckData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let isMounted = true;
    async function fetchStatus() {
      try {
        const res = await fetch('/api/v1/public/truck/status');
        if (res.ok) {
          const json = await res.json();
          if (isMounted && json.data) {
            setTruckData(json.data);
          }
        }
      } catch {
        // Fallback gracefully on network error
      } finally {
        if (isMounted) setLoading(false);
      }
    }
    fetchStatus();
    return () => {
      isMounted = false;
    };
  }, []);

  const isActive = truckData?.active;
  const isArrived = isActive && truckData.isArrived;
  const destination = truckData?.destination?.name || 'PondFish counter';
  const status = loading ? 'Checking delivery status…'
    : !truckData ? 'Delivery status unavailable.'
    : !isActive ? 'No live delivery right now.'
    : isArrived ? 'Arrived at ' + destination + '.'
    : 'On the way to ' + destination + '.';

  return (
    <section id="truck-status" style={{ padding: '40px 0', backgroundColor: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
      <div className="pf-container">
        <div className="pf-truck-card">
          <div className="pf-truck-left">
            <div className="pf-truck-icon-box">
              <Truck size={22} color="#1e56a0" />
            </div>
            <div>
              <h2 style={{ fontSize: '15px', fontWeight: '800', color: '#0f2c59', margin: '0 0 4px' }}>
                Store delivery status
              </h2>
              <p role="status" style={{ fontSize: '13px', color: '#64748b', margin: 0 }}>{status}</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

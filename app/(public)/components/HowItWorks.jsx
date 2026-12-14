'use client';

import React from 'react';
function PickupIcon({ type }) {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {type === 'fish' ? (
        <><path d="M17 12c-2-3-5-5-8-5s-5 2-7 5c2 3 4 5 7 5s6-2 8-5zm0 0 4-4v8z" /><circle cx="7" cy="11.5" r=".6" fill="currentColor" /></>
      ) : type === 'review' ? (
        <><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4V2.5h6V4M8 13l2 2 5-5m-6 8h6" /></>
      ) : (
        <><path d="M8 3H4a1 1 0 0 0-1 1v4m13-5h4a1 1 0 0 1 1 1v4M3 16v4a1 1 0 0 0 1 1h4m8 0h4a1 1 0 0 0 1-1v-4" /><path d="M7 7h4v4H7zm6 0h4v4h-4zm-6 6h4v4H7zm6 0v4m4-4v2m0 2h-2" /></>
      )}
    </svg>
  );
}


const steps = [
  { icon: 'fish', title: 'Choose your fish', text: 'Pick a fish available to book online and choose your quantity.' },
  { icon: 'review', title: 'Review your order', text: 'Check the credit applied and how much is left to pay.' },
  { icon: 'pickup', title: 'Pick up at the counter', text: 'Show your booking QR when you collect your order.' },
];

export default function HowItWorks() {
  return (
    <section id="how-it-works" style={{ padding: '70px 0', backgroundColor: '#ffffff', borderBottom: '1px solid #e2e8f0' }}>
      <div className="pf-container">
        <h2 className="pf-section-title" style={{ marginBottom: '24px' }}>How pickup works</h2>

        <div className="pf-how-grid">
          {steps.map((st, i) => {

            return (
              <div key={st.title} className="pf-how-step">
                <span className="pf-step-number">0{i + 1}</span>
                <div style={{
                  width: '40px',
                  height: '40px',
                  borderRadius: '12px',
                  backgroundColor: '#e8f1f5',
                  color: '#1e56a0',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  marginBottom: '20px',
                  position: 'relative'
                }}>
                  <PickupIcon type={st.icon} />
                </div>
                <h3 style={{ fontSize: '16px', fontWeight: '800', color: '#0f2c59', marginBottom: '8px', position: 'relative' }}>
                  {st.title}
                </h3>
                <p style={{ fontSize: '13px', color: '#64748b', lineHeight: '1.6', position: 'relative' }}>
                  {st.text}
                </p>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

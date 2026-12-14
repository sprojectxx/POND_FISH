'use client';

import Link from 'next/link';
import { storeLocation as store } from '../lib/store-location';

const links = [
  { href: '/fish', label: 'Fish Catalogue' },
  { href: '/discounts', label: "Today's Offers" },
  { href: '/subscriptions', label: 'Subscription Plans' },
  { href: '/#how-it-works', label: 'How It Works' },
  { href: '/contact', label: 'Contact' },
];

const headingStyle = {
  fontSize: '14px',
  fontWeight: '800',
  color: '#fff',
  margin: '0 0 6px',
};

export default function Footer() {
  return (
    <footer id="contact" className="pf-footer">
      <div className="pf-container">
        <div className="pf-footer-grid">
          <div>
            <Link href="/" className="pf-logo" style={{ textDecoration: 'none' }}>
              <span style={{ color: '#fff' }}>Pond</span>
              <span style={{ color: '#93CCFF' }}>Fish</span>
            </Link>
            <p style={{ margin: '6px 0 0', fontSize: '13px', color: '#cbd5e1' }}>
              Fresh fish for pickup in Hyderabad.
            </p>
          </div>

          <div>
            <h3 style={headingStyle}>Visit the store</h3>

            <p style={{ margin: '0 0 6px', fontSize: '13px' }}>
              <a href={store.mapsUrl} target="_blank" rel="noopener noreferrer" className="pf-footer-link" style={{ textDecoration: 'underline', textUnderlineOffset: '3px' }} aria-label="Boduppal, Hyderabad (opens Google Maps in a new tab)">
                Boduppal, Hyderabad
              </a>
            </p>
            <a href={store.tel} className="pf-footer-link">{store.phone}</a>
          </div>

          <nav aria-label="Footer quick links">
            <h3 style={headingStyle}>Quick links</h3>
            <div className="pf-footer-quick-links">
              {links.map(({ href, label }) => (
                <Link key={href} href={href} className="pf-footer-link">{label}</Link>
              ))}
            </div>
          </nav>
        </div>

        <div style={{ margin: '4px 0 18px' }}>
          <div style={{ position: 'relative' }}>
            <iframe
              title="Google Maps preview of PondFish in Boduppal"
              src={store.embedUrl}
              loading="lazy"
              referrerPolicy="strict-origin-when-cross-origin"
              style={{ display: 'block', width: '100%', height: 'clamp(240px, 36vw, 340px)', border: 0, borderRadius: '12px', background: '#e2e8f0' }}
            />
            {/* Leave the original Google Maps attribution and footer links uncovered. */}
            <a
              href={store.mapsUrl}
              aria-label="Open PondFish in Google Maps"
              style={{ position: 'absolute', inset: '0 0 36px', borderRadius: '12px 12px 0 0' }}
            />
          </div>
          <p style={{ margin: '8px 0 0', fontSize: '13px', color: '#cbd5e1' }}>
            {store.address.join(', ')}
            {' '}<a href={store.mapsUrl} className="pf-footer-link" style={{ textDecoration: 'underline' }}>Open in Google Maps</a>
          </p>
        </div>

        <div style={{ borderTop: '1px solid rgba(255, 255, 255, 0.1)', paddingTop: '10px', fontSize: '12px', color: '#cbd5e1' }}>
          &copy; {new Date().getFullYear()} PondFish
        </div>
      </div>
    </footer>
  );
}

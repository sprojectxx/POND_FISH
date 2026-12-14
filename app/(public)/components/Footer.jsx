'use client';

import Link from 'next/link';
import { storeLocation as store } from '../lib/store-location';

const links = [
  { href: '/fish', label: 'Fish Catalogue' },
  { href: '/discounts', label: "Today's Offers" },
  { href: '/subscriptions', label: 'Subscription Plans' },
  { href: '/#how-it-works', label: 'How It Works' },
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

            <p style={{ margin: '0 0 6px', fontSize: '13px' }}>Boduppal, Hyderabad</p>
            <a href={store.tel} className="pf-footer-link">{store.phone}</a>
            <div style={{ marginTop: '6px' }}>
              <Link href="/contact" className="pf-footer-link">Address and directions</Link>
            </div>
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

        <div style={{ borderTop: '1px solid rgba(255, 255, 255, 0.1)', paddingTop: '10px', fontSize: '12px', color: '#cbd5e1' }}>
          &copy; {new Date().getFullYear()} PondFish
        </div>
      </div>
    </footer>
  );
}

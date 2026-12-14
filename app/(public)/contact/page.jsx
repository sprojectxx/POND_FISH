import Link from 'next/link';
import { ArrowRight, MapPin, Phone } from '../components/Icons';
import { storeLocation as store } from '../lib/store-location';
import styles from '../info-pages.module.css';

export default function ContactPage() {
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1>Contact PondFish</h1>
        <p>Find our Boduppal counter or call before you visit.</p>
      </header>
      <section className={styles.card} aria-labelledby="store-heading">
        <span className={styles.icon}><MapPin size={22} aria-hidden="true" /></span>
        <h2 id="store-heading">Visit the Boduppal counter</h2>
        <address className={styles.address}>
          {store.address.map((line) => <span key={line}>{line}</span>)}
        </address>
        <div className={styles.actions}>
          <a className="pf-btn-primary" href={store.directionsUrl} target="_blank" rel="noopener noreferrer">
            Get directions <ArrowRight size={16} aria-hidden="true" />
          </a>
          <a className={styles.textLink} href={store.tel} aria-label={'Call PondFish at ' + store.phone}>
            <Phone size={16} aria-hidden="true" /> {store.phone}
          </a>
        </div>
        <p className={styles.hoursNote}>
          <a className={styles.textLink} href={store.listingUrl} target="_blank" rel="noopener noreferrer">Check opening hours on Google</a>
        </p>
      </section>
      <nav className={styles.actions} aria-label="More PondFish information">
        <Link href="/fish" className={styles.textLink}>Browse fish</Link>
        <Link href="/#how-it-works" className={styles.textLink}>How pickup works</Link>
      </nav>
    </div>
  );
}

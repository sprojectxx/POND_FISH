import Link from 'next/link';
import { ArrowRight, FishIcon, MapPin } from '../components/Icons';
import styles from '../info-pages.module.css';

export default function AboutPage() {
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1>About PondFish</h1>
        <p>PondFish is a fish shop in Boduppal, Hyderabad. Check what’s available and what it costs before you head to the counter.</p>
      </header>
      <div className={styles.grid}>
        <section className={styles.card}>
          <span className={styles.icon}><FishIcon size={22} aria-hidden="true" /></span>
          <h2>See what’s available</h2>
          <p>Browse fish, compare prices per kg, and see what you can book online or buy in store.</p>
        </section>
        <section className={styles.card}>
          <span className={styles.icon}><MapPin size={22} aria-hidden="true" /></span>
          <h2>Pick up in Boduppal</h2>
          <p>Choose your fish and quantity, review your order, and bring your booking QR to the counter for pickup.</p>
        </section>
      </div>
      <div className={styles.actions}>
        <Link href="/fish" className="pf-btn-primary">Browse fish <ArrowRight size={16} aria-hidden="true" /></Link>
        <Link href="/contact" className={styles.textLink}>Find the counter</Link>
      </div>
    </div>
  );
}

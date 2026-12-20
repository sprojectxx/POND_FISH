'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { CART_FISH_MAX_KG, CART_FISH_LIMIT_MESSAGE } from '../../../lib/cart-limit';
import { X } from './Icons';
import styles from './HeaderCart.module.css';

const CART_KEY = 'pondfish_web_cart';
const CART_EVENT = 'pondfish-cart-updated';
const money = new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2,
});

function readCart() {
  const saved = JSON.parse(window.localStorage.getItem(CART_KEY) || '[]');
  return Array.isArray(saved) ? saved.filter(item => item?.fishId && Number(item.weightKg) > 0) : [];
}

export default function HeaderCart({ onOpen, onReview }) {
  const [items, setItems] = useState([]);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const dialogRef = useRef(null);
  const headingId = useId();
  const dialogId = useId();

  function syncCart() {
    try {
      setItems(readCart());
      setError('');
    } catch {
      setError('Could not load your cart. Please try again.');
    }
  }

  useEffect(() => {
    syncCart();
    const handleStorage = event => {
      if (event.key === CART_KEY || event.key === null) syncCart();
    };
    window.addEventListener(CART_EVENT, syncCart);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(CART_EVENT, syncCart);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  function showCart() {
    onOpen();
    syncCart();
    dialogRef.current.showModal();
    setOpen(true);
  }

  useEffect(() => {
    window.addEventListener('pondfish-open-cart', showCart);
    return () => window.removeEventListener('pondfish-open-cart', showCart);
  }, [onOpen]);

  function closeCart() {
    dialogRef.current.close();
    setOpen(false);
  }

  function updateItem(fishId, delta) {
    try {
      const current = readCart();
      const matchingItem = current.find(item => item.fishId === fishId);
      const proposedWeight = Number((Number(matchingItem?.weightKg) + delta).toFixed(2));
      if (delta > 0 && proposedWeight > CART_FISH_MAX_KG) {
        setItems(current);
        setError(CART_FISH_LIMIT_MESSAGE);
        return;
      }
      const next = current.flatMap(item => {
        if (item.fishId !== fishId) return [item];
        if (delta === null) return [];
        const weightKg = Math.max(0.5, proposedWeight);
        return [{ ...item, weightKg }];
      });
      window.localStorage.setItem(CART_KEY, JSON.stringify(next));
      window.dispatchEvent(new CustomEvent(CART_EVENT, { detail: { cart: next } }));
    } catch {
      setError('Could not update your cart. Please try again.');
    }
  }

  const lineTotal = item => Math.round((Number(item.unitPrice) || 0) * Number(item.weightKg) * 100) / 100;
  const subtotal = items.reduce((total, item) => total + lineTotal(item), 0);
  const exceedsLimit = items.some(item => Number(item.weightKg) > CART_FISH_MAX_KG);

  return (
    <>
      <button className={styles.trigger} type="button" onClick={showCart}
        aria-label={'Open cart, ' + items.length + (items.length === 1 ? ' item' : ' items')}
        title="Open cart" aria-haspopup="dialog" aria-controls={dialogId} aria-expanded={open}>
        <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
          strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2 3h3l3 12h10l3-8H6" /><circle cx="9" cy="20" r="1" /><circle cx="18" cy="20" r="1" />
        </svg>
        {items.length > 0 && <span className={styles.count} aria-hidden="true">{items.length > 99 ? '99+' : items.length}</span>}
      </button>

      <dialog ref={dialogRef} id={dialogId} className={styles.drawer} aria-labelledby={headingId}
        onClose={() => setOpen(false)}
        onClick={event => {
          if (event.target !== event.currentTarget) return;
          const bounds = event.currentTarget.getBoundingClientRect();
          if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) closeCart();
        }}>
        <header className={styles.heading}>
          <h2 id={headingId}>Your cart</h2>
          <button className={styles.close} type="button" autoFocus onClick={closeCart} aria-label="Close cart"><X size={20} /></button>
        </header>

        <div className={styles.body}>
          {items.length > 0 && <p className={styles.muted}>{CART_FISH_LIMIT_MESSAGE}</p>}
          {error && <p className={styles.error} role="alert">{error}</p>}
          {items.length === 0 ? (
            <div className={styles.empty}>
              <p>Your cart is empty.</p>
              <Link href="/fish" className={styles.primary} onClick={closeCart}>Browse fish</Link>
            </div>
          ) : (
            <ul className={styles.items}>
              {items.map(item => (
                <li key={item.fishId} className={styles.item}>
                  <div className={styles.row}>
                    <div><h3>{item.name}</h3><span className={styles.muted}>{money.format(Number(item.unitPrice) || 0)} / kg</span></div>
                    <strong>{money.format(lineTotal(item))}</strong>
                  </div>
                  <div className={styles.row}>
                    <div className={styles.stepper} role="group" aria-label={'Weight for ' + item.name}>
                      <button type="button" disabled={Number(item.weightKg) <= 0.5} onClick={() => updateItem(item.fishId, -0.5)}
                        aria-label={'Decrease weight for ' + item.name}>&minus;</button>
                      <span aria-live="polite">{item.weightKg} kg</span>
                      <button type="button" disabled={Number(item.weightKg) > CART_FISH_MAX_KG - 0.5} onClick={() => updateItem(item.fishId, 0.5)}
                        aria-label={'Increase weight for ' + item.name}>+</button>
                    </div>
                    <button type="button" className={styles.remove} aria-label={'Remove ' + item.name}
                      onClick={() => updateItem(item.fishId, null)}>Remove</button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {items.length > 0 && (
          <div className={styles.summary}>
            <div className={styles.row} aria-live="polite"><strong>Estimated subtotal</strong><strong>{money.format(subtotal)}</strong></div>
            <p className={styles.muted}>Pickup details, available credit, and the final amount are shown at order review.</p>
            {exceedsLimit && <p className={styles.error} role="alert">Reduce any item over {CART_FISH_MAX_KG} kg or remove it before checkout.</p>}
            <button type="button" className={styles.primary} disabled={exceedsLimit} onClick={() => { closeCart(); onReview(); }}>Proceed to checkout</button>
          </div>
        )}
      </dialog>
    </>
  );
}

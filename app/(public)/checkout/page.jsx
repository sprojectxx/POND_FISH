'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import CustomerAuthModal from '../components/CustomerAuthModal';
import OrderReview, { formatAmount } from '../account/OrderReview';
import { customerFetch, getCustomerSession } from '../lib/customer-session';
import { storeLocation } from '../lib/store-location';
import CheckoutReceipt, { makeReceipt } from './CheckoutReceipt';
import { openTestPayment } from './razorpay-test-client';
import styles from './checkout.module.css';

const WEB_CART_KEY = 'pondfish_web_cart';

function editCart() {
  window.dispatchEvent(new Event('pondfish-open-cart'));
}

export default function CheckoutPage() {
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [localCart, setLocalCart] = useState([]);
  const [errorMsg, setErrorMsg] = useState(null);
  const [confirmation, setConfirmation] = useState(null);
  const [pendingPayment, setPendingPayment] = useState(null);
  const [paymentMessage, setPaymentMessage] = useState(null);
  const [placingOrder, setPlacingOrder] = useState(false);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [review, setReview] = useState(null);
  const lastAutoReview = useRef(null);
  const placing = useRef(false);

  const selection = localCart.map(item => ({ fishId: item.fishId, quantity: Number(item.weightKg) }));
  const selectionKey = JSON.stringify(selection);
  const activeReview = review?.selectionKey === selectionKey && review?.token === session?.token ? review : null;
  const attemptKey = 'pondfish_web_checkout:' + session?.customer?.id;

  const syncSession = useCallback(() => setSession(getCustomerSession()), []);
  const loadLocalCart = useCallback(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem(WEB_CART_KEY) || '[]');
      setLocalCart(Array.isArray(parsed) ? parsed : []);
    } catch {
      setLocalCart([]);
    }
  }, []);

  useEffect(() => {
    syncSession();
    loadLocalCart();
    setReady(true);
    function handleStorage(event) {
      if (event.key === WEB_CART_KEY || event.key === null) loadLocalCart();
    }
    window.addEventListener('pondfish-customer-auth-changed', syncSession);
    window.addEventListener('pondfish-cart-updated', loadLocalCart);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener('pondfish-customer-auth-changed', syncSession);
      window.removeEventListener('pondfish-cart-updated', loadLocalCart);
      window.removeEventListener('storage', handleStorage);
    };
  }, [syncSession, loadLocalCart]);

  const handleReviewOrder = useCallback(async () => {
    const token = session?.token;
    if (!token || selectionKey === '[]' || placing.current) return;
    setErrorMsg(null);
    setReviewLoading(true);
    try {
      const pending = JSON.parse(localStorage.getItem(attemptKey) || 'null');
      if (pending?.selection === selectionKey && pending.quote?.webQuoteKey) {
        setReview({ selectionKey, token, quote: pending.quote });
        return;
      }
      const res = await customerFetch('/api/v1/customer/bookings/preview', {
        method: 'POST',
        body: JSON.stringify({ webItems: JSON.parse(selectionKey) }),
      });
      if (!res.ok || !res.data?.data) throw new Error(res.data?.error?.message || 'Unable to review the order.');
      setReview({ selectionKey, token, quote: res.data.data });
    } catch (err) {
      setErrorMsg(err.message || 'Unable to review the order.');
    } finally {
      setReviewLoading(false);
    }
  }, [session?.token, selectionKey, attemptKey]);

  useEffect(() => {
    if (!session?.token || selectionKey === '[]') {
      lastAutoReview.current = null;
      return;
    }
    if (!ready || confirmation || placingOrder || reviewLoading) return;
    const previous = lastAutoReview.current;
    if (previous?.token === session.token && previous.selection === selectionKey) return;
    lastAutoReview.current = { token: session.token, selection: selectionKey };
    handleReviewOrder();
  }, [ready, session?.token, selectionKey, confirmation, placingOrder, reviewLoading, handleReviewOrder]);

  useEffect(() => {
    if (confirmation) document.getElementById('checkout-confirmation-title')?.focus();
  }, [confirmation]);

  const pendingPaymentKey = 'pondfish_web_test_payment:' + session?.customer?.id;
  useEffect(() => {
    setPendingPayment(null);
    if (!session?.customer?.id) return;
    try {
      const saved = JSON.parse(localStorage.getItem(pendingPaymentKey) || 'null');
      if (saved?.orderId) setPendingPayment(saved);
    } catch {}
  }, [session?.customer?.id, pendingPaymentKey]);

  async function paymentRequest(body) {
    const res = await customerFetch('/api/v1/payments/razorpay/web-checkout', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    if (!res.ok || !res.data?.data) {
      throw Object.assign(new Error(res.data?.error?.message || 'Could not check test payment.'), { code: res.data?.error?.code });
    }
    return res.data.data;
  }

  async function checkTestPayment(payment) {
    const result = await paymentRequest({ action: 'check', orderId: payment.orderId });
    if (result.status !== 'confirmed') return result.status;

    const booking = result.booking;
    const accepted = {
      ...booking,
      items: booking.items || [],
    };
    if (!accepted.items.length) {
      throw new Error('The booking is confirmed. See Booking History for item details. Do not pay again.');
    }
    const receipt = makeReceipt(accepted, { items: [], summary: {}, isDemo: false }, localCart);
    try {
      if (payment.cartSnapshot && localStorage.getItem(WEB_CART_KEY) === payment.cartSnapshot) {
        localStorage.removeItem(WEB_CART_KEY);
        setLocalCart([]);
        window.dispatchEvent(new CustomEvent('pondfish-cart-updated', { detail: { cart: [] } }));
      }
      localStorage.removeItem(pendingPaymentKey);
    } catch {}
    setPendingPayment(null);
    setReview(null);
    setConfirmation(receipt);
    return 'confirmed';
  }

  async function handleTestPayment(checkOnly = false) {
    if (!session?.token || session.customer?.isDemo || placing.current) return;
    if (checkOnly ? !pendingPayment : !activeReview?.quote.paymentGateway.webTestEnabled) return;
    placing.current = true;
    setPlacingOrder(true);
    setErrorMsg(null);
    setPaymentMessage(null);
    try {
      let payment = pendingPayment;
      if (checkOnly) {
        const status = await checkTestPayment(payment);
        if (status === 'pending') setPaymentMessage('Payment is still processing. Check its status again before paying.');
        if (status === 'unpaid') setPaymentMessage('No successful test payment yet. You can retry the same order from checkout.');
        return;
      }

      const order = await paymentRequest({ action: 'start', items: selection, quoteKey: activeReview.quote.webQuoteKey });
      if (payment?.orderId !== order.orderId) {
        payment = { orderId: order.orderId, cartSnapshot: order.resumeOnly ? null : JSON.stringify(localCart) };
      }
      setPendingPayment(payment);
      localStorage.setItem(pendingPaymentKey, JSON.stringify(payment));
      const before = await checkTestPayment(payment);
      if (before === 'confirmed') return;
      if (before !== 'unpaid' || order.resumeOnly) {
        setPaymentMessage(before === 'pending'
          ? 'Payment is processing. Check its status before paying again.'
          : 'An earlier test order is still open. Return to its original cart before paying; check its status if you already paid.');
        return;
      }

      await openTestPayment(order);
      const status = await checkTestPayment(payment);
      if (status === 'pending') setPaymentMessage('Payment is processing. Check its status before retrying.');
      if (status === 'unpaid') setPaymentMessage('No successful test payment was recorded. Your cart and wallet have not changed.');
    } catch (err) {
      if (err.code === 'CHECKOUT_CHANGED' || err.code === 'NO_PAYMENT_REQUIRED') setReview(null);
      setErrorMsg(err.message || 'Could not complete test payment.');
    } finally {
      placing.current = false;
      setPlacingOrder(false);
    }
  }

  const handlePlaceBooking = async () => {
    if (!session?.token) {
      setAuthModalOpen(true);
      return;
    }
    if (!activeReview?.quote.canProceedToBooking || placing.current || pendingPayment) return;
    placing.current = true;
    setPlacingOrder(true);
    setErrorMsg(null);
    try {
      const cartSnapshot = JSON.stringify(localCart);
      const { quote } = activeReview;
      const pendingAttempt = JSON.parse(localStorage.getItem(attemptKey) || 'null');
      const attemptId = pendingAttempt?.selection === selectionKey ? pendingAttempt.id : crypto.randomUUID();
      const { isDemo, webQuoteKey, items, summary, inventory, paymentGateway, canProceedToBooking } = quote;
      localStorage.setItem(attemptKey, JSON.stringify({ id: attemptId, selection: selectionKey, quote: {
        isDemo, webQuoteKey, items, summary, inventory, paymentGateway, canProceedToBooking,
      } }));

      const bookRes = await customerFetch('/api/v1/customer/bookings', {
        method: 'POST',
        body: JSON.stringify({ webCheckout: { attemptId, items: selection, quoteKey: webQuoteKey } }),
      });
      if (!bookRes.ok || !bookRes.data?.success) {
        const code = bookRes.data?.error?.code;
        if (['CHECKOUT_CHANGED', 'INSUFFICIENT_INVENTORY', 'FISH_UNAVAILABLE', 'PAYMENT_REQUIRED', 'PAYMENT_GATEWAY_NOT_CONFIGURED'].includes(code)) {
          if (JSON.parse(localStorage.getItem(attemptKey) || 'null')?.id === attemptId) localStorage.removeItem(attemptKey);
          setReview(null);
        }
        throw new Error(bookRes.data?.error?.message || 'Unable to place booking.');
      }

      const receipt = makeReceipt(bookRes.data.data, quote, localCart);
      if (localStorage.getItem(WEB_CART_KEY) === cartSnapshot) {
        localStorage.removeItem(WEB_CART_KEY);
        setLocalCart([]);
        window.dispatchEvent(new CustomEvent('pondfish-cart-updated', { detail: { cart: [] } }));
      }
      if (JSON.parse(localStorage.getItem(attemptKey) || 'null')?.id === attemptId) {
        localStorage.removeItem(attemptKey);
      }
      setReview(null);
      setConfirmation(receipt);
    } catch (err) {
      setErrorMsg(err.message || 'Order could not be placed.');
    } finally {
      placing.current = false;
      setPlacingOrder(false);
    }
  };

  const subtotal = localCart.reduce((sum, item) => sum + (Number(item.unitPrice) || 0) * Number(item.weightKg), 0);

  return (
    <div className={styles.page}>
      <div className={styles.intro}>
        <Link href="/fish">Continue shopping</Link>
        <h1>Checkout</h1>
      </div>

      {pendingPayment && session?.token && !confirmation && (
        <div className={styles.panel}>
          <button type="button" className="pf-tab-btn" disabled={placingOrder} onClick={() => handleTestPayment(true)}>Check test payment status</button>
        </div>
      )}
      {paymentMessage && <p role="status">{paymentMessage}</p>}
      {errorMsg && <p className={styles.error} role="alert">{errorMsg}</p>}
      {!ready ? <p role="status">Loading your checkout...</p> : confirmation ? (
        <CheckoutReceipt receipt={confirmation} />
      ) : localCart.length === 0 ? (
        <section className={styles.panel}><h2>Your cart is empty</h2><Link href="/fish">Browse fish</Link></section>
      ) : (
        <div className={styles.grid}>
          <section className={styles.panel} aria-label="Order">
            {session?.token && activeReview && !reviewLoading ? (
              <OrderReview quote={activeReview.quote} placing={placingOrder}
                onConfirm={handlePlaceBooking} onEdit={editCart} onTestPay={() => handleTestPayment()}
                confirmBlocked={Boolean(pendingPayment)} />
            ) : (
              <>
                <h2>Your items</h2>
                <ul className={styles.items}>
                  {localCart.map(item => <li key={item.fishId}><span>{item.name} &middot; {item.weightKg} kg</span><strong>{formatAmount(Number(item.unitPrice || 0) * Number(item.weightKg))}</strong></li>)}
                </ul>
                <p>Estimated subtotal: <strong>{formatAmount(subtotal)}</strong></p>
                <div className={styles.actions}>
                  <button type="button" className="pf-tab-btn" onClick={editCart}>Edit cart</button>
                  {!session?.token ? (
                    <button type="button" className="pf-btn-book" onClick={() => setAuthModalOpen(true)}>Sign in to continue</button>
                  ) : reviewLoading ? <p role="status">Checking prices and available credit...</p> : (
                    <button type="button" className="pf-btn-book" onClick={handleReviewOrder}>Review order</button>
                  )}
                </div>
              </>
            )}
          </section>

          <aside className={styles.panel} aria-label="Pickup information">
            <h2>Store pickup</h2>
            <p><strong>{storeLocation.name || 'PondFish'}</strong><br />Boduppal, Hyderabad</p>
            <Link href="/contact">Store address and directions</Link>
            <p>See your pickup deadline and collection details after booking.</p>
          </aside>
        </div>
      )}

      <CustomerAuthModal open={authModalOpen} onClose={() => setAuthModalOpen(false)} onSuccess={syncSession} />
    </div>
  );
}

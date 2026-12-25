'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import CustomerAuthModal from '../components/CustomerAuthModal';
import OrderReviewSummary, { formatAmount, OrderReviewItems } from '../account/OrderReview';
import { customerFetch, getCustomerSession } from '../lib/customer-session';
import { storeLocation } from '../lib/store-location';
import CheckoutReceipt, { makeReceipt } from './CheckoutReceipt';
import { openTestPayment } from './razorpay-test-client';
import SalesChoices from './SalesChoices';
import CheckoutOffers from './CheckoutOffers';
import styles from './checkout.module.css';

const DEFAULT_SELECTION = Object.freeze({ pickup: null, recommendedFishId: null });
const WEB_CART_KEY = 'pondfish_web_cart';
const PICKUP_TENDER = 'PAY_AT_PICKUP';

function matchesPending(pending, selectionKey, baseKey, sales, tender='ONLINE') {
  // Pre-sales checkouts stored just the item array. Reuse their attempt ID for
  // an unchanged standard pickup, including a retry after the response was lost.
  return pending?.selection === selectionKey || (
    pending?.selection === baseKey && !sales.pickup && !sales.recommendedFishId && tender==='ONLINE'
  );
}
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
  const [choiceState, setChoiceState] = useState(null);
  const [offerCatalog, setOfferCatalog] = useState(null);
  const lastAutoReview = useRef(null);
  const placing = useRef(false);

  const selection = localCart.map(item => ({ fishId: item.fishId, quantity: Number(item.weightKg) }));
  const baseKey = JSON.stringify(selection);
  const customer = session?.customer?.id;
  const choiceContext = JSON.stringify([customer ?? null, baseKey]);
  const choicesReady = choiceState?.context === choiceContext;
  const salesSelection = choicesReady ? choiceState.value : DEFAULT_SELECTION;
  const tender = choicesReady && choiceState.tender===PICKUP_TENDER ? PICKUP_TENDER : 'ONLINE';
  const selectionKey = JSON.stringify({ webItems: selection, salesSelection, ...(tender===PICKUP_TENDER?{tender}:{}) });
  const activeReview = review?.selectionKey === selectionKey && review?.token === session?.token ? review : null;
  const attemptKey = 'pondfish_web_checkout:' + session?.customer?.id;

  // Restore the exact reviewed selection if an earlier submit lost its response.
  useEffect(() => {
    if (!ready || !session?.token) return;
    let value = DEFAULT_SELECTION, restoredTender='ONLINE';
    try {
      const previous = JSON.parse(localStorage.getItem(attemptKey) || 'null');
      if (previous?.baseKey === baseKey && previous?.salesSelection) {
        value = previous.salesSelection;
        if(previous.tender===PICKUP_TENDER)restoredTender=PICKUP_TENDER;
      }
      else {
        const payment = JSON.parse(localStorage.getItem('pondfish_web_test_payment:' + customer) || 'null');
        if (payment?.baseKey === baseKey && payment.salesSelection) value = payment.salesSelection;
      }
    } catch {}
    setChoiceState(current => current?.context === choiceContext ? current : { context: choiceContext, value, tender:restoredTender });
  }, [ready, session?.token, attemptKey, baseKey, choiceContext, customer]);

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
    if (!token || !choicesReady || baseKey === '[]' || placing.current) return;
    setErrorMsg(null);
    setReviewLoading(true);
    try {
      const pending = JSON.parse(localStorage.getItem(attemptKey) || 'null');
      if (matchesPending(pending, selectionKey, baseKey, JSON.parse(selectionKey).salesSelection, JSON.parse(selectionKey).tender) && pending.quote?.webQuoteKey) {
        setReview({ selectionKey, token, quote: pending.quote });
        setOfferCatalog({ baseKey, token, historical: true, sales: pending.quote.sales, paymentGateway:pending.quote.paymentGateway });
        return;
      }
      const res = await customerFetch('/api/v1/customer/bookings/preview', {
        method: 'POST',
        body: selectionKey,
      });
      if (!res.ok || !res.data?.data) throw new Error(res.data?.error?.message || 'Unable to review the order.');
      setReview({ selectionKey, token, quote: res.data.data });
      setOfferCatalog({ baseKey, token, sales: res.data.data.sales, paymentGateway:res.data.data.paymentGateway });
    } catch (err) {
      // An unsuccessful re-quote must not leave a previously unlocked card active.
      setOfferCatalog(old => old?.baseKey === baseKey && old.token === token ? null : old);
      setReview(old => old?.selectionKey === selectionKey && old.token === token ? null : old);
      setErrorMsg(err.message || 'Unable to review the order.');
    } finally {
      setReviewLoading(false);
    }
  }, [session?.token, selectionKey, attemptKey, baseKey, choicesReady]);

  useEffect(() => {
    if (!session?.token || !choicesReady || baseKey === '[]') {
      lastAutoReview.current = null;
      return;
    }
    if (!ready || confirmation || placingOrder || reviewLoading) return;
    const previous = lastAutoReview.current;
    if (previous?.token === session.token && previous.selection === selectionKey) return;
    lastAutoReview.current = { token: session.token, selection: selectionKey };
    handleReviewOrder();
  }, [ready, session?.token, baseKey, choicesReady, selectionKey, confirmation, placingOrder, reviewLoading, handleReviewOrder]);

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
    if (result.status === 'expired') {
      localStorage.removeItem(pendingPaymentKey);
      setPendingPayment(null);
      setReview(null);
      lastAutoReview.current=null;
      setPaymentMessage('The unpaid stock hold expired. Review your order again to reserve available fish.');
    }
    if (result.status !== 'confirmed') return result;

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
    return {status:'confirmed'};
  }

  async function handleTestPayment(mode='start') {
    if (!session?.token || session.customer?.isDemo || placing.current) return;
    if (mode==='start' ? tender!== 'ONLINE' || !activeReview?.quote.paymentGateway.webTestEnabled : !pendingPayment) return;
    placing.current=true;
    setPlacingOrder(true);
    setErrorMsg(null);
    setPaymentMessage(null);
    try {
      let payment=pendingPayment,order=null;
      if(mode==='start'){
        order=await paymentRequest({action:'start',items:selection,salesSelection,quoteKey:activeReview.quote.webQuoteKey});
        if(payment?.orderId!==order.orderId)payment={orderId:order.orderId,cartSnapshot:order.resumeOnly?null:JSON.stringify(localCart),
          expiresAt:order.expiresAt,resumeOnly:Boolean(order.resumeOnly),...(!order.resumeOnly?{baseKey,salesSelection}:{})};
        setPendingPayment(payment);
        localStorage.setItem(pendingPaymentKey,JSON.stringify(payment));
      }
      const before=await checkTestPayment(payment);
      if(['confirmed','expired'].includes(before.status))return;
      if(before.status==='pending'){
        setPaymentMessage('Payment is still processing. Check its status again before paying.');
        return;
      }
      const canResume=payment?.baseKey===baseKey && payment?.cartSnapshot===JSON.stringify(localCart) &&
        JSON.stringify(payment.salesSelection)===JSON.stringify(salesSelection) && !payment.resumeOnly;
      if(before.status!=='unpaid'||order?.resumeOnly||((mode==='resume'||mode==='start')&&!canResume)){
        setPaymentMessage('An earlier test order is still open. Return to its original cart before paying; check its status if you already paid.');
        return;
      }
      if(mode==='check'){
        setPaymentMessage('No successful test payment yet. Resume only the original order while its stock hold is active.');
        return;
      }
      const retry=before.retryOrder||order;
      if(!retry){setPaymentMessage('This earlier order cannot be reopened safely. Check payment status or contact the store.');return;}
      if(retry.expiresAt&&Date.parse(retry.expiresAt)<=Date.now()){
        setPaymentMessage('The stock hold is ending. Check the payment status before proceeding.');return;
      }
      await openTestPayment(retry);
      const after=await checkTestPayment(payment);
      if(after.status==='pending')setPaymentMessage('Payment is processing. Check its status before retrying.');
      if(after.status==='unpaid')setPaymentMessage('No successful test payment was recorded. Your cart and wallet have not changed.');
    }catch(err){
      if(['CHECKOUT_CHANGED','NO_PAYMENT_REQUIRED','PAYMENT_HOLD_EXPIRED'].includes(err.code)){
        setReview(null);lastAutoReview.current=null;
      }
      setErrorMsg(err.message||'Could not complete test payment.');
    }finally{placing.current=false;setPlacingOrder(false);}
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
    setPaymentMessage(null);
    try {
      const cartSnapshot = JSON.stringify(localCart);
      const { quote } = activeReview;
      const pendingAttempt = JSON.parse(localStorage.getItem(attemptKey) || 'null');
      const attemptId = matchesPending(pendingAttempt, selectionKey, baseKey, salesSelection, tender) ? pendingAttempt.id : crypto.randomUUID();
      const { isDemo, webQuoteKey, items, summary, inventory, paymentGateway, canProceedToBooking, sales } = quote;
      localStorage.setItem(attemptKey, JSON.stringify({ id: attemptId, baseKey, salesSelection, tender, selection: selectionKey, quote: {
        isDemo, webQuoteKey, items, summary, inventory, paymentGateway, canProceedToBooking, sales, tender,
      } }));

      const bookRes = await customerFetch('/api/v1/customer/bookings', {
        method: 'POST',
        body: JSON.stringify({ webCheckout: { attemptId, items: selection, quoteKey: webQuoteKey, salesSelection, ...(tender===PICKUP_TENDER?{tender}:{}) } }),
      });
      if (!bookRes.ok || !bookRes.data?.success) {
        const code = bookRes.data?.error?.code;
        if (bookRes.status === 409 || ['CHECKOUT_CHANGED', 'INSUFFICIENT_INVENTORY', 'FISH_UNAVAILABLE', 'PAYMENT_REQUIRED', 'PAYMENT_GATEWAY_NOT_CONFIGURED'].includes(code)) {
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

  const currentSales = offerCatalog?.baseKey === baseKey && offerCatalog?.token === session?.token ? offerCatalog.sales : null;
  const showChoices = choicesReady && session?.token;
  const changingSale = placingOrder || reviewLoading || Boolean(pendingPayment);
  const showReviewedOrder = Boolean(session?.token && activeReview && !reviewLoading);
  function updateChoices(value) {
    if (changingSale) return;
    setErrorMsg(null);
    setChoiceState({context:choiceContext,value,tender});
  }
  function updateTender(value) {
    if(changingSale||!showChoices||!['ONLINE',PICKUP_TENDER].includes(value))return;
    setErrorMsg(null);
    setPaymentMessage(null);
    setChoiceState({context:choiceContext,value:salesSelection,tender:value});
  }
  const subtotal = localCart.reduce((sum, item) => sum + (Number(item.unitPrice) || 0) * Number(item.weightKg), 0);

  return (
    <div className={styles.page}>
      <div className={styles.intro}>
        <Link href="/fish">Continue shopping</Link>
        <h1>Checkout</h1>
      </div>

      {pendingPayment && session?.token && !confirmation && (
        <div className={styles.panel}>
          <button type="button" className="pf-tab-btn" disabled={placingOrder} onClick={() => handleTestPayment('check')}>Check test payment status</button>
          {pendingPayment.baseKey===baseKey && !pendingPayment.resumeOnly && <button type="button" className="pf-btn-book" disabled={placingOrder} onClick={()=>handleTestPayment('resume')}>Resume test payment</button>}
          {pendingPayment.expiresAt && <p>Fish are held until {new Date(pendingPayment.expiresAt).toLocaleTimeString('en-IN',{hour:'numeric',minute:'2-digit',timeZone:'Asia/Kolkata'})} IST. A late captured payment needs store review.</p>}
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
          <div className={styles.orderColumn}>
            <section className={styles.panel} aria-labelledby="pickup-information-title">
              <h2 id="pickup-information-title">Store pickup</h2>
              <div className={styles.pickupDetails}>
                <div className={styles.pickupLocation}>
                  <p><strong>{storeLocation.name || 'PondFish'}</strong><br />Boduppal, Hyderabad</p>
                  <Link href="/contact">Store address and directions</Link>
                </div>
                <div className={styles.pickupCollection}>
                  {showChoices ? <SalesChoices key={choiceContext} sales={currentSales} selection={salesSelection} disabled={changingSale}
                    onChange={updateChoices} /> : <p>See your pickup deadline and collection details after booking.</p>}
                </div>
              </div>
            </section>

            <section className={styles.panel} aria-label="Order">
              {showReviewedOrder ? (
                <OrderReviewItems items={activeReview.quote.items} placing={placingOrder} onEdit={editCart} />
              ) : (
                <>
                  <div className={styles.itemsHeading}>
                    <h2>Your items</h2>
                    <button type="button" className="pf-tab-btn" onClick={editCart}>Edit cart</button>
                  </div>
                  <ul className={styles.items}>
                    {localCart.map(item => <li key={item.fishId}><span>{item.name} &middot; {item.weightKg} kg</span><strong>{formatAmount(Number(item.unitPrice || 0) * Number(item.weightKg))}</strong></li>)}
                  </ul>
                </>
              )}
            </section>

            <CheckoutOffers sales={offerCatalog?.historical ? null : currentSales}
              selected={salesSelection.recommendedFishId} disabled={!showChoices||changingSale}
              onSelect={id=>updateChoices({...salesSelection,recommendedFishId:id})}/>
          </div>

          <aside className={styles.summaryPanel + ' ' + styles.panel} aria-labelledby="order-summary-title">
            <h2 id="order-summary-title">Order summary</h2>
            {showReviewedOrder ? (
              <OrderReviewSummary quote={activeReview.quote} placing={placingOrder}
                onConfirm={handlePlaceBooking} onTestPay={() => handleTestPayment()}
                tender={tender} onTender={updateTender} confirmBlocked={Boolean(pendingPayment)} />
            ) : (
              <>
                <p>Estimated subtotal: <strong>{formatAmount(subtotal)}</strong></p>
                <div className={styles.summaryActions}>
                  {!session?.token ? (
                    <button type="button" className="pf-btn-book" onClick={() => setAuthModalOpen(true)}>Sign in to continue</button>
                  ) : reviewLoading ? <p role="status">Checking prices and available credit...</p> : (
                    <button type="button" className="pf-btn-book" onClick={handleReviewOrder}>Review order</button>
                  )}
                  {showChoices && !changingSale && !pendingPayment && offerCatalog?.baseKey===baseKey && offerCatalog?.token===session?.token &&
                    (tender===PICKUP_TENDER || offerCatalog.paymentGateway?.payAtPickupAvailable) &&
                    <button type="button" className="pf-tab-btn" onClick={()=>updateTender(tender===PICKUP_TENDER?'ONLINE':PICKUP_TENDER)}>
                      {tender===PICKUP_TENDER?'Switch to online payment':'Pay at pickup instead'}
                    </button>}
                </div>
              </>
            )}
          </aside>
        </div>
      )}

      <CustomerAuthModal open={authModalOpen} onClose={() => setAuthModalOpen(false)} onSuccess={syncSession} />
    </div>
  );
}

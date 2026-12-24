const dayFormat = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
const clockFormat = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
const inr = new Intl.NumberFormat('en-IN', { style:'currency', currency:'INR' });

export function formatPickupDay(day) {
  const date = new Date(day + 'T12:00:00+05:30');
  return Number.isNaN(date.getTime()) ? day : dayFormat.format(date);
}
export function formatPickupTime(time) {
  const date = new Date('2000-01-01T' + time + ':00+05:30');
  return Number.isNaN(date.getTime()) ? time : clockFormat.format(date);
}
export function pickupLabel(snapshot, instant) {
  if (snapshot?.pickup?.day && snapshot?.pickup?.time) return formatPickupDay(snapshot.pickup.day) + ', ' + formatPickupTime(snapshot.pickup.time) + ' IST';
  if (!instant) return null;
  const date = new Date(instant);
  return Number.isNaN(date.getTime()) ? null : dayFormat.format(date) + ', ' + clockFormat.format(date) + ' IST';
}
export default function PickupSummary({ booking, compact = false }) {
  const sales = booking?.sales_snapshot;
  const label = pickupLabel(sales, booking?.pickup_at);
  if (!sales && !label) return null;
  const cash=sales?.tender==='PAY_AT_PICKUP'&&!booking?.is_demo;
  if (compact && !label && !cash) return null;
  const due=sales?.balanceDue,known=typeof due==='number'&&Number.isFinite(due)&&due>=0;
  const active=['CONFIRMED','PENDING_COLLECTION'].includes(booking?.status)&&
    (!booking.expires_at||Date.parse(booking.expires_at)>Date.now());
  const cashLabel=!cash?null:!known?'Cash balance unavailable':
    booking.status==='COMPLETED'?(due===0?'No cash due':'Cash collected: '+inr.format(due)):
    active?'Cash due at pickup: '+inr.format(due):'Cash pickup · closed';
  const pricing = sales?.pricing;
  return <div style={{ display: 'grid', gap: 4, marginBlock: 6, fontSize: 13 }}>
    {(!compact||label)&&<strong>{label ? 'Scheduled pickup: ' + label : 'Standard pickup'}</strong>}
    {cashLabel&&<span style={{fontWeight:650,color:active?'#B91C1C':'inherit'}}>{cashLabel}</span>}
    {!compact && pricing && <>
      <span>Cutting: {inr.format(pricing.cuttingFee)} · Labour: {inr.format(pricing.labourFee)}</span>
      {pricing.totalDiscount > 0 && <span>Sales discount: {inr.format(pricing.totalDiscount)}</span>}
    </>}
  </div>;
}

'use client';

import {useState} from 'react';
import FishThumbnail from './FishThumbnail';
import styles from './checkout.module.css';

const inr = new Intl.NumberFormat('en-IN', {style:'currency',currency:'INR',minimumFractionDigits:0,maximumFractionDigits:2});
const valid = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;

function offerPrice(offer) {
  if (![offer.unitPrice,offer.quantityKg,offer.percent].every(valid) || !offer.quantityKg || !offer.percent || offer.percent>100) return null;
  const gross = Math.round((offer.unitPrice * offer.quantityKg + Number.EPSILON)*100);
  const savings = Math.floor((gross*Math.round(offer.percent*100)+5000)/10000);
  return {original:gross/100, discounted:(gross-savings)/100};
}

function SpendProgress({progress:p}) {
  if (!p || ![p.minimum,p.eligibleSpend,p.remaining,p.discountPct,p.spendDiscount,p.addOnDiscount].every(valid)
      || !p.minimum || p.discountPct > 100 || typeof p.qualified !== 'boolean') return null;
  const benefits = [p.discountPct > 0 && p.discountPct+'% off', p.freeCutting && 'free cutting', p.freeLabour && 'free labour'].filter(Boolean);
  if (!benefits.length) return null;
  const list = items => new Intl.ListFormat('en-IN', {type:'conjunction'}).format(items);
  const earned = [p.spendDiscount > 0 && inr.format(p.spendDiscount)+' spend discount', p.cuttingWaived && 'free cutting', p.labourWaived && 'free labour'].filter(Boolean);
  return <section className={styles.spend} aria-label="Spend benefit" aria-live="polite">
    <div><strong>{p.qualified ? 'Spend target reached' : 'Spend benefit'}</strong>
      <span>{inr.format(p.eligibleSpend)} of {inr.format(p.minimum)} in eligible fish</span></div>
    <progress aria-label="Eligible spend toward your target" value={Math.min(p.eligibleSpend,p.minimum)} max={p.minimum} />
    {p.qualified ? <>
      {earned.length>0 && <p>Applied to this order: {list(earned)}.</p>}
      {p.discountPct>0 && p.addOnDiscount>0 && <p>Your {inr.format(p.addOnDiscount)} add-on discount saves as much or more, so it applies instead of the spend discount.</p>}
      {p.discountPct>0 && !p.spendDiscount && !p.addOnDiscount && <p>The spend discount rounds to {inr.format(0)} on this order.</p>}
    </> : <>
      <p>Add {inr.format(p.remaining)} more in eligible fish to {p.discountPct>0 && p.addOnDiscount>0 ? 'qualify for' : 'unlock'} {list(benefits)}.</p>
      {p.discountPct>0 && p.addOnDiscount>0 && <p>Only the larger of your add-on and spend discounts applies.</p>}
    </>}
  </section>;
}

export default function CheckoutOffers({sales,pricing,selected,onSelect,disabled,signedIn,loading,reviewed}) {
  const [offset,setOffset]=useState(0);
  const offers = Array.isArray(sales?.recommendations) ? sales.recommendations.filter(o=>o?.fishId && o?.name && offerPrice(o)) : [];
  const pages=Math.ceil(offers.length/4);
  const current=Math.min(offset,Math.max(pages-1,0));
  const visible=offers.slice(current*4,current*4+4);
  const chosen=offers.find(o=>o.fishId===selected);
  return <section className={styles.panel+' '+styles.offerPanel} aria-labelledby="extra-fish-title">
    <div className={styles.offerHeading}><div><span className={styles.eyebrow}>Checkout extras</span><h2 id="extra-fish-title">Add another fish</h2></div>
      {offers.length>0&&<span className={styles.offerCount}>Choose one</span>}</div>
    {offers.length?<><p className={styles.offerIntro}>An optional extra for this order. Your original cart stays unchanged.</p>
      <ul className={styles.offerGrid}>{visible.map(item=>{
        const price=offerPrice(item),added=item.fishId===selected;
        return <li key={item.fishId} className={styles.offerCard} data-selected={added||undefined}>
          <div className={styles.offerArt}><FishThumbnail imageUrl={item.imageUrl}/>
            <span className={styles.offerBadge}>{item.percent}% off</span></div>
          <strong className={styles.offerName}>{item.name}</strong><small>{item.quantityKg} kg</small>
          <div className={styles.offerPrices}><strong aria-label={'Offer price '+inr.format(price.discounted)}>{inr.format(price.discounted)}</strong>
            <del aria-label={'Original price '+inr.format(price.original)}>{inr.format(price.original)}</del></div>
          <button type="button" disabled={disabled} aria-label={(added?'Remove ':selected?'Switch to ':'Add ')+item.name}
            onClick={()=>onSelect(added?null:item.fishId)}>{added?'− Remove':selected?'Switch fish':'+ Add'}</button>
        </li>;
      })}</ul>
      {pages>1&&<div className={styles.offerPages}><button type="button" disabled={!current} onClick={()=>setOffset(current-1)}>Previous</button>
        <span>Page {current+1} of {pages}</span><button type="button" disabled={current>=pages-1} onClick={()=>setOffset(current+1)}>Next</button></div>}
      <p className={styles.offerFine}>Prices shown are for the add-on offer. If a spend discount saves more, your total uses that instead.</p></>:
      <p className={styles.noOffers}>{!signedIn?'Sign in to check for add-on offers.':loading?'Checking eligible fish…':!reviewed&&!sales?'Review your order to check for offers.':'No eligible add-on fish for this cart.'}</p>}
    {selected&&<div className={styles.picked}><span>{chosen?chosen.name+' selected':'Previously selected add-on'}</span>
      {(!chosen||!visible.some(o=>o.fishId===selected))&&<button type="button" disabled={disabled} onClick={()=>onSelect(null)}>Remove add-on</button>}</div>}
    <SpendProgress progress={pricing?.spendProgress}/>
  </section>;
}

'use client';

import {useState} from 'react';
import styles from './checkout.module.css';
import {formatPickupDay,formatPickupTime} from '@/components/ui/PickupSummary';

function daysInRange(first,last) {
  if(!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(first||'') || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(last||'')) return [];
  const start=Date.parse(first+'T00:00:00Z'),end=Date.parse(last+'T00:00:00Z');
  if(!Number.isFinite(start)||!Number.isFinite(end)||start>end||end-start>6*86400000)return [];
  return Array.from({length:1+Math.round((end-start)/86400000)},(_,i)=>new Date(start+i*86400000).toISOString().slice(0,10));
}

export default function SalesChoices({sales,selection,onChange,disabled}) {
  const [draftDay,setDraftDay]=useState(null);
  const [draftTime,setDraftTime]=useState(null);
  const pickup=selection.pickup;
  const day=draftDay??pickup?.day??'';
  const policy=sales?.scheduling;
  const configured=policy?.mode==='configured';
  // Backward compatibility with a pre-revision quote: never offer a new time
  // not actually returned by the authoritative legacy server.
  const slots=(sales?.slots||[]).filter(s=>s.remainingCapacity>0);
  const days=policy?daysInRange(policy.firstDay,policy.lastDay):[...new Set(slots.map(s=>s.day))].sort();
  const times=slots.filter(s=>s.day===day);
  const currentTime=pickup?.day===day?pickup.time:'';
  const time=draftTime??currentTime;
  const available=configured?policy.available===true:slots.length>0;
  const validTime=configured && available && days.includes(day) &&
    /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(time) && time>=policy.openingTime && time<policy.closingTime;
  const changed=day!==pickup?.day || time!==pickup?.time;
  function standard() {
    setDraftDay('');setDraftTime(null);
    if(pickup)onChange({...selection,pickup:null});
  }
  return <div className={styles.choices}>
    <fieldset disabled={disabled}><legend>When will you collect?</legend>
      <div className={styles.pickupState}><span>{pickup?'Selected pickup':'Standard pickup'}</span>
        {pickup&&<strong>{formatPickupDay(pickup.day)}, {formatPickupTime(pickup.time)} IST</strong>}</div>
      {available||pickup||(!configured&&days.length>0)?<>
        <label htmlFor="pickup-day">Pickup day <small>(India time)</small></label>
        <select id="pickup-day" value={day} disabled={!available} onChange={e=>{
          if(!e.target.value){standard();return;}
          setDraftDay(e.target.value);setDraftTime(null);
        }}>
          <option value="">Standard pickup</option>
          {day&&!days.includes(day)&&<option value={day}>{formatPickupDay(day)} &middot; previous selection</option>}
          {days.map(d=><option key={d} value={d}>{formatPickupDay(d)}</option>)}
        </select>
        {day&&configured&&<>
          <label htmlFor="pickup-time">Pickup time (IST)</label>
          <input id="pickup-time" type="time" step="60" min={policy.openingTime||undefined}
            max={policy.closingTime||undefined} value={time} disabled={!available}
            onChange={e=>setDraftTime(e.target.value)}/>
          {policy.openingTime&&policy.closingTime&&<p>Collect from {formatPickupTime(policy.openingTime)} until before {formatPickupTime(policy.closingTime)}.</p>}
          <button type="button" className={styles.standardLink} disabled={!validTime||!changed}
            onClick={()=>onChange({...selection,pickup:{day,time}})}>Choose pickup time</button>
          {available&&changed&&<p>Your order keeps its previous pickup selection until you choose a valid time.</p>}
        </>}
        {day&&!configured&&<>
          <label htmlFor="pickup-slot">Pickup time</label>
          <select id="pickup-slot" value={currentTime} disabled={!times.length} onChange={e=>{
            const selected=e.target.value;
            if(!selected){standard();return;}
            if(times.some(s=>s.time===selected))onChange({...selection,pickup:{day,time:selected}});
          }}><option value="">{times.length?'Choose a confirmed time':'No confirmed times'}</option>
            {currentTime&&!times.some(s=>s.time===currentTime)&&<option value={currentTime}>{formatPickupTime(currentTime)} &middot; previous selection</option>}
            {times.map(s=><option key={s.time} value={s.time}>{formatPickupTime(s.time)} IST</option>)}</select>
          {!times.length&&<p>No confirmed pickup times for these items on this day.</p>}
        </>}
      </>:null}
      {!available&&<p>{policy?.reason||'No scheduled pickup times are available for these items.'} Standard pickup is subject to availability.</p>}
      {(day||pickup)&&<button className={styles.standardLink} type="button" onClick={standard}>Use standard pickup</button>}
      {available&&<p>Scheduled pickup is confirmed only when an order is placed and current fish stock can be reserved. No future deliveries are assumed.</p>}
    </fieldset>
  </div>;
}

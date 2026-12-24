export default function ReviewHome(){
 const extended=process.env.POND_REVIEW_PORT==='3350';
 return <main style={{maxWidth:690,margin:'2.5rem auto',padding:20,color:'#163850'}}><h1>PondFish local review</h1>
  <p>Sample-only screens. No real account, OTP, stock, payment or notifications.</p>
  <p><a href="/admin/sales-controls">Open Sales Controls</a></p>
  <p><a href="/start-sample">Open checkout with sample basket</a> (1 kg Rohu, ₹180).</p>
  {extended?<section><h2>Try the four added features</h2><ol style={{lineHeight:1.7}}>
    <li><a href="/start-sample?open=bookings">Order again</a>: open the old sample order, add the available fish and edit its weight in the cart. The old price isn’t reused.</li>
    <li><a href="/start-sample?open=profile">Fresh-stock alerts</a>: turn the preference on, reload, then turn it off. No alerts are sent.</li>
    <li><a href="/start-sample">Spend benefit</a>: choose Catla along with Rohu. At ₹400 the sample ₹350 threshold awards ₹60, rather than stacking it with the ₹22 add-on offer.</li>
    <li><a href="/start-sample">Pickup capacity</a>: tomorrow’s 09:00 sample slot has one place. Once a sample order takes it, it disappears for the <a href="/start-sample?as=second">second sample customer</a>. Standard pickup remains. Change capacity in Sales Controls to try again.</li>
  </ol></section>:<p>Set a 15% add-on discount in Sales Controls, enter a reason and save. The sample Catla then earns ₹33 off ₹220.</p>}
 </main>;
}

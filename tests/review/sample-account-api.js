// Synthetic transport for the actual account components. No DB adapters or notification services.
const OWNER = 'sample';
const DEMO_BOOKING = 'd1000000-0000-4000-8000-000000000001';
const OLD_FISH = 'd2000000-0000-4000-8000-000000000002';
const get = (data, status = 200) => Response.json(data, {status,headers:{'Cache-Control':'private, no-store',Vary:'Authorization'}});
const ok = data => get({success:true,data});
const fail = (status,message) => get({success:false,error:{message}},status);
function seed(store) {
  if (!store.accountSample) {
    const fish = store.fish[0];
    const older = new Date(Date.now() - 4 * 86400000).toISOString();
    const items = [
      {id:'sample-item-rohu',fish_id:fish.id,fish_name:fish.name,quantity_kg:1,unit_price:150,subtotal:150},
      {id:'sample-item-pomfret',fish_id:OLD_FISH,fish_name:'Pomfret (sample)',quantity_kg:1,unit_price:280,subtotal:280}
    ];
    store.accountSample = {optIns:new Set(),previous:{id:DEMO_BOOKING,customer_id:OWNER,booking_code:'SAMPLE-PAST-01',
      created_at:older,updated_at:older,status:'COMPLETED',total_amount:430,sub_credit_used:0,razorpay_paid:0,
      is_demo:true,first_fish_name:items[0].fish_name,item_count:2,items}};
  }
  return store.accountSample;
}

export async function accountReply(req, path, store) {
  const ownRoutes = ['customer/profile','customer/subscription','customer/subscription/ledger','customer/transactions','customer/preferences/fresh-stock'];
  const orderPath = /^customer\/bookings\/([^/]+)(\/reorder)?$/.exec(path);
  if (path === 'customer/bookings/preview' ||
    !(ownRoutes.includes(path) || (path === 'customer/bookings' && req.method === 'GET') || orderPath)) return null;
  if(process.env.POND_SYNTHETIC_REVIEW !== '1' || req.headers.get('host') !== '127.0.0.1:3350' ||
    (req.headers.get('origin') && req.headers.get('origin') !== 'http://127.0.0.1:3350')) return fail(403,'Local sample only.');
  const auth = req.headers.get('authorization');
  const owner = auth === 'Bearer preview-fixture-not-an-authentication-token' ? OWNER :
    auth === 'Bearer preview-second-not-an-authentication-token' ? 'sample-two' : null;
  if (!owner)
    return fail(401,'Start the synthetic customer session on the review home page.');
  const sample = seed(store);
  if (path === 'customer/preferences/fresh-stock') {
    if(req.method === 'PUT') {
      const body = await req.json().catch(() => null);
      if (!body || Object.keys(body).length !== 1 || typeof body.enabled !== 'boolean') return fail(400,'Invalid sample preference.');
      if (body.enabled) sample.optIns.add(owner); else sample.optIns.delete(owner);
    } else if(req.method !== 'GET') return fail(405,'Not available in the sample.');
    return ok({enabled:sample.optIns.has(owner)});
  }
  if(req.method !== 'GET') return fail(405,'Not available in the sample.');
  if (path === 'customer/profile') return ok({name:owner === OWNER ? 'Sample customer' : 'Second sample customer',area:'Sample counter',age:22});
  if (path === 'customer/subscription') return ok({walletBalance:0});
  if (path === 'customer/transactions' || path === 'customer/subscription/ledger') return ok([]);
  const history = [...(store.history || []),sample.previous].filter(b=>b.customer_id===owner);
  if (path === 'customer/bookings') return ok(history.map(({items,...b})=>({...b,
    first_fish_name:b.first_fish_name || items?.[0]?.fish_name,item_count:items?.length || 0})));
  const record = history.find(b=>String(b.id)===orderPath[1]);
  if (!record) return fail(404,'Sample booking not found.');
  if (!orderPath[2]) return ok(record);
  return ok((record.items || []).map(line=>{
    const fish = store.fish.find(x=>x.id===line.fish_id);
    const availableKg = Number(fish?.availableKg ?? 0);
    const price = fish?.unitPrice;
    return {fishId:line.fish_id,name:fish?.name || line.fish_name,requestedKg:Number(line.quantity_kg),
      availableKg,bookable:Boolean(fish && availableKg>0 && price!=null),unitPrice:price ?? null,basePrice:price ?? null};
  }));
}

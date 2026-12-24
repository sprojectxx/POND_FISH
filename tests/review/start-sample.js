export const dynamic='force-dynamic';
export function GET(req){
 const port=process.env.POND_REVIEW_PORT;
 if(process.env.POND_SYNTHETIC_REVIEW!=='1'||!['3349','3350'].includes(port)||req.headers.get('host')!=='127.0.0.1:'+port)return new Response(null,{status:403});
 const query=new URL(req.url).searchParams,second=port==='3350'&&query.get('as')==='second';
 const section=port==='3350'&&['bookings','profile'].includes(query.get('open'))?query.get('open'):null;
 // Navigation can only target the two local account tabs or checkout. No token is valid in PondFish.
 const to=section?'/account?tab='+section:'/checkout';
 const session={id:second?'sample-two':'sample',name:second?'Second sample customer':'Sample customer',isDemo:false};
 const basket=[{fishId:'10000000-0000-4000-8000-000000000001',name:'Rohu (sample)',unitPrice:180,weightKg:1}];
 return new Response(`<!doctype html><meta charset="utf-8"><title>Opening local sample</title>
<p>Opening the sample…</p><script>
localStorage.setItem('pondfish_customer_token',${JSON.stringify(second?'preview-second-not-an-authentication-token':'preview-fixture-not-an-authentication-token')});
localStorage.setItem('pondfish_customer_user',${JSON.stringify(JSON.stringify(session))});
${section?'':'localStorage.setItem("pondfish_web_cart",'+JSON.stringify(JSON.stringify(basket))+');'}
location.replace(${JSON.stringify(to)});</script>`,{headers:{'Content-Type':'text/html; charset=UTF-8','Cache-Control':'no-store'}});
}

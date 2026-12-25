import { NextResponse } from 'next/server';
const { authenticateAdminAsync } = require('../../../../../lib/auth/admin-auth');
const { isSameAdminWriteOrigin } = require('../../../../../lib/auth/request-origin');
const { getPool,withTransaction } = require('../../../../../lib/db/pool');
const { resolveAuthoritativeBookingStore } = require('../../../../../lib/engines/store-context');
const { readAdminSalesControls,saveControls } = require('../../../../../lib/engines/sales-controls');
const { createRequestTimings } = require('../../../../../lib/request-timings');
export const dynamic = 'force-dynamic';
const reply = (data,status=200,timings) => NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store',...(timings?{'Server-Timing':timings.header()}:{})}});
const errorResponse = err => {
  const status=err.status || (['UNAUTHORIZED','SESSION_EXPIRED'].includes(err.code)?401:500);
  return reply({success:false,error:{code:err.code || 'SALES_SETTINGS_UNAVAILABLE',
    message:status<500?err.message:'Website sales controls are unavailable. No changes were saved.'}},status);
};
export async function GET(request) {
  const timings=createRequestTimings();
  try {
    await timings.measure('auth',()=>authenticateAdminAsync(request));
    const data=await readAdminSalesControls(getPool(),{measure:timings.measure});
    return reply({success:true,data},200,timings);
  } catch(err) {return errorResponse(err);}
}
export async function PUT(request) {
  try {
    const admin=await authenticateAdminAsync(request);
    if(!isSameAdminWriteOrigin(request)) return reply({success:false,error:{code:'FORBIDDEN',message:'Wrong request origin.'}},403);
    if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||'')) return reply({success:false,error:{code:'SALES_INVALID_INPUT',message:'Send JSON.'}},415);
    const body=await request.json().catch(()=>null);
    if(!body?.controls || Object.keys(body).some(key=>!['controls','reason','scheduling'].includes(key))) return reply({success:false,error:{code:'SALES_INVALID_INPUT',message:'Supply the controls and a change reason.'}},400);
    const data=await withTransaction(async db=>{
      const storeId=await resolveAuthoritativeBookingStore(db);
      return saveControls(db,storeId,body.controls,{adminId:admin.id,reason:body.reason,scheduling:body.scheduling,
        preserveLegacySlots:true,returnPolicy:true});
    });
    return reply({success:true,data});
  } catch(err) {return errorResponse(err);}
}

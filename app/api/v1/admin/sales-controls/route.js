import { NextResponse } from 'next/server';
const { authenticateAdminAsync } = require('../../../../../lib/auth/admin-auth');
const { isSameAdminWriteOrigin } = require('../../../../../lib/auth/request-origin');
const { getPool,withTransaction } = require('../../../../../lib/db/pool');
const { resolveAuthoritativeBookingStore } = require('../../../../../lib/engines/booking');
const { readSalesPolicy,adminScheduling,saveControls,indiaDay } = require('../../../../../lib/engines/sales-controls');
export const dynamic = 'force-dynamic';
const reply = (data,status=200) => NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
const errorResponse = err => {
  const status=err.status || (['UNAUTHORIZED','SESSION_EXPIRED'].includes(err.code)?401:500);
  return reply({success:false,error:{code:err.code || 'SALES_SETTINGS_UNAVAILABLE',
    message:status<500?err.message:'Website sales controls are unavailable. No changes were saved.'}},status);
};
export async function GET(request) {
  try {
    await authenticateAdminAsync(request);
    const db=getPool(), storeId=await resolveAuthoritativeBookingStore(db);
    const [policy,fish]=await Promise.all([readSalesPolicy(db,storeId),db.query('SELECT id,name FROM fish ORDER BY name')]);
    return reply({success:true,data:{storeId,controls:policy.controls,scheduling:await adminScheduling(db,storeId,policy),
      fish:fish.rows,firstDay:indiaDay(Date.now(),1),lastDay:indiaDay(Date.now(),7)}});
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

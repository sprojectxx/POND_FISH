/**
 * Admin Profile & Identity API Endpoint
 * GET /api/v1/admin/auth/me
 * Traceability: ADMIN-22 — Profile Specification
 */

import { NextResponse } from 'next/server';
const { authenticateAdminAsync } = require('../../../../../../lib/auth/admin-auth');
const rbacEngine = require('../../../../../../lib/engines/rbac');
const { isDatabaseConnectionError } = require('../../../../../../lib/db/pool');
const { createRequestTimings } = require('../../../../../../lib/request-timings');

export const dynamic = 'force-dynamic';

export async function GET(request) {
  const timings=createRequestTimings();
  try {
    const admin = await timings.measure('auth',()=>authenticateAdminAsync(request));
    const params = request.url ? new URL(request.url).searchParams : null;
    const summary = params?.get('summary') === '1';
    const profile = await rbacEngine.getAdminProfile(admin.id, {
      verifiedIdentity: admin,
      includeSecurityFootprint: !summary,
    });

    let initialPage;
    const page=summary?params.get('bootstrap'):null;
    // Fixed read-only allowlist. An ordinary summary or full-profile read
    // never loads page data; unknown values cannot select arbitrary APIs.
    if(page==='overview'||page==='sales-controls'||page==='fish') {
      try {
        const data=await timings.measure('page',()=>{
          if(page==='overview') {
            return require('../../../../../../lib/engines/admin-dashboard').getDashboardMetrics({period:'today'});
          }
          if(page==='fish') {
            // The current page always fetches the unfiltered catalogue and
            // category options. Search/filter state remains client-side.
            const crud=require('../../../../../../lib/engines/admin-crud');
            return Promise.all([crud.listFish({}),crud.listCategories()])
              .then(([fish,categories])=>({fish,categories}));
          }
          const {getPool}=require('../../../../../../lib/db/pool');
          return require('../../../../../../lib/engines/sales-controls').readAdminSalesControls(getPool(),{measure:timings.measure});
        });
        initialPage={page,ok:true,data};
      } catch(err) {
        // A failed PAGE read isn't failed authorization. Retain the verified
        // shell and the page's actionable retry state. Do not leak internals.
        console.error('[Admin initial read] '+page+':',err.code||'PAGE_READ_FAILED');
        initialPage={page,ok:false,error:page==='overview'?'Unable to load dashboard metrics.':
          page==='fish'?'Unable to load the fish catalogue. Please refresh.':'Website sales controls are unavailable. No changes were saved.'};
      }
    }
    return NextResponse.json({
      success: true,
      admin: profile,
      ...(initialPage?{initialPage}:{}),
      timestamp: new Date().toISOString(),
    }, { headers: { 'Cache-Control': 'private, no-store', 'Server-Timing':timings.header() } });
  } catch (error) {
    if (
      error.code === 'SESSION_REGISTRY_UNAVAILABLE' ||
      error.status === 503 ||
      error.isConnectionError ||
      isDatabaseConnectionError(error)
    ) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'SESSION_REGISTRY_UNAVAILABLE',
            message: 'Session verification temporarily unavailable. Please retry.',
          },
        },
        { status: 503 }
      );
    }

    if (error.code === 'UNAUTHORIZED' || error.code === 'SESSION_EXPIRED') {
      const response = NextResponse.json(
        {
          success: false,
          error: {
            code: error.code,
            message: error.message || 'Admin authentication required.',
          },
        },
        { status: 401 }
      );
      // Explicitly purge revoked or expired HttpOnly cookie so browser cannot loop
      response.cookies.set('admin_session', '', {
        path: '/',
        maxAge: 0,
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
      });
      return response;
    }

    if (error.code === 'FORBIDDEN') {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'FORBIDDEN',
            message: error.message || 'Administrative privileges required.',
          },
        },
        { status: 403 }
      );
    }

    if (error.code === 'NOT_FOUND') {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'NOT_FOUND',
            message: 'Admin profile not found.',
          },
        },
        { status: 404 }
      );
    }

    console.error('[API ERROR] GET /api/v1/admin/auth/me:', error.message);
    return NextResponse.json(
      {
        success: false,
        error: {
          code: 'INTERNAL_ERROR',
          message: 'An unexpected internal error occurred.',
        },
      },
      { status: 500 }
    );
  }
}

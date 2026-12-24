'use strict';

// Vercel/ordinary Next server: retain the existing exact canonical URL-origin
// comparison. No fallback to client Host or forwarding headers on that path.
// The unified custom server alone sets its private runtime listen-port marker.
function isSameAdminWriteOrigin(request, env=process.env) {
  const origin=request.headers.get('origin');
  let url;
  try { url=new URL(request.url); } catch { return false; }
  const marker=env.PONDFISH_INTERNAL_UNIFIED_SERVER_PORT;
  if(marker===undefined || env.VERCEL==='1') return !origin || origin===url.origin;

  // This direct HTTP server knows the actual bound port, not a proposed
  // upstream authority. Only the two supported loopback authorities qualify.
  if(typeof marker!=='string'||!/^[1-9][0-9]{0,4}$/.test(marker)||Number(marker)>65535) return false;
  const allowed=new Set(['localhost:'+marker,'127.0.0.1:'+marker]);
  if(marker==='80') {allowed.add('localhost');allowed.add('127.0.0.1');}
  const host=request.headers.get('host')?.toLowerCase();
  if(!host || !allowed.has(host)) return false;
  const canonical=new URL('http://'+host).origin;
  const allowedOrigins=new Set([...allowed].map(a=>new URL('http://'+a).origin));
  if(!allowedOrigins.has(url.origin)) return false;

  // Next fills these from the actual direct request when absent. Any
  // conflicting or multi-valued forwarded authority is rejected, never used
  // to calculate the expected origin. Standard Forwarded is unsupported on
  // this non-proxied local server.
  const fh=request.headers.get('x-forwarded-host');
  const fp=request.headers.get('x-forwarded-port');
  const scheme=request.headers.get('x-forwarded-proto');
  if(request.headers.has('forwarded') || (fh!==null&&fh.toLowerCase()!==host) ||
      (fp!==null&&fp!==marker) || (scheme!==null&&scheme!=='http')) return false;
  // Preserve authenticated non-browser JSON calls with no Origin. A browser
  // origin, when present, must be the exact origin of its chosen alias.
  return origin===null || origin===canonical;
}
module.exports={isSameAdminWriteOrigin};

/**
 * PondFish Unified Application & Realtime Server
 * Integrates Next.js App Router with the approved 'ws' WebSocket Server.
 * Traceability: PondFish Architecture Baseline & API Spec (Sec. 45)
 */

const http = require('http');
const next = require('next');
const { initWebSocketServer } = require('./lib/realtime/ws-server');

const dev = process.env.NODE_ENV !== 'production';
const port = Number(process.env.PORT || '3000');
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid HTTP server port');
// Next's custom-server adapter needs these to build an absolute Request URL.
// An internal process marker, set here from the actual listen port, lets the
// origin guard recognize the two supported local aliases without trusting a
// client's arbitrary Host or proxy headers. The listener binding is unchanged.
process.env.PONDFISH_INTERNAL_UNIFIED_SERVER_PORT = String(port);
const app = next({ dev, hostname: 'localhost', port });
const handle = app.getRequestHandler();

app.prepare().then(() => {
  const server = http.createServer((req, res) => {
    handle(req, res);
  });

  // Attach WebSocket server
  initWebSocketServer(server);

  // In development, Next.js HMR uses WebSockets on /_next/webpack-hmr
  const upgradeHandler = app.getUpgradeHandler();
  server.on('upgrade', (req, socket, head) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      if (url.pathname !== '/api/v1/realtime' && upgradeHandler) {
        upgradeHandler(req, socket, head);
      }
    } catch {
      // Ignored
    }
  });

  // Background expiry for the always-on unified server. The authenticated
  // booking expiry cron remains the serverless fallback; the payment endpoint
  // also sweeps before starting a new hold. Never contact the gateway here.
  let sweepingPaymentHolds=false;
  const holdTimer=setInterval(async()=>{
    if(sweepingPaymentHolds)return;
    sweepingPaymentHolds=true;
    try{
      const {getPool}=require('./lib/db/pool');
      await require('./lib/engines/checkout-stock-holds').sweepStockHolds(getPool());
    }catch(e){console.warn('[PAYMENT HOLD SWEEP]',e.code||'SWEEP_FAILED');}
    finally{sweepingPaymentHolds=false;}
  },60_000);
  holdTimer.unref();
  server.once('close',()=>clearInterval(holdTimer));
  server.listen(port, (err) => {
    if (err) throw err;
    console.log(`> PondFish Unified Server ready on http://localhost:${port}`);
    console.log(`> Realtime WebSocket active at ws://localhost:${port}/api/v1/realtime`);
  });
});

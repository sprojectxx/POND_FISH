'use strict';

// Fixed-name, request-local durations for DevTools. No SQL, identifiers,
// credentials or customer information are included in Server-Timing.
function createRequestTimings() {
  const values=[];
  async function measure(name,operation) {
    const start=performance.now();
    try { return await operation(); }
    finally { values.push(name+';dur='+Math.max(0,performance.now()-start).toFixed(1)); }
  }
  return { measure, header:()=>values.join(', ') };
}
module.exports={createRequestTimings};

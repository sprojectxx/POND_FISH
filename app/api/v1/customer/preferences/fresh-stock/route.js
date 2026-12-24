const { customerResponse } = require('../../../../../../lib/customer-shopping-http');
const { getPreference, setPreference, issue } = require('../../../../../../lib/engines/customer-shopping');
export const dynamic = 'force-dynamic';

export async function GET(request) {
  return customerResponse(request, session => session.demo ? { enabled: false, demo: true } : getPreference(session.customerId));
}
export async function PUT(request) {
  return customerResponse(request, async session => {
    if (session.demo) throw issue(403, 'DEMO_PREFERENCE', 'Preferences cannot be changed on a shared demo account.');
    return setPreference(session.customerId, await request.json().catch(() => null));
  });
}

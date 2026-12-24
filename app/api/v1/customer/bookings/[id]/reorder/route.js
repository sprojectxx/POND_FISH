const { customerResponse } = require('../../../../../../../lib/customer-shopping-http');
const { reorderOptions } = require('../../../../../../../lib/engines/customer-shopping');
export const dynamic = 'force-dynamic';
export async function GET(request, { params }) {
  return customerResponse(request, async session => reorderOptions(session.customerId, (await params).id));
}

const { verifySessionToken } = require('./engines/customer');
const { issue } = require('./engines/customer-shopping');

async function customerResponse(request, handler, verify = verifySessionToken) {
  const headers = { 'Cache-Control': 'private, no-store', Vary: 'Authorization' };
  try {
    const bearer = /^Bearer (\S+)$/i.exec(request.headers.get('authorization') || '');
    let session;
    try { if (bearer) session = verify(bearer[1]); } catch { /* respond uniformly */ }
    if (!session || session.role !== 'CUSTOMER' || !session.customerId)
      throw issue(401, 'UNAUTHORIZED', 'Sign in with a customer account.');
    return Response.json({ success: true, data: await handler(session) }, { headers });
  } catch (err) {
    const known = [400,401,403,404].includes(err.status) && typeof err.code === 'string';
    return Response.json({ success: false, error: { code: known ? err.code : 'REQUEST_FAILED',
      message: known ? err.message : 'Could not complete the request. Please try again.' } },
    { status: known ? err.status : 500, headers });
  }
}
module.exports = { customerResponse };

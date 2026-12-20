function staffError(error) {
  const auth = ['UNAUTHORIZED', 'SESSION_EXPIRED', 'SESSION_REVOKED', 'WORKER_NOT_FOUND'];
  const forbidden = ['FORBIDDEN', 'WORKER_ACCOUNT_DISABLED', 'STORE_MISMATCH'];
  const status = auth.includes(error.code) ? 401 : forbidden.includes(error.code) ? 403 :
    error.status || (error instanceof SyntaxError || error.code === '22P02' ? 400 : 500);
  const message = status >= 500 ? 'Unable to complete the operation. Please retry.' :
    status === 400 && !error.status ? 'Invalid request.' : error.message;
  if (status >= 500) console.error('[Staff operation]', error.code);
  return Response.json({ success: false, error: { code: error.code, message } }, { status });
}

module.exports = { staffError };

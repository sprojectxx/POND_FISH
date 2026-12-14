function isWebRazorpayTestEnabled(env = process.env) {
  if (env.NODE_ENV !== 'development' || env.WEB_RAZORPAY_TEST_MODE !== 'true'
    || !/^rzp_test_[A-Za-z0-9]+$/.test(env.RAZORPAY_KEY_ID || '') || !env.RAZORPAY_KEY_SECRET
    || env.RAZORPAY_KEY_SECRET.includes('YOUR_')) return false;

  try {
    const url = new URL(env.DATABASE_URL);
    return ['postgres:', 'postgresql:'].includes(url.protocol)
      && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      && url.port === '5433' && url.pathname === '/pondfish_test_db' && !url.search;
  } catch {
    return false;
  }
}

module.exports = { isWebRazorpayTestEnabled };

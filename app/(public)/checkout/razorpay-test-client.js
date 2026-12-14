let razorpayLoader;

function loadRazorpay() {
  if (typeof window.Razorpay === 'function') return Promise.resolve(window.Razorpay);
  if (!razorpayLoader) {
    razorpayLoader = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://checkout.razorpay.com/v1/checkout.js';
      script.async = true;
      script.onload = () => {
        if (typeof window.Razorpay === 'function') resolve(window.Razorpay);
        else reject(new Error('The Razorpay test checkout did not load.'));
      };
      script.onerror = () => reject(new Error('Could not load Razorpay test checkout.'));
      document.head.appendChild(script);
    }).catch(error => {
      razorpayLoader = null;
      throw error;
    });
  }
  return razorpayLoader;
}

export async function openTestPayment(order) {
  if (!/^rzp_test_[A-Za-z0-9]+$/.test(order.keyId || '') || order.currency !== 'INR'
    || !/^order_[A-Za-z0-9]+$/.test(order.orderId || '') || !Number.isSafeInteger(order.amount) || order.amount <= 0) {
    throw new Error('This order cannot be opened in Razorpay Test Mode.');
  }
  const Razorpay = await loadRazorpay();
  return new Promise(resolve => {
    const checkout = new Razorpay({
      key: order.keyId,
      order_id: order.orderId,
      amount: order.amount,
      currency: order.currency,
      name: 'PondFish Test Checkout',
      description: 'Test Mode only. No real money is charged.',
      handler: () => resolve('returned'),
      modal: { ondismiss: () => resolve('closed') },
    });
    checkout.open();
  });
}

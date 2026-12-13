function getWhatsAppConfig() {
  const { WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_OTP_TEMPLATE_NAME } = process.env;
  if (!WHATSAPP_ACCESS_TOKEN || !/^\d+$/.test(WHATSAPP_PHONE_NUMBER_ID || '') || !WHATSAPP_OTP_TEMPLATE_NAME) return null;
  return {
    token: WHATSAPP_ACCESS_TOKEN,
    phoneNumberId: WHATSAPP_PHONE_NUMBER_ID,
    template: WHATSAPP_OTP_TEMPLATE_NAME,
    language: process.env.WHATSAPP_OTP_TEMPLATE_LANGUAGE || 'en_US',
  };
}

async function sendWhatsAppOtp(config, mobileNumber, otp) {
  const response = await fetch(`https://graph.facebook.com/v27.0/${config.phoneNumberId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: `91${mobileNumber}`,
      type: 'template',
      template: {
        name: config.template,
        language: { code: config.language },
        components: [
          { type: 'body', parameters: [{ type: 'text', text: otp }] },
          { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: otp }] },
        ],
      },
    }),
  });
  if (!response.ok) throw new Error(`WhatsApp returned HTTP ${response.status}.`);
}

module.exports = { getWhatsAppConfig, sendWhatsAppOtp };

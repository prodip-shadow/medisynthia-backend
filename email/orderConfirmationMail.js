import nodemailer from 'nodemailer';
import dotenv from 'dotenv';

dotenv.config();

const escapeHtml = (value) => {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
};

export const sendOrderConfirmationEmail = async ({
  to,
  customerName,
  orderId,
  items = [],
  totalAmount,
  paymentMethod,
  shippingAddress = {},
  deliveryOtp,
}) => {
  if (!to) return;

  const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: process.env.EMAIL_ADD,
      pass: process.env.APP_PASS,
    },
  });

  const itemsRows = items
    .map((item) => {
      const name = escapeHtml(item.name || item.productId?.productName || 'Medicine');
      const qty = Number(item.quantity) || 1;
      const price = Number(item.price) || 0;
      const lineTotal = (price * qty).toFixed(2);
      return `
        <tr>
          <td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;">${name}</td>
          <td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;text-align:center;">${qty}</td>
          <td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;text-align:right;">BDT ${lineTotal}</td>
        </tr>`;
    })
    .join('');

  const addressParts = [
    shippingAddress.street,
    shippingAddress.city,
    shippingAddress.state,
    shippingAddress.postalCode,
    shippingAddress.country,
  ]
    .filter(Boolean)
    .map(escapeHtml)
    .join(', ');

  const otpSection = deliveryOtp
    ? `
      <div style="margin:18px 0;padding:14px 16px;background:#ecfdf5;border:1px solid #a7f3d0;border-radius:8px;">
        <p style="margin:0 0 4px;font-size:13px;color:#065f46;font-weight:600;">Delivery Verification OTP</p>
        <p style="margin:0;font-size:22px;letter-spacing:4px;font-weight:700;color:#047857;">${escapeHtml(deliveryOtp)}</p>
        <p style="margin:6px 0 0;font-size:12px;color:#047857;">Share this OTP with the delivery rider only when you receive your order.</p>
      </div>`
    : '';

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#1f2937;background:#ffffff;border:1px solid #e5e7eb;border-radius:10px;overflow:hidden;">
      <div style="background:#059669;color:#ffffff;padding:20px 24px;">
        <h1 style="margin:0;font-size:20px;">MediSynthia Order Confirmation</h1>
        <p style="margin:4px 0 0;font-size:13px;opacity:0.9;">Order #${escapeHtml(orderId)}</p>
      </div>
      <div style="padding:24px;">
        <p style="margin:0 0 12px;font-size:15px;">Hello ${escapeHtml(customerName || 'Customer')},</p>
        <p style="margin:0 0 18px;font-size:14px;color:#4b5563;">Thank you for your order with MediSynthia. Here is a summary of your order:</p>

        <table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:16px;">
          <thead>
            <tr style="background:#f9fafb;text-align:left;">
              <th style="padding:8px 12px;border-bottom:1px solid #e5e7eb;">Item</th>
              <th style="padding:8px 12px;border-bottom:1px solid #e5e7eb;text-align:center;">Qty</th>
              <th style="padding:8px 12px;border-bottom:1px solid #e5e7eb;text-align:right;">Subtotal</th>
            </tr>
          </thead>
          <tbody>
            ${itemsRows}
          </tbody>
        </table>

        <div style="padding:12px 16px;background:#f9fafb;border-radius:8px;font-size:14px;">
          <p style="margin:4px 0;"><strong>Total Amount:</strong> BDT ${Number(totalAmount || 0).toFixed(2)}</p>
          <p style="margin:4px 0;"><strong>Payment Method:</strong> ${escapeHtml(paymentMethod || 'N/A')}</p>
          <p style="margin:4px 0;"><strong>Shipping Address:</strong> ${addressParts || 'N/A'}</p>
        </div>

        ${otpSection}

        <p style="margin:20px 0 0;font-size:12px;color:#6b7280;">&copy; ${new Date().getFullYear()} MediSynthia. All rights reserved.</p>
      </div>
    </div>
  `;

  await transporter.sendMail({
    from: process.env.EMAIL_ADD,
    to,
    subject: `Order Confirmed - #${orderId}`,
    text: `Thank you for your order #${orderId}. Total: BDT ${Number(totalAmount || 0).toFixed(2)}. Payment: ${paymentMethod || 'N/A'}.${deliveryOtp ? ` Delivery OTP: ${deliveryOtp}` : ''}`,
    html,
  });
};

export const sendGuestPrescriptionStatusEmail = async ({
  to,
  customerName,
  orderId,
  status,
  reason = '',
}) => {
  if (!to) return;

  const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: process.env.EMAIL_ADD,
      pass: process.env.APP_PASS,
    },
  });

  const frontUrl = (process.env.FRONT_URL || 'http://localhost:3000').replace(/\/+$/, '');
  const orderLink = `${frontUrl}/order/${encodeURIComponent(orderId)}`;
  const isApproved = status === 'Approved';

  const subject = isApproved
    ? `Prescription Approved for Order #${orderId}`
    : `Prescription Rejected - Order #${orderId} Cancelled`;

  const bodyHtml = isApproved
    ? `
      <p style="margin:0 0 12px;font-size:14px;color:#374151;">
        Good news! Your prescription for order <strong>#${escapeHtml(orderId)}</strong> has been <strong>Approved</strong> by our pharmacist.
      </p>
      <p style="margin:0 0 18px;font-size:14px;color:#374151;">
        You can now view your order and complete your payment using the link below:
      </p>
      <p style="margin:0 0 18px;">
        <a href="${escapeHtml(orderLink)}" style="display:inline-block;padding:10px 18px;background:#059669;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600;">
          Complete Payment / View Order
        </a>
      </p>
      <p style="margin:0;font-size:12px;color:#6b7280;">Order link: ${escapeHtml(orderLink)}</p>
    `
    : `
      <p style="margin:0 0 12px;font-size:14px;color:#374151;">
        Unfortunately, your prescription for order <strong>#${escapeHtml(orderId)}</strong> was <strong>Rejected</strong>, and the linked order has been cancelled.
      </p>
      ${reason ? `<p style="margin:0 0 12px;font-size:14px;color:#b91c1c;"><strong>Reason:</strong> ${escapeHtml(reason)}</p>` : ''}
      <p style="margin:0;font-size:14px;color:#374151;">
        Please upload a valid prescription and place a new order if you still need these medicines.
      </p>
    `;

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#1f2937;background:#ffffff;border:1px solid #e5e7eb;border-radius:10px;overflow:hidden;">
      <div style="background:${isApproved ? '#059669' : '#dc2626'};color:#ffffff;padding:20px 24px;">
        <h1 style="margin:0;font-size:20px;">MediSynthia Prescription Update</h1>
        <p style="margin:4px 0 0;font-size:13px;opacity:0.9;">Order #${escapeHtml(orderId)}</p>
      </div>
      <div style="padding:24px;">
        <p style="margin:0 0 12px;font-size:15px;">Hello ${escapeHtml(customerName || 'Customer')},</p>
        ${bodyHtml}
        <p style="margin:20px 0 0;font-size:12px;color:#6b7280;">&copy; ${new Date().getFullYear()} MediSynthia. All rights reserved.</p>
      </div>
    </div>
  `;

  const text = isApproved
    ? `Hello ${customerName || 'Customer'}, your prescription for order #${orderId} has been Approved. Complete your payment here: ${orderLink}`
    : `Hello ${customerName || 'Customer'}, your prescription for order #${orderId} was Rejected and your order has been cancelled.${reason ? ` Reason: ${reason}` : ''}`;

  await transporter.sendMail({
    from: process.env.EMAIL_ADD,
    to,
    subject,
    text,
    html,
  });
};

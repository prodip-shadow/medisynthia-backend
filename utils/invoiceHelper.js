/**
 * Helper utility to generate printable HTML invoice/cash memo for orders
 */
export const generateInvoiceHtml = (order) => {
  if (!order) return '';

  const orderDate = order.createdAt ? new Date(order.createdAt).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }) : new Date().toLocaleDateString();

  const customerName = order.isGuestOrder && order.guestInfo?.name
    ? order.guestInfo.name
    : (order.userId?.username || order.userId?.name || 'Valued Customer');

  const customerPhone = order.isGuestOrder && order.guestInfo?.phone
    ? order.guestInfo.phone
    : (order.userId?.phone || 'N/A');

  const customerEmail = order.isGuestOrder && order.guestInfo?.email
    ? order.guestInfo.email
    : (order.userId?.email || 'N/A');

  const address = order.shippingAddress || {};
  const formattedAddress = `${address.street || ''}, ${address.city || ''}, ${address.state || ''} ${address.zipCode || ''}, ${address.country || 'Bangladesh'}`;

  const itemsHtml = (order.items || []).map((item, index) => {
    const itemTotal = (item.price * item.quantity).toFixed(2);
    return `
      <tr>
        <td style="padding: 10px; border-bottom: 1px solid #eee; text-align: center;">${index + 1}</td>
        <td style="padding: 10px; border-bottom: 1px solid #eee;">
          <strong>${item.name || item.productId?.productName || 'Medicine/Product'}</strong>
        </td>
        <td style="padding: 10px; border-bottom: 1px solid #eee; text-align: center;">BDT ${item.price}</td>
        <td style="padding: 10px; border-bottom: 1px solid #eee; text-align: center;">${item.quantity}</td>
        <td style="padding: 10px; border-bottom: 1px solid #eee; text-align: right;">BDT ${itemTotal}</td>
      </tr>
    `;
  }).join('');

  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Invoice #${order.orderId}</title>
  <style>
    body { font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; color: #333; margin: 0; padding: 20px; background-color: #f9f9f9; }
    .invoice-card { max-width: 800px; margin: 0 auto; background: #fff; padding: 30px; border-radius: 8px; box-shadow: 0 4px 12px rgba(0,0,0,0.08); }
    .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #00a859; padding-bottom: 20px; margin-bottom: 25px; }
    .brand-name { font-size: 28px; font-weight: bold; color: #00a859; }
    .invoice-title { font-size: 22px; color: #555; text-transform: uppercase; letter-spacing: 1px; }
    .info-grid { display: flex; justify-content: space-between; margin-bottom: 25px; font-size: 14px; line-height: 1.6; }
    .table { width: 100%; border-collapse: collapse; margin-bottom: 25px; font-size: 14px; }
    .table th { background-color: #f2f8f5; color: #00a859; padding: 12px 10px; text-align: left; border-bottom: 2px solid #00a859; }
    .totals { width: 300px; margin-left: auto; font-size: 14px; line-height: 1.8; }
    .totals div { display: flex; justify-content: space-between; padding: 4px 0; }
    .grand-total { font-weight: bold; font-size: 18px; color: #00a859; border-top: 2px solid #00a859; padding-top: 8px; margin-top: 8px; }
    .badge { display: inline-block; padding: 4px 10px; border-radius: 12px; font-size: 12px; font-weight: bold; background: #e6f7ef; color: #00a859; }
    .footer { text-align: center; margin-top: 40px; padding-top: 20px; border-top: 1px solid #eee; font-size: 12px; color: #777; }
    @media print { body { background: #fff; padding: 0; } .invoice-card { box-shadow: none; border-radius: 0; max-width: 100%; } }
  </style>
</head>
<body>
  <div class="invoice-card">
    <div class="header">
      <div>
        <div class="brand-name">MediSynthia</div>
        <div style="font-size: 13px; color: #666;">Online Pharmacy & Healthcare Platform</div>
      </div>
      <div style="text-align: right;">
        <div class="invoice-title">CASH MEMO / INVOICE</div>
        <div style="font-size: 13px; color: #888;">Order ID: <strong>#${order.orderId}</strong></div>
        <div style="font-size: 13px; color: #888;">Date: ${orderDate}</div>
      </div>
    </div>

    <div class="info-grid">
      <div>
        <strong style="color: #00a859;">CUSTOMER INFORMATION:</strong><br>
        <strong>Name:</strong> ${customerName}<br>
        <strong>Phone:</strong> ${customerPhone}<br>
        <strong>Email:</strong> ${customerEmail}<br>
        ${order.isGuestOrder ? '<span class="badge" style="background:#fff3cd; color:#856404;">Guest Order</span>' : ''}
      </div>
      <div style="text-align: right; max-width: 300px;">
        <strong style="color: #00a859;">SHIPPING ADDRESS:</strong><br>
        ${formattedAddress}<br>
        <strong>Payment Method:</strong> ${(order.paymentMethod || 'COD').toUpperCase()}<br>
        <strong>Order Status:</strong> <span class="badge">${order.orderStatus || 'Pending'}</span>
      </div>
    </div>

    <table class="table">
      <thead>
        <tr>
          <th style="text-align: center; width: 40px;">#</th>
          <th>Item Description</th>
          <th style="text-align: center;">Price</th>
          <th style="text-align: center;">Qty</th>
          <th style="text-align: right;">Total</th>
        </tr>
      </thead>
      <tbody>
        ${itemsHtml}
      </tbody>
    </table>

    <div class="totals">
      <div><span>Subtotal:</span> <span>BDT ${order.subtotal?.toFixed(2) || '0.00'}</span></div>
      ${order.couponDiscount > 0 ? `<div style="color: #d9534f;"><span>Coupon Discount (${order.coupon?.code || ''}):</span> <span>- BDT ${order.couponDiscount.toFixed(2)}</span></div>` : ''}
      <div><span>Delivery Charge:</span> <span>BDT ${order.deliveryCharge?.toFixed(2) || '120.00'}</span></div>
      <div class="grand-total"><span>Total Amount:</span> <span>BDT ${order.totalAmount?.toFixed(2) || '0.00'}</span></div>
    </div>

    <div class="footer">
      <p>Thank you for shopping with MediSynthia! For support or inquiries, please contact hotline: +8801XXXXXXXXX</p>
      <p style="font-size: 11px;">This is a computer-generated invoice and does not require a physical signature.</p>
    </div>
  </div>
</body>
</html>
  `;
};

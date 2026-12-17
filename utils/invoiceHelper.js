/**
 * Helper utility to generate printable HTML invoice/cash memo for orders
 */
const escapeHtml = (value) => {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
};

export const generateInvoiceHtml = (order) => {
  if (!order) return '';

  const orderDate = order.createdAt ? new Date(order.createdAt).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }) : new Date().toLocaleDateString();

  const customerName = escapeHtml(
    order.isGuestOrder && order.guestInfo?.name
      ? order.guestInfo.name
      : (order.userId?.username || order.userId?.name || 'Valued Customer')
  );

  const customerPhone = escapeHtml(
    order.isGuestOrder && order.guestInfo?.phone
      ? order.guestInfo.phone
      : (order.userId?.phone || 'N/A')
  );

  const customerEmail = escapeHtml(
    order.isGuestOrder && order.guestInfo?.email
      ? order.guestInfo.email
      : (order.userId?.email || 'N/A')
  );

  const address = order.shippingAddress || {};
  const formattedAddress = escapeHtml(`${address.street || ''}, ${address.city || ''}, ${address.state || ''} ${address.zipCode || ''}, ${address.country || 'Bangladesh'}`);
  const safeOrderId = escapeHtml(order.orderId);
  const safeOrderDate = escapeHtml(orderDate);
  const safePaymentMethod = escapeHtml((order.paymentMethod || 'COD').toUpperCase());
  const safeOrderStatus = escapeHtml(order.orderStatus || 'Pending');
  const safeCouponCode = escapeHtml(order.coupon?.code || '');

  const itemsHtml = (order.items || []).map((item, index) => {
    const itemTotal = (item.price * item.quantity).toFixed(2);
    const itemName = escapeHtml(item.name || item.productId?.productName || 'Medicine/Product');
    const itemPrice = escapeHtml(item.price);
    const itemQty = escapeHtml(item.quantity);
    return `
      <tr>
        <td style="padding: 10px; border-bottom: 1px solid #eee; text-align: center;">${index + 1}</td>
        <td style="padding: 10px; border-bottom: 1px solid #eee;">
          <strong>${itemName}</strong>
        </td>
        <td style="padding: 10px; border-bottom: 1px solid #eee; text-align: center;">BDT ${itemPrice}</td>
        <td style="padding: 10px; border-bottom: 1px solid #eee; text-align: center;">${itemQty}</td>
        <td style="padding: 10px; border-bottom: 1px solid #eee; text-align: right;">BDT ${itemTotal}</td>
      </tr>
    `;
  }).join('');

  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Invoice #${safeOrderId}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    * { box-sizing: border-box; }
    body { font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; color: #333; margin: 0; padding: 20px; background-color: #f3f4f6; }
    .invoice-card { width: 210mm; min-height: 297mm; margin: 0 auto; background: #fff; padding: 18mm 16mm; border-radius: 6px; box-shadow: 0 4px 16px rgba(0,0,0,0.08); display: flex; flex-direction: column; }
    .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #00a859; padding-bottom: 16px; margin-bottom: 22px; }
    .brand-name { font-size: 28px; font-weight: bold; color: #00a859; }
    .invoice-title { font-size: 20px; color: #555; text-transform: uppercase; letter-spacing: 1px; }
    .info-grid { display: flex; justify-content: space-between; margin-bottom: 22px; font-size: 13px; line-height: 1.6; }
    .table { width: 100%; border-collapse: collapse; margin-bottom: 22px; font-size: 13px; }
    .table th { background-color: #f2f8f5; color: #00a859; padding: 10px; text-align: left; border-bottom: 2px solid #00a859; }
    .totals { width: 280px; margin-left: auto; font-size: 13px; line-height: 1.8; }
    .totals div { display: flex; justify-content: space-between; padding: 4px 0; }
    .grand-total { font-weight: bold; font-size: 17px; color: #00a859; border-top: 2px solid #00a859; padding-top: 8px; margin-top: 8px; }
    .badge { display: inline-block; padding: 3px 10px; border-radius: 12px; font-size: 11px; font-weight: bold; background: #e6f7ef; color: #00a859; }
    .footer { text-align: center; margin-top: auto; padding-top: 20px; border-top: 1px solid #eee; font-size: 12px; color: #777; }
    @media print {
      body { background: #fff; padding: 0; }
      .invoice-card { width: 100%; min-height: auto; box-shadow: none; border-radius: 0; padding: 0; margin: 0; }
      .no-print { display: none !important; }
    }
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
        <div style="font-size: 13px; color: #888;">Order ID: <strong>#${safeOrderId}</strong></div>
        <div style="font-size: 13px; color: #888;">Date: ${safeOrderDate}</div>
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
        <strong>Payment Method:</strong> ${safePaymentMethod}<br>
        <strong>Order Status:</strong> <span class="badge">${safeOrderStatus}</span>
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
      ${order.couponDiscount > 0 ? `<div style="color: #d9534f;"><span>Coupon Discount (${safeCouponCode}):</span> <span>- BDT ${order.couponDiscount.toFixed(2)}</span></div>` : ''}
      <div><span>Delivery Charge:</span> <span>BDT ${order.deliveryCharge?.toFixed(2) || '120.00'}</span></div>
      <div class="grand-total"><span>Total Amount:</span> <span>BDT ${order.totalAmount?.toFixed(2) || '0.00'}</span></div>
    </div>

    <div class="footer">
      <p>Thank you for shopping with MediSynthia!</p>
      <p style="font-size: 11px;">This is a computer-generated invoice and does not require a physical signature.</p>
    </div>
  </div>
</body>
</html>
  `;
};

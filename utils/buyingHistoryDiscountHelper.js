import { Order } from '../models/orderModel.js';

/**
 * Calculates buying history loyalty discount for a given user
 * Tiers:
 * - Gold: Total spent >= 25,000 BDT or >= 10 completed orders -> 10% discount
 * - Silver: Total spent >= 10,000 BDT or >= 5 completed orders -> 5% discount
 * - Bronze: Total spent >= 3,000 BDT or >= 2 completed orders -> 2% discount
 * - Regular: Otherwise -> 0% discount
 */
export const calculateBuyingHistoryDiscount = async (userId, currentSubtotal = 0) => {
  if (!userId) {
    return {
      tier: 'Regular',
      discountPercentage: 0,
      totalSpent: 0,
      completedOrdersCount: 0,
      discountAmount: 0,
    };
  }

  try {
    // Find all completed/non-cancelled orders for this user
    const pastOrders = await Order.find({
      userId,
      orderStatus: { $nin: ['Cancelled'] },
    }).select('totalAmount paymentStatus orderStatus');

    const completedOrdersCount = pastOrders.length;
    const totalSpent = pastOrders.reduce((sum, ord) => sum + (Number(ord.totalAmount) || 0), 0);

    let tier = 'Regular';
    let discountPercentage = 0;

    if (totalSpent >= 25000 || completedOrdersCount >= 10) {
      tier = 'Gold';
      discountPercentage = 10;
    } else if (totalSpent >= 10000 || completedOrdersCount >= 5) {
      tier = 'Silver';
      discountPercentage = 5;
    } else if (totalSpent >= 3000 || completedOrdersCount >= 2) {
      tier = 'Bronze';
      discountPercentage = 2;
    }

    const discountAmount = +(currentSubtotal * (discountPercentage / 100)).toFixed(2);

    return {
      tier,
      discountPercentage,
      totalSpent: +totalSpent.toFixed(2),
      completedOrdersCount,
      discountAmount,
    };
  } catch (error) {
    console.error('Error calculating buying history discount:', error.message);
    return {
      tier: 'Regular',
      discountPercentage: 0,
      totalSpent: 0,
      completedOrdersCount: 0,
      discountAmount: 0,
    };
  }
};

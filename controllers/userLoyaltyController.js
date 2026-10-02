import { calculateBuyingHistoryDiscount } from '../utils/buyingHistoryDiscountHelper.js';

// Get current user's loyalty tier & buying history discount status
export const getUserLoyaltyStatus = async (req, res) => {
  try {
    const userId = req.user._id;
    const subtotal = Number(req.query.subtotal) || 0;

    const loyaltyInfo = await calculateBuyingHistoryDiscount(userId, subtotal);

    // Calculate progress to next tier
    let nextTier = null;
    let nextTierSpentRequired = 0;
    let nextTierOrdersRequired = 0;

    if (loyaltyInfo.tier === 'Regular') {
      nextTier = 'Bronze';
      nextTierSpentRequired = Math.max(0, +(3000 - loyaltyInfo.totalSpent).toFixed(2));
      nextTierOrdersRequired = Math.max(0, 2 - loyaltyInfo.completedOrdersCount);
    } else if (loyaltyInfo.tier === 'Bronze') {
      nextTier = 'Silver';
      nextTierSpentRequired = Math.max(0, +(10000 - loyaltyInfo.totalSpent).toFixed(2));
      nextTierOrdersRequired = Math.max(0, 5 - loyaltyInfo.completedOrdersCount);
    } else if (loyaltyInfo.tier === 'Silver') {
      nextTier = 'Gold';
      nextTierSpentRequired = Math.max(0, +(25000 - loyaltyInfo.totalSpent).toFixed(2));
      nextTierOrdersRequired = Math.max(0, 10 - loyaltyInfo.completedOrdersCount);
    }

    return res.status(200).json({
      success: true,
      loyalty: {
        currentTier: loyaltyInfo.tier,
        discountPercentage: loyaltyInfo.discountPercentage,
        totalSpent: loyaltyInfo.totalSpent,
        completedOrdersCount: loyaltyInfo.completedOrdersCount,
        nextTier: nextTier ? {
          tier: nextTier,
          spentRequired: nextTierSpentRequired,
          ordersRequired: nextTierOrdersRequired,
        } : null,
        estimatedDiscountForSubtotal: loyaltyInfo.discountAmount,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

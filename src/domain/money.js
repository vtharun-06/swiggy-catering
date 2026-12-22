// Money and fee rules for Swiggy Event Orders. All amounts are in rupees.
export const EVENT_COMMISSION_RATE = 0.10; // event tier, vs 18-26% on normal orders
export const EVENT_FEE = 0; // event fee waived for student committees in the pilot (was Rs 99)
export const ADVANCE_SHARE = 0.5; // paid to the restaurant when the booking is locked
export const GST_FOOD_RATE = 0.05; // restaurant food via an e-commerce operator, s.9(5)
export const PACKAGING_PER_HEAD = 8; // demo assumption, shown as such
export const MCP_ORDER_CAP = 1000; // hard cap on Builders Club orders

export const round = (n) => Math.round(n);

export function splitPayment(foodTotal) {
  const commission = round(foodTotal * EVENT_COMMISSION_RATE);
  const restaurantPayout = foodTotal - commission;
  const advance = round(restaurantPayout * ADVANCE_SHARE);
  return {
    foodTotal,
    commission,
    fee: EVENT_FEE,
    swiggyRevenue: commission + EVENT_FEE,
    restaurantPayout,
    advance,
    balance: restaurantPayout - advance,
  };
}

export const inr = (n) => "₹" + Math.round(n).toLocaleString("en-IN");

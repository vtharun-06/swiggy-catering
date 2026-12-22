// Offline stand-in for Swiggy MCP's Food server. Same tool names and
// { success, data } envelopes as the real server, so the app code is identical.
import { DEMO_RESTAURANTS } from "./demo-data.js";
import { MCP_ORDER_CAP } from "../domain/money.js";

const ok = (data, message) => ({ success: true, data, message });
const fail = (message) => ({ success: false, error: { message } });

export function createDemoSwiggy() {
  const state = {
    addresses: [
      { id: "addr_demo_1", addressLine: "IIM Kozhikode, Kunnamangalam, Kozhikode 673570", phoneNumber: "98XXXXXX10", addressTag: "Campus", addressCategory: "Other" },
      { id: "addr_demo_2", addressLine: "Main Auditorium, IIM Kozhikode campus", phoneNumber: "98XXXXXX10", addressTag: "Auditorium", addressCategory: "Other" },
    ],
    cart: null,
    orders: [],
    payments: {},
    seq: 1000,
  };
  const find = (id) => DEMO_RESTAURANTS.find((r) => r.id === id);
  const allItems = (r) => r.menu.flatMap((c) => c.items);

  function cartView(addressId) {
    if (!state.cart) return ok({ data: { item_count: 0, items: [], pricing: { item_total: 0, delivery_charge: 0, taxes_and_charges: 0, to_pay: 0 } }, addressId });
    const r = find(state.cart.restaurantId);
    const items = state.cart.items.map((ci) => {
      const m = allItems(r).find((i) => i.id === ci.menu_item_id);
      return { menu_item_id: m.id, name: m.name, quantity: ci.quantity, is_veg: m.isVeg, subtotal: m.price * ci.quantity, total: m.price * ci.quantity, final_price: m.price * ci.quantity, in_stock: true };
    });
    const item_total = items.reduce((x, i) => x + i.total, 0);
    const delivery_charge = 39;
    const taxes_and_charges = Math.round(item_total * 0.05) + 12;
    return ok({
      data: { cart_id: state.cart.cartId, restaurant: { id: r.id, name: r.name, area: r.areaName, deliverySubtitle: `${r.deliveryTimeMinutes} mins` }, items, item_count: items.length,
        pricing: { item_total, delivery_charge, delivery_charge_strikeoff: 0, taxes_and_charges, to_pay: item_total + delivery_charge + taxes_and_charges },
        offers: { coupon_applied: null, coupon_discount: 0, free_delivery_applied: false } },
      addressId, availablePaymentMethods: ["UPI", "Cash"],
    });
  }

  function statusOf(o) {
    if (o.status === "PENDING_PAYMENT") return { orderStatus: "PENDING_PAYMENT", etaText: "Waiting for payment", progressPercentage: 0 };
    const s = (Date.now() - o.confirmedAt) / 1000; // demo clock: about 2 minutes end to end
    if (s < 30) return { orderStatus: "PLACED", etaText: "Restaurant is accepting your order", progressPercentage: 15 };
    if (s < 60) return { orderStatus: "PREPARING", etaText: "Food is being prepared", progressPercentage: 40 };
    if (s < 120) return { orderStatus: "OUT_FOR_DELIVERY", etaText: "Rider is on the way", progressPercentage: 75 };
    return { orderStatus: "DELIVERED", etaText: "Delivered", progressPercentage: 100 };
  }

  const tools = {
    get_addresses: () => ok({ addresses: state.addresses, resolution: { defaultAddressId: "addr_demo_1", resolutionSource: "ranked_saved_address", needsUserClarification: false, candidateAddressIds: state.addresses.map((a) => a.id) } }),
    search_restaurants: ({ query = "", offset = 0 }) => {
      const q = query.toLowerCase();
      const hits = DEMO_RESTAURANTS.filter((r) => !q || r.name.toLowerCase().includes(q) || r.cuisines.some((c) => c.toLowerCase().includes(q)) || allItems(r).some((i) => i.name.toLowerCase().includes(q)));
      const restaurants = hits.map(({ menu, ...r }) => r);
      return ok({ restaurants, query, totalRestaurants: restaurants.length, hasMore: false });
    },
    get_restaurant_menu: ({ restaurantId, page = 1, pageSize = 5 }) => {
      const r = find(restaurantId);
      if (!r) return fail("Restaurant not found");
      const size = Math.min(pageSize, 8);
      const cats = r.menu.slice((page - 1) * size, page * size).map((c) => ({ title: c.title, totalItems: c.items.length, hasMoreItems: false, items: c.items }));
      return ok({ restaurant: { id: r.id, name: r.name, areaName: r.areaName, cuisines: r.cuisines, avgRating: r.avgRating, isOpen: r.availabilityStatus === "OPEN" }, categories: cats, totalCategories: r.menu.length, page, pageSize: size, hasMore: page * size < r.menu.length });
    },
    search_menu: ({ query, restaurantIdOfAddedItem }) => {
      const q = String(query || "").toLowerCase();
      const items = DEMO_RESTAURANTS.filter((r) => !restaurantIdOfAddedItem || r.id === restaurantIdOfAddedItem)
        .flatMap((r) => allItems(r).filter((i) => i.name.toLowerCase().includes(q)).map((i) => ({ ...i, menu_item_id: i.id, restaurant_id: r.id })));
      return ok({ items, query, totalItems: items.length, hasMore: false });
    },
    update_food_cart: ({ restaurantId, cartItems = [], addressId }) => {
      const r = find(restaurantId);
      if (!r) return fail("Restaurant not found");
      if (!state.cart || state.cart.restaurantId !== restaurantId) state.cart = { restaurantId, items: [], cartId: "cart_" + (++state.seq) };
      for (const ci of cartItems) {
        if (!allItems(r).some((i) => i.id === ci.menu_item_id)) return fail(`Item ${ci.menu_item_id} is not on this menu`);
        const ex = state.cart.items.find((x) => x.menu_item_id === ci.menu_item_id);
        if (ex) ex.quantity = ci.quantity; else state.cart.items.push({ menu_item_id: ci.menu_item_id, quantity: ci.quantity });
      }
      state.cart.items = state.cart.items.filter((x) => x.quantity > 0);
      const v = cartView(addressId);
      return { success: true, data: { data: v.data.data, statusCode: 0, statusMessage: "OK" } };
    },
    get_food_cart: ({ addressId }) => cartView(addressId),
    flush_food_cart: () => { state.cart = null; return ok({ flushed: true }); },
    place_food_order: ({ addressId, paymentMethod = "Cash", generateUPIQR }) => {
      const v = cartView(addressId).data.data;
      if (!state.cart || !v.item_count) return fail("Cart is empty");
      if (v.pricing.to_pay > MCP_ORDER_CAP) return fail(`Order total ₹${v.pricing.to_pay} is above the ₹${MCP_ORDER_CAP} Builders Club cap`);
      const orderId = "ord_demo_" + (++state.seq);
      const order = { orderId, restaurantId: v.restaurant.id, restaurantName: v.restaurant.name, items: v.items, totalAmount: v.pricing.to_pay, addressId, createdAt: Date.now() };
      state.orders.unshift(order);
      state.cart = null;
      if (paymentMethod === "UPI") {
        const paasId = "paas_demo_" + state.seq;
        order.status = "PENDING_PAYMENT"; order.paasId = paasId;
        state.payments[paasId] = { orderId, paid: false };
        return ok({ orderId, paasId, transactionId: "txn_" + state.seq, upiIntentUrl: `upi://pay?pa=swiggy.demo@upi&am=${v.pricing.to_pay}&tn=${orderId}`, bridgeUrl: "", isQrFlow: !!generateUPIQR,
          pollingIntervalInMs: 10000, maxTimeToPollForInMs: 300000, paymentMethod: "UPI", status: "PENDING_PAYMENT", normalizedStatus: "pending",
          totalAmount: v.pricing.to_pay, restaurantName: v.restaurant.name, addressId, cartId: v.cart_id, lat: 11.2944, lng: 75.8724 });
      }
      order.status = "CONFIRMED"; order.confirmedAt = Date.now();
      return ok({ orderId, status: "CONFIRMED", normalizedStatus: "success", items: v.items.map((i) => ({ item_id: i.menu_item_id, name: i.name, quantity: i.quantity, total: i.total })), restaurantName: v.restaurant.name, totalAmount: v.pricing.to_pay, estimatedDelivery: "35 mins", deliveryAddress: state.addresses.find((a) => a.id === addressId)?.addressLine });
    },
    check_payment_status: ({ paasId }) => {
      const p = state.payments[paasId];
      if (!p) return fail("Unknown payment");
      const o = state.orders.find((x) => x.orderId === p.orderId);
      return ok({ paasId, status: p.paid ? "SUCCESS" : "PENDING", terminal: p.paid, isTerminalSuccess: p.paid, isTerminalFailure: false, confirmed: o.status === "CONFIRMED", orderId: p.orderId });
    },
    confirm_order: ({ orderId }) => {
      const o = state.orders.find((x) => x.orderId === orderId);
      if (!o) return fail("Unknown order");
      if (o.paasId && !state.payments[o.paasId].paid) return fail("Payment not completed");
      o.status = "CONFIRMED"; o.confirmedAt = o.confirmedAt || Date.now();
      return ok({ orderId, orderStatus: "CONFIRMED", result: "success" });
    },
    track_food_order: ({ orderId }) => {
      const list = state.orders.filter((o) => (orderId ? o.orderId === orderId : o.status !== "DELIVERED"));
      return ok({ orders: list.map((o) => ({ orderId: o.orderId, title: o.restaurantName, subtitle: `${o.items.length} items · ₹${o.totalAmount}`, pollingDuration: 10000, ...statusOf(o) })) });
    },
    get_food_orders: ({ activeOnly = false, orderCount = 5 }) => {
      const list = state.orders.filter((o) => !activeOnly || statusOf(o).orderStatus !== "DELIVERED").slice(0, Math.min(orderCount, 15));
      return ok({ orders: list.map((o) => ({ orderId: o.orderId, restaurantId: o.restaurantId, restaurantName: o.restaurantName, orderTotal: String(o.totalAmount), orderStatus: statusOf(o).orderStatus, orderType: "DELIVERY", orderedItems: o.items.map((i) => `${i.quantity} x ${i.name}`).join(", "), orderedTime: new Date(o.createdAt).toISOString(), isActiveOrder: statusOf(o).orderStatus !== "DELIVERED", actions: [] })) });
    },
  };

  return {
    mode: "demo",
    async isConnected() { return true; },
    async callTool(name, args = {}) {
      const fn = tools[name];
      if (!fn) return fail(`Tool ${name} is not available in demo mode`);
      return fn(args);
    },
    // Demo only: stands in for the user paying in their UPI app.
    markPaid(paasId) { if (state.payments[paasId]) state.payments[paasId].paid = true; return !!state.payments[paasId]; },
  };
}

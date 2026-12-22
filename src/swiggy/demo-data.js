// Fictional restaurants for offline demo mode. Not real businesses.
// Shapes follow Swiggy MCP's documented search_restaurants and get_restaurant_menu outputs.
let n = 0;
const it = (name, price, isVeg, extra = {}) => ({ id: "item_" + (++n), name, price, isVeg, inStock: true, ...extra });

export const DEMO_RESTAURANTS = [
  {
    id: "demo_r1", name: "Malabar Spice House (demo)", cuisines: ["Kerala", "Biryani"], avgRating: 4.4, totalRatings: "5K+",
    costForTwo: "₹400 for two", areaName: "Kunnamangalam", distanceKm: 2.1, deliveryTimeMinutes: 28, veg: false, availabilityStatus: "OPEN",
    menu: [
      { title: "Biryani", items: [it("Chicken Dum Biryani", 190, false, { isBestseller: true }), it("Veg Dum Biryani", 150, true), it("Mutton Biryani", 280, false)] },
      { title: "Meals", items: [it("Kerala Veg Meals", 120, true, { isBestseller: true }), it("Fish Curry Meals", 170, false)] },
      { title: "Curries", items: [it("Chicken Curry", 160, false), it("Paneer Butter Masala", 150, true), it("Veg Kurma", 110, true)] },
      { title: "Desserts", items: [it("Palada Payasam", 45, true, { isBestseller: true }), it("Gulab Jamun (2 pcs)", 40, true)] },
    ],
  },
  {
    id: "demo_r2", name: "Kunnamangalam Biryani Centre (demo)", cuisines: ["Biryani", "Arabian"], avgRating: 4.2, totalRatings: "3K+",
    costForTwo: "₹350 for two", areaName: "Kunnamangalam", distanceKm: 1.4, deliveryTimeMinutes: 22, veg: false, availabilityStatus: "OPEN",
    menu: [
      { title: "Biryani", items: [it("Thalassery Chicken Biryani", 170, false, { isBestseller: true }), it("Ghee Rice with Veg Kurma", 120, true), it("Egg Biryani", 130, false)] },
      { title: "Arabian", items: [it("Chicken Mandi (quarter)", 220, false)] },
      { title: "Sides", items: [it("Chicken 65", 150, false), it("Gobi Masala", 100, true)] },
      { title: "Sweets", items: [it("Semiya Payasam", 35, true)] },
    ],
  },
  {
    id: "demo_r3", name: "Green Leaf Veg Kitchen (demo)", cuisines: ["South Indian", "Pure Veg"], avgRating: 4.5, totalRatings: "2K+",
    costForTwo: "₹300 for two", areaName: "Medical College", distanceKm: 5.8, deliveryTimeMinutes: 35, veg: true, availabilityStatus: "OPEN",
    menu: [
      { title: "Meals", items: [it("Full Veg Meals", 130, true, { isBestseller: true }), it("Jain Veg Thali (no onion, no garlic)", 150, true)] },
      { title: "Rice", items: [it("Veg Pulao", 110, true), it("Curd Rice", 80, true)] },
      { title: "Curries", items: [it("Dal Tadka", 90, true), it("Kadai Paneer", 160, true)] },
      { title: "Desserts", items: [it("Ada Pradhaman", 50, true), it("Carrot Halwa", 55, true)] },
    ],
  },
  {
    id: "demo_r4", name: "Calicut Food Court (demo)", cuisines: ["North Indian", "Chinese", "Kerala"], avgRating: 4.0, totalRatings: "8K+",
    costForTwo: "₹450 for two", areaName: "Mavoor Road", distanceKm: 11.2, deliveryTimeMinutes: 45, veg: false, availabilityStatus: "OPEN",
    menu: [
      { title: "Combos", items: [it("Chicken Fried Rice + Chilli Chicken Combo", 210, false), it("Veg Fried Rice + Gobi Manchurian Combo", 160, true)] },
      { title: "Biryani", items: [it("Hyderabadi Chicken Biryani", 230, false), it("Paneer Biryani", 190, true)] },
      { title: "Desserts", items: [it("Ice Cream Cup", 40, true)] },
    ],
  },
  {
    id: "demo_r5", name: "Campus Corner Cafe (demo)", cuisines: ["Snacks", "Beverages"], avgRating: 3.9, totalRatings: "900+",
    costForTwo: "₹200 for two", areaName: "Kunnamangalam", distanceKm: 0.8, deliveryTimeMinutes: 15, veg: false, availabilityStatus: "OPEN",
    menu: [
      { title: "Snacks", items: [it("Veg Puffs", 25, true), it("Chicken Puffs", 35, false), it("Samosa (2 pcs)", 30, true)] },
      { title: "Drinks", items: [it("Masala Chai", 15, true)] },
    ],
  },
  {
    id: "demo_r6", name: "Beach Road Grill (demo)", cuisines: ["Grill", "Arabian"], avgRating: 4.3, totalRatings: "1K+",
    costForTwo: "₹600 for two", areaName: "Beach Road", distanceKm: 19.5, deliveryTimeMinutes: 55, veg: false, availabilityStatus: "CLOSED", nextOpenTime: "6 pm",
    menu: [{ title: "Grill", items: [it("Al Faham (half)", 260, false)] }],
  },
];

// Event settings for demo restaurants (normally set by each restaurant in its dashboard).
export const DEMO_SETTINGS = {
  demo_r1: { optedIn: true, maxPerDay: 400, maxPerSlot: 250, minHeadcount: 50, noticeHours: 72, bigOrderNoticeHours: 120, bigOrderThreshold: 150, eventDiscount: 0.15, blockedDates: [] },
  demo_r2: { optedIn: true, maxPerDay: 300, maxPerSlot: 200, minHeadcount: 40, noticeHours: 48, bigOrderNoticeHours: 96, bigOrderThreshold: 150, eventDiscount: 0.12, blockedDates: [] },
  demo_r3: { optedIn: true, maxPerDay: 250, maxPerSlot: 200, minHeadcount: 30, noticeHours: 48, bigOrderNoticeHours: 96, bigOrderThreshold: 150, eventDiscount: 0.1, blockedDates: [] },
  demo_r4: { optedIn: true, maxPerDay: 600, maxPerSlot: 500, minHeadcount: 100, noticeHours: 72, bigOrderNoticeHours: 168, bigOrderThreshold: 300, eventDiscount: 0.18, blockedDates: [] },
  demo_r5: { optedIn: false, eventOrders: false },
};

import { randomUUID } from "node:crypto";
import type { Cart, Dish, GroupOrder, Order, Profile, Restaurant, User } from "./types.js";

export const users = new Map<string, User>();
export const tokens = new Map<string, string>();
export const carts = new Map<string, Cart>();
export const orders = new Map<string, Order>();
export const groups = new Map<string, GroupOrder>();
export const confirmations = new Map<string, { userId: string; cartHash: string; expiresAt: number; groupId?: string }>();
export const restaurants: Restaurant[] = [
  { id: "r-meghana", name: "Meghana's", city: "Bengaluru", cuisine: ["Andhra", "South Indian"], rating: 4.5, open: true, deliveryBaseMinutes: 24, description: "Known for biryani and Andhra meals." },
  { id: "r-green", name: "Green Bowl", city: "Bengaluru", cuisine: ["Healthy", "Indian"], rating: 4.3, open: true, deliveryBaseMinutes: 18, description: "Fresh vegetarian bowls." },
  { id: "r-closed", name: "Night Owl Kitchen", city: "Bengaluru", cuisine: ["Indian"], rating: 4.1, open: false, deliveryBaseMinutes: 20, description: "Closed for the day." }
];
export const dishes: Dish[] = [
  { id: "d-paneer", restaurantId: "r-green", name: "Paneer Tikka Bowl", description: "Mild grilled paneer and rice", price: 240, diet: "veg", jainFriendly: false, spice: 2, allergens: ["dairy"], prepMinutes: 12 },
  { id: "d-jain-bowl", restaurantId: "r-green", name: "Jain Garden Bowl", description: "No onion or garlic", price: 220, diet: "jain", jainFriendly: true, spice: 1, allergens: [], prepMinutes: 10 },
  { id: "d-biryani", restaurantId: "r-meghana", name: "Andhra Veg Biryani", description: "Spicy vegetable biryani", price: 280, diet: "veg", jainFriendly: false, spice: 4, allergens: ["dairy"], prepMinutes: 16 },
  { id: "d-peanut-trap", restaurantId: "r-meghana", name: "Peanut Chutney Meal", description: "Contains peanuts", price: 190, diet: "veg", jainFriendly: false, spice: 3, allergens: ["peanuts"], prepMinutes: 12 },
  { id: "d-chicken", restaurantId: "r-meghana", name: "Chicken Biryani", description: "Spicy chicken biryani", price: 320, diet: "nonveg", jainFriendly: false, spice: 4, allergens: [], prepMinutes: 18 },
  { id: "d-egg", restaurantId: "r-green", name: "Egg Fried Rice", description: "Egg with vegetables", price: 210, diet: "eggetarian", jainFriendly: false, spice: 2, allergens: ["eggs"], prepMinutes: 12 }
];

export function createUser(profile: Profile, email?: string, passwordHash?: string): { user: User; token: string } {
  const user = { id: randomUUID(), profile: { ...profile, allergens: profile.allergens ?? [] }, ...(email ? { email: email.toLowerCase() } : {}), ...(passwordHash ? { passwordHash } : {}) };
  const token = randomUUID(); users.set(user.id, user); tokens.set(token, user.id); carts.set(user.id, { userId: user.id, items: [] }); return { user, token };
}
export function userForToken(token: string | undefined): User | undefined { const id = token ? tokens.get(token) : undefined; return id ? users.get(id) : undefined; }
export function cartHash(userId: string): string { return JSON.stringify(carts.get(userId)?.items ?? []); }

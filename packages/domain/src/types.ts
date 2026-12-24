export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";
export interface Profile { diet: Diet; allergens: string[]; city: string; budget: number; address?: string; lat?: number; lng?: number; }
export interface User { id: string; profile: Profile; email?: string; passwordHash?: string; }
export interface Restaurant { id: string; name: string; city: string; cuisine: string[]; rating: number; open: boolean; deliveryBaseMinutes: number; description: string; lat?: number; lng?: number; }
export interface Dish { id: string; restaurantId: string; name: string; description: string; price: number; diet: Diet; jainFriendly: boolean; spice: number; allergens: string[]; prepMinutes: number; }
export interface CartItem { dishId: string; quantity: number; }
export interface Cart { maxTotal?: number; userId: string; items: CartItem[]; }
export interface Order { id: string; userId: string; items: CartItem[]; total: number; status: "PLACED" | "ACCEPTED" | "PREPARING" | "OUT_FOR_DELIVERY" | "DELIVERED" | "CANCELLED"; createdAt: number; }
export interface GroupOrder { id: string; ownerId: string; title: string; status: "OPEN" | "PLACED"; members: Array<{ userId: string; displayName: string }>; items: Array<{ id: string; userId: string; dishId: string; quantity: number }>; createdAt: number; orderId?: string; }

import { access, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { dishes, restaurants } from "../../domain/src/store.js";
import type { Dish, Restaurant } from "../../domain/src/types.js";

export async function loadLocalDataset(): Promise<boolean> {
  const directory = resolve(process.env.TWIGGY_DATASET_DIR ?? "data/twiggy_genie_v1");
  const restaurantPath = resolve(directory, "restaurants.json"), dishPath = resolve(directory, "dishes.json");
  try { await Promise.all([access(restaurantPath), access(dishPath)]); } catch { return false; }
  const rawRestaurants = JSON.parse(await readFile(restaurantPath, "utf8"));
  const rawDishes = JSON.parse(await readFile(dishPath, "utf8"));
  const nextRestaurants: Restaurant[] = rawRestaurants.map((r: any) => ({ id: String(r.id), name: r.name, city: r.city, cuisine: Array.isArray(r.cuisine) ? r.cuisine : String(r.cuisine ?? "").split(/[|,;]/).map((x: string) => x.trim()).filter(Boolean), rating: Number(r.rating ?? 0), open: Boolean(r.is_open ?? r.open), deliveryBaseMinutes: Number(r.deliveryBaseMinutes ?? r.delivery_base_minutes ?? 0), description: String(r.description ?? ""), lat: r.lat === undefined ? undefined : Number(r.lat), lng: r.lng === undefined ? undefined : Number(r.lng) }));
  const nextDishes: Dish[] = rawDishes.map((d: any) => ({ id: String(d.id), restaurantId: String(d.restaurant_id ?? d.restaurantId), name: d.name, description: String(d.description ?? ""), price: Number(d.price), diet: d.diet ?? (d.veg_type === "egg" ? "eggetarian" : d.veg_type === "nonveg" ? "nonveg" : "veg"), jainFriendly: Boolean(d.jain_friendly ?? d.jainFriendly), spice: Number(d.spice_level ?? d.spice ?? 0), allergens: Array.isArray(d.allergens) ? d.allergens : String(d.allergens ?? "").split(/[|;,]/).filter(Boolean), prepMinutes: Number(d.prep_minutes ?? d.prepMinutes ?? 15) }));
  restaurants.splice(0, restaurants.length, ...nextRestaurants); dishes.splice(0, dishes.length, ...nextDishes);
  console.log(`Loaded local company dataset (${restaurants.length} restaurants, ${dishes.length} dishes)`); return true;
}

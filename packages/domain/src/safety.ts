import type { Dish, Profile } from "./types.js";

export function validateDishForProfile(dish: Dish, profile: Profile): string | null {
  const canonical = (value: string) => { const key = value.toLowerCase().trim().replace(/[\s-]+/g, "_"); return ({ peanut: "peanut", peanuts: "peanut", egg: "egg", eggs: "egg", tree_nuts: "tree_nut", tree_nut: "tree_nut" } as Record<string, string>)[key] ?? key; };
  const blocked = profile.allergens.find((a) => dish.allergens.some((x) => canonical(x) === canonical(a)));
  if (blocked) return `Dish contains your allergen: ${blocked}`;
  if (profile.diet === "veg" && !["veg", "jain"].includes(dish.diet)) return "Dish does not meet your vegetarian profile";
  if (profile.diet === "jain" && !dish.jainFriendly) return "Dish is not marked Jain-friendly";
  if (profile.diet === "eggetarian" && dish.diet === "nonveg") return "Dish does not meet your eggetarian profile";
  return null;
}

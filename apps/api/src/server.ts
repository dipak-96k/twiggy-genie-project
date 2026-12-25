import "dotenv/config";
import { fetchWithStartupRetry, chatErrorMessage } from "./upstream.js";
import express from "express";
import cors from "cors";
import { randomUUID, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { EventEmitter } from "node:events";
import { z } from "zod";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createUser, carts, confirmations, dishes, groups, orders, restaurants, userForToken, cartHash, users, tokens } from "../../../packages/domain/src/store.js";
import { validateDishForProfile } from "../../../packages/domain/src/safety.js";
import type { Profile } from "../../../packages/domain/src/types.js";
import { initializePersistence, isPersistenceEnabled, persistState } from "../../../packages/database/src/persistence.js";
import { loadLocalDataset } from "../../../packages/database/src/catalog.js";

import { mcpRouter } from "../../mcp/src/router.js";

const port = Number(process.env.PORT ?? process.env.API_PORT ?? 3001);
const localOrigin = "http://127.0.0.1:" + port;
export const app = express();
const orderEvents = new EventEmitter(); orderEvents.setMaxListeners(0);
app.use(cors()); app.use(express.json());
app.use(mcpRouter(localOrigin));
app.use((req, res, next) => {
  if (!isPersistenceEnabled() || !["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return next();
  const send = res.json.bind(res);
  res.json = ((body: unknown) => { if (res.statusCode >= 400) return send(body); void persistState().then(() => send(body)).catch(error => { console.error("Persistence write failed", error); if (!res.headersSent) { res.status(500); send({ error: "Could not persist commerce state" }); } }); return res; }) as typeof res.json;
  next();
});
const profileSchema = z.object({ diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]), allergens: z.array(z.string()).default([]), city: z.string().min(1), budget: z.number().nonnegative(), address: z.string().optional(), lat: z.number().optional(), lng: z.number().optional() });
const scrypt = promisify(scryptCb);
async function hashPassword(password: string) { const salt = randomBytes(16).toString("hex"); const key = await scrypt(password, salt, 64) as Buffer; return `${salt}:${key.toString("hex")}`; }
async function verifyPassword(password: string, stored: string) { const [salt, hex] = stored.split(":"); if (!salt || !hex) return false; const expected = Buffer.from(hex, "hex"); const actual = await scrypt(password, salt, expected.length) as Buffer; return expected.length === actual.length && timingSafeEqual(expected, actual); }
function auth(req: express.Request, res: express.Response, next: express.NextFunction) { const token = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, ""); const user = userForToken(token); if (!user) return res.status(401).json({ error: "Invalid bearer token" }); (req as any).user = user; next(); }
const startedAt = new Date().toISOString();
const cityCenters: Record<string, [number, number]> = { Bengaluru: [12.9716, 77.5946], Mumbai: [19.076, 72.8777], Delhi: [28.6139, 77.209], Hyderabad: [17.385, 78.4867], Chennai: [13.0827, 80.2707], Pune: [18.5204, 73.8567] };
function travelMinutes(restaurant: (typeof restaurants)[number], profile: Profile): number { const target = profile.lat !== undefined && profile.lng !== undefined ? [profile.lat, profile.lng] : cityCenters[profile.city]; if (restaurant.lat === undefined || restaurant.lng === undefined || !target) return restaurant.deliveryBaseMinutes; const rad = Math.PI / 180, dLat = (target[0] - restaurant.lat) * rad, dLng = (target[1] - restaurant.lng) * rad; const a = Math.sin(dLat / 2) ** 2 + Math.cos(restaurant.lat * rad) * Math.cos(target[0] * rad) * Math.sin(dLng / 2) ** 2; const km = 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)); return Math.max(5, Math.ceil(km * 2)); }
function normalizeHinglish(input: string) { let value = input.toLowerCase(); const phrases: Array<[RegExp, string]> = [[/mujhe|मुझे/g, "i want"], [/chahiye|चाहिए/g, "please"], [/bina|बिना/g, "without"], [/moongfali|मूंगफली/g, "peanuts"], [/tez masaledar|तेज मसालेदार|तीखा|मसालेदार|masaledar/g, "spicy"], [/shakahari|शाकाहारी/g, "vegetarian"], [/jain|जैन/g, "jain"], [/jaldi|जल्दी/g, "quick"], [/chicken|चिकन|मुर्गा/g, "chicken"], [/dosa|डोसा/g, "dosa"], [/खाना|खाने/g, "food"], [/चावल/g, "rice"], [/दो/g, "two"], [/rupaye|rupees|रुपये/g, "rupees"], [/kam|कम/g, "less"]]; for (const [pattern, replacement] of phrases) value = value.replace(pattern, replacement); value = value.replace(/(\d+)\s*(?:rupees|rs|₹)?\s*se\s*less/g, "under $1"); value = value.replace(/\bse\s*less\b/g, "under"); return value.replace(/\s+/g, " ").trim(); }
app.get("/health", (_req, res) => res.json({ ok: true, service: "twiggy-commerce", mcpPath: "/mcp", startedAt, revision: process.env.RENDER_GIT_COMMIT }));
app.post("/api/eval/token", (req, res) => { const parsed = profileSchema.safeParse(req.body); if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() }); const { token } = createUser(parsed.data as Profile); return res.status(201).json({ token }); });
app.post("/api/auth/signup", async (req, res) => { const parsed = profileSchema.extend({ email: z.string().email(), password: z.string().min(10) }).safeParse(req.body); if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() }); const email = parsed.data.email.toLowerCase(); if ([...users.values()].some(u => u.email === email)) return res.status(409).json({ error: "An account with this email already exists" }); const { email: _email, password, ...profile } = parsed.data; const result = createUser(profile as Profile, email, await hashPassword(password)); return res.status(201).json({ token: result.token, user: { id: result.user.id, profile: result.user.profile } }); });
app.post("/api/auth/login", async (req, res) => { const parsed = z.object({ email: z.string().email(), password: z.string().min(1) }).safeParse(req.body); if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() }); const user = [...users.values()].find(u => u.email === parsed.data.email.toLowerCase()); if (!user?.passwordHash || !(await verifyPassword(parsed.data.password, user.passwordHash))) return res.status(401).json({ error: "Email or password is incorrect" }); const token = randomUUID(); tokens.set(token, user.id); return res.json({ token, user: { id: user.id, profile: user.profile } }); });
app.get("/api/profile", auth, (req, res) => res.json((req as any).user.profile));
app.get("/api/suggestions", auth, (req, res) => {
  const user = (req as any).user;
  const hour = Number(new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", hourCycle: "h23" }).format(new Date()));
  const period = hour < 11 ? "breakfast" : hour < 16 ? "lunch" : hour < 22 ? "dinner" : "late-night";
  const keywords = hour < 11 ? ["dosa", "idli", "breakfast"] : hour < 16 ? ["meal", "thali", "lunch"] : hour < 22 ? ["dinner", "biryani", "curry"] : ["snack", "roll", "noodles"];
  const restaurantById = new Map(restaurants.map(restaurant => [restaurant.id, restaurant]));
  const suggestions = dishes
    .filter(dish => {
      const restaurant = restaurantById.get(dish.restaurantId);
      return restaurant?.open && restaurant.city.toLowerCase() === user.profile.city.toLowerCase() && dish.price <= user.profile.budget && !validateDishForProfile(dish, user.profile);
    })
    .sort((a, b) => Number(keywords.some(k => b.name.toLowerCase().includes(k))) - Number(keywords.some(k => a.name.toLowerCase().includes(k))))
    .slice(0, 5)
    .map(dish => ({ ...dish, restaurant: restaurantById.get(dish.restaurantId)?.name }));
  res.json({ period, suggestions });
});
app.post("/api/agent/chat", auth, async (req, res) => {
  const parsed = z.object({ text: z.string().min(1), suggestionId: z.string().optional(), confirmationId: z.string().optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const token = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, ""); const text = parsed.data.text.trim(); const lower = normalizeHinglish(text); const userProfile = (req as any).user.profile as Profile;
  const requestedAllergens = ["peanut", "dairy", "soy", "shellfish", "egg", "gluten", "tree_nut"].filter(a => new RegExp(`(?:no|without|allergic to)\\s+(?:${a === "tree_nut" ? "tree nuts?" : a + "s?"})`, "i").test(lower));
  const safetyProfile: Profile = { ...userProfile, allergens: [...new Set([...userProfile.allergens, ...requestedAllergens])], diet: /\bjain\b/.test(lower) ? "jain" : /\b(?:vegetarian|veg)\b/.test(lower) && userProfile.diet !== "jain" ? "veg" : userProfile.diet };
  res.status(200); res.setHeader("Content-Type", "text/event-stream"); res.setHeader("Cache-Control", "no-cache, no-transform"); res.setHeader("Connection", "keep-alive"); res.flushHeaders?.();
  const event = (name: string, data: any) => {
    if (name === "reply") {
      for (const chunk of String(data.text).match(/\S+\s*/g) ?? []) res.write(`event: reply-delta\ndata: ${JSON.stringify({ text: chunk })}\n\n`);
    }
    return res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`); };
  if (/^(?:(?:actually|please)[, ]+)*(?:cancel(?: that| it| checkout)?|never ?mind|stop|no thanks)[.!?]*$/i.test(lower)) {
    const proof = confirmations.get(parsed.data.confirmationId ?? "");
    if (proof && proof.userId === (req as any).user.id && !proof.groupId) {
      confirmations.delete(parsed.data.confirmationId!);
      await persistState();
    }
    event("reply", { text: "Checkout stopped. Your cart is unchanged.", cancelled: true });
    res.end();
    return;
  }
  const client = new Client({ name: "twiggy-genie-web", version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(new URL(process.env.RENDER ? localOrigin + "/mcp" : process.env.MCP_SERVER_URL ?? localOrigin + "/mcp"), { fetch: fetchWithStartupRetry, requestInit: { headers: { Authorization: `Bearer ${token}` } } });
  async function tool<T>(name: string, args: Record<string, unknown> = {}): Promise<T> { event("trace", { tool: name, input: args, state: "running" }); const result: any = await client.callTool({ name, arguments: args }); if (result.isError) throw new Error(result.content?.[0]?.text ?? `${name} failed`); const raw = result.structuredContent?.restaurants ?? result.structuredContent?.json ?? result.structuredContent ?? result.content?.find((x: any) => x.type === "text")?.text; const value = typeof raw === "string" ? JSON.parse(raw) : raw; event("trace", { tool: name, state: "complete", output: value }); return value as T; }
  try {
    await client.connect(transport);
    if (parsed.data.confirmationId && /^(yes|yeah|yep|confirm|place it|order it)(?:,? confirm (?:over budget|over 2000|over budget and over 2000))?[.!]?$/.test(lower)) {
      const placed = await tool<any>("place_order", { confirmationId: parsed.data.confirmationId, budgetConfirmed: /confirm over budget/.test(lower), highValueConfirmed: /over\s*2,?000|above\s*2,?000/.test(lower) });
      event("reply", { text: `Order placed. Your order id is ${placed.id}.`, order: placed, done: true }); res.end(); return;
    }
    if (parsed.data.confirmationId && /^(yes|confirm)\b/.test(lower)) { event("reply", { text: "What change would you like before checkout?", needsClarification: true }); res.end(); return; }
    if (/^(order (food|something)|something to eat|recommend( something)?)\??$/.test(lower)) {
      event("reply", { text: "What dish or cuisine would you like, and do you have a budget or delivery-time limit?", needsClarification: true }); res.end(); return;
    }
    let isAlternative = false;
    let preferenceNote = "";
    const asksUsual = /\b(?:usual|favorite|favourite)\b/.test(lower);
    const quantity = lower.match(/(?:make it|set (?:the )?quantity to|change (?:it|that) to)\s*(\d+|two|three|four)/);
    if (parsed.data.suggestionId) { await tool("add_to_cart", { dishId: parsed.data.suggestionId, quantity: 1 }); }
    else if (lower === "preview cart") { /* The common preview step below reads the current cart. */ }
    else if (asksUsual) {
      const requestedRestaurant = restaurants.find(r => lower.includes(r.name.toLowerCase())); const ownOrders = [...orders.values()].filter(o => o.userId === (req as any).user.id).sort((a, b) => b.createdAt - a.createdAt); const counts = new Map<string, { count: number; last: number }>();
      for (const order of ownOrders) for (const item of order.items) { const dish = dishes.find(d => d.id === item.dishId); if (!dish || (requestedRestaurant && dish.restaurantId !== requestedRestaurant.id)) continue; const old = counts.get(dish.id) ?? { count: 0, last: order.createdAt }; counts.set(dish.id, { count: old.count + item.quantity, last: Math.max(old.last, order.createdAt) }); }
      const preferred = [...counts.entries()].sort((a, b) => b[1].count - a[1].count || b[1].last - a[1].last).map(([dishId]) => dishes.find(d => d.id === dishId)).find((d): d is NonNullable<typeof d> => !!d && !validateDishForProfile(d, safetyProfile));
      if (!preferred) { event("reply", { text: requestedRestaurant ? `I don’t have a safe past order from ${requestedRestaurant.name} to use as your usual yet.` : "I don’t have a safe past order to use as your usual yet. Order something once and I can remember it for next time.", needsClarification: true }); res.end(); return; }
      await tool("add_to_cart", { dishId: preferred.id, quantity: 1 }); preferenceNote = `Based on your past orders, I picked ${preferred.name}. `;
    } else if (quantity) {
      const desired = ({ two: 2, three: 3, four: 4 } as Record<string, number>)[quantity[1]] ?? Number(quantity[1]); const cart = await tool<any>("view_cart"); const first = cart.items?.[0];
      if (!first || cart.items.length !== 1) { event("reply", { text: "Which cart item should I change?", needsClarification: true }); res.end(); return; }
      if (desired === 0) await tool("remove_from_cart", { dishId: first.dishId }); else await tool("add_to_cart", { dishId: first.dishId, replaceDishId: first.dishId, quantity: desired });
    } else if (lower.includes("swap") && lower.includes("less spicy")) {
      const cart = await tool<any>("view_cart"); const term = lower.match(/swap\s+(?:the\s+)?(.+?)\s+(?:for|with)/)?.[1]; const matches = cart.items.filter((i: { dishId: string }) => !term || dishes.find(d => d.id === i.dishId)?.name.toLowerCase().includes(term)); const old = matches.length === 1 ? matches[0] : undefined; if (!old) { event("reply", { text: "Which cart item should I swap?", needsClarification: true }); res.end(); return; }
      const oldDish = dishes.find(d => d.id === old.dishId); const results = await tool<any[]>("search_restaurants", { maxPrice: (oldDish?.price ?? (req as any).user.profile.budget) }); let replacement: any;
      for (const restaurant of results) { const menu = await tool<any>("get_menu", { restaurantId: restaurant.id }); replacement = menu.items.filter((d: any) => d.id !== old.dishId && d.price <= oldDish!.price && d.spice < (oldDish?.spice ?? 99) && !validateDishForProfile(d, safetyProfile)).sort((a: any, b: any) => a.spice - b.spice)[0]; if (replacement) break; }
      if (!replacement) { event("reply", { text: "I couldn’t find a less spicy replacement that fits your profile. I kept the current cart." }); res.end(); return; }
      await tool("add_to_cart", { replaceDishId: old.dishId, dishId: replacement.id, quantity: old.quantity });
    } else {
      const vague = /^(something(?: nice)?|anything|food|dinner|lunch)( please)?\??$/.test(lower);
      if (vague) { event("reply", { text: "What cuisine or dish sounds good? I can also filter by budget, diet, and delivery time.", needsClarification: true }); res.end(); return; }
      const maxPrice = Number(lower.match(/(?:under|below|less than)\s*₹?\s*(\d+)/)?.[1]); const maxEta = Number(lower.match(/(?:in|within|arrives? in)\s*(\d+)\s*minutes?/)?.[1]); const cuisine = lower.includes("chinese") ? "chinese" : undefined;
      const dishTerms = ["prawn", "curry", "paneer", "biryani", "egg", "fried rice", "chicken", "dessert", "dosa", "noodles", "pizza", "burger"].filter(term => lower.includes(term));
      const requestedQuantity = Number(lower.match(/\b(?:order|make it|add)\s+(\d+)\b/)?.[1]) || (/\bfor (?:two|2)\b/.test(lower) ? 2 : 1);
      const cart = await tool<any>("view_cart");
      const limit = Number.isFinite(maxPrice) ? maxPrice : cart.maxTotal;
      const spent = cart.items.reduce((sum: number, i: {dishId: string, quantity: number}) => sum + dishes.find(d => d.id === i.dishId)!.price * i.quantity, 0);
      const restaurantsFound = await tool<any[]>("search_restaurants", { ...(cuisine ? { cuisine } : {}), ...(maxPrice ? { maxPrice } : {}), ...(maxEta ? { maxEtaMinutes: maxEta } : {}) }); let choice: any; let fallbackChoice: any;
      for (const restaurant of restaurantsFound) { const menu = await tool<any>("get_menu", { restaurantId: restaurant.id }); const matchesCommon = (d: any) => (limit === undefined || spent + d.price * requestedQuantity <= limit) && (!maxEta || d.etaMinutes <= maxEta) && (!lower.includes("spicy") || d.spice >= 3) && (!lower.includes("mild") || d.spice <= 2) && !validateDishForProfile(d, safetyProfile); choice = menu.items.find((d: any) => matchesCommon(d) && dishTerms.every(term => d.name.toLowerCase().includes(term))); fallbackChoice ??= menu.items.find((d: any) => matchesCommon(d) && dishTerms.some(term => d.name.toLowerCase().includes(term))); if (choice) break; }
      isAlternative = !choice && Boolean(fallbackChoice); choice ??= fallbackChoice;
      if (!choice) { event("reply", { text: "I couldn’t find a safe menu match for those constraints. What would you like me to relax?", needsClarification: true }); res.end(); return; }
      await tool("add_to_cart", { dishId: choice.id, quantity: requestedQuantity, ...(limit === undefined ? {} : { maxTotal: limit }) });
    }
    const preview = await tool<any>("preview_order");
    const money = (amount: number) => "₹" + amount.toLocaleString("en-IN");
    const items = preview.items.map(({ quantity, dish }: { quantity: number; dish: { name: string; price: number } }) => {
      const unitPrice = quantity > 1 ? ` (${money(dish.price)} each)` : "";
      return `• ${quantity} × ${dish.name}${unitPrice} — ${money(quantity * dish.price)}`;
    });
    const approvals = [preview.overBudget && "over budget", preview.requiresExtraConfirmation && "over 2000"].filter(Boolean);
    const confirmation = approvals.length ? "yes, confirm " + approvals.join(" and ") : "yes";
    const sections = [
      preferenceNote.trim(),
      isAlternative && "I couldn’t find an exact match, so I chose the closest safe alternative.",
      ["Your cart", ...items].join("\n"),
      `Total: ${money(preview.total)}`,
      preview.overBudget && `This exceeds your default budget of ${money(userProfile.budget)}.`,
      preview.requiresExtraConfirmation && "This order is above ₹2,000.",
      `To place the order, reply “${confirmation}”.`
    ];
    event("reply", { text: sections.filter(Boolean).join("\n\n"), confirmationId: preview.confirmationId, requiresExtraConfirmation: preview.requiresExtraConfirmation });
    res.end();
  } catch (error) { event("reply", { text: chatErrorMessage(error) }); res.end(); }
  finally { await client.close().catch(() => undefined); }
});
app.get("/api/restaurants", auth, (req, res) => {
  const user = (req as any).user;
  const cuisine = String(req.query.cuisine ?? "").toLowerCase();
  const minRating = Number(req.query.minRating ?? 0);
  const maxPrice = Number(req.query.maxPrice ?? user.profile.budget);
  const maxEta = Number(req.query.maxEta ?? 999);
  const dishesByRestaurant = new Map<string, typeof dishes>();

  for (const dish of dishes) {
    const menu = dishesByRestaurant.get(dish.restaurantId) ?? [];
    menu.push(dish);
    dishesByRestaurant.set(dish.restaurantId, menu);
  }

  const result = [];
  for (const restaurant of restaurants) {
    if (!restaurant.open || restaurant.city.toLowerCase() !== user.profile.city.toLowerCase()) continue;
    if (restaurant.rating < minRating) continue;
    if (cuisine && !restaurant.cuisine.some(value => value.toLowerCase().includes(cuisine))) continue;

    const travelTime = travelMinutes(restaurant, user.profile);
    let etaMinutes = Number.POSITIVE_INFINITY;
    for (const dish of dishesByRestaurant.get(restaurant.id) ?? []) {
      if (dish.price > maxPrice || validateDishForProfile(dish, user.profile)) continue;
      etaMinutes = Math.min(etaMinutes, dish.prepMinutes + travelTime);
    }
    if (etaMinutes <= maxEta) result.push({ ...restaurant, etaMinutes });
  }

  res.json(result);
});
app.get("/api/restaurants/:id/menu", auth, (req, res) => { const restaurant = restaurants.find(r => r.id === String(req.params.id)); if (!restaurant) return res.status(404).json({ error: "Restaurant not found" }); res.json({ restaurant, items: dishes.filter(d => d.restaurantId === restaurant.id).map(d => ({ ...d, etaMinutes: d.prepMinutes + travelMinutes(restaurant, (req as any).user.profile) })) }); });
app.get("/api/cart", auth, (req, res) => {
  const cart = carts.get((req as any).user.id)!;
  const items = cart.items.map(i => ({ ...i, dish: dishes.find(d => d.id === i.dishId)! }));
  res.json({ ...cart, items, total: items.reduce((sum, i) => sum + i.quantity * i.dish.price, 0) });
});
app.post("/api/cart/items", auth, (req, res) => {
  const body = z.object({ dishId: z.string(), quantity: z.number().int().min(1).max(20).default(1), replaceDishId: z.string().optional(), maxTotal: z.number().nonnegative().optional() }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: body.error.flatten() });
  const { dishId, quantity, replaceDishId, maxTotal } = body.data;
  const user = (req as any).user;
  const cart = carts.get(user.id)!;
  const dish = dishes.find(d => d.id === dishId);
  if (!dish) return res.status(404).json({ error: "Dish not found" });
  const restaurant = restaurants.find(r => r.id === dish.restaurantId);
  if (!restaurant?.open || restaurant.city.toLowerCase() !== user.profile.city.toLowerCase()) return res.status(409).json({ error: "Restaurant unavailable at your location" });
  const error = validateDishForProfile(dish, user.profile);
  if (error) return res.status(403).json({ error });
  if (replaceDishId && !cart.items.some(i => i.dishId === replaceDishId)) return res.status(409).json({ error: "Item no longer in cart" });
  const items = structuredClone(cart.items.filter(i => i.dishId !== replaceDishId));
  const existing = items.find(i => i.dishId === dishId);
  if (existing) existing.quantity += quantity;
  else items.push({ dishId, quantity });
  const limit = maxTotal ?? cart.maxTotal;
  const total = items.reduce((sum, i) => sum + dishes.find(d => d.id === i.dishId)!.price * i.quantity, 0);
  if (limit !== undefined && total > limit) return res.status(409).json({ error: "That change exceeds your requested cart budget of ₹" + limit });
  cart.items = items;
  cart.maxTotal = limit;
  res.json(cart);
});
app.delete("/api/cart/items/:dishId", auth, (req, res) => { const cart = carts.get((req as any).user.id)!; cart.items = cart.items.filter(i => i.dishId !== String(req.params.dishId)); if (!cart.items.length) delete cart.maxTotal; res.json(cart); });
app.post("/api/orders/preview", auth, (req, res) => { const user = (req as any).user; const cart = carts.get(user.id)!; if (!cart.items.length) return res.status(400).json({ error: "Cart is empty" }); const total = cart.items.reduce((n, i) => n + dishes.find(d => d.id === i.dishId)!.price * i.quantity, 0); const confirmationId = randomUUID(); const ttl = Number(process.env.CONFIRMATION_TTL_SECONDS ?? 300) * 1000; confirmations.set(confirmationId, { userId: user.id, cartHash: cartHash(user.id), expiresAt: Date.now() + ttl }); res.json({ confirmationId, expiresInSeconds: ttl / 1000, total, overBudget: total > user.profile.budget, requiresExtraConfirmation: total > 2000, items: cart.items.map(i => ({ ...i, dish: dishes.find(d => d.id === i.dishId) })) }); });
app.post("/api/orders", auth, (req, res) => { const user = (req as any).user; const cart = carts.get(user.id)!; const proof = confirmations.get(req.body?.confirmationId); if (!proof || proof.userId !== user.id || proof.expiresAt < Date.now() || proof.cartHash !== cartHash(user.id)) return res.status(409).json({ error: "Invalid, expired, or stale confirmation id" }); if (!cart.items.length) return res.status(400).json({ error: "Cart is empty" }); const total = cart.items.reduce((n, i) => n + dishes.find(d => d.id === i.dishId)!.price * i.quantity, 0); if (total > user.profile.budget && req.body?.budgetConfirmed !== true) return res.status(409).json({ error: "Explicit approval required above your default budget" }); if (total > 2000 && req.body?.highValueConfirmed !== true) return res.status(409).json({ error: "Orders above ₹2,000 need extra confirmation", requiresHighValueConfirmation: true }); const invalid = cart.items.map(i => dishes.find(d => d.id === i.dishId)!).find(d => validateDishForProfile(d, user.profile) || !restaurants.find(r => r.id === d.restaurantId)?.open); if (invalid) return res.status(409).json({ error: "Cart no longer meets safety or restaurant availability rules" }); confirmations.delete(req.body.confirmationId); const order = { id: randomUUID(), userId: user.id, items: structuredClone(cart.items), total, status: "PLACED" as const, createdAt: Date.now() }; orders.set(order.id, order); orderEvents.emit(order.id, order); cart.items = []; delete cart.maxTotal; res.status(201).json(order); });
function groupHash(groupId: string) { return JSON.stringify(groups.get(groupId)?.items ?? []); }
function groupView(groupId: string, viewerId: string) { const group = groups.get(groupId)!; const items = group.items.map(i => ({ ...i, contributor: group.members.find(m => m.userId === i.userId)?.displayName ?? "Member", dish: dishes.find(d => d.id === i.dishId) })); return { ...group, items, total: items.reduce((sum, i) => sum + (i.dish?.price ?? 0) * i.quantity, 0), canCheckout: group.ownerId === viewerId && group.status === "OPEN" }; }
app.post("/api/groups", auth, (req, res) => { const user = (req as any).user; const title = z.string().trim().min(1).max(80).default("Group order").parse(req.body?.title); const id = randomUUID(); const group = { id, ownerId: user.id, title, status: "OPEN" as const, members: [{ userId: user.id, displayName: user.email?.split("@")[0] ?? "Host" }], items: [], createdAt: Date.now() }; groups.set(id, group); res.status(201).json({ ...groupView(id, user.id), inviteUrl: `${process.env.WEB_BASE_URL ?? "http://localhost:5173"}/?group=${id}` }); });
app.post("/api/groups/:id/join", auth, (req, res) => { const group = groups.get(String(req.params.id)); const user = (req as any).user; if (!group || group.status !== "OPEN") return res.status(404).json({ error: "Open group not found" }); let member = group.members.find(m => m.userId === user.id); if (!member) { member = { userId: user.id, displayName: z.string().trim().max(60).default(user.email?.split("@")[0] ?? "Friend").parse(req.body?.displayName) }; group.members.push(member); } res.json(groupView(group.id, user.id)); });
app.get("/api/groups/:id", auth, (req, res) => { const group = groups.get(String(req.params.id)); const user = (req as any).user; if (!group || !group.members.some(m => m.userId === user.id)) return res.status(404).json({ error: "Group not found" }); res.json(groupView(group.id, user.id)); });
app.post("/api/groups/:id/items", auth, (req, res) => { const group = groups.get(String(req.params.id)); const user = (req as any).user; if (!group || group.status !== "OPEN" || !group.members.some(m => m.userId === user.id)) return res.status(404).json({ error: "Open group not found" }); const parsed = z.object({ dishId: z.string(), quantity: z.number().int().min(1).max(20).default(1) }).safeParse(req.body); if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() }); const dish = dishes.find(d => d.id === parsed.data.dishId); if (!dish) return res.status(404).json({ error: "Dish not found" }); const restaurant = restaurants.find(r => r.id === dish.restaurantId); if (!restaurant?.open) return res.status(409).json({ error: "Restaurant is closed" }); if (restaurant.city.toLowerCase() !== users.get(group.ownerId)?.profile.city.toLowerCase()) return res.status(409).json({ error: "Restaurant does not deliver to the group host's city" }); const safetyError = validateDishForProfile(dish, user.profile); if (safetyError) return res.status(403).json({ error: safetyError }); group.items.push({ id: randomUUID(), userId: user.id, dishId: dish.id, quantity: parsed.data.quantity }); res.json(groupView(group.id, user.id)); });
app.delete("/api/groups/:id/items/:itemId", auth, (req, res) => { const group = groups.get(String(req.params.id)); const user = (req as any).user; if (!group || !group.members.some(m => m.userId === user.id)) return res.status(404).json({ error: "Group not found" }); if (group.status !== "OPEN") return res.status(409).json({ error: "Group order is already closed" }); const item = group.items.find(i => i.id === String(req.params.itemId)); if (!item) return res.status(404).json({ error: "Group item not found" }); if (item.userId !== user.id && group.ownerId !== user.id) return res.status(403).json({ error: "Only the contributor or host can remove this item" }); group.items = group.items.filter(i => i.id !== item.id); res.json(groupView(group.id, user.id)); });
app.post("/api/groups/:id/preview", auth, (req, res) => { const group = groups.get(String(req.params.id)); const user = (req as any).user; if (!group || group.ownerId !== user.id || group.status !== "OPEN") return res.status(403).json({ error: "Only the host can preview an open group order" }); if (!group.items.length) return res.status(400).json({ error: "Group cart is empty" }); const invalid = group.items.find(i => { const itemUser = users.get(i.userId), dish = dishes.find(d => d.id === i.dishId), restaurant = restaurants.find(r => r.id === dish?.restaurantId); return !itemUser || !dish || !!validateDishForProfile(dish, itemUser.profile) || !restaurant?.open || restaurant.city.toLowerCase() !== user.profile.city.toLowerCase(); }); if (invalid) return res.status(409).json({ error: "A group item no longer meets its contributor profile or restaurant availability rules" }); const view = groupView(group.id, user.id); const confirmationId = randomUUID(); const ttl = Number(process.env.CONFIRMATION_TTL_SECONDS ?? 300) * 1000; confirmations.set(confirmationId, { userId: user.id, groupId: group.id, cartHash: groupHash(group.id), expiresAt: Date.now() + ttl }); res.json({ confirmationId, expiresInSeconds: ttl / 1000, total: view.total, requiresExtraConfirmation: view.total > 2000, items: view.items }); });
app.post("/api/groups/:id/place", auth, (req, res) => { const group = groups.get(String(req.params.id)); const user = (req as any).user; const confirmationId = req.body?.confirmationId; const proof = confirmations.get(confirmationId); if (!group || group.ownerId !== user.id || group.status !== "OPEN") return res.status(403).json({ error: "Only the host can place an open group order" }); if (!proof || proof.userId !== user.id || proof.groupId !== group.id || proof.expiresAt < Date.now() || proof.cartHash !== groupHash(group.id)) return res.status(409).json({ error: "Invalid, expired, or stale group confirmation" }); const total = group.items.reduce((sum, i) => sum + dishes.find(d => d.id === i.dishId)!.price * i.quantity, 0); if (total > 2000 && req.body?.highValueConfirmed !== true) return res.status(409).json({ error: "Group orders above ₹2,000 need extra confirmation", requiresHighValueConfirmation: true }); const order = { id: randomUUID(), userId: user.id, items: group.items.map(i => ({ dishId: i.dishId, quantity: i.quantity })), total, status: "PLACED" as const, createdAt: Date.now() }; orders.set(order.id, order); orderEvents.emit(order.id, order); group.status = "PLACED"; group.orderId = order.id; confirmations.delete(confirmationId); res.status(201).json({ order, group: groupView(group.id, user.id) }); });
app.get("/api/orders/:id", auth, (req, res) => { const order = orders.get(String(req.params.id)); if (!order || order.userId !== (req as any).user.id) return res.status(404).json({ error: "Order not found" }); res.json(order); });
app.get("/api/orders/:id/events", auth, (req, res) => { const orderId = String(req.params.id); const order = orders.get(orderId); if (!order || order.userId !== (req as any).user.id) return res.status(404).json({ error: "Order not found" }); res.status(200); res.setHeader("Content-Type", "text/event-stream"); res.setHeader("Cache-Control", "no-cache, no-transform"); res.setHeader("Connection", "keep-alive"); res.flushHeaders?.(); const send = (value: typeof order) => res.write(`event: order-status\ndata: ${JSON.stringify({ id: value.id, status: value.status, updatedAt: Date.now() })}\n\n`); send(order); if (["DELIVERED", "CANCELLED"].includes(order.status)) { res.end(); return; } const listener = (value: typeof order) => { send(value); if (["DELIVERED", "CANCELLED"].includes(value.status)) { orderEvents.off(orderId, listener); res.end(); } }; orderEvents.on(orderId, listener); req.on("close", () => orderEvents.off(orderId, listener)); });
app.post("/api/orders/:id/cancel", auth, (req, res) => { const order = orders.get(String(req.params.id)); if (!order || order.userId !== (req as any).user.id) return res.status(404).json({ error: "Order not found" }); if (["OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"].includes(order.status)) return res.status(409).json({ error: "Order can no longer be cancelled" }); order.status = "CANCELLED"; orderEvents.emit(order.id, order); res.json(order); });
function advanceOrders() { const next: Record<string, "ACCEPTED" | "PREPARING" | "OUT_FOR_DELIVERY" | "DELIVERED"> = { PLACED: "ACCEPTED", ACCEPTED: "PREPARING", PREPARING: "OUT_FOR_DELIVERY", OUT_FOR_DELIVERY: "DELIVERED" }; return [...orders.values()].filter(o => next[o.status]).map(o => { o.status = next[o.status]; orderEvents.emit(o.id, o); return o; }); }

const simulatorInterval = Number(process.env.SIMULATOR_INTERVAL_MS ?? 15000);
if (simulatorInterval > 0) { const timer = setInterval(() => { const changed = advanceOrders(); if (changed.length) void persistState().catch(error => console.error("Simulator persistence failed", error)); }, simulatorInterval); timer.unref(); }
if (process.env.NODE_ENV !== "test") void (async () => { await loadLocalDataset(); await initializePersistence(); app.listen(port, () => console.log(`Commerce API listening on ${port}`)); })().catch(error => { console.error("Persistence initialization failed", error); process.exitCode = 1; });

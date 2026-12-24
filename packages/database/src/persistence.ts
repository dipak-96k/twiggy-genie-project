import "dotenv/config";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { carts, confirmations, dishes, groups, orders, restaurants, tokens, users } from "../../domain/src/store.js";
import type { Cart, Dish, Order, Restaurant, User } from "../../domain/src/types.js";

const pool = process.env.DATABASE_URL ? new Pool({ connectionString: process.env.DATABASE_URL }) : null;
let ready = false;

export async function initializePersistence(): Promise<void> {
  if (!pool || ready) return;
  await pool.query(await readFile(new URL("./schema.sql", import.meta.url), "utf8"));
  const catalog = await pool.query("SELECT COUNT(*)::int AS count FROM restaurants");
  if (catalog.rows[0].count === 0) {
    for (const r of restaurants) await pool.query("INSERT INTO restaurants(id,name,city,cuisine,rating,open,delivery_base_minutes,description,lat,lng) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)", [r.id, r.name, r.city, JSON.stringify(r.cuisine), r.rating, r.open, r.deliveryBaseMinutes, r.description, r.lat ?? null, r.lng ?? null]);
    for (const d of dishes) await pool.query("INSERT INTO dishes(id,restaurant_id,name,description,price,diet,jain_friendly,spice,allergens,prep_minutes) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)", [d.id, d.restaurantId, d.name, d.description, d.price, d.diet, d.jainFriendly, d.spice, JSON.stringify(d.allergens), d.prepMinutes]);
  }
  const locatedRestaurants = restaurants.filter(r => r.lat !== undefined && r.lng !== undefined);
  if (locatedRestaurants.length) {
    await pool.query(
      "UPDATE restaurants AS stored SET lat = COALESCE(stored.lat, source.lat), lng = COALESCE(stored.lng, source.lng) FROM unnest($1::text[], $2::numeric[], $3::numeric[]) AS source(id, lat, lng) WHERE stored.id = source.id AND (stored.lat IS NULL OR stored.lng IS NULL)",
      [locatedRestaurants.map(r => r.id), locatedRestaurants.map(r => r.lat), locatedRestaurants.map(r => r.lng)]
    );
  }
  const [userRows, tokenRows, restaurantRows, dishRows, cartRows, orderRows, confirmationRows, groupRows] = await Promise.all([
    pool.query("SELECT id,profile,email,password_hash FROM users"), pool.query("SELECT token,user_id FROM auth_tokens"),
    pool.query("SELECT id,name,city,cuisine,rating,open,delivery_base_minutes,description,lat,lng FROM restaurants"),
    pool.query("SELECT id,restaurant_id,name,description,price,diet,jain_friendly,spice,allergens,prep_minutes FROM dishes"),
    pool.query("SELECT user_id,items,max_total FROM carts"), pool.query("SELECT id,user_id,items,total,status,created_at FROM orders"), pool.query("SELECT id,user_id,cart_hash,extract(epoch from expires_at)*1000 AS expires_at,group_id FROM confirmations"), pool.query("SELECT id,owner_id,title,status,members,items,order_id,created_at FROM group_orders")
  ]);
  for (const m of [users, tokens, carts, orders, confirmations, groups]) m.clear();
  if (restaurantRows.rowCount) {
    restaurants.splice(0, restaurants.length, ...restaurantRows.rows.map((r): Restaurant => ({ id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, rating: Number(r.rating), open: r.open, deliveryBaseMinutes: r.delivery_base_minutes, description: r.description, lat: r.lat === null ? undefined : Number(r.lat), lng: r.lng === null ? undefined : Number(r.lng) })));
    dishes.splice(0, dishes.length, ...dishRows.rows.map((d): Dish => ({ id: d.id, restaurantId: d.restaurant_id, name: d.name, description: d.description, price: Number(d.price), diet: d.diet, jainFriendly: d.jain_friendly, spice: d.spice, allergens: d.allergens, prepMinutes: d.prep_minutes })));
  }
  for (const r of userRows.rows) users.set(r.id, { id: r.id, profile: r.profile, ...(r.email ? { email: r.email } : {}), ...(r.password_hash ? { passwordHash: r.password_hash } : {}) } as User);
  for (const r of tokenRows.rows) tokens.set(r.token, r.user_id);
  for (const r of cartRows.rows) carts.set(r.user_id, { userId: r.user_id, items: r.items, maxTotal: r.max_total == null ? undefined : Number(r.max_total) } as Cart);
  for (const r of orderRows.rows) orders.set(r.id, { id: r.id, userId: r.user_id, items: r.items, total: Number(r.total), status: r.status, createdAt: new Date(r.created_at).getTime() } as Order);
  for (const r of confirmationRows.rows) confirmations.set(r.id, { userId: r.user_id, cartHash: r.cart_hash, expiresAt: Number(r.expires_at), ...(r.group_id ? { groupId: r.group_id } : {}) });
  for (const r of groupRows.rows) groups.set(r.id, { id: r.id, ownerId: r.owner_id, title: r.title, status: r.status, members: r.members, items: r.items, createdAt: new Date(r.created_at).getTime(), ...(r.order_id ? { orderId: r.order_id } : {}) });
  ready = true;
  console.log(`Postgres persistence ready (${users.size} users, ${restaurants.length} restaurants, ${dishes.length} dishes)`);
}

let pendingWrite = Promise.resolve();
export function persistState(): Promise<void> {
  const write = pendingWrite.then(writeState);
  pendingWrite = write.catch(() => {});
  return write;
}

async function writeState(): Promise<void> {
  if (!pool) return;
  await initializePersistence();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const u of users.values()) await client.query("INSERT INTO users(id,profile,email,password_hash) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO UPDATE SET profile=EXCLUDED.profile,email=EXCLUDED.email,password_hash=EXCLUDED.password_hash", [u.id, JSON.stringify(u.profile), u.email ?? null, u.passwordHash ?? null]);
    for (const [token, userId] of tokens) await client.query("INSERT INTO auth_tokens(token,user_id) VALUES($1,$2) ON CONFLICT(token) DO NOTHING", [token, userId]);
    for (const [userId, cart] of carts) await client.query("INSERT INTO carts(user_id,items,max_total) VALUES($1,$2,$3) ON CONFLICT(user_id) DO UPDATE SET items=EXCLUDED.items,max_total=EXCLUDED.max_total", [userId, JSON.stringify(cart.items), cart.maxTotal ?? null]);
    for (const o of orders.values()) await client.query("INSERT INTO orders(id,user_id,items,total,status,created_at) VALUES($1,$2,$3,$4,$5,to_timestamp($6/1000.0)) ON CONFLICT(id) DO UPDATE SET items=EXCLUDED.items,total=EXCLUDED.total,status=EXCLUDED.status", [o.id, o.userId, JSON.stringify(o.items), o.total, o.status, o.createdAt]);
    await client.query("DELETE FROM confirmations");
    for (const [id, c] of confirmations) await client.query("INSERT INTO confirmations(id,user_id,cart_hash,expires_at,group_id) VALUES($1,$2,$3,to_timestamp($4/1000.0),$5)", [id, c.userId, c.cartHash, c.expiresAt, c.groupId ?? null]);
    for (const g of groups.values()) await client.query("INSERT INTO group_orders(id,owner_id,title,status,members,items,order_id,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,to_timestamp($8/1000.0)) ON CONFLICT(id) DO UPDATE SET status=EXCLUDED.status,members=EXCLUDED.members,items=EXCLUDED.items,order_id=EXCLUDED.order_id", [g.id, g.ownerId, g.title, g.status, JSON.stringify(g.members), JSON.stringify(g.items), g.orderId ?? null, g.createdAt]);
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
}

export function isPersistenceEnabled(): boolean { return !!pool; }

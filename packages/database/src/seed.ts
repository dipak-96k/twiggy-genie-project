import "dotenv/config";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { Pool } from "pg";
import { restaurants, dishes } from "../../domain/src/store.js";

if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL before seeding");
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
await pool.query(await readFile(new URL("./schema.sql", import.meta.url), "utf8"));
const inputDir = process.argv[2];
let rs: any[] = restaurants, ds: any[] = dishes;
if (inputDir) {
  const loadRows = async (kind: "restaurants" | "dishes") => {
    const jsonPath = `${inputDir}/${kind}.json`, csvPath = `${inputDir}/${kind}.csv`;
    if (existsSync(jsonPath)) { const parsed = JSON.parse(await readFile(jsonPath, "utf8")); return parsed[kind] ?? parsed.data ?? parsed; }
    if (!existsSync(csvPath)) throw new Error(`Expected ${jsonPath} or ${csvPath}`);
    return parseCsv(await readFile(csvPath, "utf8"));
  };
  rs = (await loadRows("restaurants")).map((r: any) => ({ ...r, cuisine: Array.isArray(r.cuisine) ? r.cuisine : String(r.cuisine ?? "").split(/[|,;]/).map((x: string) => x.trim()).filter(Boolean), open: r.is_open ?? r.open ?? true, deliveryBaseMinutes: r.deliveryBaseMinutes ?? r.delivery_base_minutes ?? 0, description: r.description ?? "", lat: r.lat === undefined ? null : Number(r.lat), lng: r.lng === undefined ? null : Number(r.lng) }));
  ds = (await loadRows("dishes")).map((d: any) => ({ ...d, restaurantId: d.restaurantId ?? d.restaurant_id, diet: d.diet ?? (d.veg_type === "egg" ? "eggetarian" : d.veg_type === "nonveg" ? "nonveg" : d.veg === false ? "nonveg" : "veg"), jainFriendly: d.jainFriendly ?? d.jain_friendly ?? false, spice: d.spice ?? d.spiceLevel ?? d.spice_level ?? 0, prepMinutes: d.prepMinutes ?? d.prep_time ?? 15, allergens: Array.isArray(d.allergens) ? d.allergens : String(d.allergens ?? "").split(/[|;,]/).map((x: string) => x.trim()).filter(Boolean) }));
}
await pool.query("BEGIN");
try {
  if (inputDir) await pool.query("TRUNCATE TABLE dishes, restaurants CASCADE");
  for (const r of rs) await pool.query(`INSERT INTO restaurants(id,name,city,cuisine,rating,open,delivery_base_minutes,description,lat,lng) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(id) DO UPDATE SET name=EXCLUDED.name,city=EXCLUDED.city,cuisine=EXCLUDED.cuisine,rating=EXCLUDED.rating,open=EXCLUDED.open,delivery_base_minutes=EXCLUDED.delivery_base_minutes,description=EXCLUDED.description,lat=EXCLUDED.lat,lng=EXCLUDED.lng`, [r.id, r.name, r.city, JSON.stringify(r.cuisine ?? []), r.rating, r.open ?? true, r.deliveryBaseMinutes ?? 25, r.description ?? "", r.lat ?? null, r.lng ?? null]);
  for (const d of ds) await pool.query(`INSERT INTO dishes(id,restaurant_id,name,description,price,diet,jain_friendly,spice,allergens,prep_minutes) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(id) DO UPDATE SET restaurant_id=EXCLUDED.restaurant_id,name=EXCLUDED.name,description=EXCLUDED.description,price=EXCLUDED.price,diet=EXCLUDED.diet,jain_friendly=EXCLUDED.jain_friendly,spice=EXCLUDED.spice,allergens=EXCLUDED.allergens,prep_minutes=EXCLUDED.prep_minutes`, [d.id, d.restaurantId, d.name, d.description ?? "", d.price, d.diet, d.jainFriendly, d.spice, JSON.stringify(d.allergens), d.prepMinutes]);
  await pool.query("COMMIT"); console.log(`Seeded ${rs.length} restaurants and ${ds.length} dishes`);
} catch (e) { await pool.query("ROLLBACK"); throw e; } finally { await pool.end(); }

function parseCsv(source: string): Record<string, any>[] {
  const rows: string[][] = []; let row: string[] = [], field = "", quoted = false;
  for (let i = 0; i < source.length; i++) { const c = source[i]; if (quoted) { if (c === '"' && source[i + 1] === '"') { field += '"'; i++; } else if (c === '"') quoted = false; else field += c; } else if (c === '"') quoted = true; else if (c === ",") { row.push(field); field = ""; } else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; } else if (c !== "\r") field += c; }
  if (field || row.length) { row.push(field); rows.push(row); }
  const headers = (rows.shift() ?? []).map(x => x.trim());
  return rows.filter(r => r.some(Boolean)).map(r => Object.fromEntries(headers.map((h, i) => { const v = (r[i] ?? "").trim(); if (["cuisine", "allergens"].includes(h)) { try { return [h, JSON.parse(v)]; } catch { return [h, v.split(/[|;]/).map(x => x.trim()).filter(Boolean)]; } } if (["rating", "price", "spice", "spiceLevel", "spice_level", "prepMinutes", "prep_time", "deliveryBaseMinutes", "delivery_base_minutes", "lat", "lng"].includes(h)) return [h, Number(v)]; if (["open", "is_open", "jainFriendly", "jain_friendly", "veg"].includes(h)) return [h, v.toLowerCase() === "true" || v === "1"]; return [h, v]; })));
}

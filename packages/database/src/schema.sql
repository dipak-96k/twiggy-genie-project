CREATE TABLE IF NOT EXISTS users (id text PRIMARY KEY, profile jsonb NOT NULL, email text UNIQUE, password_hash text, created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE users ADD COLUMN IF NOT EXISTS email text UNIQUE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash text;
CREATE TABLE IF NOT EXISTS auth_tokens (token text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS restaurants (id text PRIMARY KEY, name text NOT NULL, city text NOT NULL, cuisine jsonb NOT NULL, rating numeric NOT NULL, open boolean NOT NULL, delivery_base_minutes integer NOT NULL, description text NOT NULL, lat numeric, lng numeric);
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS lat numeric;
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS lng numeric;
CREATE TABLE IF NOT EXISTS dishes (id text PRIMARY KEY, restaurant_id text NOT NULL REFERENCES restaurants(id), name text NOT NULL, description text NOT NULL, price numeric NOT NULL, diet text NOT NULL, jain_friendly boolean NOT NULL, spice integer NOT NULL, allergens jsonb NOT NULL, prep_minutes integer NOT NULL);
CREATE TABLE IF NOT EXISTS carts (user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, items jsonb NOT NULL DEFAULT '[]'::jsonb);
CREATE TABLE IF NOT EXISTS orders (id text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id), items jsonb NOT NULL, total numeric NOT NULL, status text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS confirmations (id text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id), cart_hash text NOT NULL, expires_at timestamptz NOT NULL, group_id text);
ALTER TABLE confirmations ADD COLUMN IF NOT EXISTS group_id text;
CREATE TABLE IF NOT EXISTS group_orders (id text PRIMARY KEY, owner_id text NOT NULL REFERENCES users(id), title text NOT NULL, status text NOT NULL, members jsonb NOT NULL, items jsonb NOT NULL, order_id text, created_at timestamptz NOT NULL DEFAULT now());

ALTER TABLE carts ADD COLUMN IF NOT EXISTS max_total numeric;

// The demo shop database: 1,284 customers and their orders, generated without randomness so every
// run is the same. Names are made up; every email ends in @example.com (INV-12).
import { DatabaseSync } from "node:sqlite";

export const CUSTOMERS = 1284;
export const ORDERS = 3917;

const FIRST = ["Olivia", "Liam", "Emma", "Noah", "Ava", "Lucas", "Mia", "Ethan", "Zoe", "Omar", "Lena", "Hugo", "Iris", "Theo", "Nina", "Ravi", "Sara", "Jonas", "Elif", "Kenji"];
const LAST = ["Brown", "Garcia", "Novak", "Silva", "Kowalski", "Jensen", "Moreau", "Rossi", "Tanaka", "Okafor", "Larsen", "Meyer", "Haddad", "Costa", "Ivers", "Quinn", "Duarte"];
const CITIES = ["Lisbon", "Prague", "Leeds", "Lyon", "Porto", "Gdansk", "Malmo", "Utrecht", "Bilbao", "Graz"];
const STATUS = ["paid", "paid", "paid", "shipped", "refunded", "pending"];
const DAY = 86_400_000;
const START = Date.UTC(2025, 0, 1);

export function writeShopDb(path: string): void {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, city TEXT, created_at TEXT);
    CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customers(id), total_cents INTEGER, status TEXT, created_at TEXT);
  `);
  const customer = db.prepare("INSERT INTO customers (id, name, email, city, created_at) VALUES (?, ?, ?, ?, ?)");
  const order = db.prepare("INSERT INTO orders (id, customer_id, total_cents, status, created_at) VALUES (?, ?, ?, ?, ?)");
  db.exec("BEGIN");
  for (let id = 1; id <= CUSTOMERS; id++) {
    const first = FIRST[id % FIRST.length]!;
    const last = LAST[(id * 7) % LAST.length]!;
    const email = `${first}.${last}.${id}@example.com`.toLowerCase();
    customer.run(id, `${first} ${last}`, email, CITIES[(id * 3) % CITIES.length]!, new Date(START + id * 0.4 * DAY).toISOString().slice(0, 10));
  }
  for (let id = 1; id <= ORDERS; id++) {
    const who = ((id * 389) % CUSTOMERS) + 1;
    order.run(id, who, 500 + ((id * 7919) % 24_000), STATUS[id % STATUS.length]!, new Date(START + id * 0.17 * DAY).toISOString().slice(0, 10));
  }
  db.exec("COMMIT");
  db.close();
}

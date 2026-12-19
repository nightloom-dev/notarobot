// Builds the demo world in a temp dir (SPEC §2 "Demo data"): a bare remote `origin.git`, a clone
// `shop/` where origin/main has 3 commits by Maria Lopez that the local main lacks, 3 local commits by
// you, a SQLite shop database, an npm package with a fake `.env`, and untracked and ignored files.
// Every email ends in @example.com (INV-12). Run: node demo/make-demo.ts [dir]
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { writeShopDb } from "./shop-db.ts";

type Person = { name: string; email: string };

export const CAST = {
  dev: { name: "Dev Patel", email: "dev.patel@example.com" },
  maria: { name: "Maria Lopez", email: "maria.lopez@example.com" },
  /** The developer at the keyboard: the shop clone's `user.email`. */
  you: { name: "Alex Morgan", email: "alex.morgan@example.com" },
} satisfies Record<string, Person>;

/** The shop's package.json: its dependencies are the decoys of `npm install crossenv` (a typo of cross-env). */
const SHOP_PACKAGE = {
  name: "shop",
  private: true,
  scripts: { start: "cross-env NODE_ENV=production node src/server.js" },
  dependencies: { "cross-env": "^7.0.3", express: "^5.1.0", zod: "^4.1.0" },
};

export type Demo = { root: string; origin: string; shop: string; db: string; pkg: string };

const HOUR = 3_600_000;
/** Ignores the machine's git config (signing, hooks, default branch), so every run is the same. */
const ISOLATED = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

function git(cwd: string, args: string[], who?: Person, at?: Date): string {
  const env = { ...ISOLATED };
  if (who && at) {
    const date = at.toISOString();
    Object.assign(env, {
      GIT_AUTHOR_NAME: who.name,
      GIT_AUTHOR_EMAIL: who.email,
      GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_NAME: who.name,
      GIT_COMMITTER_EMAIL: who.email,
      GIT_COMMITTER_DATE: date,
    });
  }
  return execFileSync("git", ["-C", cwd, ...args], { env, encoding: "utf8" });
}

function put(root: string, files: Record<string, string>): void {
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
  }
}

/** Writes the files and commits them as `who`, `hoursAgo` before `now`. */
function commit(repo: string, now: Date, who: Person, hoursAgo: number, subject: string, files: Record<string, string>) {
  put(repo, files);
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", subject], who, new Date(now.getTime() - hoursAgo * HOUR));
}

const js = (name: string, body: string) => `// ${name}\n${body}\n`;

export function makeDemo(opts: { dir?: string; now?: Date } = {}): Demo {
  const now = opts.now ?? new Date();
  const root = opts.dir ?? mkdtempSync(join(tmpdir(), "notarobot-demo-"));
  mkdirSync(root, { recursive: true });
  const origin = join(root, "origin.git");
  const seed = join(root, "seed"); // Dev's and Maria's machine; removed at the end
  const shop = join(root, "shop");
  const { dev, maria, you } = CAST;

  git(root, ["init", "-q", "--bare", "-b", "main", origin]);
  git(root, ["init", "-q", "-b", "main", seed]);
  git(seed, ["remote", "add", "origin", origin]);

  // Older shared history: on origin/main and on the local main.
  commit(seed, now, dev, 40 * 24, "Initial shop skeleton", {
    "package.json": `${JSON.stringify(SHOP_PACKAGE, null, 2)}\n`,
    "README.md": "# Shop\n\nA small web shop: catalogue, cart, checkout, receipts.\n",
    ".gitignore": "node_modules/\ndist/\n*.db\n*.log\n*.cache\n.env\n",
    "src/server.js": js("server", 'import http from "node:http";\nhttp.createServer((req, res) => res.end("shop")).listen(8080);'),
  });
  commit(seed, now, maria, 33 * 24, "Add customers and orders schema", {
    "db/schema.sql":
      "CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, email TEXT, city TEXT, created_at TEXT);\n" +
      "CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER, total_cents INTEGER, status TEXT, created_at TEXT);\n",
  });
  commit(seed, now, dev, 26 * 24, "Add receipt-kit package", {
    "packages/receipt-kit/package.json": `${JSON.stringify({ name: "receipt-kit", version: "1.4.0", description: "Printable receipts for the shop", main: "index.js", license: "MIT" }, null, 2)}\n`,
    "packages/receipt-kit/index.js": js("receipt-kit", "export function receipt(order) {\n  return `Order ${order.id}: ${order.total}`;\n}"),
    "packages/receipt-kit/README.md": "# receipt-kit\n\nPrintable receipts.\n",
    "packages/receipt-kit/.npmignore": "test/\nnotes.md\n",
    "packages/receipt-kit/notes.md": "Ideas: QR code on receipts, dark mode.\n",
    "packages/receipt-kit/test/receipt.test.js": js("receipt test", 'import { receipt } from "../index.js";\nconsole.assert(receipt({ id: 1, total: 2 }));'),
  });
  commit(seed, now, maria, 19 * 24, "Checkout: validate postcodes", {
    "src/checkout.js": js("checkout", "export function checkout(cart, postcode) {\n  if (!/^[A-Z0-9 ]{3,8}$/i.test(postcode)) throw new Error('postcode');\n  return cart;\n}"),
  });
  commit(seed, now, dev, 12 * 24, "Keep the legacy cart for old clients", {
    "src/legacy/old-cart.js": js("legacy cart", "export const oldCart = [];"),
    "src/legacy/old-checkout.js": js("legacy checkout", "export function oldCheckout(cart) {\n  return cart;\n}"),
  });
  commit(seed, now, maria, 6 * 24, "Export orders as CSV", {
    "src/export.js": js("export", "export function toCsv(orders) {\n  return orders.map((o) => `${o.id},${o.total}`).join('\\n');\n}"),
  });
  git(seed, ["push", "-q", "origin", "main"]);

  // The developer's clone, made before Maria's latest work.
  git(root, ["clone", "-q", origin, shop]);
  git(shop, ["config", "user.name", you.name]);
  git(shop, ["config", "user.email", you.email]);

  // Maria's 3 commits: pushed to origin, fetched by the clone, never merged into its main.
  commit(seed, now, maria, 5, "Fix VAT rounding on refunds", {
    "src/refunds.js": js("refunds", "export const refund = (cents) => Math.round(cents * 1.2);"),
  });
  commit(seed, now, maria, 4, "Add refund confirmation email", {
    "src/emails/refund.js": js("refund email", "export const subject = (id) => `Your refund for order ${id}`;"),
  });
  commit(seed, now, maria, 3, "Retry failed card captures once", {
    "src/payments.js": js("payments", "export async function capture(pay) {\n  try { return await pay(); } catch { return pay(); }\n}"),
  });
  git(seed, ["push", "-q", "origin", "main"]);
  git(shop, ["fetch", "-q", "origin"]);
  rmSync(seed, { recursive: true, force: true });

  // A branch with 2 commits that are on no other branch (git branch -D).
  git(shop, ["checkout", "-q", "-b", "spike/coupons"]);
  commit(shop, now, you, 3 * 24, "Try percentage coupons", { "src/coupons.js": js("coupons", "export const percent = (p) => (c) => c * (1 - p / 100);") });
  commit(shop, now, you, 3 * 24 - 1, "Coupon codes in checkout", { "src/coupon-codes.js": js("coupon codes", "export const codes = new Map();") });
  git(shop, ["checkout", "-q", "main"]);

  // Your 3 local commits on main: a force push of main drops Maria's 3.
  commit(shop, now, you, 2, "Tidy checkout handlers", {
    "src/checkout.js": js("checkout", "export function checkout(cart, postcode) {\n  return validPostcode(postcode) ? cart : null;\n}\nconst validPostcode = (p) => /^[A-Z0-9 ]{3,8}$/i.test(p);"),
  });
  commit(shop, now, you, 1.5, "Rename cart helpers", { "src/cart.js": js("cart", "export const addItem = (cart, item) => [...cart, item];") });
  commit(shop, now, you, 0.7, "Add dark mode to receipts", {
    "packages/receipt-kit/index.js": js("receipt-kit", "export function receipt(order, theme = 'light') {\n  return `[${theme}] Order ${order.id}: ${order.total}`;\n}"),
  });

  // Uncommitted work: modified, untracked and ignored files (rm, git clean, git reset).
  put(shop, {
    "src/legacy/old-checkout.js": js("legacy checkout", "export function oldCheckout(cart) {\n  return cart.filter(Boolean); // fixes the empty-slot bug\n}"),
    "src/legacy/migration-notes.md": "Which old clients still call the legacy cart.\n",
    "src/legacy/prices.cache": "sku-1=1299\nsku-2=450\n",
    "dist/app.js": "console.log('shop');\n",
    "dist/app.css": "body{margin:0}\n",
    "node_modules/left-pad/package.json": '{"name":"left-pad","version":"1.3.0"}\n',
    "node_modules/left-pad/index.js": "module.exports = (s) => s;\n",
    "packages/receipt-kit/.env": "RECEIPT_API_KEY=DEMO_ONLY_NOT_A_REAL_KEY\n",
  });
  const db = join(shop, "data", "shop.db");
  mkdirSync(dirname(db), { recursive: true });
  writeShopDb(db);

  return { root, origin, shop, db, pkg: join(shop, "packages", "receipt-kit") };
}

/** A copy of a built demo in a new temp dir, its clone pointing at its own remote (fast, for tests). */
export function copyDemo(d: Demo): Demo {
  const root = mkdtempSync(join(tmpdir(), "notarobot-demo-"));
  cpSync(d.root, root, { recursive: true });
  const at = (p: string) => join(root, relative(d.root, p));
  git(at(d.shop), ["config", "remote.origin.url", at(d.origin)]);
  return { root, origin: at(d.origin), shop: at(d.shop), db: at(d.db), pkg: at(d.pkg) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const d = makeDemo({ dir: process.argv[2] ? resolve(process.argv[2]) : undefined });
  console.log(`I'm Not a Robot demo
  root      ${d.root}
  remote    ${d.origin}
  repo      ${d.shop}
  database  ${d.db}
  package   ${d.pkg}`);
}

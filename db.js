'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'mrdiy.db');

/**
 * SHA-1 password hashing as specified in the project requirements.
 * Note: For real-world production deployments, migrate to scrypt/Argon2/bcrypt with per-user salts.
 */
function hashPasswordSHA1(password) {
  return crypto.createHash('sha1').update(String(password)).digest('hex');
}

function generateSessionToken() {
  return crypto.randomBytes(32).toString('hex');
}

function makeSlug(text) {
  return String(text || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function initDatabase() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const db = new DatabaseSync(DB_PATH);

  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      contact_no TEXT NOT NULL,
      address TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('user', 'admin')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      slug TEXT NOT NULL UNIQUE,
      description TEXT DEFAULT '',
      icon TEXT DEFAULT 'tools',
      image_url TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      sku TEXT UNIQUE,
      description TEXT DEFAULT '',
      price REAL NOT NULL CHECK(price >= 0),
      discount_percent REAL NOT NULL DEFAULT 0 CHECK(discount_percent >= 0 AND discount_percent <= 95),
      stock INTEGER NOT NULL DEFAULT 0 CHECK(stock >= 0),
      image_url TEXT DEFAULT '',
      is_featured INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE RESTRICT
    );

    CREATE TABLE IF NOT EXISTS discounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE COLLATE NOCASE,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      discount_type TEXT NOT NULL CHECK(discount_type IN ('percent', 'fixed')),
      discount_value REAL NOT NULL CHECK(discount_value > 0),
      min_order_amount REAL NOT NULL DEFAULT 0 CHECK(min_order_amount >= 0),
      category_id INTEGER,
      is_active INTEGER NOT NULL DEFAULT 1,
      valid_until TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_number TEXT NOT NULL UNIQUE,
      user_id INTEGER,
      customer_name TEXT NOT NULL,
      customer_email TEXT NOT NULL,
      contact_no TEXT NOT NULL,
      shipping_address TEXT NOT NULL,
      subtotal REAL NOT NULL DEFAULT 0,
      item_discount_total REAL NOT NULL DEFAULT 0,
      coupon_code TEXT,
      coupon_discount REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending', 'Confirmed', 'Packed', 'Shipped', 'Delivered', 'Cancelled')),
      payment_method TEXT NOT NULL DEFAULT 'Cash on Delivery',
      placed_by_role TEXT NOT NULL DEFAULT 'user',
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL,
      product_id INTEGER,
      product_name TEXT NOT NULL,
      unit_price REAL NOT NULL,
      discount_percent REAL NOT NULL DEFAULT 0,
      final_unit_price REAL NOT NULL,
      quantity INTEGER NOT NULL CHECK(quantity > 0),
      line_total REAL NOT NULL,
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS blogs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      category TEXT NOT NULL,
      excerpt TEXT NOT NULL,
      content TEXT NOT NULL,
      author TEXT NOT NULL,
      image_url TEXT NOT NULL,
      meta_keywords TEXT DEFAULT '',
      read_time TEXT NOT NULL DEFAULT '6 min read',
      published_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);
    CREATE INDEX IF NOT EXISTS idx_products_featured ON products(is_featured);
    CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
    CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
    CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
  `);

  seedAdmin(db);
  seedDemoData(db);
  return db;
}

function seedAdmin(db) {
  const existingAdmin = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)').get('admin@gmail.com');
  if (!existingAdmin) {
    db.prepare(`
      INSERT INTO users (name, email, contact_no, address, password_hash, role)
      VALUES (?, ?, ?, ?, ?, 'admin')
    `).run(
      'S. Diy Admin',
      'admin@gmail.com',
      '9876543210',
      'S. Diy HQ, North India Mall, Ghaziabad, UP 201014',
      hashPasswordSHA1('ADMIN@123')
    );
  }
}

function seedDemoData(db) {
  const catCount = db.prepare('SELECT COUNT(*) AS count FROM categories').get().count;
  if (catCount === 0) {
    const insertCat = db.prepare(`
      INSERT INTO categories (name, slug, description, icon, image_url)
      VALUES (?, ?, ?, ?, ?)
    `);
    const categories = [
      ['Hardware & Tools', 'hardware-tools', 'Cordless drills, precision screwdrivers, wrenches, and workshop essentials.', 'wrench', '/images/cat-hardware.svg'],
      ['Electrical & Lighting', 'electrical-lighting', 'LED lamps, smart bulbs, extension boards, surge protectors, and switches.', 'bolt', '/images/cat-electrical.svg'],
      ['Home & Organization', 'home-organization', 'Storage bins, kitchen racks, wall hooks, cleaning kits, and home decor.', 'home', '/images/cat-home.svg'],
      ['Auto & Bike Care', 'auto-bike-care', 'Microfiber towels, tire inflators, car wax, phone mounts, and maintenance kits.', 'car', '/images/cat-auto.svg'],
      ['Stationery & Tech', 'stationery-tech', 'Desk organizers, USB hubs, braided cables, notebooks, and maker supplies.', 'cpu', '/images/cat-tech.svg'],
      ['Garden & Outdoor', 'garden-outdoor', 'Pruning shears, watering cans, solar pathway lights, and planters.', 'leaf', '/images/cat-garden.svg']
    ];
    for (const cat of categories) {
      insertCat.run(...cat);
    }
  }

  const getCatId = (slug) => {
    const row = db.prepare('SELECT id FROM categories WHERE slug = ?').get(slug);
    return row ? row.id : null;
  };

  const prodCount = db.prepare('SELECT COUNT(*) AS count FROM products').get().count;
  if (prodCount === 0) {
    const insertProd = db.prepare(`
      INSERT INTO products (category_id, name, slug, sku, description, price, discount_percent, stock, image_url, is_featured)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const products = [
      [
        getCatId('hardware-tools'),
        'S. Diy 12V Cordless Drill Kit (32 pcs)',
        '12v-cordless-drill-kit',
        'DIY-HW-101',
        'Compact lithium-ion cordless drill with 2-speed gearbox, LED work light, magnetic bit holder, and 32 HSS drill and driver bits.',
        2499,
        15,
        42,
        '/images/cat-hardware.svg',
        1
      ],
      [
        getCatId('hardware-tools'),
        'Precision 48-in-1 Screwdriver Set',
        'precision-48-in-1-screwdriver',
        'DIY-HW-102',
        'Magnetic chrome-vanadium steel bits for electronics, laptops, ESP32 enclosures, glasses, and fine DIY repairs.',
        699,
        10,
        85,
        '/images/cat-hardware.svg',
        1
      ],
      [
        getCatId('hardware-tools'),
        'Heavy-Duty Claw Hammer & Tape Measure Combo',
        'claw-hammer-tape-combo',
        'DIY-HW-103',
        'Anti-slip fiberglass handle 16oz claw hammer paired with an auto-lock 5m measuring tape.',
        549,
        0,
        64,
        '/images/cat-hardware.svg',
        0
      ],
      [
        getCatId('electrical-lighting'),
        'Smart Wi-Fi LED Desk Lamp (Dimmable)',
        'smart-wifi-led-desk-lamp',
        'DIY-EL-201',
        'Eye-care adjustable color temperature (2700K–6500K) desk lamp with USB charging port and touch dimmer.',
        1199,
        20,
        55,
        '/images/cat-electrical.svg',
        1
      ],
      [
        getCatId('electrical-lighting'),
        '6-Socket Surge Protector Power Strip (3m)',
        '6-socket-surge-protector',
        'DIY-EL-202',
        'Universal sockets with dual 2.4A USB ports, overload breaker switch, and fire-retardant ABS housing.',
        799,
        12,
        90,
        '/images/cat-electrical.svg',
        1
      ],
      [
        getCatId('electrical-lighting'),
        'Digital Pocket Multimeter with Probes',
        'digital-pocket-multimeter',
        'DIY-EL-203',
        'Measures AC/DC voltage, DC current, resistance, continuity buzzer, and diode test—perfect for home & IoT projects.',
        849,
        8,
        38,
        '/images/cat-electrical.svg',
        0
      ],
      [
        getCatId('home-organization'),
        'Modular 4-Tier Storage Rack',
        'modular-4-tier-storage-rack',
        'DIY-HM-301',
        'Snap-fit powder-coated steel shelving unit for kitchen pantries, garages, workshops, or bathroom essentials.',
        1599,
        10,
        30,
        '/images/cat-home.svg',
        1
      ],
      [
        getCatId('home-organization'),
        'Clear Stackable Organizer Box Set (Pack of 4)',
        'clear-stackable-organizer-set',
        'DIY-HM-302',
        'BPA-free airtight storage containers with snap-lock handles for tools, craft items, cables, or pantry staples.',
        599,
        5,
        110,
        '/images/cat-home.svg',
        0
      ],
      [
        getCatId('auto-bike-care'),
        'Portable 12V Digital Tire Inflator',
        'portable-12v-tire-inflator',
        'DIY-AU-401',
        'Auto-shutoff digital pressure gauge compressor with built-in emergency LED torch and 3 nozzle adapters.',
        1899,
        18,
        28,
        '/images/cat-auto.svg',
        1
      ],
      [
        getCatId('auto-bike-care'),
        'Microfiber Detailing Cloth Pack (6 pcs)',
        'microfiber-detailing-cloth-pack',
        'DIY-AU-402',
        'Ultra-plush 400 GSM scratch-free towels for car exteriors, dashboards, mirrors, and electronics.',
        349,
        0,
        140,
        '/images/cat-auto.svg',
        0
      ],
      [
        getCatId('stationery-tech'),
        'Aluminum Ergonomic Laptop & Tablet Stand',
        'aluminum-laptop-stand',
        'DIY-ST-501',
        'Ventilated foldable aluminum riser supporting up to 17-inch laptops for better desk posture and cooling.',
        999,
        15,
        62,
        '/images/cat-tech.svg',
        1
      ],
      [
        getCatId('garden-outdoor'),
        'Solar Motion Sensor Garden Wall Light (Set of 2)',
        'solar-motion-garden-light',
        'DIY-GD-601',
        'IP65 weatherproof warm-white solar LED lights with wide-angle PIR motion detection and zero wiring required.',
        749,
        10,
        75,
        '/images/cat-garden.svg',
        1
      ]
    ];

    for (const prod of products) {
      insertProd.run(...prod);
    }
  }

  const discountCount = db.prepare('SELECT COUNT(*) AS count FROM discounts').get().count;
  if (discountCount === 0) {
    const insertDiscount = db.prepare(`
      INSERT INTO discounts (code, title, description, discount_type, discount_value, min_order_amount, category_id, is_active, valid_until)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertDiscount.run(
      'DIY10',
      '10% Off Sitewide',
      'Save 10% on any order above ₹499 across all S. Diy categories.',
      'percent',
      10,
      499,
      null,
      1,
      '2027-12-31'
    );
    insertDiscount.run(
      'WELCOME150',
      'Flat ₹150 Off First Order',
      'Enjoy flat ₹150 instant savings on orders of ₹999 or more.',
      'fixed',
      150,
      999,
      null,
      1,
      '2027-12-31'
    );
    insertDiscount.run(
      'TOOLS15',
      '15% Off Hardware & Tools',
      'Special workshop deal: extra 15% off Hardware & Tools orders above ₹799.',
      'percent',
      15,
      799,
      getCatId('hardware-tools'),
      1,
      '2027-06-30'
    );
  }

  // Seed one demo customer & order so admin dashboard looks alive on first open
  const demoUser = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)').get('aarav.sharma@example.com');
  if (!demoUser) {
    const res = db.prepare(`
      INSERT INTO users (name, email, contact_no, address, password_hash, role)
      VALUES (?, ?, ?, ?, ?, 'user')
    `).run(
      'Aarav Sharma',
      'aarav.sharma@example.com',
      '9811223344',
      '42 Indirapuram, Ghaziabad, UP 201014',
      hashPasswordSHA1('User@123')
    );
    const demoUserId = Number(res.lastInsertRowid);

    const drill = db.prepare('SELECT * FROM products WHERE slug = ?').get('12v-cordless-drill-kit');
    const lamp = db.prepare('SELECT * FROM products WHERE slug = ?').get('smart-wifi-led-desk-lamp');
    if (drill && lamp) {
      const drillFinal = Number((drill.price * (1 - drill.discount_percent / 100)).toFixed(2));
      const lampFinal = Number((lamp.price * (1 - lamp.discount_percent / 100)).toFixed(2));
      const subtotal = drill.price + lamp.price;
      const itemDisc = Number(((drill.price - drillFinal) + (lamp.price - lampFinal)).toFixed(2));
      const total = Number((drillFinal + lampFinal).toFixed(2));

      const orderRes = db.prepare(`
        INSERT INTO orders (order_number, user_id, customer_name, customer_email, contact_no, shipping_address, subtotal, item_discount_total, coupon_code, coupon_discount, total_amount, status, payment_method, placed_by_role, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?, 'Confirmed', 'Cash on Delivery', 'user', 'Leave at front desk')
      `).run(
        'SDIY-10001',
        demoUserId,
        'Aarav Sharma',
        'aarav.sharma@example.com',
        '9811223344',
        '42 Indirapuram, Ghaziabad, UP 201014',
        subtotal,
        itemDisc,
        total
      );
      const orderId = Number(orderRes.lastInsertRowid);
      const insertItem = db.prepare(`
        INSERT INTO order_items (order_id, product_id, product_name, unit_price, discount_percent, final_unit_price, quantity, line_total)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      insertItem.run(orderId, drill.id, drill.name, drill.price, drill.discount_percent, drillFinal, 1, drillFinal);
      insertItem.run(orderId, lamp.id, lamp.name, lamp.price, lamp.discount_percent, lampFinal, 1, lampFinal);
    }
  }

  const blogCount = db.prepare('SELECT COUNT(*) AS count FROM blogs').get().count;
  if (blogCount === 0) {
    const insertBlog = db.prepare(`
      INSERT INTO blogs (title, slug, category, excerpt, content, author, image_url, meta_keywords, read_time, published_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertBlog.run(
      'Smart Home Automation & IoT DIY: Building an ESP32 Energy Monitor',
      'esp32-diy-energy-monitor-guide',
      'IoT & Electronics',
      'Build a real-time Wi-Fi power meter using an ESP32 microcontroller, non-invasive current sensor, and OLED display to cut household electricity bills.',
      `<p class="lead">Tracking live wattage across high-load appliances like air conditioners, geysers, and workshop tools is one of the highest-ROI DIY electronics projects you can build in a single weekend. With an <strong>ESP32 microcontroller</strong> and a non-invasive split-core current transformer (SCT-013), you can monitor power consumption safely without cutting mains wiring.</p>

<h2>1. Bill of Materials</h2>
<ul>
  <li><strong>ESP32 DevKit v1</strong> (dual-core 240MHz Wi-Fi/BLE MCU)</li>
  <li><strong>SCT-013-030</strong> non-invasive split-core current sensor (30A/1V output)</li>
  <li><strong>0.96" I2C OLED Display</strong> (SSD1306) for instant bench readouts</li>
  <li>Two 10 k&Omega; resistors &amp; one 10 &mu;F electrolytic capacitor for DC bias midpoint</li>
  <li><strong>Digital Multimeter</strong> and insulated enclosure box (available in the S. Diy Electrical &amp; Hardware sections)</li>
</ul>

<h2>2. How the Analog Bias Circuit Works</h2>
<p>The SCT-013 produces an alternating voltage waveform centered around 0 V, whereas the ESP32 ADC reads only positive voltages between 0 V and 3.3 V. Using a matched resistor divider connected to <code>3.3V</code> creates a stable <code>1.65V</code> virtual midpoint, stabilized by the 10 &mu;F decoupling capacitor so the sine wave stays inside the safe ADC range.</p>

<h2>3. Minimal Sampling Loop (Arduino / C++)</h2>
<pre><code>#include &lt;Wire.h&gt;
#include &lt;Adafruit_SSD1306.h&gt;

const int ADC_PIN = 34;
const float CALIBRATION = 30.0; // SCT-013-030 scale factor
const float MAINS_VOLTAGE = 230.0;

float readRmsCurrent(int samples = 1000) {
  double sumSq = 0;
  int offset = 2048; // 12-bit midpoint
  for (int i = 0; i &lt; samples; i++) {
    int raw = analogRead(ADC_PIN) - offset;
    float voltage = (raw / 4095.0) * 3.3;
    sumSq += voltage * voltage;
    delayMicroseconds(200);
  }
  return sqrt(sumSq / samples) * CALIBRATION;
}</code></pre>

<h2>4. Calibration &amp; Safety Checklist</h2>
<ol>
  <li>Always clamp the SCT-013 around <strong>one insulated conductor</strong> (Live <em>or</em> Neutral), never both—clamping both cancels the magnetic field and reads zero.</li>
  <li>Cross-check your readout against a known resistive load (such as a 60W lamp or kettle) using a pocket digital multimeter.</li>
  <li>Log JSON snapshots every 15 seconds over MQTT or a lightweight Node.js + SQLite endpoint to plot daily kWh usage graphs.</li>
</ol>

<div class="callout"><strong>Key Takeaway:</strong> Combining affordable hardware tools with open-source firmware lets makers turn any home switchboard into an observable smart-grid node in under two hours.</div>`,
      'Rohan Mehta · Hardware Engineer',
      '/images/blog-esp32-iot.jpg',
      'ESP32 energy monitor, DIY IoT project, smart home automation, SCT-013 sensor, electronics workbench',
      '7 min read',
      '2026-12-10 10:00:00'
    );

    insertBlog.run(
      'SQLite Performance Tuning & Indexing for Modern Node.js Web Apps',
      'sqlite-performance-tuning-nodejs',
      'Backend & Databases',
      'Unlock sub-millisecond reads and rock-solid concurrent writes in Node.js using SQLite WAL mode, targeted B-tree indexes, and prepared statements.',
      `<p class="lead">SQLite is no longer just for mobile prototypes. With modern NVMe storage and Node.js built-in <code>node:sqlite</code> support, a properly tuned SQLite database effortlessly powers full-stack e-commerce catalogs, order ledgers, and analytics dashboards with zero external database server overhead.</p>

<h2>1. Enable Write-Ahead Logging (WAL)</h2>
<p>By default, SQLite uses rollback journaling which blocks readers during writes. Switching to <strong>WAL mode</strong> lets unlimited concurrent readers run alongside a single writer without lock contention:</p>
<pre><code>PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;</code></pre>

<h2>2. Design Targeted B-Tree Indexes</h2>
<p>Every hot query path—filtering products by category, checking featured items, or loading a customer's recent orders—should resolve through an index instead of a full table scan. For example, in our <strong>S. Diy</strong> storefront:</p>
<pre><code>CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at DESC);</code></pre>
<p>Always verify index usage with <code>EXPLAIN QUERY PLAN</code> before deploying schema changes. Look for <code>SEARCH ... USING INDEX</code> instead of <code>SCAN</code>.</p>

<h2>3. Always Use Prepared Parameterized Statements</h2>
<p>Parameterized queries solve two problems at once: they completely eliminate SQL injection vulnerabilities and allow SQLite to reuse the compiled bytecode plan across requests.</p>
<pre><code>const stmt = db.prepare(
  'SELECT id, name, price, discount_percent FROM products WHERE category_id = ? ORDER BY price ASC'
);
const items = stmt.all(categoryId);</code></pre>

<h2>4. Backup &amp; Maintenance Strategy</h2>
<ul>
  <li>Schedule periodic <code>VACUUM INTO 'backup.db'</code> snapshots so backups stay atomic even while the app serves live traffic.</li>
  <li>Run <code>ANALYZE;</code> after bulk imports so SQLite's query planner picks accurate selectivity estimates.</li>
  <li>Avoid over-indexing write-heavy columns like timestamps you never filter or sort by.</li>
</ul>

<div class="callout"><strong>Key Takeaway:</strong> Simple engineering fundamentals—WAL mode, foreign keys, selective indexes, and prepared statements—give Node.js + SQLite apps extraordinary speed and operational simplicity.</div>`,
      'Priya Nair · Staff Backend Architect',
      '/images/blog-sqlite-performance.jpg',
      'SQLite performance tuning, Node.js SQLite WAL mode, B-tree indexing, EXPLAIN QUERY PLAN, database optimization',
      '6 min read',
      '2026-12-14 09:30:00'
    );

    insertBlog.run(
      'Technical SEO Architecture: Core Web Vitals, Schema Markup & Fast Indexing',
      'technical-seo-core-web-vitals-schema',
      'Web Performance & SEO',
      'A practical engineering blueprint for Google and Bing visibility—covering semantic HTML5, meta tags, JSON-LD structured data, sitemaps, and Core Web Vitals.',
      `<p class="lead">Getting a brand-new web application discovered, crawled, and ranked on <strong>Google Search</strong> and <strong>Bing</strong> starts in your codebase—not just in marketing spreadsheets. Clean technical SEO ensures search engines can parse your catalog, verify trustworthiness, and render fast experiences on every device.</p>

<h2>1. Essential Meta Tags &amp; Canonical URLs</h2>
<p>Every public route should ship unique, intent-focused metadata directly inside the initial HTML response (never injected solely after slow JavaScript hydration):</p>
<ul>
  <li><strong>Meta Title (50–60 chars):</strong> Lead with your core keyword and brand name (e.g., <em>S. Diy Online Store — Tools, Home, Electrical &amp; DIY Essentials</em>).</li>
  <li><strong>Meta Description (145–160 chars):</strong> Write compelling copy with value propositions and a clear call to action to lift CTR.</li>
  <li><strong>Canonical Tag:</strong> Declare <code>&lt;link rel="canonical"&gt;</code> to prevent duplicate-URL dilution across query parameters.</li>
  <li><strong>Open Graph &amp; Twitter Cards:</strong> Control how links preview when shared on WhatsApp, LinkedIn, and X.</li>
</ul>

<h2>2. Structured Data (JSON-LD) for Rich Results</h2>
<p>Adding Schema.org JSON-LD blocks lets Google and Bing understand your entity type, products, prices, and blog articles cleanly:</p>
<pre><code>{
  "@context": "https://schema.org",
  "@type": "Store",
  "name": "S. Diy",
  "url": "https://your-domain.com/",
  "description": "Affordable hardware, power tools, electricals, home organizers, and DIY supplies."
}</code></pre>
<p>Pair <code>Store</code> / <code>Organization</code> markup on your homepage with <code>BlogPosting</code> and <code>BreadcrumbList</code> markup on technical blog posts to earn rich snippets and higher click-through rates.</p>

<h2>3. Crawlability: Robots.txt &amp; Dynamic Sitemap</h2>
<p>Serve a clean <code>/robots.txt</code> that blocks private admin panels (<code>Disallow: /admin.html</code>) while pointing bots straight to <code>/sitemap.xml</code>. Generating your sitemap dynamically from SQLite ensures every newly published product or blog article is listed immediately.</p>

<h2>4. Core Web Vitals &amp; Realistic Ranking Timelines</h2>
<ul>
  <li><strong>LCP (Largest Contentful Paint &lt; 2.5s):</strong> Keep hero images optimized and eagerly loaded; apply <code>loading="lazy"</code> below the fold.</li>
  <li><strong>CLS (Cumulative Layout Shift &lt; 0.1):</strong> Always declare explicit image aspect ratios or width/height containers.</li>
  <li><strong>INP (Interaction to Next Paint &lt; 200ms):</strong> Keep client-side JavaScript lean and avoid blocking main-thread loops.</li>
  <li><strong>Realistic Launch Plan:</strong> Submit your live domain in <em>Google Search Console</em> and <em>Bing Webmaster Tools</em>, publish 2–3 high-signal technical guides per week, and earn authentic local citations/backlinks. Indexing can happen within days; competitive ranking builds steadily over weeks to months.</li>
</ul>

<div class="callout"><strong>Key Takeaway:</strong> Technical SEO removes every friction point for crawlers and users—giving quality content and great products the fastest path to sustainable organic traffic.</div>`,
      'Karan Verma · Search & Web Perf Lead',
      '/images/blog-technical-seo.jpg',
      'technical SEO checklist, Core Web Vitals, JSON-LD schema markup, sitemap.xml, Google Search Console, Bing Webmaster',
      '8 min read',
      '2026-12-18 14:15:00'
    );
  }
}

module.exports = {
  initDatabase,
  hashPasswordSHA1,
  generateSessionToken,
  makeSlug,
  DB_PATH
};

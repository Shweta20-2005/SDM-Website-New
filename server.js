'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');
const { initDatabase, hashPasswordSHA1, generateSessionToken, makeSlug } = require('./db');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY_BYTES = 1024 * 1024; // 1 MB

const db = initDatabase();

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.woff2': 'font/woff2'
};

const VALID_ORDER_STATUSES = new Set(['Pending', 'Confirmed', 'Packed', 'Shipped', 'Delivered', 'Cancelled']);

function sendJson(res, statusCode, data, extraHeaders = {}) {
  const payload = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(payload);
}

function sendError(res, statusCode, message) {
  sendJson(res, statusCode, { error: message });
}

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function getSessionToken(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  const cookies = parseCookies(req.headers.cookie);
  return cookies.mrdiy_token || null;
}

function getCurrentUser(req) {
  const token = getSessionToken(req);
  if (!token) return null;
  const row = db.prepare(`
    SELECT u.id, u.name, u.email, u.contact_no, u.address, u.role, u.created_at, s.expires_at
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token = ?
  `).get(token);
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    contact_no: row.contact_no,
    address: row.address,
    role: row.role,
    created_at: row.created_at
  };
}

function createSession(userId) {
  const token = generateSessionToken();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, userId, expiresAt);
  return { token, expiresAt };
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf-8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function isSafeImageUrl(urlStr) {
  if (!urlStr) return true;
  const trimmed = String(urlStr).trim();
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function validateContact(contact) {
  const cleaned = String(contact || '').trim();
  return /^\d{1,10}$/.test(cleaned) ? cleaned : null;
}

function validateEmail(email) {
  const cleaned = String(email || '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned) ? cleaned : null;
}

function enrichProduct(p) {
  if (!p) return null;
  const price = Number(p.price);
  const disc = Number(p.discount_percent || 0);
  const finalPrice = Number((price * (1 - disc / 100)).toFixed(2));
  return {
    ...p,
    price,
    discount_percent: disc,
    final_price: finalPrice,
    is_featured: Boolean(p.is_featured)
  };
}

function calculateCouponDiscount(code, cartItemsWithProducts) {
  if (!code) return { coupon: null, discountAmount: 0, error: null };
  const cleanedCode = String(code).trim().toUpperCase();
  if (!cleanedCode) return { coupon: null, discountAmount: 0, error: null };

  const coupon = db.prepare(`
    SELECT d.*, c.name AS category_name
    FROM discounts d
    LEFT JOIN categories c ON c.id = d.category_id
    WHERE UPPER(d.code) = ?
  `).get(cleanedCode);

  if (!coupon || !coupon.is_active) {
    return { coupon: null, discountAmount: 0, error: 'Invalid or inactive discount code.' };
  }

  if (coupon.valid_until) {
    const today = new Date().toISOString().slice(0, 10);
    if (coupon.valid_until < today) {
      return { coupon: null, discountAmount: 0, error: `Coupon ${coupon.code} expired on ${coupon.valid_until}.` };
    }
  }

  const eligibleItems = coupon.category_id
    ? cartItemsWithProducts.filter((item) => item.product.category_id === coupon.category_id)
    : cartItemsWithProducts;

  const eligibleSubtotal = eligibleItems.reduce((sum, item) => sum + item.lineTotal, 0);
  const fullSubtotal = cartItemsWithProducts.reduce((sum, item) => sum + item.lineTotal, 0);

  if (coupon.category_id && eligibleSubtotal <= 0) {
    return {
      coupon: null,
      discountAmount: 0,
      error: `Coupon ${coupon.code} applies only to ${coupon.category_name || 'its assigned category'}.`
    };
  }

  if (fullSubtotal < Number(coupon.min_order_amount)) {
    return {
      coupon: null,
      discountAmount: 0,
      error: `Minimum order value of ₹${Number(coupon.min_order_amount).toFixed(0)} required for ${coupon.code}.`
    };
  }

  let discountAmount = 0;
  if (coupon.discount_type === 'percent') {
    discountAmount = eligibleSubtotal * (Number(coupon.discount_value) / 100);
  } else {
    discountAmount = Number(coupon.discount_value);
  }

  discountAmount = Math.min(eligibleSubtotal, Math.max(0, discountAmount));
  discountAmount = Number(discountAmount.toFixed(2));

  return { coupon, discountAmount, error: null };
}

function attachOrderItems(orders) {
  if (!orders.length) return [];
  const stmt = db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC');
  return orders.map((order) => ({
    ...order,
    items: stmt.all(order.id)
  }));
}

function generateOrderNumber() {
  const random = Math.floor(1000 + Math.random() * 9000);
  const ts = String(Date.now()).slice(-5);
  return `SDIY-${ts}${random}`;
}

function getBaseUrl(req) {
  if (process.env.RENDER_EXTERNAL_URL) {
    return process.env.RENDER_EXTERNAL_URL.replace(/\/+$/, '');
  }
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const proto = forwardedProto === 'https' ? 'https' : 'http';
  const host = req.headers.host || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

function isHttpsRequest(req) {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  return forwardedProto === 'https' || Boolean(req.socket && req.socket.encrypted);
}

function buildCookieHeader(req, value, maxAgeSeconds) {
  const secure = isHttpsRequest(req) ? '; Secure' : '';
  return `mrdiy_token=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

function buildSitemap(baseUrl) {
  const blogs = db.prepare('SELECT slug, published_at FROM blogs ORDER BY published_at DESC').all();
  const staticUrls = [
    { loc: `${baseUrl}/`, changefreq: 'daily', priority: '1.0' },
    { loc: `${baseUrl}/blogs.html`, changefreq: 'weekly', priority: '0.9' }
  ];
  const blogUrls = blogs.map((b) => ({
    loc: `${baseUrl}/blogs.html?slug=${encodeURIComponent(b.slug)}`,
    lastmod: String(b.published_at || '').slice(0, 10) || new Date().toISOString().slice(0, 10),
    changefreq: 'monthly',
    priority: '0.8'
  }));
  const all = [...staticUrls, ...blogUrls];
  const entries = all
    .map(
      (u) => `  <url>
    <loc>${u.loc}</loc>${u.lastmod ? `\n    <lastmod>${u.lastmod}</lastmod>` : ''}
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries}
</urlset>`;
}

function requireAuth(req, res) {
  const user = getCurrentUser(req);
  if (!user) {
    sendError(res, 401, 'Authentication required. Please log in.');
    return null;
  }
  return user;
}

function requireAdmin(req, res) {
  const user = requireAuth(req, res);
  if (!user) return null;
  if (user.role !== 'admin') {
    sendError(res, 403, 'Admin privileges required.');
    return null;
  }
  return user;
}

function sendHtmlFile(req, res, filePath, statusCode = 200) {
  fs.readFile(filePath, 'utf8', (err, html) => {
    if (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Internal Server Error');
      return;
    }
    const baseUrl = getBaseUrl(req);
    const rendered = html.replace(/http:\/\/localhost:3000/g, baseUrl);
    res.writeHead(statusCode, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-cache'
    });
    res.end(rendered);
  });
}

function serveStaticFile(req, res, pathname) {
  let relativePath = pathname === '/' ? '/index.html' : pathname;
  if (relativePath === '/blogs') relativePath = '/blogs.html';
  if (relativePath === '/admin') relativePath = '/admin.html';

  const safePath = path.normalize(path.join(PUBLIC_DIR, relativePath));
  if (!safePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  fs.stat(safePath, (err, stats) => {
    if (err || !stats.isFile()) {
      const notFoundHtml = path.join(PUBLIC_DIR, 'index.html');
      if (path.extname(relativePath) === '' && fs.existsSync(notFoundHtml)) {
        sendHtmlFile(req, res, notFoundHtml, 404);
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    const ext = path.extname(safePath).toLowerCase();
    if (ext === '.html') {
      sendHtmlFile(req, res, safePath, 200);
      return;
    }

    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'public, max-age=3600' });
    fs.createReadStream(safePath).pipe(res);
  });
}

function createOrderRecord({ userId, customerName, customerEmail, contactNo, shippingAddress, itemsInput, couponCode, paymentMethod, placedByRole, notes, status }) {
  if (!Array.isArray(itemsInput) || itemsInput.length === 0) {
    return { error: 'Please add at least one item to place an order.', statusCode: 400 };
  }

  const cartWithProducts = [];
  for (const rawItem of itemsInput) {
    const productId = Number(rawItem.product_id);
    const quantity = Number(rawItem.quantity);
    if (!Number.isInteger(productId) || !Number.isInteger(quantity) || quantity <= 0) {
      return { error: 'Invalid product or quantity in order.', statusCode: 400 };
    }
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    if (!product) {
      return { error: `Product ID ${productId} not found.`, statusCode: 404 };
    }
    if (product.stock < quantity) {
      return { error: `Only ${product.stock} unit(s) of "${product.name}" available in stock.`, statusCode: 409 };
    }
    const unitPrice = Number(product.price);
    const discPct = Number(product.discount_percent || 0);
    const finalUnitPrice = Number((unitPrice * (1 - discPct / 100)).toFixed(2));
    const lineTotal = Number((finalUnitPrice * quantity).toFixed(2));
    cartWithProducts.push({ product, quantity, unitPrice, discPct, finalUnitPrice, lineTotal });
  }

  const subtotal = Number(cartWithProducts.reduce((s, i) => s + i.unitPrice * i.quantity, 0).toFixed(2));
  const afterItemDiscounts = Number(cartWithProducts.reduce((s, i) => s + i.lineTotal, 0).toFixed(2));
  const itemDiscountTotal = Number((subtotal - afterItemDiscounts).toFixed(2));

  let appliedCouponCode = null;
  let couponDiscount = 0;
  if (couponCode && String(couponCode).trim()) {
    const couponCheck = calculateCouponDiscount(couponCode, cartWithProducts);
    if (couponCheck.error) {
      return { error: couponCheck.error, statusCode: 400 };
    }
    appliedCouponCode = couponCheck.coupon.code;
    couponDiscount = couponCheck.discountAmount;
  }

  const totalAmount = Number(Math.max(0, afterItemDiscounts - couponDiscount).toFixed(2));
  const orderNumber = generateOrderNumber();
  const safeStatus = VALID_ORDER_STATUSES.has(status) ? status : 'Pending';

  db.exec('BEGIN TRANSACTION');
  try {
    const orderResult = db.prepare(`
      INSERT INTO orders (
        order_number, user_id, customer_name, customer_email, contact_no, shipping_address,
        subtotal, item_discount_total, coupon_code, coupon_discount, total_amount,
        status, payment_method, placed_by_role, notes
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      orderNumber,
      userId || null,
      customerName,
      customerEmail,
      contactNo,
      shippingAddress,
      subtotal,
      itemDiscountTotal,
      appliedCouponCode,
      couponDiscount,
      totalAmount,
      safeStatus,
      paymentMethod || 'Cash on Delivery',
      placedByRole || 'user',
      String(notes || '').trim().slice(0, 500)
    );

    const orderId = Number(orderResult.lastInsertRowid);
    const insertItem = db.prepare(`
      INSERT INTO order_items (order_id, product_id, product_name, unit_price, discount_percent, final_unit_price, quantity, line_total)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const updateStock = db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?');

    for (const item of cartWithProducts) {
      insertItem.run(
        orderId,
        item.product.id,
        item.product.name,
        item.unitPrice,
        item.discPct,
        item.finalUnitPrice,
        item.quantity,
        item.lineTotal
      );
      updateStock.run(item.quantity, item.product.id);
    }

    db.exec('COMMIT');
    const created = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    return { order: attachOrderItems([created])[0] };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

async function handleApiRequest(req, res, urlObj) {
  const { pathname, searchParams } = urlObj;
  const method = req.method.toUpperCase();

  try {
    // Health check
    if (pathname === '/api/health' && method === 'GET') {
      return sendJson(res, 200, { status: 'ok', brand: 'S. Diy', timestamp: new Date().toISOString() });
    }

    // AUTH: Register
    if (pathname === '/api/auth/register' && method === 'POST') {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      const email = validateEmail(body.email);
      const contactNo = validateContact(body.contact_no);
      const address = String(body.address || '').trim();
      const password = String(body.password || '');

      if (!name || name.length < 2) return sendError(res, 400, 'Please enter your full name.');
      if (!email) return sendError(res, 400, 'Please enter a valid email address.');
      if (!contactNo) return sendError(res, 400, 'Contact number must be digits only and maximum 10 digits.');
      if (!address || address.length < 5) return sendError(res, 400, 'Please enter a valid delivery address.');
      if (password.length < 6) return sendError(res, 400, 'Password must be at least 6 characters.');

      const existing = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)').get(email);
      if (existing) return sendError(res, 409, 'An account with this email already exists.');

      const hash = hashPasswordSHA1(password);
      const result = db.prepare(`
        INSERT INTO users (name, email, contact_no, address, password_hash, role)
        VALUES (?, ?, ?, ?, ?, 'user')
      `).run(name, email, contactNo, address, hash);

      const userId = Number(result.lastInsertRowid);
      const user = db.prepare('SELECT id, name, email, contact_no, address, role, created_at FROM users WHERE id = ?').get(userId);
      const session = createSession(userId);

      return sendJson(
        res,
        201,
        { user, token: session.token, hashAlgorithm: 'SHA-1' },
        { 'Set-Cookie': buildCookieHeader(req, session.token, 7 * 24 * 3600) }
      );
    }

    // AUTH: Login
    if (pathname === '/api/auth/login' && method === 'POST') {
      const body = await readJsonBody(req);
      const email = validateEmail(body.email);
      const password = String(body.password || '');

      if (!email || !password) return sendError(res, 400, 'Email and password are required.');

      const userRow = db.prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)').get(email);
      if (!userRow) return sendError(res, 401, 'Invalid email or password.');

      const hash = hashPasswordSHA1(password);
      if (userRow.password_hash !== hash) {
        return sendError(res, 401, 'Invalid email or password.');
      }

      const session = createSession(userRow.id);
      const user = {
        id: userRow.id,
        name: userRow.name,
        email: userRow.email,
        contact_no: userRow.contact_no,
        address: userRow.address,
        role: userRow.role,
        created_at: userRow.created_at
      };

      return sendJson(
        res,
        200,
        { user, token: session.token },
        { 'Set-Cookie': buildCookieHeader(req, session.token, 7 * 24 * 3600) }
      );
    }

    // AUTH: Logout
    if (pathname === '/api/auth/logout' && method === 'POST') {
      const token = getSessionToken(req);
      if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': buildCookieHeader(req, '', 0) });
    }

    // AUTH: Me
    if (pathname === '/api/auth/me' && method === 'GET') {
      const user = getCurrentUser(req);
      return sendJson(res, 200, { user });
    }

    // PUBLIC: Categories
    if (pathname === '/api/categories' && method === 'GET') {
      const categories = db.prepare(`
        SELECT c.*, COUNT(p.id) AS product_count
        FROM categories c
        LEFT JOIN products p ON p.category_id = c.id
        GROUP BY c.id
        ORDER BY c.name ASC
      `).all();
      return sendJson(res, 200, { categories });
    }

    // PUBLIC: Products
    if (pathname === '/api/products' && method === 'GET') {
      const category = searchParams.get('category');
      const search = searchParams.get('search');
      const featured = searchParams.get('featured');
      const sort = searchParams.get('sort') || 'featured';

      const conditions = [];
      const params = [];

      if (category && category !== 'all') {
        if (/^\d+$/.test(category)) {
          conditions.push('p.category_id = ?');
          params.push(Number(category));
        } else {
          conditions.push('c.slug = ?');
          params.push(category);
        }
      }

      if (search && search.trim()) {
        const pattern = `%${search.trim()}%`;
        conditions.push('(p.name LIKE ? OR p.description LIKE ? OR p.sku LIKE ? OR c.name LIKE ?)');
        params.push(pattern, pattern, pattern, pattern);
      }

      if (featured === '1' || featured === 'true') {
        conditions.push('p.is_featured = 1');
      }

      let orderBy = 'p.is_featured DESC, p.id DESC';
      if (sort === 'price_asc') orderBy = '(p.price * (1 - p.discount_percent / 100.0)) ASC';
      else if (sort === 'price_desc') orderBy = '(p.price * (1 - p.discount_percent / 100.0)) DESC';
      else if (sort === 'discount') orderBy = 'p.discount_percent DESC, p.id DESC';
      else if (sort === 'name') orderBy = 'p.name ASC';

      const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = db.prepare(`
        SELECT p.*, c.name AS category_name, c.slug AS category_slug
        FROM products p
        JOIN categories c ON c.id = p.category_id
        ${whereClause}
        ORDER BY ${orderBy}
      `).all(...params);

      return sendJson(res, 200, { products: rows.map(enrichProduct) });
    }

    // PUBLIC: Active discounts (for banner)
    if (pathname === '/api/discounts/active' && method === 'GET') {
      const today = new Date().toISOString().slice(0, 10);
      const discounts = db.prepare(`
        SELECT d.id, d.code, d.title, d.description, d.discount_type, d.discount_value,
               d.min_order_amount, d.category_id, c.name AS category_name, d.valid_until
        FROM discounts d
        LEFT JOIN categories c ON c.id = d.category_id
        WHERE d.is_active = 1 AND (d.valid_until IS NULL OR d.valid_until = '' OR d.valid_until >= ?)
        ORDER BY d.id DESC
      `).all(today);
      return sendJson(res, 200, { discounts });
    }

    // PUBLIC: Validate discount coupon
    if (pathname === '/api/discounts/validate' && method === 'POST') {
      const body = await readJsonBody(req);
      const code = String(body.code || '').trim();
      const items = Array.isArray(body.items) ? body.items : [];
      if (!code) return sendError(res, 400, 'Please enter a coupon code.');

      const cartWithProducts = [];
      for (const item of items) {
        const product = db.prepare('SELECT * FROM products WHERE id = ?').get(Number(item.product_id));
        const qty = Number(item.quantity);
        if (!product || !Number.isInteger(qty) || qty <= 0) continue;
        const finalUnitPrice = Number((Number(product.price) * (1 - Number(product.discount_percent || 0) / 100)).toFixed(2));
        cartWithProducts.push({ product, quantity: qty, lineTotal: Number((finalUnitPrice * qty).toFixed(2)) });
      }

      if (!cartWithProducts.length) return sendError(res, 400, 'Your cart is empty.');
      const result = calculateCouponDiscount(code, cartWithProducts);
      if (result.error) return sendError(res, 400, result.error);

      return sendJson(res, 200, {
        code: result.coupon.code,
        title: result.coupon.title,
        discount_type: result.coupon.discount_type,
        discount_value: result.coupon.discount_value,
        discount_amount: result.discountAmount
      });
    }

    // USER: Place order
    if (pathname === '/api/orders' && method === 'POST') {
      const user = getCurrentUser(req);
      const body = await readJsonBody(req);

      const customerName = String(body.customer_name || (user && user.name) || '').trim();
      const customerEmail = validateEmail(body.customer_email || (user && user.email) || '');
      const contactNo = validateContact(body.contact_no || (user && user.contact_no) || '');
      const shippingAddress = String(body.shipping_address || (user && user.address) || '').trim();

      if (!customerName) return sendError(res, 400, 'Customer name is required.');
      if (!customerEmail) return sendError(res, 400, 'Valid customer email is required.');
      if (!contactNo) return sendError(res, 400, 'Contact number must be digits only and max 10 digits.');
      if (!shippingAddress || shippingAddress.length < 5) return sendError(res, 400, 'Shipping address is required.');

      const result = createOrderRecord({
        userId: user ? user.id : null,
        customerName,
        customerEmail,
        contactNo,
        shippingAddress,
        itemsInput: body.items,
        couponCode: body.coupon_code,
        paymentMethod: body.payment_method || 'Cash on Delivery',
        placedByRole: user ? user.role : 'guest',
        notes: body.notes || '',
        status: 'Pending'
      });

      if (result.error) return sendError(res, result.statusCode || 400, result.error);
      return sendJson(res, 201, { order: result.order });
    }

    // USER: My Orders
    if (pathname === '/api/orders' && method === 'GET') {
      const user = requireAuth(req, res);
      if (!user) return;
      const rows = db.prepare(`
        SELECT * FROM orders
        WHERE user_id = ? OR LOWER(customer_email) = LOWER(?)
        ORDER BY id DESC
      `).all(user.id, user.email);
      return sendJson(res, 200, { orders: attachOrderItems(rows) });
    }

    // PUBLIC: Blogs
    if (pathname === '/api/blogs' && method === 'GET') {
      const slug = searchParams.get('slug');
      if (slug) {
        const blog = db.prepare('SELECT * FROM blogs WHERE slug = ?').get(slug);
        if (!blog) return sendError(res, 404, 'Blog post not found.');
        return sendJson(res, 200, { blog });
      }
      const blogs = db.prepare('SELECT * FROM blogs ORDER BY published_at DESC').all();
      return sendJson(res, 200, { blogs });
    }

    // ================= ADMIN ROUTES =================

    if (pathname === '/api/admin/stats' && method === 'GET') {
      const admin = requireAdmin(req, res);
      if (!admin) return;
      const categories = db.prepare('SELECT COUNT(*) AS c FROM categories').get().c;
      const products = db.prepare('SELECT COUNT(*) AS c FROM products').get().c;
      const activeDiscounts = db.prepare('SELECT COUNT(*) AS c FROM discounts WHERE is_active = 1').get().c;
      const orders = db.prepare('SELECT COUNT(*) AS c FROM orders').get().c;
      const users = db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'user'").get().c;
      const revenueRow = db.prepare("SELECT COALESCE(SUM(total_amount), 0) AS total FROM orders WHERE status != 'Cancelled'").get();
      const pendingOrders = db.prepare("SELECT COUNT(*) AS c FROM orders WHERE status = 'Pending'").get().c;
      return sendJson(res, 200, {
        stats: {
          categories,
          products,
          activeDiscounts,
          orders,
          users,
          pendingOrders,
          revenue: Number(Number(revenueRow.total).toFixed(2))
        }
      });
    }

    // ADMIN: Users list (for placing order on behalf of user)
    if (pathname === '/api/admin/users' && method === 'GET') {
      const admin = requireAdmin(req, res);
      if (!admin) return;
      const users = db.prepare('SELECT id, name, email, contact_no, address, role, created_at FROM users ORDER BY id DESC').all();
      return sendJson(res, 200, { users });
    }

    // ADMIN: Categories CRUD
    if (pathname === '/api/admin/categories' && method === 'POST') {
      const admin = requireAdmin(req, res);
      if (!admin) return;
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      const description = String(body.description || '').trim();
      const icon = String(body.icon || 'tools').trim().slice(0, 30);
      const imageUrl = String(body.image_url || '/images/cat-hardware.svg').trim();
      if (!name) return sendError(res, 400, 'Category name is required.');
      if (!isSafeImageUrl(imageUrl)) return sendError(res, 400, 'Invalid image URL.');
      const slug = makeSlug(body.slug || name);

      try {
        const resInsert = db.prepare(`
          INSERT INTO categories (name, slug, description, icon, image_url)
          VALUES (?, ?, ?, ?, ?)
        `).run(name, slug, description, icon, imageUrl);
        const category = db.prepare('SELECT * FROM categories WHERE id = ?').get(Number(resInsert.lastInsertRowid));
        return sendJson(res, 201, { category });
      } catch (err) {
        if (String(err.message).includes('UNIQUE')) {
          return sendError(res, 409, 'A category with that name already exists.');
        }
        throw err;
      }
    }

    const catMatch = pathname.match(/^\/api\/admin\/categories\/(\d+)$/);
    if (catMatch) {
      const admin = requireAdmin(req, res);
      if (!admin) return;
      const catId = Number(catMatch[1]);

      if (method === 'PUT') {
        const existing = db.prepare('SELECT * FROM categories WHERE id = ?').get(catId);
        if (!existing) return sendError(res, 404, 'Category not found.');
        const body = await readJsonBody(req);
        const name = String(body.name ?? existing.name).trim();
        const description = String(body.description ?? existing.description).trim();
        const icon = String(body.icon ?? existing.icon).trim().slice(0, 30);
        const imageUrl = String(body.image_url ?? existing.image_url).trim();
        if (!name) return sendError(res, 400, 'Category name is required.');
        if (!isSafeImageUrl(imageUrl)) return sendError(res, 400, 'Invalid image URL.');
        const slug = makeSlug(body.slug || name);

        db.prepare(`
          UPDATE categories SET name = ?, slug = ?, description = ?, icon = ?, image_url = ? WHERE id = ?
        `).run(name, slug, description, icon, imageUrl, catId);
        return sendJson(res, 200, { category: db.prepare('SELECT * FROM categories WHERE id = ?').get(catId) });
      }

      if (method === 'DELETE') {
        const count = db.prepare('SELECT COUNT(*) AS c FROM products WHERE category_id = ?').get(catId).c;
        if (count > 0) {
          return sendError(res, 409, `Cannot delete category while ${count} product(s) belong to it. Remove or reassign them first.`);
        }
        const del = db.prepare('DELETE FROM categories WHERE id = ?').run(catId);
        if (!del.changes) return sendError(res, 404, 'Category not found.');
        return sendJson(res, 200, { ok: true });
      }
    }

    // ADMIN: Products CRUD
    if (pathname === '/api/admin/products' && method === 'POST') {
      const admin = requireAdmin(req, res);
      if (!admin) return;
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      const categoryId = Number(body.category_id);
      const price = Number(body.price);
      const discountPercent = Number(body.discount_percent || 0);
      const stock = Number(body.stock ?? 10);
      const description = String(body.description || '').trim();
      const sku = body.sku ? String(body.sku).trim() : `DIY-${Date.now().toString().slice(-6)}`;
      const isFeatured = body.is_featured ? 1 : 0;

      if (!name) return sendError(res, 400, 'Product name is required.');
      const cat = db.prepare('SELECT * FROM categories WHERE id = ?').get(categoryId);
      if (!cat) return sendError(res, 400, 'Please select a valid category.');
      if (!Number.isFinite(price) || price < 0) return sendError(res, 400, 'Price must be a non-negative number.');
      if (!Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent > 95) {
        return sendError(res, 400, 'Discount % must be between 0 and 95.');
      }
      if (!Number.isInteger(stock) || stock < 0) return sendError(res, 400, 'Stock must be a non-negative integer.');

      const imageUrl = String(body.image_url || cat.image_url || '/images/cat-hardware.svg').trim();
      if (!isSafeImageUrl(imageUrl)) return sendError(res, 400, 'Invalid image URL.');

      let slug = makeSlug(name);
      const dupSlug = db.prepare('SELECT id FROM products WHERE slug = ?').get(slug);
      if (dupSlug) slug = `${slug}-${Date.now().toString().slice(-4)}`;

      try {
        const resInsert = db.prepare(`
          INSERT INTO products (category_id, name, slug, sku, description, price, discount_percent, stock, image_url, is_featured)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(categoryId, name, slug, sku, description, price, discountPercent, stock, imageUrl, isFeatured);
        const created = db.prepare(`
          SELECT p.*, c.name AS category_name, c.slug AS category_slug
          FROM products p JOIN categories c ON c.id = p.category_id
          WHERE p.id = ?
        `).get(Number(resInsert.lastInsertRowid));
        return sendJson(res, 201, { product: enrichProduct(created) });
      } catch (err) {
        if (String(err.message).includes('UNIQUE')) {
          return sendError(res, 409, 'SKU or product slug already exists.');
        }
        throw err;
      }
    }

    const prodMatch = pathname.match(/^\/api\/admin\/products\/(\d+)$/);
    if (prodMatch) {
      const admin = requireAdmin(req, res);
      if (!admin) return;
      const prodId = Number(prodMatch[1]);

      if (method === 'PUT') {
        const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(prodId);
        if (!existing) return sendError(res, 404, 'Product not found.');
        const body = await readJsonBody(req);

        const name = String(body.name ?? existing.name).trim();
        const categoryId = body.category_id !== undefined ? Number(body.category_id) : existing.category_id;
        const price = body.price !== undefined ? Number(body.price) : Number(existing.price);
        const discountPercent = body.discount_percent !== undefined ? Number(body.discount_percent) : Number(existing.discount_percent);
        const stock = body.stock !== undefined ? Number(body.stock) : Number(existing.stock);
        const description = String(body.description ?? existing.description).trim();
        const sku = body.sku !== undefined ? String(body.sku).trim() : existing.sku;
        const imageUrl = String(body.image_url ?? existing.image_url).trim();
        const isFeatured = body.is_featured !== undefined ? (body.is_featured ? 1 : 0) : existing.is_featured;

        if (!name) return sendError(res, 400, 'Product name is required.');
        if (!db.prepare('SELECT id FROM categories WHERE id = ?').get(categoryId)) {
          return sendError(res, 400, 'Invalid category.');
        }
        if (!Number.isFinite(price) || price < 0) return sendError(res, 400, 'Invalid price.');
        if (!Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent > 95) {
          return sendError(res, 400, 'Discount % must be 0–95.');
        }
        if (!Number.isInteger(stock) || stock < 0) return sendError(res, 400, 'Invalid stock count.');
        if (!isSafeImageUrl(imageUrl)) return sendError(res, 400, 'Invalid image URL.');

        db.prepare(`
          UPDATE products
          SET category_id = ?, name = ?, sku = ?, description = ?, price = ?, discount_percent = ?, stock = ?, image_url = ?, is_featured = ?
          WHERE id = ?
        `).run(categoryId, name, sku, description, price, discountPercent, stock, imageUrl, isFeatured, prodId);

        const updated = db.prepare(`
          SELECT p.*, c.name AS category_name, c.slug AS category_slug
          FROM products p JOIN categories c ON c.id = p.category_id
          WHERE p.id = ?
        `).get(prodId);
        return sendJson(res, 200, { product: enrichProduct(updated) });
      }

      if (method === 'DELETE') {
        const del = db.prepare('DELETE FROM products WHERE id = ?').run(prodId);
        if (!del.changes) return sendError(res, 404, 'Product not found.');
        return sendJson(res, 200, { ok: true });
      }
    }

    // ADMIN: Discounts CRUD
    if (pathname === '/api/admin/discounts' && method === 'GET') {
      const admin = requireAdmin(req, res);
      if (!admin) return;
      const discounts = db.prepare(`
        SELECT d.*, c.name AS category_name
        FROM discounts d
        LEFT JOIN categories c ON c.id = d.category_id
        ORDER BY d.id DESC
      `).all();
      return sendJson(res, 200, { discounts });
    }

    if (pathname === '/api/admin/discounts' && method === 'POST') {
      const admin = requireAdmin(req, res);
      if (!admin) return;
      const body = await readJsonBody(req);
      const code = String(body.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      const title = String(body.title || '').trim();
      const description = String(body.description || '').trim();
      const discountType = body.discount_type === 'fixed' ? 'fixed' : 'percent';
      const discountValue = Number(body.discount_value);
      const minOrderAmount = Number(body.min_order_amount || 0);
      const categoryId = body.category_id ? Number(body.category_id) : null;
      const validUntil = body.valid_until ? String(body.valid_until).trim() : null;
      const isActive = body.is_active === false ? 0 : 1;

      if (!code || code.length < 3) return sendError(res, 400, 'Discount code must be at least 3 alphanumeric characters.');
      if (!title) return sendError(res, 400, 'Discount title is required.');
      if (!Number.isFinite(discountValue) || discountValue <= 0) return sendError(res, 400, 'Discount value must be greater than 0.');
      if (discountType === 'percent' && discountValue > 95) return sendError(res, 400, 'Percentage discount cannot exceed 95%.');
      if (!Number.isFinite(minOrderAmount) || minOrderAmount < 0) return sendError(res, 400, 'Invalid minimum order amount.');
      if (categoryId && !db.prepare('SELECT id FROM categories WHERE id = ?').get(categoryId)) {
        return sendError(res, 400, 'Selected category does not exist.');
      }

      try {
        const resInsert = db.prepare(`
          INSERT INTO discounts (code, title, description, discount_type, discount_value, min_order_amount, category_id, is_active, valid_until)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(code, title, description, discountType, discountValue, minOrderAmount, categoryId, isActive, validUntil);
        const created = db.prepare(`
          SELECT d.*, c.name AS category_name FROM discounts d
          LEFT JOIN categories c ON c.id = d.category_id
          WHERE d.id = ?
        `).get(Number(resInsert.lastInsertRowid));
        return sendJson(res, 201, { discount: created });
      } catch (err) {
        if (String(err.message).includes('UNIQUE')) return sendError(res, 409, 'A discount code with that name already exists.');
        throw err;
      }
    }

    const discMatch = pathname.match(/^\/api\/admin\/discounts\/(\d+)$/);
    if (discMatch) {
      const admin = requireAdmin(req, res);
      if (!admin) return;
      const discId = Number(discMatch[1]);

      if (method === 'PUT') {
        const existing = db.prepare('SELECT * FROM discounts WHERE id = ?').get(discId);
        if (!existing) return sendError(res, 404, 'Discount not found.');
        const body = await readJsonBody(req);
        const isActive = body.is_active !== undefined ? (body.is_active ? 1 : 0) : existing.is_active;
        const title = String(body.title ?? existing.title).trim();
        const discountValue = body.discount_value !== undefined ? Number(body.discount_value) : existing.discount_value;
        const minOrderAmount = body.min_order_amount !== undefined ? Number(body.min_order_amount) : existing.min_order_amount;
        const validUntil = body.valid_until !== undefined ? (body.valid_until || null) : existing.valid_until;

        db.prepare(`
          UPDATE discounts SET is_active = ?, title = ?, discount_value = ?, min_order_amount = ?, valid_until = ? WHERE id = ?
        `).run(isActive, title, discountValue, minOrderAmount, validUntil, discId);
        const updated = db.prepare(`
          SELECT d.*, c.name AS category_name FROM discounts d
          LEFT JOIN categories c ON c.id = d.category_id WHERE d.id = ?
        `).get(discId);
        return sendJson(res, 200, { discount: updated });
      }

      if (method === 'DELETE') {
        const del = db.prepare('DELETE FROM discounts WHERE id = ?').run(discId);
        if (!del.changes) return sendError(res, 404, 'Discount not found.');
        return sendJson(res, 200, { ok: true });
      }
    }

    // ADMIN: Orders (View All + Place Order + Update Status)
    if (pathname === '/api/admin/orders' && method === 'GET') {
      const admin = requireAdmin(req, res);
      if (!admin) return;
      const rows = db.prepare('SELECT * FROM orders ORDER BY id DESC').all();
      return sendJson(res, 200, { orders: attachOrderItems(rows) });
    }

    if (pathname === '/api/admin/orders' && method === 'POST') {
      const admin = requireAdmin(req, res);
      if (!admin) return;
      const body = await readJsonBody(req);

      let userId = body.user_id ? Number(body.user_id) : null;
      let customerName = String(body.customer_name || '').trim();
      let customerEmail = validateEmail(body.customer_email || '');
      let contactNo = validateContact(body.contact_no || '');
      let shippingAddress = String(body.shipping_address || '').trim();

      if (userId) {
        const targetUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
        if (targetUser) {
          customerName = customerName || targetUser.name;
          customerEmail = customerEmail || targetUser.email;
          contactNo = contactNo || targetUser.contact_no;
          shippingAddress = shippingAddress || targetUser.address;
        } else {
          userId = null;
        }
      }

      if (!customerName) return sendError(res, 400, 'Customer name is required.');
      if (!customerEmail) return sendError(res, 400, 'Valid customer email is required.');
      if (!contactNo) return sendError(res, 400, 'Contact number must be digits only and max 10 digits.');
      if (!shippingAddress || shippingAddress.length < 5) return sendError(res, 400, 'Shipping address is required.');

      const result = createOrderRecord({
        userId,
        customerName,
        customerEmail,
        contactNo,
        shippingAddress,
        itemsInput: body.items,
        couponCode: body.coupon_code,
        paymentMethod: body.payment_method || 'Cash on Delivery',
        placedByRole: 'admin',
        notes: body.notes || 'Placed via Admin Panel',
        status: VALID_ORDER_STATUSES.has(body.status) ? body.status : 'Confirmed'
      });

      if (result.error) return sendError(res, result.statusCode || 400, result.error);
      return sendJson(res, 201, { order: result.order });
    }

    const orderStatusMatch = pathname.match(/^\/api\/admin\/orders\/(\d+)\/status$/);
    if (orderStatusMatch && method === 'PUT') {
      const admin = requireAdmin(req, res);
      if (!admin) return;
      const orderId = Number(orderStatusMatch[1]);
      const body = await readJsonBody(req);
      const status = String(body.status || '').trim();
      if (!VALID_ORDER_STATUSES.has(status)) {
        return sendError(res, 400, `Invalid status. Allowed: ${Array.from(VALID_ORDER_STATUSES).join(', ')}`);
      }
      const update = db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, orderId);
      if (!update.changes) return sendError(res, 404, 'Order not found.');
      const updated = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
      return sendJson(res, 200, { order: attachOrderItems([updated])[0] });
    }

    return sendError(res, 404, 'API endpoint not found.');
  } catch (err) {
    console.error('[API Error]', method, pathname, err.message);
    if (err.message === 'Invalid JSON payload' || err.message === 'Request body too large') {
      return sendError(res, 400, err.message);
    }
    return sendError(res, 500, 'Internal server error.');
  }
}

const server = http.createServer((req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host || `localhost:${PORT}`}`);
  const { pathname } = urlObj;

  if (pathname.startsWith('/api/')) {
    handleApiRequest(req, res, urlObj);
    return;
  }

  if (pathname === '/sitemap.xml') {
    res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(buildSitemap(getBaseUrl(req)));
    return;
  }

  if (pathname === '/robots.txt') {
    const baseUrl = getBaseUrl(req);
    const robots = [
      'User-agent: *',
      'Allow: /',
      'Disallow: /admin.html',
      'Disallow: /admin',
      'Disallow: /api/admin/',
      '',
      `Sitemap: ${baseUrl}/sitemap.xml`,
      ''
    ].join('\n');
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(robots);
    return;
  }

  serveStaticFile(req, res, pathname);
});

const HOST = '0.0.0.0';
server.listen(PORT, HOST, () => {
  const publicUrl = process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`;
  console.log(`\n  S. Diy web application running at ${publicUrl}`);
  console.log(`  Storefront : ${publicUrl}/`);
  console.log(`  Tech Blogs : ${publicUrl}/blogs.html`);
  console.log(`  Admin Panel: ${publicUrl}/admin.html`);
  console.log(`  Admin Login: admin@gmail.com / ADMIN@123\n`);
});

function gracefulShutdown(signal) {
  console.log(`Received ${signal}, shutting down cleanly...`);
  server.close(() => {
    try {
      db.close();
    } catch {}
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

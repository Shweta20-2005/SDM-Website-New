# S. Diy Web Application

Full-stack e-commerce storefront, admin dashboard, and technical blog built with **HTML, Tailwind CSS, JavaScript, Node.js, and SQLite** (`node:sqlite`, zero external npm dependencies).

## Features
- **Storefront (`/`)**: Categories, search & sort, item discounts, promo coupons, cart drawer, checkout, user registration/login (10-digit contact validation, SHA-1 password hash per spec), and order history.
- **Themes**: Live **Light / Dark / Pink** switcher persisted in `localStorage`.
- **Technical Blogs (`/blogs.html`)**: 3 engineering articles with local editorial images, full article reader, and dynamic `BlogPosting` JSON-LD schema.
- **Admin Dashboard (`/admin.html`)**: Add/delete categories, add/edit/delete items & prices, add/toggle/delete discount coupons, view & update orders, and place orders on behalf of customers.
- **SEO Ready**: Meta title/description/keywords, Open Graph, Twitter Cards, canonical URLs, Schema.org JSON-LD, dynamic `/robots.txt`, and dynamic `/sitemap.xml` automatically rewritten to your live Render URL.

## Default Accounts
- **Admin:** `ADMIN@GMAIL.COM` / `ADMIN@123`
- **Demo Customer:** `aarav.sharma@example.com` / `User@123`

## Run Locally (Requires Node.js >= 22.13)
```bash
npm start
```
Open `http://localhost:3000/`.

## Deploy on Render

### Option 1: Blueprint (Recommended)
This repository includes `render.yaml` and `.node-version` (`24`).
1. Push this repository to GitHub/GitLab.
2. In Render Dashboard, click **New + → Blueprint**.
3. Select the repository and click **Apply**.

### Option 2: Manual Web Service
- **Runtime:** Node (Node 24 via `.node-version` or `NODE_VERSION=24`)
- **Build Command:** `node -v` (or `npm install`)
- **Start Command:** `npm start`
- **Health Check Path:** `/api/health`

### SQLite Persistence Note
On Render's free plan, the filesystem is ephemeral, so the database re-seeds automatically on redeploy/restart. To persist data permanently, attach a Render **Persistent Disk** mounted at `/var/data` and set environment variable `DATA_DIR=/var/data`.

## Security Note
Passwords are hashed using **SHA-1** per the project requirement. Before handling real customer accounts in production, replace `hashPasswordSHA1` in `db.js` with `crypto.scrypt` or Argon2/bcrypt.

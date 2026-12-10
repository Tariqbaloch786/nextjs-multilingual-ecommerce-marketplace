# Next.js Multilingual E-commerce Marketplace

**A full-stack, multilingual e-commerce marketplace built with Next.js 15, React 19, TypeScript, Tailwind CSS v4, Prisma and MySQL.** It has 8 languages, display currencies per language, faceted catalog search, passwordless login, a shopping cart and checkout, Stripe-ready payments and a complete admin panel with seller roles and an audit log. It runs on localhost with **no API keys**, with Docker or with a local MySQL / MariaDB.

![Next.js](https://img.shields.io/badge/Next.js-15-black?logo=nextdotjs)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?logo=tailwindcss&logoColor=white)
![Prisma](https://img.shields.io/badge/Prisma-6-2D3748?logo=prisma)
![MySQL](https://img.shields.io/badge/MySQL%208%20%2F%20MariaDB-supported-4479A1?logo=mysql&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-compose-2496ED?logo=docker&logoColor=white)
![i18n](https://img.shields.io/badge/i18n-8_languages-6D28D9)

> The layout and interaction patterns are modelled on large online marketplaces: a dense product grid, mega-menu, cart and favorites in the header, and a mobile tab bar. No third-party names, logos or trademarks are used.

![Storefront home page: header with catalog button and search, promo strip, hero carousel and category tiles](docs/screenshots/storefront-home.jpg)

If this project is useful to you, a star on GitHub helps others find it.

## Contents

- [Screenshots](#screenshots) · [Features](#features) · [Tech stack](#tech-stack)
- [Quick start with Docker](#quick-start-with-docker) · [Manual start (XAMPP / local MySQL)](#manual-start-xampp--local-mysql) · [Demo accounts](#demo-accounts)
- [Configuration](#configuration) · [Scripts](#scripts) · [Tests](#tests)
- [Adding a language](#adding-a-language) · [Adding a currency](#adding-a-currency)
- [Deployment](#deployment): [VPS with Docker and Nginx](#vps-with-docker-and-nginx) · [Vercel with managed MySQL](#vercel-with-managed-mysql)
- [Database notes](#database-notes) · [Project structure](#project-structure)

## Screenshots

All screenshots are from a production build with the demo data (`npm run db:seed`).

| Catalog with filters | Product page |
|---|---|
| ![Category page with price, delivery, brand, colour and size filters and a product grid](docs/screenshots/category-filters.jpg) | ![Product page with image gallery, colour and size options, delivery box and seller card](docs/screenshots/product-page.jpg) |
| **Checkout in German, prices in euros** | **Admin: product list** |
| ![Checkout page in German with pickup points, a map and the order summary in euros](docs/screenshots/checkout-eur.jpg) | ![Admin product list with filters, CSV import and export, prices, stock and status](docs/screenshots/admin-products.jpg) |

**On phones in Russian, Bengali and Simplified Chinese** (390 px wide; each language has its own URLs, texts and display currency)

![Three phone screens: the home page in Russian, a product page in Bengali with the price in taka, and a category page in Chinese with prices in yuan](docs/screenshots/mobile-ru-bn-zh.jpg)

**Admin: a product's texts in all 8 languages**

![Admin product editor: translation tabs for the eight languages with name, URL slug, short description and description](docs/screenshots/admin-translations.jpg)

## Features

### Storefront
- **8 languages**: English, Português (Brasil), Русский, বাংলা, Español, 简体中文, Deutsch, Français.
  - Every URL has a locale prefix (`/en`, `/de`, …) with localized slugs and a font stack per script (Inter as the web font, system fonts for Bengali and Chinese).
  - Layout is RTL-ready, using CSS logical properties only.
- **Display currencies per language**: USD, EUR, BRL, RUB, BDT and CNY, with manual exchange rates. Prices are stored in USD and formatted with `Intl.NumberFormat`. Orders keep the currency and rate they were placed in.
- **Catalog**: a 3-level category tree with a mega-menu; filters (brand, price, color, size, storage, RAM, rating, discount, in stock), sorting and infinite scroll. Every filter state lives in the URL.
- **Search**: MySQL FULLTEXT search with live suggestions (debounced combobox, keyboard navigation, recent searches).
- **Product page**: gallery with zoom and lightbox, color and size / storage variants with their own price and stock, specs, reviews with photos and helpful votes, Q&A, similar and recently viewed products.
- **Cart and favorites**: work for guests (localStorage) and are saved to the account after sign-in, with a one-time guest merge. Prices and stock are checked again against the database.
- **Passwordless sign-in**: one-time codes by email or phone (Auth.js v5), with rate limits. Google sign-in is optional.
- **Checkout**: pickup points or courier delivery, an address book, promo codes (percent, fixed amount, free shipping), a mock card form, Stripe Payment Element or cash on delivery, and order emails in the shopper's language.
- **Account**: profile, orders with a status timeline, repeat order, addresses, favorites and my reviews.
- **Banners**: hero carousel, a promo strip on the home page and sidebar banners on category pages, all scheduled by date.
- **SEO**: a sitemap per language with hreflang alternates, `robots.txt`, canonical and hreflang links on every page, translated Open Graph / Twitter metadata with a generated image per language, and JSON-LD (Organization, WebSite search, breadcrumbs, item lists, products).

### Admin panel (`/{locale}/admin`)
- **Roles**: an **admin** sees everything; a **seller** is scoped to their own products, order lines, reviews and questions. The scope is enforced in every query and server action.
- **Products**: variants, images (sharp pipeline, WebP), specs, translations in 8 languages, and **CSV import / export** with a dry run.
- **Catalog data**: a 3-level category tree with ordering, brands and attributes.
- **Orders**: status workflow, refunds through the payment provider, internal notes, printable invoices and status emails.
- **Customers and moderation**: block and role changes; review and question moderation with store replies.
- **Translations**: a workload page with "Translate from English" (Google Translate API or a built-in mock); machine output is flagged *needs review*.
- **Storefront content**: banners, pickup points (with map coordinates) and promo codes.
- **Settings**: store name per language, currencies and the language → currency mapping, delivery fee and free-delivery threshold.
- **Dashboard and audit log**: sales charts, and an audit log of every admin change (who, what, before → after).

### Quality and operations
- TypeScript `strict` and Zod validation on every server action.
- Translation parity checks (keys, ICU arguments, CLDR plural rules), a check for untranslated database content, and a checker that forbids physical-direction CSS.
- Security headers with a Content Security Policy; rate limits in memory or in Redis.
- Vitest unit and database tests, a Playwright end-to-end suite, GitHub Actions CI.
- Docker image (standalone output, non-root) and a Compose stack with MySQL 8 and optional Redis.

## Tech stack

| Area | Technology |
|---|---|
| Framework | Next.js 15 (App Router, Turbopack), React 19 |
| Language | TypeScript (strict) |
| Styling | Tailwind CSS v4 (CSS-first `@theme` tokens), lucide-react icons |
| i18n | next-intl 4 (routing, ICU messages, typed keys) |
| Database | Prisma 6 + MySQL 8 or MariaDB 10.4+ |
| Auth | Auth.js (NextAuth v5): OTP credentials + optional Google |
| State | Zustand (cart, favorites), nuqs (URL state) |
| Forms and tables | react-hook-form + Zod, TanStack Table |
| Payments | Mock provider or Stripe |
| Email | Console / HTML files by default, SMTP via Nodemailer |
| Charts and images | Recharts, sharp |
| Rate limits | In memory, or Redis (ioredis) |
| Tests | Vitest, Playwright |
| Deployment | Docker (multi-stage, standalone output), Docker Compose, GitHub Actions |

## Prerequisites

- **With Docker**: Docker Desktop (Windows / macOS) or Docker Engine with the Compose plugin v2.20+ (Linux). Nothing else.
- **Without Docker**: Node.js 20 or newer (24 recommended) with npm, and MySQL 8 or MariaDB 10.4+ (XAMPP works).
- For the end-to-end tests: Chromium for Playwright (`npx playwright install chromium`).

## Quick start with Docker

One command builds the image, starts MySQL 8 and the app, applies the migrations and inserts the demo data:

```bash
docker compose --profile demo up -d --build
```

Open http://localhost:3000. The first build takes a few minutes; afterwards the stack starts in seconds.

- Without `--profile demo` you get an empty store (migrations only). The demo seed only runs on an **empty** database, so starting the stack again never wipes your data.
- The app container runs `prisma migrate deploy` on every start, then `node server.js`.
- Data lives in named volumes: `db-data` (MySQL), `uploads` (admin image uploads) and `app-data` (the generated `AUTH_SECRET` when you do not set one). `docker compose down` keeps them; `docker compose down -v` deletes them.
- The image is a production build: the demo code `000000` does **not** work here. Read the one-time code from the logs: `docker compose logs app | grep "\[otp\]"`.

Useful commands:

```bash
docker compose logs -f app                       # server log (sign-in codes, emails)
docker compose run --rm seed npm run db:seed     # wipe the database and insert the demo data again
docker compose run --rm seed npm run db:verify   # check the demo data
docker compose up -d --force-recreate app        # after a manual re-seed: drop cached pages
docker compose --profile redis up -d             # also start Redis; set REDIS_URL=redis://redis:6379
docker compose down                              # stop (volumes stay)
```

Ports (all configurable in `.env`, see [Configuration](#configuration)): app `3000`, MySQL `127.0.0.1:3307`, Redis `127.0.0.1:6380`. Port 3307 leaves 3306 free for a local MySQL / XAMPP.

How the image is built: `deps` (npm ci) → `builder` (`next build` with `NEXT_OUTPUT=standalone`) → `runner` (Debian slim, non-root `node` user, the Prisma CLI for migrations, sharp's prebuilt libvips). The build does not need a database: `DEFER_PRERENDER=1` skips build-time prerendering, and each ISR page (home, placeholder pages, …) is rendered on its first request and then cached exactly as it would have been at build time (same revalidation). A separate `tools` target holds the full sources for the seed and verification jobs.

## Manual start (XAMPP / local MySQL)

1. Start MySQL 8 or MariaDB. With XAMPP: open the XAMPP Control Panel and start **MySQL** (MariaDB 10.4, user `root` without a password).
2. Install and configure:

   ```bash
   npm install                 # also runs `prisma generate`
   cp .env.example .env        # Windows: copy .env.example .env
   ```

   Set `DATABASE_URL` in `.env`. XAMPP: `DATABASE_URL="mysql://root@localhost:3306/ecommerec_website"`. MySQL 8 with a password: `mysql://root:root@localhost:3306/ecommerec_website`.
3. Create the schema and the demo data:

   ```bash
   npm run db:deploy           # applies prisma/migrations (creates the database if needed)
   npm run db:seed             # deterministic demo data (wipes existing data)
   npm run db:verify           # optional: reads the data back in every language
   ```

   For quick schema experiments on a throw-away database you can use `npm run db:push` instead of migrations (see [Database notes](#database-notes)).
4. Start the development server:

   ```bash
   npm run dev                 # http://localhost:3000
   ```

Production mode without Docker: set `AUTH_SECRET`, then `npm run build && npm start` (the build reads the database, so it must be reachable).

The seed creates 71 categories, 150 products with variants, 1,100 reviews, 280 questions, 8 languages, 6 currencies, banners, pickup points, promo codes, historical orders and 4 demo accounts.

## Demo accounts

Sign in with **Log in** in the header (or open any `/account`, `/checkout` or `/admin` page) using the email or the phone number:

| Account | Email | Phone | Role |
|---|---|---|---|
| Alex Morgan | `customer@example.com` | `+15550100003` | Customer (orders, addresses, cart, favorites, reviews) |
| Lena Fischer | `kunde@example.com` | `+4915550100004` | Customer (German, EUR orders) |
| Admin | `admin@example.com` | `+15550100001` | Admin: the whole admin panel |
| Demo Seller | `seller@example.com` | `+15550100002` | Seller: admin scoped to its own products |

- **`npm run dev`**: the demo accounts accept the code **`000000`**. For any other email or phone (a new account is created on first sign-in) the code is shown on screen.
- **Production builds** (`npm start`, Docker): no bypass and no on-screen code. The code is printed to the server log as `[otp] <identifier>: <code> (valid 5 min)` unless SMTP is configured.
- Mock card: any Luhn-valid number such as `4242 4242 4242 4242`, a future expiry date and any 3-digit CVC. Promo codes: `WELCOME10`, `FREESHIP`, `ELECTRO15`.
- Emails (order confirmations, status changes) are printed to the console and saved as HTML files in `<os temp dir>/ecommerec-mail` unless SMTP is configured.

## Configuration

Only `DATABASE_URL` is required. Every other variable is optional and switches a local stand-in for a real provider. The template with comments is [`.env.example`](./.env.example).

| Variable | Without it |
|---|---|
| `DATABASE_URL` | **Required.** `mysql://USER:PASSWORD@HOST:PORT/DATABASE` (Docker Compose builds it for the app) |
| `NEXT_PUBLIC_SITE_URL` | `http://localhost:3000`. Public origin for canonical / hreflang URLs, the sitemap, `robots.txt`, JSON-LD and links in emails; HSTS is sent when it is `https://`. Inlined at build time |
| `AUTH_SECRET` | `npm run dev`: a fixed development secret. `npm start`: **required** (sessions and one-time codes are refused without it). Docker: generated once and kept in the `app-data` volume. Generate one with `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` |
| `TRUSTED_PROXY_COUNT` | `0`: forwarding headers are ignored and per-IP limits are off (per-account limits still apply). Set `1` behind one reverse proxy |
| `CLIENT_IP_HEADER` | `x-forwarded-for`. Set `x-real-ip` if the proxy only sets that header |
| `REDIS_URL` | Rate-limit counters in memory, per process. With Redis they are shared by all instances; if Redis is unreachable the app falls back to memory and logs one warning |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | The Google sign-in button is hidden. Redirect URI: `<site>/api/auth/callback/google` |
| `STRIPE_SECRET_KEY`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Mock card form (orders are marked paid at once). Both keys are needed; the publishable key is inlined at build time |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Emails and email sign-in codes go to the console (and HTML files in the temp folder) |
| `SMS_PROVIDER` | Stub only, leave empty: phone sign-in codes go to the console |
| `GOOGLE_TRANSLATE_API_KEY` | Mock machine translation in the admin (`"[de] " + text`); output is always saved as *needs review* |

Docker Compose only (`docker-compose.yml`):

| Variable | Default | Purpose |
|---|---|---|
| `APP_PORT` | `3000` | Host port of the app. `127.0.0.1:3000` publishes it on localhost only (behind Nginx) |
| `DB_PORT` | `3307` | Host port of MySQL (bound to 127.0.0.1) |
| `REDIS_PORT` | `6380` | Host port of Redis (bound to 127.0.0.1, profile `redis`) |
| `MYSQL_DATABASE`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_ROOT_PASSWORD` | `ecommerec_website`, `ecommerec`, `ecommerec`, `root` | MySQL account the app uses; change the passwords for anything but local use (URL-encode special characters) |

Container and build options: `SKIP_MIGRATIONS=1` (do not run `prisma migrate deploy` on start), `MIGRATE_MAX_ATTEMPTS` (default 20, 3 s apart, while the database starts), `AUTH_SECRET_FILE` (default `/app/data/auth-secret`), `DEBIAN_MIRROR` (build argument: another Debian mirror host for `apt`, e.g. `cdn-aws.deb.debian.org`, when `deb.debian.org` is slow from your network), `DEFER_PRERENDER=1` (build without a database; set by the Dockerfile), `NEXT_OUTPUT=standalone` (standalone output; set by the Dockerfile), `NEXT_DIST_DIR` (a second build folder next to a running dev server), `ANALYZE=true` (bundle report, also `npm run analyze`).

`NEXT_PUBLIC_*` values are compiled into the bundles: after changing them, rebuild (`npm run build`, or `docker compose build`).

## Scripts

| Script | Purpose |
|---|---|
| `npm run dev` | Development server (Turbopack) on http://localhost:3000 |
| `npm run build` / `npm start` | Production build / serve it (the build reads the database) |
| `npm run lint` | ESLint, translation parity (`check:i18n`) and logical-CSS checks (`check:logical`) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Vitest (unit + database tests), then Playwright |
| `npm run test:unit` / `test:db` / `test:e2e` | One test layer (see [Tests](#tests)) |
| `npm run db:deploy` | Apply the migrations in `prisma/migrations` (`prisma migrate deploy`) |
| `npm run db:migrate` | Create a new migration from schema changes (`prisma migrate dev`, development only) |
| `npm run db:push` | Sync the schema without migrations (throw-away local databases only) |
| `npm run db:seed` | Wipe all tables and uploads, insert the deterministic demo data |
| `npm run db:verify` | Check the seeded data in every language (includes `check:db-i18n`) |
| `npm run check:db-i18n` | Untranslated / needs-review database content per language |
| `npm run db:studio` | Prisma Studio on http://localhost:5555 |
| `npm run analyze` | Production build with the bundle analyzer |

## Tests

| Layer | Command | Needs |
|---|---|---|
| Unit (pure functions: money and currencies, slugs, cart totals and promos, order numbers, OTP hashing, rate limiter, translations fallback, JSON-LD) | `npm run test:unit` | nothing |
| Database (query layer and query counts on the demo data, sign-in codes, order numbers, promo codes) | `npm run test:db` | a seeded database (`npm run db:seed`) |
| End-to-end (Playwright: browse, language switch, filters, cart, checkout with sign-in by code, mock payment, account; admin translation edit; seller scope) | `npm run test:e2e` | a seeded database and Chromium |

Running the end-to-end suite locally:

```bash
npx playwright install chromium     # once (Linux CI: npx playwright install --with-deps chromium)
npm run db:seed                     # the demo data is the fixture
npm run test:e2e                    # starts `next dev` itself (dev-only sign-in codes are used)
E2E_LOCALES=en npm run test:e2e     # one language only (the suite covers en, ru and bn at 360 and 1280 px)
E2E_BASE_URL=http://localhost:3000 npm run test:e2e   # against a dev server that is already running
E2E_CHANNEL=chrome npm run test:e2e # use the installed Google Chrome instead of downloading Chromium
E2E_WORKERS=1 npm run test:e2e      # parallel workers (default 2)
npx playwright show-report          # open the HTML report
```

- The suite needs a **development** server (`next dev`): it signs in with the development-only codes (`000000` for the demo accounts, the code hint for new accounts). Its fixtures read the database from `DATABASE_URL`, so with `E2E_BASE_URL` that must be the same database the server uses.
- The admin and seller sign-ins are saved in `e2e/.auth/` (git-ignored) and reused while they are valid. Delete the folder to force a fresh sign-in; the demo accounts get at most 5 codes per hour.
- Each run creates its own shopper accounts with unique emails. The teardown deletes them and their orders, puts the stock, sold counts and promo usage back and resets the order counter; admin edits are restored. Only audit-log entries remain. A run interrupted before the teardown is cleaned up by a later run after 2 hours, so the suite can be run again and again on the same seeded database.

CI (`.github/workflows/ci.yml`): on every push and pull request, lint, typecheck, unit tests and a production build (against a MySQL 8 service with migrations and demo data), then a second job with a fresh MySQL 8 service runs migrations, the seed, `db:verify`, the database tests and Playwright in English, and uploads the Playwright report as an artifact. Nightly the end-to-end job runs in en, ru and bn (both widths) and the Docker images are built.

## Adding a language

1. Add the code to `LOCALE_CODES` and a row to `LOCALE_BY_CODE` in `src/config/site.ts` (code, native name, `dir`, base currency, flag path). Routing, `<html lang dir>`, the language switcher and the `Locale` type derive from it.
2. Create `messages/<code>.json` with every key of `messages/en.json`, really translated, with the CLDR plural categories of the language.
3. Add the code to `EXPECTED_LOCALES` in `scripts/check-i18n.mjs`.
4. If the language needs another script: add a system font stack `--font-<name>: var(--font-inter), "<system font>", …, sans-serif` to `@theme` in `src/app/globals.css` (Inter is the only web font; Bengali and Chinese use system fonts the same way), add the class to the `FontClass` union and map the code in `fontClassFor` (`src/lib/fonts.ts`), and add a `[lang="<code>"]` rule next to the Bengali / Chinese ones in `globals.css`.
5. Add `public/flags/<cc>.svg` (4:3, from flag-icons, MIT).
6. For a right-to-left language set `dir: "rtl"` on its row; the layout uses logical CSS properties only.
7. Add the value to the `Locale` enum in `prisma/schema.prisma` and create a migration (`npm run db:migrate -- --name add-locale-<code>`); add a seed dictionary `prisma/seed/i18n/<code>.json` (check it with `node prisma/seed/check-dictionary.mjs`) and the `GOOGLE_LANGUAGE` entry in `src/lib/translate/google.ts`; check `slugify` (`src/lib/slugify.ts`) for the script and `defaultExportDelimiter` in the CSV code.
8. Optionally map the language to a currency in the admin (Settings → Language currencies; without a row it uses USD), and fill the database content with the admin Translations page ("Translate N missing", then review).
9. Run `npm run lint`, `npm run build` and `npm run check:db-i18n`, then open `/<code>` and `/<code>/admin`.

## Adding a currency

Currencies are data, not code:

1. Admin → **Settings → Currencies → Add currency**:
   - **Code**: an ISO 4217 code the JavaScript runtime knows (`Intl`). Currencies with a 3-digit minor unit (KWD, BHD, OMR, …) are refused, because money columns keep 2 decimals.
   - **Rate**: units of the currency per 1 USD, between 0.01 and 10,000,000, at most 6 decimals. Rates are manual (no exchange-rate feed).
   - **Symbol position**: `auto` (the language's convention), before or after the amount.
   - Optional **delivery fee** and **free-delivery threshold** in that currency, with no more decimals than the currency's minor unit. Without them the USD settings are converted at the rate.
2. Admin → **Settings → Language currencies**: choose the currency of each language.

Catalog prices, promo values and settings stay in USD (the base currency, rate 1); they are converted once when displayed. Every order stores the currency and the rate it was placed with, so changing a rate never changes past orders. To have the currency in the demo data, add it to `prisma/seed/store.ts`.

## Deployment

Whatever the platform: set `AUTH_SECRET`, serve the site over HTTPS, set `NEXT_PUBLIC_SITE_URL` to the public `https://` origin before building, apply migrations with `prisma migrate deploy` (the Docker image does it on start), and keep backups of the database and the uploads.

### VPS with Docker and Nginx

1. Install Docker Engine with the Compose plugin and Nginx; point the domain at the server.
2. Get the code and create `.env` next to `docker-compose.yml`:

   ```bash
   NEXT_PUBLIC_SITE_URL=https://shop.example.com
   AUTH_SECRET=<32 random bytes, base64>
   APP_PORT=127.0.0.1:3000          # only Nginx talks to the app
   TRUSTED_PROXY_COUNT=1            # Nginx appends the client IP to X-Forwarded-For
   MYSQL_PASSWORD=<strong password>
   MYSQL_ROOT_PASSWORD=<strong password>
   # SMTP_HOST=… SMTP_USER=… SMTP_PASS=… SMTP_FROM=…   real emails
   # STRIPE_SECRET_KEY=… NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=…   real payments
   # REDIS_URL=redis://redis:6379   with --profile redis
   ```

3. Start it: `docker compose up -d --build` (add `--profile demo` once for demo data). Updates: pull the new code and run the same command; migrations are applied when the new container starts.
4. Nginx (TLS certificates from Let's Encrypt, e.g. `certbot --nginx`):

   ```nginx
   server {
     listen 80;
     server_name shop.example.com;
     return 301 https://$host$request_uri;
   }

   server {
     listen 443 ssl http2;
     server_name shop.example.com;
     ssl_certificate     /etc/letsencrypt/live/shop.example.com/fullchain.pem;
     ssl_certificate_key /etc/letsencrypt/live/shop.example.com/privkey.pem;

     client_max_body_size 12m;   # admin image uploads (10 MB + form overhead)

     location / {
       proxy_pass http://127.0.0.1:3000;
       proxy_http_version 1.1;
       proxy_set_header Host $host;
       proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
       proxy_set_header X-Forwarded-Proto $scheme;
       proxy_set_header X-Forwarded-Host $host;
     }
   }
   ```

   With exactly one proxy in front of the app, `TRUSTED_PROXY_COUNT=1` makes the rate limits use the real client IP. The app sends HSTS itself when `NEXT_PUBLIC_SITE_URL` is `https://`.
5. Backups (volume names are prefixed with the Compose project name, `ecommerec-website_`):

   ```bash
   # database
   docker compose exec -T db sh -c 'exec mysqldump --single-transaction -uroot -p"$MYSQL_ROOT_PASSWORD" "$MYSQL_DATABASE"' | gzip > db-$(date +%F).sql.gz
   # uploaded images
   docker run --rm -v ecommerec-website_uploads:/data:ro -v "$PWD":/backup alpine tar czf /backup/uploads-$(date +%F).tgz -C /data .
   # restore
   gunzip -c db-2026-01-31.sql.gz | docker compose exec -T db sh -c 'exec mysql -uroot -p"$MYSQL_ROOT_PASSWORD" "$MYSQL_DATABASE"'
   docker run --rm -v ecommerec-website_uploads:/data -v "$PWD":/backup alpine tar xzf /backup/uploads-2026-01-31.tgz -C /data
   ```

   Keep `AUTH_SECRET` in your password manager (or back up the `app-data` volume if you let the container generate it): without it every session and pending sign-in code becomes invalid.

Running several app containers: set `AUTH_SECRET` explicitly, use Redis (`REDIS_URL`) for the rate limits, and put the uploads on storage every container shares. Cached pages and their revalidation are kept per container.

### Vercel with managed MySQL

1. Create a MySQL 8 database at a managed provider that Vercel can reach (for example Aiven, DigitalOcean, AWS RDS or Azure Database for MySQL). Serverless functions open many connections: add `?connection_limit=5` (or less) to `DATABASE_URL`, or use the provider's connection pooler.
2. Import the repository in Vercel and set the environment variables: `DATABASE_URL`, `AUTH_SECRET`, `NEXT_PUBLIC_SITE_URL` (your domain), and SMTP so sign-in codes and emails reach people (the console fallback is invisible on Vercel). Add `REDIS_URL` (a hosted Redis that accepts TCP connections, e.g. `rediss://…`) so the rate limits are shared between function instances.
3. Build command: `npm run db:deploy && npm run build` (migrations first; the build prerenders the home page from the database). Seed once from your machine if you want demo data: `DATABASE_URL=<managed url> npm run db:seed`.
4. **Uploads are the limitation.** Admin image uploads are written to the local disk (`public/uploads`, `src/lib/storage/local.ts`). On Vercel the file system is read-only apart from a temporary folder that is neither persistent nor shared between instances, so uploaded images would be lost. Before letting admins upload images there, implement the `Storage` interface in `src/lib/storage/` for an object store (S3, R2, Vercel Blob, …); the seeded catalog images (picsum.photos) and everything else work as they are. Without that, prefer the Docker deployment.

## Database notes

- **Migrations**: the schema history lives in `prisma/migrations`. `npm run db:deploy` (`prisma migrate deploy`) applies it; the Docker image does so on every start. After changing `prisma/schema.prisma`, create a migration with `npm run db:migrate -- --name <change>` and commit it.
- **`db:push`** syncs the schema without migration history and is meant for throw-away local databases only. A database created with `db:push` can be moved to migrations once: `npx prisma migrate resolve --applied 0_init`, then `npm run db:deploy`.
- **MySQL 8 and MariaDB 10.4** are both supported and give the same results (search, collation, locking, the demo data checks). Differences worth knowing:
  - Tables are created with `utf8mb4_unicode_ci` on both, whatever the server default (MySQL 8 defaults to `utf8mb4_0900_ai_ci`). Comparisons are case-, accent- and width-insensitive (`weiß` = `weiss`, `чёрный` = `черный`); email and phone lookups compare bytes on top of that.
  - MySQL 8 runs in strict mode with `ONLY_FULL_GROUP_BY` by default (XAMPP's MariaDB does not): a value longer than its column is an error instead of being cut off.
  - JSON columns are native `JSON` on MySQL 8 (object keys come back sorted) and `LONGTEXT` with a JSON check on MariaDB; Prisma returns the same objects.
  - Table names are case-sensitive on Linux. XAMPP on Windows stores them in lower case, so a `mysqldump` from Windows cannot be restored as is onto a Linux server: create the schema with migrations there and move data with `--no-create-info`, or rename the tables.
  - XAMPP's default `max_allowed_packet` is 1 MB (MySQL 8: 64 MB); the app batches large writes to stay below it.

## Project structure

```
docker/          container entrypoint (migrations on start) and the demo-seed job
e2e/             Playwright end-to-end suite
messages/        UI strings, one JSON file per language (en.json is canonical)
prisma/          schema.prisma, migrations, seed + verification, seed texts per language
scripts/         i18n parity and logical-CSS checkers
src/app/         [locale]/(shop) storefront, [locale]/admin admin panel, API routes, sitemaps
src/actions/     server actions (validated with Zod)
src/components/  storefront and admin UI
src/lib/         data access, money and currencies, orders, auth, payments, email, SEO, admin services
src/stores/      Zustand stores (cart, favorites, UI)
tests/           Vitest unit and database tests
```

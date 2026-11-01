# Next.js Multilingual E-commerce Marketplace

**A full-stack, multilingual e-commerce marketplace built with Next.js 15, React 19, TypeScript, Tailwind CSS v4, Prisma and MySQL.** It has 8 languages, display currencies per language, faceted catalog search, passwordless login, a shopping cart and checkout, Stripe-ready payments and a complete admin panel with seller roles and an audit log. It runs on localhost with **no API keys**.

![Next.js](https://img.shields.io/badge/Next.js-15-black?logo=nextdotjs)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?logo=tailwindcss&logoColor=white)
![Prisma](https://img.shields.io/badge/Prisma-6-2D3748?logo=prisma)
![MySQL](https://img.shields.io/badge/MySQL%20%2F%20MariaDB-supported-4479A1?logo=mysql&logoColor=white)
![i18n](https://img.shields.io/badge/i18n-8_languages-6D28D9)

> The layout and interaction patterns are modelled on large online marketplaces: a dense product grid, mega-menu, cart and favorites in the header, and a mobile tab bar. No third-party names, logos or trademarks are used.

## Features

### Storefront
- **8 languages**: English, Português (Brasil), Русский, বাংলা, Español, 简体中文, Deutsch, Français.
  - Every URL has a locale prefix (`/en`, `/de`, …), with `hreflang` alternates, localized slugs and fonts per script.
  - Layout is RTL-ready, using CSS logical properties only.
- **Display currencies per language**: USD, EUR, BRL, RUB, BDT and CNY, with manual exchange rates. Prices are stored in USD and formatted with `Intl.NumberFormat`. Orders keep the currency and rate they were placed in.
- **Catalog**: a 3-level category tree with a mega-menu.
  - Filters: brand, price, color, size, storage and RAM, plus rating, discount and in-stock.
  - Sorting and infinite scroll; every filter state lives in the URL.
- **Search**: MySQL FULLTEXT search with live suggestions (debounced combobox, keyboard navigation, recent searches).
- **Product page**: gallery with zoom and lightbox, and color and size/storage variants with their own price and stock.
  - Specs, reviews with photos and helpful votes, and Q&A.
  - Similar products and recently viewed.
  - JSON-LD structured data.
- **Cart and favorites**: work for guests (localStorage) and are saved to the account after sign-in, with a one-time guest merge. Prices and stock are checked again against the database.
- **Passwordless sign-in**: one-time codes by email or phone (Auth.js v5), with rate limits. Google sign-in is optional.
- **Checkout**: pickup points or courier delivery, an address book, and promo codes (percent, fixed amount, free shipping).
  - Payment by a mock card form, Stripe Payment Element, or cash on delivery.
  - Order confirmation emails in the shopper's language.
- **Account**: profile, orders with a status timeline, repeat order, addresses, favorites and my reviews.
- **Banners**: hero carousel, a promo strip on the home page and sidebar banners on category pages, all scheduled by date.

### Admin panel (`/{locale}/admin`)
- **Roles**: an **admin** sees everything; a **seller** is scoped to their own products, order lines, reviews and questions. The scope is enforced in every query and server action.
- **Products**: variants, images (sharp pipeline, WebP), specs, translations in 8 languages, and **CSV import/export** with a dry run.
- **Catalog data**: a 3-level category tree with ordering, brands and attributes.
- **Orders**: status workflow, **refunds through the payment provider**, internal notes, printable invoices and status emails.
- **Customers and moderation**: customers with block and role changes, plus review and question moderation with store replies.
- **Translations**: a workload page with "Translate from English" (Google Translate API or a built-in mock). Rows are flagged *needs review*.
- **Storefront content**: banners, pickup points (with map coordinates) and promo codes.
- **Settings**: store name per language, currencies and the language → currency mapping, delivery fee and free-delivery threshold.
- **Dashboard and audit log**: a dashboard with sales charts, and an **audit log** of every admin change (who, what, before → after).

### Quality
- TypeScript `strict` and Zod validation on every server action.
- Translation parity checks (keys, ICU arguments, CLDR plural rules) and a checker that forbids physical-direction CSS.
- Accessible widgets: keyboard navigation, focus management and ARIA, plus layouts tested at 360 px.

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

## Quick start

Prerequisites: Node.js 20 or newer, npm, and a local MySQL 8 or MariaDB (XAMPP works).

```bash
npm install                 # also runs `prisma generate`
cp .env.example .env        # Windows: copy .env.example .env
                            # XAMPP / MariaDB without a root password:
                            # DATABASE_URL="mysql://root@localhost:3306/ecommerec_website"
npm run db:push             # creates the database and syncs the schema
npm run db:seed             # demo data (wipes existing data)
npm run dev                 # http://localhost:3000
```

The seed is deterministic. It creates 71 categories, 150 products with variants, 1,100 reviews, 280 questions, 8 languages, 6 currencies, banners, pickup points, promo codes, historical orders and 4 demo accounts. `npm run db:verify` reads the data back in every language.

### Demo accounts

During `npm run dev` the demo accounts accept the code **`000000`**. For any other email or phone, a code appears on screen.

| Account | Email | Role |
|---|---|---|
| Alex Morgan | `customer@example.com` | Customer (orders, cart, favorites) |
| Lena Fischer | `kunde@example.com` | Customer (German, EUR orders) |
| Admin | `admin@example.com` | Admin, the whole admin panel |
| Demo Seller | `seller@example.com` | Seller, scoped admin |

Test card for the mock payment form: `4242 4242 4242 4242`, any future expiry date, any CVC. Promo codes: `WELCOME10`, `FREESHIP`, `ELECTRO15`.

## Configuration

Only `DATABASE_URL` is required. The other variables are optional and enable real providers. Without them, every integration falls back to a local stand-in. See [`.env.example`](./.env.example).

| Variable | Without it |
|---|---|
| `AUTH_SECRET` | A fixed development secret (required for `npm start`) |
| `NEXT_PUBLIC_SITE_URL` | `http://localhost:3000` (canonical URLs, emails) |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | The Google sign-in button is hidden |
| `STRIPE_SECRET_KEY` / `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Mock card form |
| `SMTP_*` | Emails and sign-in codes are printed to the console |
| `GOOGLE_TRANSLATE_API_KEY` | Mock machine translation in the admin |

## Scripts

| Script | Purpose |
|---|---|
| `npm run dev` | Development server (Turbopack) |
| `npm run build` / `npm start` | Production build / serve it (the build needs the database) |
| `npm run lint` | ESLint, translation checks and logical-CSS checks |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run db:push` | Sync the Prisma schema to the database |
| `npm run db:seed` | Wipe and insert the deterministic demo data |
| `npm run db:verify` | Check the seeded data in every language |
| `npm run db:studio` | Prisma Studio |

## Project structure

```
messages/        UI strings, one JSON file per language (en.json is canonical)
prisma/          schema.prisma, seed + verification, seed texts per language
scripts/         i18n parity and logical-CSS checkers
src/app/         [locale]/(shop) storefront, [locale]/admin admin panel, API routes
src/actions/     server actions (validated with Zod)
src/components/  storefront and admin UI
src/lib/         data access, money and currencies, orders, auth, payments, email, admin services
src/stores/      Zustand stores (cart, favorites, UI)
```

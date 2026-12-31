<div align="center">

<img src="public/img/brand/png/mdg-logo-stacked@2000w.png" alt="Makhuluseni Development Group logo" width="260">

# MDG Website

**Roads, civil works and the procurement behind them.**

The public website, supplier and client portals, and admin system for **Makhuluseni Development Group (Pty) Ltd**, a roads and civil works contractor in KwaZulu-Natal.

![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A5%2020.11-339933?logo=nodedotjs&logoColor=white)
![Express](https://img.shields.io/badge/Express-5-000000?logo=express&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-better--sqlite3-003B57?logo=sqlite&logoColor=white)
![Tests](https://img.shields.io/badge/tests-46%20passing-brightgreen)
![Build step](https://img.shields.io/badge/front--end%20build-none-lightgrey)
![License](https://img.shields.io/badge/license-MIT-12780C)

[Features](#features) · [Quick start](#quick-start) · [Configuration](#configuration) · [Portals](#portals) · [Quote evaluation](#online-quotes-and-strivora) · [Deploy](#deployment) · [Before launch](#before-launch)

<img src="docs/screenshots/home-desktop.png" alt="MDG home page with photo slideshow and company facts" width="820">

</div>

---

## Overview

MDG builds and upgrades roads, stormwater and earthworks for municipalities and private developers, and also runs the procurement and contract administration around those projects. This repository is everything behind its online presence:

- a **public site** that presents the company, its services and projects, and open requests for quotation (RFQs);
- a **supplier portal** where suppliers register, keep compliance documents current and submit sealed quotes online;
- a **client portal** where MDG's clients follow their projects' progress, updates and site photos;
- an **admin area** where MDG staff manage all of the above.

It is a single Node.js application: server-rendered EJS pages, SQLite for storage, no front-end framework and no build step.

## Features

### Public site

| | |
|---|---|
| **Company and services** | Home, About, and four services each with its own page: roads and civil works, procurement and contract administration, supplier development, and site and materials logistics. |
| **Projects** | Filterable project list with detail pages, managed from the admin area. |
| **Opportunities** | Open RFQs with closing times, estimates and downloadable documents. They close automatically. |
| **Supplier registration** | Application form with compliance document uploads and a password, so registration becomes the supplier's account. |
| **Contact and quote request** | Validated forms with a honeypot, CSRF protection and optional confirmation emails with a reference number. |
| **Photos and motion** | Hero slideshow with pause control, a gallery with lightbox, and scroll animations. All of it respects reduced-motion settings and degrades without JavaScript. |

### Supplier portal (`/portal/supplier`)

- **Compliance vault** with nine kinds of document, three of them required (CSD report, tax compliance PIN, CIPC registration), each with an expiry or issue date and one of five states: current, expires soon, expired, date needed or missing.
- **Automatic reminders** 30 days and 7 days before expiry, and on the day it expires. Each is sent once.
- **Online quoting** on open RFQs once MDG approves the supplier. The form asks only for the price, the quote PDF and notes.
- **Full history**: replaced documents are kept, and every quote can be followed from sealed to the outcome.

### Client portal (`/portal/client`)

- Invitation-only access, with no public sign-up.
- Per project: a four-stage track, progress, key dates, the site contact, and updates with private photos in a lightbox.

### Admin area (`/admin`)

- Overview of what needs attention.
- **Enquiries** inbox with status, internal notes, search, CSV export and delete (for POPIA requests).
- **Suppliers**: review applications and documents, approve (which emails the supplier), add notes, export CSV.
- **Clients**: add clients, invite their people, add projects, post updates with up to 8 photos each, and email the client about each update.
- **Projects**: add, edit, hide, feature on the home page, upload a photo.
- **Opportunities and quotes**: publish RFQs, keep quotes sealed until closing, send them for evaluation, record the award, and email suppliers the outcome.
- Change-password page that signs out other sessions.

## Online quotes and Strivora

Quotes submitted online are **sealed** until the RFQ closes. Before then the admin sees only how many have arrived, with no prices or documents.

After closing, one button sends the quotes to **Strivora**, a separate procurement-evaluation service. Strivora reads each quote PDF, checks CSD, tax and declarations, scores the quotes under the 80/20 (or 90/10 for larger contracts) preference point system, and ranks them. A person signs the evaluation off in Strivora; only then can MDG record the award.

```mermaid
sequenceDiagram
    participant S as Supplier
    participant M as MDG website
    participant V as Strivora
    participant A as MDG admin
    S->>M: Submit price + quote PDF (sealed)
    Note over M: Quotes stay sealed until closing time
    A->>M: Send quotes for evaluation
    M->>V: Bid pack per quote (quote + documents on file at closing)
    V-->>M: Provisional ranking, points and flags
    V-->>M: Final results after evaluator sign-off
    A->>M: Record award (reason needed if not ranked first)
    M-->>S: Outcome email, if MDG chooses to send it
```

Each bid pack is a single PDF: the quote first, then a contents page and the supplier's compliance documents as they stood at closing. Documents uploaded after closing are not included.

Strivora is configured with `STRIVORA_URL` and `STRIVORA_API_KEY`. Outside production the site defaults to Strivora's demo mode at `http://localhost:3100`.

## Architecture

```mermaid
flowchart LR
    B[Browser] --> APP
    subgraph APP[Express 5 app]
        P[Public pages and forms]
        SP[Supplier portal]
        CP[Client portal]
        AD[Admin]
    end
    APP --> DB[(SQLite<br/>DATA_DIR/mdg.sqlite)]
    APP --> UP[(Private uploads<br/>DATA_DIR/uploads)]
    APP --> MAIL[SMTP provider]
    APP --> STV[Strivora API]
```

**Stack:** Node.js 20.11+ (the Docker image uses Node 22), Express 5, EJS, better-sqlite3, helmet, express-session with a SQLite session store, multer, nodemailer, pdf-lib, bcryptjs, express-rate-limit.

The database has 15 tables covering admin users and sessions, enquiries, suppliers and their documents, projects, opportunities and quotes, portal tokens, clients and their users, projects, updates and update photos. The schema is in `src/db/schema.sql` and is applied automatically on start.

## Quick start

**Requirements:** Node.js 20.11 or newer. Python 3 is needed only to regenerate logos, drawings or photos.

```bash
git clone https://github.com/luthando-khumalo/mgd-website.git
cd mgd-website
npm install
cp .env.example .env
```

Then, in `.env`, set `NODE_ENV=development` and, to create your first admin account on start-up, set `ADMIN_EMAIL` and `ADMIN_PASSWORD`. (Passwords must be at least 12 characters. You can instead run `npm run admin:create` later.) In development, a built-in session secret is used, so nothing else is required.

```bash
npm run seed:demo   # optional: sample RFQs, suppliers and a client for previewing
npm run dev         # starts http://localhost:3000 and restarts on changes
```

The demo seed prints the sign-in details for its sample supplier and client accounts. **Never run it in production**, and delete the demo opportunities before going live.

Remove `ADMIN_PASSWORD` from `.env` after the first start.

### Scripts

| Command | What it does |
|---|---|
| `npm start` | Run the server (production). |
| `npm run dev` | Run with automatic restart on file changes. |
| `npm test` | Run the 46 automated tests (`node:test` and `supertest`). |
| `npm run seed` | Insert the base content (the three starting projects). |
| `npm run seed:demo` | Also insert demo RFQs and portal accounts. Development only. |
| `npm run admin:create` | Create an admin user interactively. |
| `npm run reminders` | Send supplier document reminders once (for use with an external scheduler). |
| `npm run build:logo` | Regenerate the logo files (Python 3, `fonttools`, `numpy`, `matplotlib`). |
| `npm run build:drawings` | Regenerate the survey drawings (same Python packages). |

### Health check

`GET /api/health` returns `200` when the app is running. The Dockerfile and `render.yaml` both use it.

## Configuration

Copy `.env.example` to `.env`. Settings are read in `src/config.js`.

| Variable | Default | Purpose |
|---|---|---|
| `NODE_ENV` | `development` | Set to `production` on the live server. |
| `PORT` | `3000` | Port to listen on. |
| `SESSION_SECRET` | dev-only value | **Required in production**: a random string of at least 32 characters. The app refuses to start without it. |
| `SITE_URL` | `http://localhost:3000` | Public address, used in emails, the sitemap and social previews. |
| `DATA_DIR` | `data` | Database and uploaded documents. **Must be persistent storage.** |
| `DB_FILE` | `mdg.sqlite` | Database file name inside `DATA_DIR`. |
| `TRUST_PROXY` | on in production | Set `true` behind a proxy or load balancer. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` | empty | Email delivery. Without SMTP, notifications are only logged. |
| `MAIL_FROM` | set in `.env.example` | Sender shown on outgoing email. |
| `NOTIFY_EMAIL` | set in `.env.example` | Who receives new enquiry and supplier notifications. |
| `SEND_ACKNOWLEDGEMENTS` | `false` | `true` emails people a confirmation with their reference. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | empty | Creates the first admin on start-up if none exists. Remove the password afterwards. |
| `MAX_UPLOAD_MB` | `5` | Largest supplier document. |
| `BID_MAX_MB` | `25` | Largest quote PDF a supplier can upload. |
| `STRIVORA_URL`, `STRIVORA_API_KEY` | demo defaults outside production | Strivora's address and the connection key (starts with `stv_`). |
| `STRIVORA_TIMEOUT_MS` | `15000` | How long to wait for Strivora. |
| `REMINDERS` | `on` | Set to `off` to stop the built-in daily reminder job and run `npm run reminders` from a scheduler instead. |

Company facts (address, phone, registration number, optional CIDB, B-BBEE, CSD and VAT details, and the information officer) live in `src/content/company.js`. Optional fields only appear on the site once filled in. Service copy is in `src/content/services.js`.

## Security and privacy

- **Headers:** strict Content-Security-Policy with no inline script or style, `frame-ancestors 'none'`, a restrictive Permissions-Policy, a strict referrer policy and HSTS in production.
- **Forms:** CSRF tokens on every form, a honeypot on public forms, and rate limits including on sign-in.
- **Accounts:** bcrypt password hashes. Invitation and reset tokens are random, stored as SHA-256 hashes, single use and short-lived (7 days for invitations, 2 hours for resets). Sign-in redirects are limited to the site's own paths, and "forgot password" gives the same answer for unknown emails.
- **Sessions:** HTTP-only, `SameSite=Lax` and `Secure` in production, stored in SQLite, 8-hour rolling lifetime.
- **Files:** uploads are checked by their real content, not their extension. Supplier documents and client photos are stored outside the public folder and are served only to their owner and to admins.
- **Data:** hashed IP addresses and formula-safe CSV exports. Portal pages are `noindex` and disallowed in `robots.txt`.
- **POPIA:** a privacy notice at `/privacy`, and admin delete for enquiries.
- **Accessibility:** WCAG AA contrast, skip link, visible focus, accessible error messages and a no-JavaScript fallback for every form.

## Portals

<details>
<summary><strong>Supplier and client portal details</strong></summary>

**Suppliers** register at `/suppliers/register`, choose a password and are signed straight in. Approve a supplier in **Admin → Suppliers** by setting the status to Approved; they are emailed straight away. Replaced documents are kept, because a quote that closed earlier was evaluated with them.

**Clients** cannot sign up. In **Admin → Clients**, add the client, then invite each person by email. Add the client's projects, then post updates as the work moves through the four stages. Each update sets the project's stage and progress and can carry up to 8 photos (JPG, PNG or WebP, 10 MB each). Removing a person ends their access on their next request, and deleting a client deletes its photo files.

Both portals have password reset by email.

</details>

## Content and media

<details>
<summary><strong>Pictures, photos, motion and brand assets</strong></summary>

### Pictures

The site photos in `public/img/site` are MDG's own. The pictures in `public/img/work` are **AI-generated illustrations** made with Figma AI. They show the kind of work MDG does, not MDG's crews or projects, and the site marks each one "Illustration". They are never used for a project.

To replace an illustration with a real photo: keep the file name (for example `kerb-laying`), put the new photo in `tools/photos/illustrations-src/`, run `python3 tools/photos/process_illustrations.py`, and update the alt text in `src/content/illustrations.js`. When a picture is a real photo, remove the "Illustration" label by passing `tag: false` where it is used.

### Site photos

Photos live in `public/img/site/`; captions and descriptions are in `src/content/photos.js`. To add one, put the original JPG in `tools/photos/originals/`, add it to `tools/photos/process_photos.py`, then run `python3 tools/photos/process_photos.py`. The script blurs number plates (you give it the box to blur), corrects tone, strips location and other metadata, and writes WebP files in three sizes.

### Motion

The outline logo draws itself once on load, the slideshow advances every 6.5 seconds with play/pause and markers, the service strip moves continuously with its own pause button, and sections animate in as you scroll. With reduced motion switched on, the page is still and the photo controls are manual. Browsers without scroll-linked animation show every section straight away, and without JavaScript the first photo shows on its own.

### Brand assets

The logo was redrawn from the company letterhead: a double arc over stacked initials, with all type converted to outlines so it renders the same everywhere.

| File | Use |
|---|---|
| `public/img/brand/mdg-logo-stacked.svg` | Primary logo: letterhead, documents, signage |
| `public/img/brand/mdg-logo-horizontal.svg` | Website header, email signatures |
| `public/img/brand/mdg-mark.svg` | Compact mark (the arc over MDG) |
| `views/partials/brand-watermark.ejs` | Outline mark used large in page backgrounds |
| `*-reverse.svg` | The same logos for dark backgrounds |
| `public/img/brand/png/*@2000w.png` | High-resolution PNGs for Word and PowerPoint |
| `favicon.svg`, `public/favicon.ico`, `png/apple-touch-icon.png`, `png/icon-*.png` | Browser and app icons |

**Colours:** green `#12780C`, asphalt `#23292B`, survey `#F2F5F1` and road-marking yellow `#F2B500` (use the yellow only on dark backgrounds). **Type:** Barlow and Barlow Semi Condensed, self-hosted under the SIL Open Font License.

</details>

## Screenshots

| Services | Gallery | Mobile |
|---|---|---|
| <img src="docs/screenshots/service-desktop.png" alt="A service page" width="330"> | <img src="docs/screenshots/about-gallery.png" alt="About page gallery" width="330"> | <img src="docs/screenshots/home-mobile.png" alt="Home page on a phone" width="120"> |

## Deployment

The site needs a Node host with **persistent storage**, because the database and uploaded documents are files. Back up `DATA_DIR` regularly: it holds every enquiry, application and document.

<details open>
<summary><strong>Render</strong></summary>

Push to GitHub and create a Blueprint from `render.yaml`. It needs a paid instance for the persistent disk (mounted at `/var/data`). Set `SITE_URL` and the SMTP variables, then open a shell and run `npm run admin:create`.

</details>

<details>
<summary><strong>Docker</strong></summary>

```bash
docker build -t mdg-website .
docker run -p 3000:3000 -v mdg-data:/app/data --env-file .env mdg-website
```

The image runs as a non-root user and includes a health check.

</details>

<details>
<summary><strong>A VPS</strong></summary>

```bash
npm ci --omit=dev
node server.js   # run under PM2 or systemd, behind nginx with HTTPS
```

Set `TRUST_PROXY=true`.

</details>

## Project structure

```
server.js              Entry point
src/
  app.js               Express app: security headers, sessions, routes
  config.js            Environment settings
  content/             Company facts, services, process steps (edit copy here)
  db/                  Schema, connection, seed data
  lib/                 Validation, CSRF, uploads, email, formatting, Strivora client,
                       portal sign-in, compliance rules, bid packs, reminders
  routes/              Public pages, forms, quotes, client and supplier portals, admin
views/                 EJS templates (layout, pages, partials, portal, admin)
public/                CSS, JavaScript, fonts, logos and drawings
scripts/               create-admin.js, reminders.js
tests/                 node:test and supertest
tools/                 Logo, drawing and photo generators (Python); sample quote PDFs
docs/                  Code review and screenshots
```

## Testing

`npm test` runs 46 tests against a separate test database. They cover page rendering and headings, security headers, forms (CSRF, validation, honeypot), supplier registration and upload checks, admin sign-in and workflows, both portals (including one client never seeing another's data), the reminder schedule, bid packs, sealed quoting, award rules, and recovery when Strivora is unavailable. Strivora is replaced by a mock server in these tests.

The code review, including what was fixed and what was verified in the browser, is in [docs/REVIEW.md](docs/REVIEW.md).

## Before launch

Some content states company policy or facts only MDG can confirm. The details are in [docs/REVIEW.md](docs/REVIEW.md).

- [ ] Fill in the optional compliance details in `src/content/company.js` (CIDB grading, B-BBEE level, CSD number, VAT number) and the information officer's name. Leave blank rather than guess: procurement officers check them.
- [ ] Set office hours in `src/content/company.js`.
- [ ] Confirm the three project descriptions, the supplier-outcome wording, the fraud notice and the retention periods in the privacy notice.
- [ ] Confirm MDG is happy to show the truck operator's name that is still readable in one site photo.
- [ ] Set Strivora's goals for MDG (HDI, women, youth, based in KZN) from MDG's procurement policy; they are placeholders. Decide which price counts when the PDF and the typed total differ.
- [ ] Replace the AI illustrations with real site photos over time.
- [ ] Delete demo opportunities and demo accounts if `seed:demo` was ever run.
- [ ] Set `SESSION_SECRET`, `SITE_URL`, SMTP and Strivora variables, and confirm `DATA_DIR` is persistent and backed up.

## Release history

| Version | Highlights |
|---|---|
| **4.0** | Supplier and client portals, compliance vault with reminders, bid packs, illustrative pictures of the work. |
| **3.0** | Online quoting with sealed quotes and evaluation by Strivora. |
| **2.1** | Photos and motion: slideshow, gallery with lightbox, scroll animations. |
| **2.0** | Full-stack rebuild of the original single-page site: eight main pages, quote form, supplier registration, admin area. |

## Licence

MIT © 2026 Luthando Khumalo. The Barlow fonts are under the SIL Open Font License (`public/fonts/OFL-Barlow.txt`).

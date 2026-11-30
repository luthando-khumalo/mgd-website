# MDG website

Website and admin system for **Makhuluseni Development Group (Pty) Ltd**: roads, civil works and procurement in KwaZulu-Natal.

Version 2 replaces the original single-page `home.html` with a full-stack site: eight main pages plus service, project and opportunity detail pages, a working quote form and supplier registration with document uploads, and an admin area for enquiries, suppliers, projects and requests for quotation.

Version 3 adds online quoting: suppliers submit quotes against open requests for quotation, the quotes stay sealed until closing, and **Strivora** evaluates them (compliance checks, 80/20 or 90/10 scoring, ranking and a signed-off report) before MDG records the award.

Version 4 adds two portals and pictures of the work:

- **Supplier portal**: a supplier's registration becomes their account. MDG approves them before they can quote. Their compliance documents live in a vault with expiry dates, they're reminded before anything expires, and the documents on file at closing are attached to every quote sent to Strivora.
- **Client portal**: MDG invites the people at each client. They see their projects' stage, progress, key dates, and the updates and site photos MDG posts.
- **Illustrative pictures** of road and civil work on the service pages and page headers. They're AI-generated and marked "Illustration" on the site. See [Pictures](#pictures).

![Home page](docs/screenshots/home-desktop.png)

## What's included

**Public site**

| Page | URL |
|------|-----|
| Home | `/` |
| About and company details | `/about` |
| Services, with one page per service | `/services`, `/services/:slug` |
| Projects, filterable, with detail pages | `/projects`, `/projects/:slug` |
| Becoming a supplier | `/suppliers` |
| Supplier registration (with uploads) | `/suppliers/register` |
| Open requests for quotation | `/opportunities`, `/opportunities/:ref` |
| Submit a quote online (approved suppliers, signed in) | `/opportunities/:ref/quote` |
| Contact and quote request | `/contact` |
| Portals: choose client or supplier | `/portal` |
| Client portal: projects, stages, updates and photos | `/portal/client` |
| Supplier portal: compliance documents, quotes, account | `/portal/supplier` |
| Privacy notice (POPIA) | `/privacy` |
| Branded 404 and error pages, `robots.txt`, `sitemap.xml`, web manifest, health check | |

**Admin area** (`/admin`)

- An overview of what needs attention.
- An enquiries inbox with status, internal notes, search, CSV export and delete (for POPIA requests).
- Suppliers: applications with their compliance documents and status, an approval step that emails the supplier, notes and CSV export.
- Clients: add a client, invite their people, add their projects, and post progress updates with up to 8 site photos each. The client can be emailed about every update.
- Projects: add, edit, hide, feature on the home page and upload a photo.
- Opportunities (RFQs): publish with a closing time, an estimate and an optional PDF, and choose whether suppliers can quote online. They close automatically.
- Quotes received online: sealed until closing, then sent to Strivora with one button. The ranking, points and matters for attention come back from Strivora; once the evaluation is signed off there, record the award and, if you choose, email every supplier the outcome. Download the evaluation report from the same page.
- A change-password page that signs out your other sessions.

**Under the hood**

- Node.js, Express 5 and EJS templates, with SQLite through better-sqlite3. No front-end framework or build step.
- Email notifications through any SMTP provider, with optional acknowledgements to the people who submit forms.
- Security:
  - strict Content Security Policy and CSRF tokens;
  - rate limits, plus a honeypot on public forms;
  - bcrypt passwords;
  - uploads checked by their real file content;
  - private document storage, hashed IP addresses and formula-safe CSV exports.
- Accessibility: WCAG AA contrast, a skip link, visible focus, accessible error messages and a no-JavaScript fallback for every form.
- SEO: meta descriptions, canonical URLs, Open Graph image, `GeneralContractor` structured data and a sitemap.

## Run it locally

You need **Node.js 20.11 or newer**.

```bash
npm install
npm run seed:demo      # optional: adds sample opportunities so you can see those pages
npm run admin:create   # create your admin login (prompts for email and password)
npm run dev            # http://localhost:3000, restarts when you edit files
```

Run the tests with `npm test`.

After `npm run seed:demo` you can sign in to both portals:

| Portal | Email | Password |
|--------|-------|----------|
| Client | `client@hillcrestpark.example` | `demo-client-2026` |
| Supplier (all documents current) | `tenders@umgeniprecast.example` | `demo-supplier-2026` |
| Supplier (tax PIN expires soon) | `quotes@inandaconcrete.example` | `demo-supplier-2026` |
| Supplier (waiting for approval) | `hire@thukelaplant.example` | `demo-supplier-2026` |

The demo client and suppliers are fictional. Delete them before going live.

### Run it with Strivora (online quotes)

Strivora is a separate app that evaluates the quotes. On your PC, run it in demo mode next to the website, in two terminals:

```bash
# Terminal 1: Strivora, http://localhost:3100
cd path/to/strivora-app
npm install
npm run demo:mdg

# Terminal 2: this website, http://localhost:3000
npm run dev
```

In development the website connects to `http://localhost:3100` with Strivora's demo key, so there is nothing to configure. `npm run seed:demo` adds a closed request for quotation (MDG-RFQ-…-011) with four quotes ready to send, and an open one (…-014) with two sealed quotes.

To try it: open **Admin → Opportunities → Quotes** on the closed RFQ and select **Send 4 quotes to Strivora**. Each quote goes as one PDF: the supplier's quote, then a contents page and the compliance documents they had on file at the closing time. Then **Open in Strivora**, confirm each bid under Review, **Submit for sign-off** on Results, and sign off. Back in the admin, the results show as final and you can record the award. The four sample quote PDFs are also in `tools/demo-quotes`, for submitting through the public form.

Strivora's demo mode keeps everything in memory. If you restart it, the admin says Strivora no longer has the evaluation and lets you send the quotes again.

## Configuration

Copy `.env.example` to `.env` and fill it in. The important settings:

| Variable | What it does |
|----------|--------------|
| `SESSION_SECRET` | **Required in production.** A random string of at least 32 characters. |
| `SITE_URL` | The public address, for example `https://www.makhuluseni.co.za`. |
| `DATA_DIR` | Where the database and uploaded documents are stored. Must be persistent. |
| `SMTP_*`, `NOTIFY_EMAIL` | Email for notifications. Without SMTP, notifications are only logged. |
| `SEND_ACKNOWLEDGEMENTS` | `true` sends people a confirmation email with their reference. |
| `STRIVORA_URL` | Strivora's address, for example `https://app.strivora.co.za`. Defaults to `http://localhost:3100` outside production. |
| `STRIVORA_API_KEY` | The key from Strivora **Connections** (starts with `stv_`). Defaults to the demo key outside production. |
| `BID_MAX_MB` | Largest quote PDF a supplier can upload. Default 25. |
| `REMINDERS` | The server emails suppliers about expiring documents once a day. Set to `off` if you run `npm run reminders` from a scheduler instead. |

Company facts (address, phone, registration number, optional CIDB, B-BBEE and CSD details, and the information officer) live in `src/content/company.js`. Optional fields only appear on the site once they're filled in. Service copy is in `src/content/services.js`.

## Portals

**Suppliers** register at `/suppliers/register` and choose a password there; they're signed straight in. In the portal they:

- keep nine kinds of compliance document, three of them required (CSD report, tax compliance PIN, CIPC registration), each with its expiry or issue date;
- get an email 30 days and 7 days before a document expires, and when it does;
- quote on open requests once approved. The quote form asks only for the price, the quote PDF and notes, because company details and documents come from the account;
- follow every quote from sealed to the outcome.

Approve a supplier in **Admin → Suppliers** by setting the status to Approved; they're emailed straight away. Replaced documents are kept, because a quote that closed earlier was evaluated with them.

**Clients** can't sign up. In **Admin → Clients**, add the client, then invite each person by email. The invitation link works once, for 7 days. Add the client's projects, then post updates as the work moves through the four stages. Each update sets the project's stage and progress, and can carry up to 8 photos (JPG, PNG or WebP, 10 MB each). Photos are private: only that client's people and MDG admins can open them.

Both portals have password reset by email. Reset links work once, for 2 hours.

## Pictures

The site photos (`public/img/site`) are MDG's own. The pictures in `public/img/work` are **AI-generated illustrations** made with Figma AI. They show the kind of work MDG does, not MDG's crews or projects, and the site marks each one "Illustration". They're never used for a project.

Replace them with real site photos as MDG builds its library: keep the file name (for example `kerb-laying`), put the new photo in `tools/photos/illustrations-src/`, run `python3 tools/photos/process_illustrations.py`, and update the alt text in `src/content/illustrations.js`. When a picture is a real photo, remove the "Illustration" label by passing `tag: false` where it's used.

## Deploy

The site needs a Node host with **persistent storage**, because the database and uploaded documents are files.

- **Render.** Push to GitHub and create a Blueprint from `render.yaml`. It needs a paid instance for the disk. Set `SITE_URL` and the SMTP variables, then open a shell and run `npm run admin:create`.
- **Docker.** `docker build -t mdg-website .`, then `docker run -p 3000:3000 -v mdg-data:/app/data --env-file .env mdg-website`.
- **A VPS.** `npm ci --omit=dev`, then run `node server.js` under PM2 or systemd behind nginx with HTTPS. Set `TRUST_PROXY=true`.

Back up `DATA_DIR` regularly. It holds every enquiry, application and document.

## Before going live

- [ ] Confirm the project descriptions, and replace the drawings with real site photos in Admin → Projects.
- [ ] Confirm the policy statements in the copy:
  - [ ] the supplier feedback promise;
  - [ ] the fraud notice on `/suppliers`;
  - [ ] the retention periods in the privacy notice.
- [ ] Add the information officer's name, and any CIDB, B-BBEE or CSD details, in `src/content/company.js`.
- [ ] Delete the demo opportunities if you ran `seed:demo`.
- [ ] Configure SMTP and send a test enquiry.
- [ ] Set `SITE_URL` to the real domain.
- [ ] For online quotes: create a connection in Strivora (owner only) for MDG's institution, set `STRIVORA_URL` and `STRIVORA_API_KEY`, and replace the placeholder specific goals in Strivora with the goals in MDG's procurement policy.
- [ ] Have MDG's supply chain team approve the online quoting wording, the sealed-until-closing rule and the outcome emails.
- [ ] Confirm which compliance documents are required (now CSD report, tax PIN and CIPC registration) in `src/lib/compliance.js`.
- [ ] Delete the demo client and demo suppliers if you ran `seed:demo`.
- [ ] Replace the illustrations with real site photos over time (see [Pictures](#pictures)).
- [ ] Update the privacy notice if MDG's information officer wants different retention periods for portal accounts and photos.

## Photos and motion

- **Site photos** live in `public/img/site/`, and their captions and descriptions in `src/content/photos.js`.
- **Adding a photo:** put the original JPG in `tools/photos/originals/`, add it to `tools/photos/process_photos.py`, then run `python3 tools/photos/process_photos.py`. The script:
  - blurs number plates (give it the box to blur);
  - corrects tone;
  - strips location and other metadata;
  - writes WebP files in three sizes.
- **Home page motion:**
  - the outline logo draws itself once on load;
  - the photo slideshow advances every 6.5 seconds, with play/pause and photo markers;
  - the service strip moves continuously and has its own pause button;
  - sections, cards and the project-stages line animate in as you scroll.
- **Motion off or unsupported:**
  - Visitors who switch off motion in their device settings get a still page with manual photo controls.
  - Browsers without scroll-linked animation show every section straight away.
  - Without JavaScript, the first photo shows on its own.

## Brand assets

The logo was redrawn from the letterhead: a double arc over stacked initials, with all type converted to outlines so it renders the same everywhere.

| File | Use |
|------|-----|
| `public/img/brand/mdg-logo-stacked.svg` | Primary logo: letterhead, documents, signage |
| `public/img/brand/mdg-logo-horizontal.svg` | Website header, email signatures |
| `public/img/brand/mdg-mark.svg` | Compact mark (the arc over MDG) |
| `views/partials/brand-watermark.ejs` | Outline version of the mark, used large in page backgrounds |
| `*-reverse.svg` | The same logos for dark backgrounds |
| `public/img/brand/png/*@2000w.png` | High-resolution PNGs for Word and PowerPoint |
| `favicon.svg`, `public/favicon.ico`, `png/apple-touch-icon.png`, `png/icon-*.png` | Browser and app icons |

- **Colours:** green #12780C, asphalt #23292B, survey #F2F5F1 and road-marking yellow #F2B500. Use the yellow only on dark backgrounds.
- **Type:** Barlow and Barlow Semi Condensed (SIL Open Font License).
- **Rebuilding:** `npm run build:logo` regenerates the logos; `npm run build:drawings` regenerates the survey drawings. Both need Python 3 with `fonttools`, `numpy` and `matplotlib`.

## Project structure

```
server.js              entry point
src/
  app.js               Express app: security headers, sessions, routes
  config.js            environment settings
  content/             company facts, services, process steps (edit copy here)
  db/                  schema, connection, seed data
  lib/                 validation, CSRF, uploads, email, formatting, Strivora client,
                       portal sign-in, compliance rules, bid packs, reminders
  routes/              public pages, forms, online quotes, client and supplier portals, admin
views/                 EJS templates (layout, pages, partials, portal, admin)
public/                CSS, JS, fonts, logo and drawings
tests/                 node:test + supertest
tools/                 logo, drawing and photo generators (Python); sample quote PDFs
docs/REVIEW.md         code review of the original site and of this version
```

## Licence

MIT © 2026 Luthando Khumalo. The Barlow fonts are under the SIL Open Font License (`public/fonts/OFL-Barlow.txt`).

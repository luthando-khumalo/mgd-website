# Code review — MDG website

Two reviews: the original single-page site as supplied (`home.html`), and the rebuilt full-stack site.

---

## Part 1 — Review of the original `home.html`

### Critical (visible to every visitor)

| # | Issue | Where | Effect |
|---|-------|-------|--------|
| 1 | `--green#12780C;` is missing its colon, so the custom property is invalid and every `var(--green)` resolves to nothing. | `:root`, line 12 | Both primary "Request a quote" buttons render as white text on no background, so they're invisible. Step rules, kickers and focus outlines also lose their green. |
| 2 | Form controls have no `name` attributes, and the submit handler only fakes success (`Enquiry sent ✓`, then reset). | `#quoteForm` | No enquiry ever reaches the company, but visitors think they've made contact. Every lead is lost. |
| 3 | `.hero-inner { padding: 64px 0 }` and `.nav { padding: 14px 0 }` override `.wrap { padding: 0 24px }` on the same element. | header, hero | The header and hero sit 24px further left than every other section, so the page's left edge zig-zags. |
| 4 | The logo is built from live `<text>` in Arial with hand-placed x-offsets, and shown at 46px. | header, about card | At header size the letters are about 5px tall and clipped ("AKHULUSEN", "DEVELOPMEN"). Rendering also depends on each device's fonts. There's no favicon. |
| 5 | Punctuation was lost, probably to an encoding problem. | hero eyebrow, about copy | It reads "procurement  Kloof, KZN", "from the outset not just on completion" and "contracts we run so clients get…". |

### High

- **Accessibility**
  - The logo link has no accessible name: the SVG is `aria-hidden` and the link has no text, so screen readers announce just "link".
  - There's no skip link.
  - The `--grey-light` labels (#8A8A84) are 3.47:1 on white and 3.21:1 on cream, which fails WCAG AA for 11–12px text.
  - The hero illustration has no `aria-hidden` or text alternative.
- **Personal data without a privacy notice.** The form collects names and emails with no POPIA notice, consent or retention statement.
- **SEO**
  - There's no meta description, Open Graph tags, canonical URL, favicon or structured data.
  - Everything is on one URL, so services, projects and the supplier process can't rank or be linked to from a tender response.
- **Third-party fonts.** Open Sans loads from Google Fonts, which costs an extra connection and shares visitor IPs with a third party. The 800 weight is barely used.

### Medium

- Global `section { padding }` and `h1–h4` element selectors fight with the component classes, which is the cause of the alignment bug in #3.
- The project "images" are three near-identical squiggles, and the projects have no detail pages.
- The company details are repeated in full in the About card, the Contact card and the footer.
- The headings are generic and end in full stops ("What we do.", "Recent work.", "Get in touch."). The ALL-CAPS kicker above every heading adds noise but no information.
- The mobile menu doesn't close on Escape or outside click, and it has no current-page indicator.
- `<div id="top">` comes *after* the sticky header, so "back to top" lands below it.
- There's no 404 page, `robots.txt` or sitemap.

### What was worth keeping

- The brand green (#12780C) and the letterhead's double rule and double arc. These are real brand equity, so the redesign refines them rather than replacing them.
- The content structure: about, services, supplier process, projects, contact.
- The four-step supplier process, the company facts and the project list. These are carried forward as seed content.

---

## Part 2 — Review of the rebuilt site

Checked rendered in Chrome at 390px, 768px, 1024px, 1280px and 1440px, keyboard only, with and without data, and with reduced motion. There are 18 automated tests (`npm test`), all passing.

### Fixed during this review

| Area | Problem found | Fix |
|------|---------------|-----|
| Layout | At tablet width the hero facts strip left one cell orphaned on its own row, with broken borders. | Rebuilt it as a 4 / 2 / 1 column grid ruled by a 1px gap, so the lines are always complete. |
| Layout | Paired form fields didn't line up when only one had a hint. Stacked fields on mobile had no gap. | Subgrid alignment, with an empty hint slot, plus spacing for stacked fields. |
| Layout | A dark call-to-action band sat directly on the dark footer (About, Projects). | Replaced it with a light closing strip. |
| Hero | The road drawing ran behind the headline buttons and chainage labels. | Re-routed the alignment to the right half and moved the north arrow and scale bar clear of the facts strip. |
| Illustration | The cross-section labels collided and ran off the edge. | Redrawn as a half-section with a single label column and leader lines. |
| Opportunities | Summaries dropped below the closing-date column. Dates showed leading zeros ("09 Dec"). | Fixed the grid rows; dates now read "9 Dec 2026". |
| Admin | Six stat tiles left one orphaned, and a table caption wrapped word by word. | Three-column stat grid; block captions in the stacked table layout. |

### Verified

- **Accessibility**
  - There's a skip link, and focus is visible on every control.
  - Every page has a single `h1`.
  - Text contrast is at least 4.6:1 everywhere: body text 14.7:1, secondary text 6.9:1, field borders 4.6:1.
  - Errors are tied to their fields with `aria-invalid` and `aria-describedby`. Errors are announced through one polite live region, and a summary is focused after a server-side failure.
  - Forms keep the user's input when there's an error. File inputs can't, by browser design, so the page asks for the files again.
- **Navigation.** A single list renders inline when it fits and as a native popover when it doesn't. Escape and outside click close it, and the current page is marked with `aria-current` plus a visible bar, not colour alone.
- **Security**
  - Strict CSP (no inline script or style).
  - CSRF tokens on every form, a honeypot and rate limits.
  - Bcrypt passwords and a session store in SQLite.
  - Uploads are checked by their real content rather than the file extension, and supplier documents are stored outside the public folder.
  - CSV exports are protected against formula injection.
- **Empty states.** No opportunities, no projects in a filter, and no admin records each give a next step.
- **Performance.** Self-hosted fonts (5 files, about 113 KB), no frameworks, and 6–8 KB drawings. The only motion is a single hero animation, which reduced motion switches off.
- **Console.** No errors or CSP violations on any page.

### Still open

1. Real project photos would do more than the illustrative drawings. Upload them in Admin → Projects; each photo needs a description.
2. The site has no dark mode. That's acceptable for a corporate site, so it was left out deliberately.
3. On phones the hero shows contours only; the road drawing is hidden behind the facts strip. This is deliberate, so the headline stays readable.

### Content to confirm before launch

Some copy states company policy or facts that only MDG can confirm:

- the three project descriptions;
- "suppliers who aren't appointed hear why" (home page and Supplier development);
- the fraud notice: no registration fees, banking details only after approval, and emails only from @makhuluseni.co.za;
- the retention periods in the privacy notice (two years for enquiries, five years for supplier records);
- the information officer's name (`src/content/company.js`).

---

## Part 3 — Photos and motion update (v2.1)

**Added**

- A hero slideshow of three site photos inside a frame shaped by the logo's double arc.
- The outline MDG logo drawn in the background of the hero and the supplier band.
- A service strip that moves continuously.
- Scroll reveals, and a road line under the project stages that draws as you scroll.
- A photo gallery with a lightbox on the About and Roads pages.

**Checked in the browser**

- The slideshow advances on time, and pausing stops it.
- It also holds while you hover over or focus it, when it's scrolled out of view, or when the tab is hidden.
- Photo markers jump to a photo and announce it to screen readers.
- The lightbox:
  - opens with the close button focused;
  - Escape, a backdrop click and the arrow keys all work;
  - focus returns to the photo you clicked.
- With reduced motion turned on, nothing moves on its own.
- Without JavaScript, the first photo and caption show.
- No console errors. 20 of 20 tests pass.

**Privacy**

Both number plates in the paving photo are blurred, and photo metadata is stripped.

The truck's operator name ("Larry's Transport") is still readable. Check that MDG is happy to show it.

---

## Part 4 — Online quotes evaluated by Strivora (v3)

**Added**

- Suppliers can submit a quote online against any open request for quotation: one PDF, the total price and their company details. A later quote from the same company replaces the earlier one, and quotes after the closing time are refused.
- Quotes are sealed. Before closing, the admin shows only how many have arrived: no prices, no documents, and the email to MDG leaves out the price.
- After closing, one button sends the quotes to Strivora through its new connections API. Strivora reads each PDF, checks CSD, tax and declarations, and scores and ranks the quotes under 80/20 (or 90/10 above R50 million).
- The admin shows Strivora's progress and provisional ranking, then the final results once an evaluator signs off in Strivora.
- The award can only be recorded after sign-off. Awarding a quote that is not ranked first needs a written reason, and suppliers can be emailed the outcome. The signed-off Word report downloads from the admin.

**Strivora changes** (kept in Strivora's own code, not copied into this site)

- A Connections screen for owners. Keys start with `stv_` and are stored only as a hash.
- `/api/v1` endpoints to create an evaluation, add a bid, read the results and download the report. Repeated calls with the same reference don't create duplicates.
- Evaluations received this way are marked "From MDG website".
- Demo mode includes an MDG institution and connection, so both apps run together with no setup (`npm run demo:mdg`).

**Checked end to end in the browser** (both apps running)

- A supplier submitted a quote through the public form and got a reference.
- The admin kept it sealed until closing.
- Four quotes went to Strivora and were read, giving a provisional ranking in MDG. That ranking matched Strivora's own results screen.
- An evaluator confirmed the bids and signed off in Strivora. MDG then showed the results as final, recorded the award, sent four outcome emails (logged, because SMTP isn't set up here) and downloaded the report.
- After Strivora restarted and lost its in-memory data, MDG reset that opportunity and let the quotes be sent again.

**Tests**

30 of 30 pass in this site and 20 of 20 in Strivora. The 10 new tests here run against a mock Strivora server. They cover:

- quote submission and validation;
- replacing an earlier quote, and refusing late ones;
- the sealed admin view and blocked documents;
- sending once, without duplicates;
- the award rules and the report download;
- recovering when Strivora loses an evaluation, and when Strivora can't be reached.

Strivora's type check and production build pass.

**Still open**

- The specific goals for MDG in Strivora (HDI, women, youth, based in KZN) are placeholders. They must come from MDG's procurement policy before real quotes are evaluated.
- In production, Strivora needs `SUPABASE_SERVICE_ROLE_KEY` for connections, and its database schema must be run again to add the connections table.
- Strivora scores the price it reads from the quote PDF, which the evaluator confirms. When that differs from the total the supplier typed on the website, the admin ranking flags it. Which one counts is MDG's procurement policy to decide; the flag only makes sure someone looks.

---

## Part 5 — Portals and pictures of the work (v4)

**Removed**

- The "Sitemap" link in the footer. `sitemap.xml` itself stays, because search engines read it. It's listed in `robots.txt`.

**Pictures**

- 11 AI-generated pictures of road and civil work (Figma AI): kerb laying, layer works, stormwater pipes and channels, block paving, a completed road, a site meeting, deliveries, a precast yard and a site office.
- They appear on every main page header, on the services page as alternating picture-and-text rows, in a "What the work looks like" strip on each service page, on the portal pages and on the home page.
- Each is labelled "Illustration" and none is used for a project, so nothing presents them as MDG's own work. The real site photos are unchanged.
- The grey boxes seen in full-page screenshots were lazy-loaded photos below the fold. They load as soon as a visitor scrolls to them.

**Supplier portal** (`/portal/supplier`)

- Registration creates the account and signs the supplier in. Quoting needs MDG's approval, and approving a supplier emails them.
- The compliance vault holds nine kinds of document. Three are required: CSD report, tax PIN and CIPC registration.
  - Each document has an expiry or issue date, which gives it one of five states: current, expires soon, expired, date needed or missing.
  - Replaced versions are kept for audit.
- Reminders go out at 30 days, at 7 days and on expiry. Each reminder is sent only once, even if the reminder job runs more than once.
- The quote form takes only the price, the quote PDF and notes. It shows which documents will be attached and warns about anything expired.
- Bid packs:
  - When MDG sends quotes to Strivora, each one becomes a single PDF: the quote first, then a contents page and the documents on file at the closing time.
  - A document uploaded after closing isn't included.
  - A document that can't be merged is listed for the evaluator.
  - Checked against Strivora's demo reader: the prices, points and flags it read were the same as for the quotes alone.
- Every quote can be followed from sealed to the outcome.

**Client portal** (`/portal/client`)

- MDG adds clients and invites their people. There's no public sign-up, and invitations work once, for 7 days.
- For each project the client sees:
  - progress;
  - the four-stage track;
  - start and planned completion dates, and their site contact;
  - updates with photos that open in a lightbox.
- Updates set the project's stage and progress, and can email the client.
- Photos are private. Another client, or someone signed out, gets nothing.
- Removing a person ends their access on their next request. Deleting a client deletes its photo files.

**Security**

- Passwords are bcrypt hashes.
- Reset and invitation tokens are random, stored as SHA-256 hashes, single use and short-lived.
- Sign-in is rate-limited, keeps the same timing whether or not the email exists, and replaces the session.
- Redirects after sign-in are restricted to the site's own paths.
- "Forgot password" gives the same answer for unknown emails.
- Portal pages are `noindex` and disallowed in `robots.txt`.
- The strict Content Security Policy is kept. Progress bars use native `<progress>` elements rather than inline styles.

**Checked in the browser**

- Desktop at 1366 px and mobile at 390 px.
- Pages:
  - the portal entry page and the sign-in pages;
  - the supplier overview, vault and quote form;
  - the client dashboard and project page, including the lightbox and arrow keys;
  - the admin client, project and supplier screens.
- No console errors.

**Tests**

46 of 46 pass. The 14 new portal tests cover:

- sign-in, open redirects and password reset;
- vault dates, versions and ownership;
- the reminder schedule;
- bid pack contents and the closing-time cut-off;
- approval emails;
- invitations;
- one client never seeing another client's projects or photos;
- removing access, and deleting files when a client is deleted.

The quote tests now sign in as approved suppliers.

**Still open**

- MDG should confirm which compliance documents are required, and the retention periods in the privacy notice.
- The illustrations should be replaced with real site photos over time. The README explains how.

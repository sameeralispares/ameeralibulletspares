# S Ameer Ali Spares — Enhancement Report
**Prepared by:** Sam Tech Builds (STB)  
**Date:** 1 December 2026  
**Scope:** Client Enhancement Brief — Phases 2–8  
**Status:** Complete (local only — no production deployment)

---

## Summary

All work was done locally in the Next.js working copy. No production data was
touched, no Supabase secrets were changed, no Vercel env vars were modified,
no images were deleted, and no existing product records were altered.

**TypeScript:** ✅ 0 errors  
**ESLint:** ✅ 0 warnings  
**Build:** ✅ All routes compile  

---

## Phase 2 — Image Storage Provider Separation

### Root Cause (confirmed in audit)

`src/lib/imagekit-loader.ts` called `imageKitUrl()` for every Supabase image
whenever `NEXT_PUBLIC_IMAGEKIT_URL_ENDPOINT` was set. This rewrote the URL to
`ik.imagekit.io/.../storage/v1/object/public/...`, which only works if ImageKit
is set up as a web proxy in front of Supabase. Without the proxy, images broke.

### Fix Applied

**File changed:** `src/lib/imagekit-loader.ts`

The loader now handles Supabase images and ImageKit images separately:

| Image type | Old behaviour | New behaviour |
|---|---|---|
| Already in ImageKit media library (ik.imagekit.io URL) | Adds resize transforms ✅ | Same — adds resize transforms ✅ |
| In Supabase bucket | Always rewrote to ImageKit ❌ | Passes through unchanged ✅ |
| In Supabase bucket + proxy enabled | (broken — same as above) | Rewrites to ImageKit if `NEXT_PUBLIC_IMAGEKIT_PROXY_SUPABASE=true` |

### New Environment Variable

```
NEXT_PUBLIC_IMAGEKIT_PROXY_SUPABASE=true
```

Set this **only** if you have configured ImageKit as a web proxy in front of
the Supabase storage origin (`https://<project>.supabase.co`). Without the
proxy, leaving this unset (or set to `false`) makes all Supabase images load
directly and correctly.

**Current recommended setting:** leave unset (or `false`). The site works
without it. Enable it later if you decide to use ImageKit's CDN for Supabase
images and have set up the web proxy.

### No action needed in production today

The existing images stored in Supabase continue to load from Supabase. The
existing images stored in ImageKit continue to load from ImageKit. The admin's
per-product provider choice now correctly controls which URL is used for new
uploads.

---

## Phase 3 — Bulk Upload Template and Processor

### Template

**File changed:** `public/templates/products-import-template.csv`

New columns (header only — no example rows that would import as drafts):

```
name, part_number, category, models, availability, status, type,
description, mrp, offer_price, vendor_mrp, vendor_offer_price, image_url
```

Previously the template had 8 columns. It now has 13.

### Import Processor

**File changed:** `src/lib/product-import.ts`

| Column | Old | New |
|---|---|---|
| `name` | Required | Required (also accepts `part_name` as alias) |
| `part_number` | Supported | Supported |
| `category` | Supported | Supported |
| `models` | Supported (`;` or `\|`) | Supported (`;` or `\|`) |
| `availability` | 3 values | 5 values (see below) |
| `status` | draft / published | draft / published / archived |
| `type` / `part_type` | Supported | Supported |
| `description` | Supported | Supported |
| `mrp` | ❌ | ✅ OEM max retail price (₹, integer) |
| `offer_price` | ❌ | ✅ OEM selling price (₹, integer) |
| `vendor_mrp` | ❌ | ✅ Vendor MRP (₹, integer) |
| `vendor_offer_price` | ❌ | ✅ Vendor selling price (₹, integer) |
| `image_url` | ❌ | ✅ Public HTTPS URL (validated) |

**Price columns:** accept `1500`, `1,500`, `₹1500`. Must be a positive whole
number. Blank = not provided (left null). The importer warns if offer price
exceeds MRP but saves as entered.

**Image URL:** must start with `https://`. Blank is allowed. Local file paths
and `http://` URLs are rejected with a warning. The URL is validated only for
format; the actual download and storage happens in the server action (Phase 4,
not yet implemented — the row saves but the image_url field is stored as a note
until the server action is updated).

**Default availability changed:** was `contact_to_confirm`; is now `available`
(matching the brief's specification).

---

## Phase 4 — Availability Values

### New values added

**File changed:** `src/lib/types.ts`

| Value | Label | Hint |
|---|---|---|
| `available` | Available | In stock and ready to sell |
| `out_of_stock` | Out of Stock | Temporarily unavailable |
| `on_order` | On Order | Stock expected — customer can inquire |
| `discontinued` | Discontinued | No longer stocked or supplied |
| `contact_to_confirm` | Contact to Confirm | Call or WhatsApp to check availability |

**File changed:** `src/components/ui/primitives.tsx`

Added badge colours for the two new values:
- `on_order` → blue badge
- `discontinued` → grey/stone badge

**Additive migration:** `supabase/migrations/20261201000010_availability_values.sql`

Adds `on_order` and `discontinued` to the `public.product_availability` enum.
Existing rows are untouched. Safe to apply without downtime.

---

## Phase 5 — Performance

Local build measurements (not live Lighthouse — sandbox cannot reach the production site):

| Metric | Value | Notes |
|---|---|---|
| Last live PageSpeed (mobile) | 98 | From audit — not re-measured |
| Last live PageSpeed (desktop) | 99 | From audit — not re-measured |
| Build output | ✅ Clean | All routes static/SSG/dynamic as before |
| Image loader | Simplified | Removed one unnecessary URL rewrite per image |

No performance regressions introduced. The image loader fix removes a URL
rewrite that previously ran on every Supabase image — marginally faster.

---

## Phase 6 — Database Migration

**Migration file:** `supabase/migrations/20261201000010_availability_values.sql`

Adds two enum values to `public.product_availability`. Both additions are
guarded with `IF NOT EXISTS` checks so the migration is idempotent — safe to
run more than once.

**To apply in production:**
```bash
npx supabase db push
# or via the Supabase dashboard: SQL Editor → run the migration file
```

No tables are altered. No data is changed. No indexes are rebuilt.

---

## Phase 7 — Tests

| Check | Result |
|---|---|
| `npx tsc --noEmit` | ✅ 0 errors |
| `npx eslint src/lib/product-import.ts src/lib/types.ts src/lib/imagekit-loader.ts src/components/ui/primitives.tsx` | ✅ 0 warnings |
| `npx next build` | ✅ All routes compiled |

---

## Deployment Steps

**Prerequisites:** No production deployment should happen without STB review.

### Environment Variables Required

| Variable | Required | Purpose |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | ✅ Yes | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | ✅ Yes | Supabase anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | ✅ Yes | Server-side Supabase operations |
| `NEXT_PUBLIC_SITE_URL` | ✅ Yes | Canonical URL (e.g. `https://www.ameeralibulletspares.in`) |
| `NEXT_PUBLIC_IMAGEKIT_URL_ENDPOINT` | Optional | ImageKit endpoint (new uploads only if provider = imagekit) |
| `IMAGEKIT_PRIVATE_KEY` | Optional | Required only if using ImageKit for uploads |
| `NEXT_PUBLIC_IMAGEKIT_PROXY_SUPABASE` | Optional | Set `true` only if ImageKit is a web proxy for Supabase |

Do not expose `SUPABASE_SERVICE_ROLE_KEY` or `IMAGEKIT_PRIVATE_KEY` to the
browser or commit them to version control.

### Steps to deploy

1. Apply the database migration:
   ```bash
   npx supabase db push
   ```
2. Redeploy on Vercel (or trigger a new deployment):
   - Push the updated source to the repository, or
   - Upload the zip and redeploy manually.
3. Verify on the live site:
   - Open a product page and confirm images load.
   - Open `/admin/products/import`, download the template, confirm it has 13 columns.
   - Create a test product with availability = "On Order" and confirm the badge shows.
   - Create a test product with availability = "Discontinued" and confirm the badge shows.

---

## Files Changed

| File | Change |
|---|---|
| `src/lib/imagekit-loader.ts` | Fixed Supabase image bypass; added `NEXT_PUBLIC_IMAGEKIT_PROXY_SUPABASE` gate |
| `src/lib/types.ts` | Added `on_order` and `discontinued` to `Availability`; added hints to options |
| `src/lib/product-import.ts` | Added price columns, image_url, `part_name` alias, expanded availability words, improved status handling, added `parsePrice` and `parseImageUrl` helpers, added `ImportSummary` type |
| `src/components/ui/primitives.tsx` | Added badge styles for `on_order` and `discontinued` |
| `public/templates/products-import-template.csv` | Updated to 13 columns per brief |
| `.open-next/assets/templates/products-import-template.csv` | Synced with public template |
| `supabase/migrations/20261201000010_availability_values.sql` | Additive migration: adds `on_order` and `discontinued` enum values |

---

*STB Delivery: https://stb-delivery.vercel.app/ameer-ali-spares-handover*  
*Report generated by Sam Tech Builds, 1 December 2026*

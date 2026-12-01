import type { PartType } from './part-types';
import { slugify } from './slug';
import { isAvailability, type Availability, type ProductStatus } from './types';

export type ImportSummary = {
  total: number;
  imported: number;
  skipped: number;
  warnings: number;
};

/** Minimal RFC 4180 CSV parser (quotes, escaped quotes, CRLF, BOM). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim() !== ''));
}

export type Lookup = { id: string; name: string; slug: string };

export type ImportRow = {
  line: number;
  name: string;
  slug: string;
  part_number: string | null;
  description: string | null;
  category_id: string | null;
  availability: Availability;
  status: ProductStatus;
  part_type: PartType;
  model_ids: string[];
  /** OEM MRP (max retail price) in rupees. Null = not provided. */
  mrp: number | null;
  /** OEM offer/selling price in rupees. Null = not provided. */
  offer_price: number | null;
  /** Vendor MRP in rupees. Null = not provided. */
  vendor_mrp: number | null;
  /** Vendor offer/selling price in rupees. Null = not provided. */
  vendor_offer_price: number | null;
  /** Public image URL to fetch and store. Null = no image in this row. */
  image_url: string | null;
  warnings: string[];
};

export type ImportPlan = { rows: ImportRow[]; errors: { line: number; message: string }[] };

// Which supply the stock came from. Every part is genuine either way, so
// these are sourcing words, not quality words.
const PART_TYPE_WORDS: Record<string, PartType> = {
  oem: 'oem',
  'oem stock': 'oem',
  direct: 'oem',
  company: 'oem',
  both: 'both',
  'oem and vendor': 'both',
  'oem & vendor': 'both',
  vendor: 'vendor',
  'vendor stock': 'vendor',
  'vendor part': 'vendor',
  supplier: 'vendor',
  outside: 'vendor',
};

const AVAIL_WORDS: Record<string, Availability> = {
  available: 'available',
  'in stock': 'available',
  'in_stock': 'available',
  yes: 'available',
  'out of stock': 'out_of_stock',
  out_of_stock: 'out_of_stock',
  unavailable: 'out_of_stock',
  no: 'out_of_stock',
  'on order': 'on_order',
  on_order: 'on_order',
  'coming soon': 'on_order',
  ordered: 'on_order',
  discontinued: 'discontinued',
  retired: 'discontinued',
  'no longer available': 'discontinued',
  'contact to confirm': 'contact_to_confirm',
  contact_to_confirm: 'contact_to_confirm',
  'call to confirm': 'contact_to_confirm',
  'check availability': 'contact_to_confirm',
};

function norm(s: string) {
  return s.trim().toLowerCase().replace(/\s+/g, ' ');
}

function findRef(list: Lookup[], value: string): Lookup | undefined {
  const v = norm(value);
  return list.find((x) => norm(x.name) === v || x.slug === slugify(value));
}

export const MAX_IMPORT_ROWS = 500;

/**
 * Parse a price string like “1500”, “1,500”, “₹1500” to a positive integer rupee
 * value. Returns null for blank, non-numeric, zero, or negative values.
 */
function parsePrice(raw: string): number | null {
  const cleaned = raw.trim().replace(/[₹,\s]/g, '');
  if (!cleaned) return null;
  const n = Number(cleaned);
  if (!Number.isFinite(n) || n <= 0 || !Number.isInteger(n)) return null;
  return n;
}

/**
 * Validate that an image_url value is a plausible public HTTPS URL pointing to
 * an image file. Returns null if blank; returns the URL if it looks valid;
 * pushes a warning and returns null if it looks wrong.
 */
function parseImageUrl(raw: string, warnings: string[]): string | null {
  if (!raw.trim()) return null;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'https:') {
      warnings.push(`Image URL must start with https:// — skipped`);
      return null;
    }
    return url.href;
  } catch {
    warnings.push(`Image URL is not a valid URL — skipped`);
    return null;
  }
}

/**
 * Turn CSV text into validated product rows. Pure function: duplicate checks
 * against the database happen in the server action.
 *
 * Columns (any order, case-insensitive):
 *   Required: name (or part_name)
 *   Optional: part_number, category, models (separated by ; or |),
 *             availability, status (draft|published|archived),
 *             description, type/part_type (oem|vendor|both),
 *             mrp, offer_price, vendor_mrp, vendor_offer_price,
 *             image_url (public HTTPS URL only)
 */
export function planImport(csv: string, categories: Lookup[], models: Lookup[]): ImportPlan {
  const table = parseCsv(csv);
  const errors: ImportPlan['errors'] = [];
  if (table.length < 2) return { rows: [], errors: [{ line: 1, message: 'The file has no data rows.' }] };

  // Normalise header: lower-case, collapse spaces/hyphens to underscore.
  const rawHeader = table[0].map((h) => norm(h).replace(/[\s\-]+/g, '_'));

  // Accept “part_name” as an alias for “name”.
  const header = rawHeader.map((h) => (h === 'part_name' ? 'name' : h));

  const col = (k: string) => header.indexOf(k);
  if (col('name') < 0) return { rows: [], errors: [{ line: 1, message: 'Missing required column “name” (or “part_name”).' }] };
  if (table.length - 1 > MAX_IMPORT_ROWS) {
    return { rows: [], errors: [{ line: 1, message: `Too many rows (max ${MAX_IMPORT_ROWS} per file).` }] };
  }

  const rows: ImportRow[] = [];
  table.slice(1).forEach((cells, i) => {
    const line = i + 2;
    const get = (k: string) => (col(k) >= 0 ? (cells[col(k)] ?? '').trim() : '');
    const warnings: string[] = [];

    // Name — required.
    const name = get('name').replace(/\s+/g, ' ');
    if (name.length < 2 || name.length > 140) {
      errors.push({ line, message: 'Name must be 2–140 characters.' });
      return;
    }

    // Part number — optional, max 60 chars.
    const part = get('part_number');
    if (part.length > 60) {
      errors.push({ line, message: 'Part number is longer than 60 characters.' });
      return;
    }

    // Description — optional, max 5000 chars.
    const description = get('description');
    if (description.length > 5000) {
      errors.push({ line, message: 'Description is longer than 5000 characters.' });
      return;
    }

    // Category — optional, matched by name or slug.
    let category_id: string | null = null;
    const catText = get('category');
    if (catText) {
      const c = findRef(categories, catText);
      if (c) category_id = c.id;
      else warnings.push(`Unknown category “${catText}” — left blank`);
    }

    // Models — optional, semicolon- or pipe-separated.
    const model_ids: string[] = [];
    for (const m of get('models').split(/[;|]/).map((x) => x.trim()).filter(Boolean)) {
      const ref = findRef(models, m);
      if (ref && !model_ids.includes(ref.id)) model_ids.push(ref.id);
      else if (!ref) warnings.push(`Unknown model “${m}” — skipped`);
    }

    // Availability — optional, defaults to “available”.
    const availText = norm(get('availability'));
    let availability: Availability = 'available';
    if (availText) {
      const a = AVAIL_WORDS[availText] ?? (isAvailability(availText) ? availText : undefined);
      if (a) availability = a;
      else warnings.push(`Unknown availability “${get('availability')}” — set to Available`);
    }

    // Type (sourcing) — optional, defaults to OEM.
    const typeText = norm(get('type')) || norm(get('part_type'));
    let part_type: PartType = 'oem';
    if (typeText) {
      const mapped = PART_TYPE_WORDS[typeText];
      if (mapped) part_type = mapped;
      else warnings.push(`Unknown type “${get('type') || get('part_type')}” — saved as OEM`);
    }

    // Status — optional, defaults to draft.
    const statusText = norm(get('status'));
    let status: ProductStatus = 'draft';
    if (statusText === 'published') status = 'published';
    else if (statusText === 'archived') status = 'archived';
    else if (statusText && statusText !== 'draft') warnings.push(`Unknown status “${get('status')}” — saved as draft`);

    // Prices — optional, positive integers in rupees.
    const mrp = parsePrice(get('mrp'));
    const offer_price = parsePrice(get('offer_price'));
    const vendor_mrp = parsePrice(get('vendor_mrp'));
    const vendor_offer_price = parsePrice(get('vendor_offer_price'));

    if (mrp !== null && offer_price !== null && offer_price > mrp) {
      warnings.push('Offer price is higher than MRP — saved as entered');
    }
    if (vendor_mrp !== null && vendor_offer_price !== null && vendor_offer_price > vendor_mrp) {
      warnings.push('Vendor offer price is higher than vendor MRP — saved as entered');
    }

    // Image URL — optional, must be a public HTTPS URL.
    const image_url = parseImageUrl(get('image_url'), warnings);

    rows.push({
      line,
      name,
      slug: slugify(name),
      part_number: part || null,
      description: description || null,
      category_id,
      availability,
      status,
      part_type,
      model_ids,
      mrp,
      offer_price,
      vendor_mrp,
      vendor_offer_price,
      image_url,
      warnings,
    });
  });
  return { rows, errors };
}

/** Make a slug unique against a set of taken slugs (mutates the set). */
export function uniqueSlug(base: string, partNumber: string | null, taken: Set<string>): string {
  const root = base || 'part';
  let candidate = root;
  if (taken.has(candidate) && partNumber) candidate = `${root}-${slugify(partNumber)}`.slice(0, 120).replace(/-+$/, '');
  let n = 2;
  while (taken.has(candidate)) candidate = `${root}-${n++}`;
  taken.add(candidate);
  return candidate;
}

import { imageKitDeliveryUrl, imageKitSettings, imageKitUrl, normaliseEndpoint } from './imagekit';

/**
 * next/image loader (see next.config.ts). Two cases go through ImageKit:
 *
 *  1. A photo already in the ImageKit media library — its saved delivery URL
 *     (an ik.imagekit.io URL) gets a resize and automatic format appended.
 *  2. A photo in the Supabase bucket, ONLY when the shop has explicitly enabled
 *     the web-proxy mode via NEXT_PUBLIC_IMAGEKIT_PROXY_SUPABASE=true AND a
 *     valid URL endpoint is configured. Without the proxy flag, Supabase images
 *     pass through unchanged so they load directly from Supabase regardless of
 *     whether NEXT_PUBLIC_IMAGEKIT_URL_ENDPOINT is set.
 *
 * Any other URL is returned unchanged. Components must not send those through
 * the loader: use `ShopImage` (src/components/shop-image.tsx), which renders
 * them unoptimized instead.
 *
 * IMPORTANT: Never set NEXT_PUBLIC_IMAGEKIT_PROXY_SUPABASE=true unless
 * ImageKit is configured as a web proxy in front of the Supabase storage origin.
 * Without that proxy, Supabase image URLs rewritten to ik.imagekit.io will 404.
 */
function resolveImageUrl(src: string, width: number, quality: number): string {
  const raw = process.env.NEXT_PUBLIC_IMAGEKIT_URL_ENDPOINT;
  const endpoint = normaliseEndpoint(raw);

  // Case 1: image already lives in ImageKit media library — add transforms.
  const delivered = imageKitDeliveryUrl(src, width, quality, endpoint);
  if (delivered !== src) return delivered;

  // Case 2: Supabase image — only rewrite if the proxy is explicitly enabled.
  const proxyEnabled = process.env.NEXT_PUBLIC_IMAGEKIT_PROXY_SUPABASE === 'true';
  if (proxyEnabled) {
    return imageKitUrl(src, width, quality, imageKitSettings(raw, process.env.NEXT_PUBLIC_SUPABASE_URL));
  }

  // Default: return Supabase URL unchanged (loads directly from Supabase CDN).
  return src;
}

/** True when the loader can serve this URL resized through ImageKit. */
export function canResizeImage(src: string): boolean {
  return resolveImageUrl(src, 1, 75) !== src;
}

export default function imageLoader({ src, width, quality }: { src: string; width: number; quality?: number }): string {
  return resolveImageUrl(src, width, quality ?? 75);
}

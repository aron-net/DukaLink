import { DeliveryRule, MerchantProfile, Product } from '../types';
import { DELIVERY_ZONES } from '../data/seedData';

export type VoiceToneId = 'energetic_tiktok' | 'warm_boutique' | 'flash_deal' | 'luxury_calm';

export interface VoiceTonePreset {
  id: VoiceToneId;
  label: string;
  description: string;
  voice: 'Puck' | 'Kore' | 'Fenrir' | 'Zephyr' | 'Charon';
  stylePrompt: string;
}

export const VOICE_TONE_PRESETS: VoiceTonePreset[] = [
  {
    id: 'energetic_tiktok',
    label: 'Energetic TikTok Seller',
    description: 'Upbeat, lively & clear retail hook',
    voice: 'Puck',
    stylePrompt:
      'Energetic, friendly, upbeat Ugandan boutique seller pitch with clear pronunciation and natural pacing.',
  },
  {
    id: 'warm_boutique',
    label: 'Warm Shop Owner',
    description: 'Friendly, trustworthy & conversational',
    voice: 'Kore',
    stylePrompt:
      'Warm, welcoming, trustworthy shop owner speaking clearly and naturally to a customer.',
  },
  {
    id: 'flash_deal',
    label: 'Bold Flash Offer',
    description: 'Punchy, confident & urgent',
    voice: 'Fenrir',
    stylePrompt:
      'Confident, enthusiastic flash-sale announcer with crisp emphasis on price and Cash on Delivery.',
  },
  {
    id: 'luxury_calm',
    label: 'Refined Showcase',
    description: 'Smooth, calm & premium tone',
    voice: 'Zephyr',
    stylePrompt:
      'Smooth, composed, refined luxury showcase tone with clear articulation.',
  },
];

function getEffectivePrice(product: Product): number {
  return product.discountPriceUgx && product.discountPriceUgx > 0
    ? product.discountPriceUgx
    : product.priceUgx;
}

function formatPriceForSpeech(priceUgx: number): string {
  return `${priceUgx.toLocaleString('en-US')} Uganda shillings`;
}

function describeDeliveryForSpeech(rule: DeliveryRule, merchant: MerchantProfile): string {
  const baseFee = merchant.deliveryFeeUgx ?? DELIVERY_ZONES[0]?.feeUgx ?? 5000;
  const areas = merchant.deliveryAreas || 'Kampala, Ntinda, Kira, Najjera, Entebbe, and Mukono';

  if (rule === 'seller_absorbs') {
    return `Delivery is completely free across ${areas}.`;
  }
  if (rule === 'free_over_100k') {
    return `Delivery is free on orders over 100,000 shillings, or from ${baseFee.toLocaleString(
      'en-US'
    )} shillings across ${areas}.`;
  }
  return `Same-day boda delivery starts from ${baseFee.toLocaleString(
    'en-US'
  )} shillings across ${areas}.`;
}

export function sanitizeSpokenScript(raw: string): string {
  return raw
    .replace(/^\s*(?:say\s+[a-z\s,]+:|\[[^\]]+\]|\([^)]+\))\s*/i, '')
    .replace(/\[[^\]]+\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildProductVoiceoverScript(product: Product, merchant: MerchantProfile): string {
  const effectivePrice = getEffectivePrice(product);
  const priceText = formatPriceForSpeech(effectivePrice);
  const deliverySentence = describeDeliveryForSpeech(product.deliveryRule, merchant);
  const variantSample =
    product.variants.length > 1
      ? `Available in ${product.variants.slice(0, 3).join(', ')}. `
      : '';

  return (
    `Get the ${product.title} from ${merchant.shopName} for just ${priceText}. ` +
    `${variantSample}` +
    `Visit us at ${merchant.location}, or tap our DukaLink product link in bio to order online. ` +
    `${deliverySentence} ` +
    `Pay cash only after your boda rider arrives and you inspect your package.`
  );
}

export function buildProductShareUrl(product: Product, origin?: string): string {
  const base = origin ? origin.replace(/\/+$/, '') : 'https://dukalink.ug';
  return `${base}/product/${product.slug || product.id}`;
}

export function buildShortCodeLink(merchant: MerchantProfile, product: Product, index = 12): string {
  const words = merchant.shopName
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const initials =
    words.length >= 2
      ? `${words[0][0]}${words[1][0]}`.toLowerCase()
      : merchant.handle.slice(0, 2).toLowerCase() || 'dl';
  const suffixMatch = product.id.match(/(\d+)$/);
  const code = suffixMatch ? suffixMatch[1].replace(/^0+/, '') || String(index) : String(index);
  return `dukalink.ug/${initials}/${code}`;
}

export interface ProductCaptionKit {
  shortLink: string;
  productUrl: string;
  liveBioUrl: string;
  caption: string;
  pinnedComment: string;
}

export function buildProductCaptionKit(
  product: Product,
  merchant: MerchantProfile,
  origin?: string
): ProductCaptionKit {
  const shortLink = buildShortCodeLink(merchant, product, 12);
  const productUrl = buildProductShareUrl(product, origin);
  const liveBioUrl = origin ? `${origin}/shop/${merchant.handle}` : `https://dukalink.ug/shop/${merchant.handle}`;
  const effectivePrice = getEffectivePrice(product);
  const priceLabel = `UGX ${effectivePrice.toLocaleString('en-US')}`;
  const areas = merchant.deliveryAreas || 'Kampala, Wakiso, Entebbe & Mukono';
  const fee = merchant.deliveryFeeUgx ?? 5000;
  const deliveryLine =
    product.deliveryRule === 'seller_absorbs'
      ? `FREE Boda Delivery across ${areas}`
      : product.deliveryRule === 'free_over_100k'
      ? `FREE Delivery over UGX 100,000 (from UGX ${fee.toLocaleString('en-US')} across ${areas})`
      : `Fast Boda Delivery from UGX ${fee.toLocaleString('en-US')} across ${areas}`;

  const caption = [
    `${product.title} — ${priceLabel}`,
    `Options: ${product.variants.join(' · ')}`,
    `Pickup: ${merchant.shopName}, ${merchant.location}`,
    `${deliveryLine}`,
    `Pay Cash on Delivery (inspect first, verified 6-digit delivery code): ${productUrl}`,
  ].join('\n');

  const pinnedComment = `Order ${product.title} (${priceLabel}) on DukaLink UG with Cash on Delivery 👉 ${productUrl} | Short code: ${shortLink}`;

  return {
    shortLink,
    productUrl,
    liveBioUrl,
    caption,
    pinnedComment,
  };
}

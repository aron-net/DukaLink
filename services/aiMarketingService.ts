import { GoogleGenAI } from '@google/genai';
import type { MerchantProfile, Product } from '../src/types';

export interface MarketingVariation {
  label: string;
  hook: string;
  caption: string;
  pinnedComment: string;
  voiceoverScript: string;
  hashtags: string;
}

export interface MarketingCopyResult {
  description: string;
  variations: MarketingVariation[];
  mode: 'gemini' | 'fallback';
  modelUsed: string;
  notice?: string;
}

const ai = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    })
  : null;

function buildFallbackMarketingCopy(params: {
  product: Product;
  merchant: MerchantProfile;
  productUrl: string;
  tone: string;
}): MarketingCopyResult {
  const { product, merchant, productUrl } = params;
  const effectivePrice =
    product.discountPriceUgx && product.discountPriceUgx > 0
      ? product.discountPriceUgx
      : product.priceUgx;
  const priceText = `UGX ${effectivePrice.toLocaleString('en-US')}`;
  const deliveryFee = merchant.deliveryFeeUgx ?? 5000;
  const areas = merchant.deliveryAreas || 'Kampala, Wakiso, Entebbe & Mukono';

  const description = `${product.title} by ${merchant.shopName} (${merchant.location}). Available today at ${priceText}${
    product.discountPriceUgx && product.discountPriceUgx < product.priceUgx
      ? ` (down from UGX ${product.priceUgx.toLocaleString('en-US')})`
      : ''
  }. Fast boda delivery across ${areas} from UGX ${deliveryFee.toLocaleString(
    'en-US'
  )} with Cash on Delivery — inspect your item at delivery before paying.`;

  const variations: MarketingVariation[] = [
    {
      label: 'TikTok Viral Hook',
      hook: `Kampala shoppers, look at this drop from ${merchant.shopName}!`,
      caption: `${product.title} — now ${priceText} at ${merchant.shopName} (${merchant.location}). Cash on Delivery across ${areas}. Order directly on DukaLink: ${productUrl}`,
      pinnedComment: `Order ${product.title} (${priceText}) safely on DukaLink with Cash on Delivery: ${productUrl}`,
      voiceoverScript: `Kampala shoppers, check out ${product.title} at ${merchant.shopName}. It goes for ${effectivePrice.toLocaleString(
        'en-US'
      )} Ugandan shillings. Pick up at ${merchant.location}, or request fast boda delivery across ${areas} and pay cash when it arrives. Tap the DukaLink in our bio to order now.`,
      hashtags: '#KampalaTikTok #UgandaShopping #DukaLinkUG #CashOnDelivery #KampalaDeals',
    },
    {
      label: 'WhatsApp Status Direct',
      hook: `Fresh stock just landed at ${merchant.shopName}`,
      caption: `New stock alert! ${product.title} going for ${priceText}. Delivery from UGX ${deliveryFee.toLocaleString(
        'en-US'
      )} across ${areas}, Pay Cash on Delivery. Place your order here: ${productUrl}`,
      pinnedComment: `Tap to reserve yours (Cash on Delivery): ${productUrl}`,
      voiceoverScript: `Fresh stock just landed at ${merchant.shopName}. Get ${product.title} today for ${effectivePrice.toLocaleString(
        'en-US'
      )} shillings. We deliver right to your doorstep in ${areas} and you pay cash on arrival. Order on DukaLink right now.`,
      hashtags: '#KampalaBusiness #UgandaFashion #DukaLinkUG #BodaDelivery',
    },
    {
      label: 'Trust & Pay-on-Delivery Focus',
      hook: `Inspect first, pay cash after delivery`,
      caption: `Why risk sending money blindly? Order ${product.title} (${priceText}) from ${merchant.shopName} and pay cash only after receiving your order with your secret delivery code: ${productUrl}`,
      pinnedComment: `100% Cash on Delivery · Secret code protected: ${productUrl}`,
      voiceoverScript: `Order ${product.title} for ${effectivePrice.toLocaleString(
        'en-US'
      )} shillings from ${merchant.shopName} at ${merchant.location}. Your rider brings it to your gate in ${areas}, and you only pay cash once you have inspected it. Use our DukaLink product page to place your order.`,
      hashtags: '#SafeShoppingUG #KampalaDeals #DukaLinkUG #PayOnDelivery',
    },
  ];

  return {
    description,
    variations,
    mode: 'fallback',
    modelUsed: 'template-fallback',
    notice: ai
      ? 'Used template fallback after Gemini request issue.'
      : 'GEMINI_API_KEY not configured — using structured Ugandan social-commerce templates.',
  };
}

export async function generateProductMarketingCopy(params: {
  product: Product;
  merchant: MerchantProfile;
  productUrl: string;
  tone?: string;
}): Promise<MarketingCopyResult> {
  const tone = params.tone || 'energetic Ugandan social commerce';
  if (!ai) {
    return buildFallbackMarketingCopy({ ...params, tone });
  }

  const effectivePrice =
    params.product.discountPriceUgx && params.product.discountPriceUgx > 0
      ? params.product.discountPriceUgx
      : params.product.priceUgx;
  const deliveryFee = params.merchant.deliveryFeeUgx ?? 5000;
  const areas = params.merchant.deliveryAreas || 'Kampala, Wakiso, Entebbe, Mukono';

  const prompt = `You are a Ugandan social-commerce copywriter helping a seller promote a product on TikTok, WhatsApp Status, Instagram Reels, and Facebook.
Generate strictly valid JSON (no markdown code fences) with this exact shape:
{
  "description": "Concise 2-3 sentence e-commerce product description highlighting value, price in UGX, pickup location, and Cash on Delivery.",
  "variations": [
    {
      "label": "Short variation name (e.g. TikTok Viral Hook)",
      "hook": "Short attention-grabbing opening line",
      "caption": "Social post caption including the product name, price in UGX, delivery info, and exact link ${params.productUrl}",
      "pinnedComment": "Short pinned comment with price, Cash on Delivery note, and ${params.productUrl}",
      "voiceoverScript": "Clean natural spoken narration ONLY (15-25 seconds, NO stage directions like 'Say excitedly:', NO hashtags, NO URLs). Clearly state product name, price in Ugandan shillings, pickup location, delivery across areas, and Cash on Delivery.",
      "hashtags": "4-6 relevant Ugandan hashtags"
    }
  ]
}
Produce 3 distinct variations matching tone: "${tone}".
Product Name: ${params.product.title}
Category: ${params.product.category}
Price: UGX ${effectivePrice.toLocaleString('en-US')}${
    params.product.discountPriceUgx && params.product.discountPriceUgx < params.product.priceUgx
      ? ` (Original: UGX ${params.product.priceUgx.toLocaleString('en-US')})`
      : ''
  }
Shop Name: ${params.merchant.shopName}
Pickup Location: ${params.merchant.location}
Delivery Areas & Fee: ${areas} (from UGX ${deliveryFee.toLocaleString('en-US')}, Cash on Delivery)
Unique Product URL: ${params.productUrl}`;

  for (const modelName of ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'] as const) {
    try {
      const interaction = await ai.interactions.create({
        model: modelName,
        input: prompt,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              description: { type: 'string' },
              variations: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    label: { type: 'string' },
                    hook: { type: 'string' },
                    caption: { type: 'string' },
                    pinnedComment: { type: 'string' },
                    voiceoverScript: { type: 'string' },
                    hashtags: { type: 'string' },
                  },
                  required: [
                    'label',
                    'hook',
                    'caption',
                    'pinnedComment',
                    'voiceoverScript',
                    'hashtags',
                  ],
                },
              },
            },
            required: ['description', 'variations'],
          },
        },
        store: false,
      });

      const outputs = (interaction as unknown as { outputs?: Array<{ text?: string }> }).outputs;
      const rawText =
        outputs?.find((o) => typeof o.text === 'string')?.text ||
        (interaction as unknown as { output_text?: string }).output_text ||
        '';

      if (rawText) {
        const cleaned = rawText
          .trim()
          .replace(/^```json\s*/i, '')
          .replace(/^```\s*/i, '')
          .replace(/```$/i, '')
          .trim();
        const parsed = JSON.parse(cleaned) as {
          description?: string;
          variations?: MarketingVariation[];
        };
        if (parsed.description && Array.isArray(parsed.variations) && parsed.variations.length > 0) {
          return {
            description: String(parsed.description).slice(0, 800),
            variations: parsed.variations.slice(0, 4).map((v, i) => ({
              label: String(v.label || `Variation ${i + 1}`).slice(0, 60),
              hook: String(v.hook || '').slice(0, 200),
              caption: String(v.caption || '').includes(params.productUrl)
                ? String(v.caption).slice(0, 600)
                : `${String(v.caption || '').slice(0, 480)} ${params.productUrl}`,
              pinnedComment: String(v.pinnedComment || '').includes(params.productUrl)
                ? String(v.pinnedComment).slice(0, 320)
                : `${String(v.pinnedComment || '').slice(0, 220)} ${params.productUrl}`,
              voiceoverScript: String(v.voiceoverScript || '').slice(0, 900),
              hashtags: String(v.hashtags || '#DukaLinkUG #KampalaDeals').slice(0, 200),
            })),
            mode: 'gemini',
            modelUsed: modelName,
          };
        }
      }
    } catch (err) {
      console.warn(
        `Gemini marketing copy issue on ${modelName}:`,
        err instanceof Error ? err.message : err
      );
    }
  }

  return buildFallbackMarketingCopy({ ...params, tone });
}

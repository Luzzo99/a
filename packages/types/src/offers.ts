import { z } from 'zod';

export const MAX_OFFERS = 12;

const OfferSchema = z.object({
  shop: z.string().trim().min(1).max(80),
  price: z.number().positive(),
  /** Null when the page does not tell. */
  shipping: z.number().min(0).nullable().default(null),
  /** The page where the price was read. */
  url: z.url({ protocol: /^https?$/ }),
  note: z.string().trim().max(200).default(''),
});
export type Offer = z.infer<typeof OfferSchema>;

/**
 * What some shops ask for the same product, as a block of code whose language is `offers`. Like a
 * chart it is written by a model, so it is checked before it is shown.
 */
export const OffersSchema = z.object({
  product: z.string().trim().min(1).max(160),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/),
  offers: z.array(OfferSchema).min(1).max(MAX_OFFERS),
});
export type Offers = z.infer<typeof OffersSchema>;

/** What is paid in the end, as far as it is known. */
export const costOf = ({ price, shipping }: Offer): number => price + (shipping ?? 0);

/** From the cheapest to the dearest. Null when the text does not describe a comparison. */
export function parseOffers(text: string): Offers | null {
  try {
    const parsed = OffersSchema.safeParse(JSON.parse(text)).data;
    if (!parsed) return null;
    return { ...parsed, offers: [...parsed.offers].sort((a, b) => costOf(a) - costOf(b)) };
  } catch {
    return null;
  }
}

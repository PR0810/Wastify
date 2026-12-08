export interface NgoCategory {
  id: string;
  label: string;
  icon: string;
  suggestedRate: number; // Suggested points per kg
  description: string;
}

export const NGO_CATEGORIES: NgoCategory[] = [
  { id: 'food', label: 'Food', icon: '🍲', suggestedRate: 15, description: 'Surplus food rescue & community donations' },
  { id: 'plastic', label: 'Plastic', icon: '🧴', suggestedRate: 10, description: 'PET bottles, containers, polythene & hard plastics' },
  { id: 'paper', label: 'Paper', icon: '📄', suggestedRate: 8, description: 'Newspapers, office paper, books & documents' },
  { id: 'cardboard', label: 'Cardboard', icon: '📦', suggestedRate: 7, description: 'Cartons, corrugated boxes & packaging sheets' },
  { id: 'e-waste', label: 'E-Waste', icon: '🔌', suggestedRate: 30, description: 'Old electronics, circuit boards, wires & appliances' },
  { id: 'cloth and textile', label: 'Cloth and Textile', icon: '👕', suggestedRate: 12, description: 'Old clothes, fabrics, garments & curtains' },
  { id: 'metal', label: 'Metal', icon: '🥫', suggestedRate: 25, description: 'Iron, steel, aluminum cans, copper & brass' },
  { id: 'scrap shop and dealer', label: 'Scrap Shop and Dealer', icon: '🏪', suggestedRate: 15, description: 'All mixed scrap materials & kabadi items' },
  { id: 'glass', label: 'Glass', icon: '🍾', suggestedRate: 6, description: 'Glass bottles, jars & broken cullet' },
  { id: 'hazardous', label: 'Hazardous', icon: '⚠️', suggestedRate: 20, description: 'Paints, chemicals & sensitive hazardous waste' },
  { id: 'hair', label: 'Hair', icon: '💇', suggestedRate: 20, description: 'Salon human hair & organic protein waste' },
  { id: 'garden & agri-waste', label: 'Garden & Agri-Waste', icon: '🍂', suggestedRate: 5, description: 'Dry leaves, twigs, grass clippings & agro-waste' },
  { id: 'rubber & footwear', label: 'Rubber & Footwear', icon: '👟', suggestedRate: 10, description: 'Tires, rubber products, old shoes & chappals' },
  { id: 'wood', label: 'Wood', icon: '🪵', suggestedRate: 6, description: 'Furniture scrap, wood chips & timber pieces' },
  { id: 'battery', label: 'Battery', icon: '🔋', suggestedRate: 35, description: 'Lead-acid, inverter, lithium & dry-cell batteries' },
  { id: 'other', label: 'Other', icon: '♻️', suggestedRate: 10, description: 'General recyclables and mixed recyclables' },
];

/**
 * Extracts selected NGO categories from an address or metadata string
 */
export function extractNgoCategories(addressOrText: string | null | undefined): string[] {
  if (!addressOrText) return NGO_CATEGORIES.map(c => c.id);
  const match = addressOrText.match(/\[Categories:\s*([^\]]+)\]/i);
  if (!match) return NGO_CATEGORIES.map(c => c.id);
  return match[1]
    .split(',')
    .map(c => c.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Formats an NGO address string by embedding categories
 */
export function formatNgoAddress(categories: string[], address: string = ''): string {
  const catTag = `[Categories: ${categories.join(', ')}]`;
  const clean = cleanNgoAddress(address);
  return clean ? `${catTag} ${clean}` : catTag;
}

/**
 * Removes category and scrap shop metadata tags from address
 */
export function cleanNgoAddress(addressOrText: string | null | undefined): string {
  if (!addressOrText) return '';
  return addressOrText
    .replace(/\[SCRAP_SHOP\]/gi, '')
    .replace(/\[Shop:\s*[^\]]+\]/gi, '')
    .replace(/\[Rates:\s*[^\]]+\]/gi, '')
    .replace(/\[Loc:\s*[^\]]+\]/gi, '')
    .replace(/\[Categories:\s*[^\]]+\]/gi, '')
    .trim();
}

export function isScrapShop(addressOrText: string | null | undefined): boolean {
  if (!addressOrText) return false;
  return /\[SCRAP_SHOP\]/i.test(addressOrText) || /\[Shop:\s*[^\]]+\]/i.test(addressOrText);
}

export function extractShopName(addressOrText: string | null | undefined): string {
  if (!addressOrText) return '';
  const match = addressOrText.match(/\[Shop:\s*([^\]]+)\]/i);
  return match ? match[1].trim() : '';
}

export function extractShopRates(addressOrText: string | null | undefined): Record<string, number> {
  const rates: Record<string, number> = {};
  if (!addressOrText) return rates;
  const match = addressOrText.match(/\[Rates:\s*([^\]]+)\]/i);
  if (!match) return rates;
  for (const pair of match[1].split(',')) {
    const [k, v] = pair.split('=').map((s) => s.trim());
    const num = Number(v);
    if (k && !Number.isNaN(num) && num >= 0) {
      rates[k.toLowerCase()] = num;
    }
  }
  return rates;
}

export function extractShopLocation(addressOrText: string | null | undefined): string {
  if (!addressOrText) return '';
  const match = addressOrText.match(/\[Loc:\s*([^\]]+)\]/i);
  return match ? match[1].trim() : '';
}

export function formatScrapShopAddress(params: {
  shopName: string;
  categories: string[];
  rates: Record<string, number>;
  address: string;
  location?: string;
}): string {
  const ratePairs = params.categories
    .map((cat) => `${cat}=${params.rates[cat] ?? NGO_CATEGORIES.find((c) => c.id === cat)?.suggestedRate ?? 10}`)
    .join(',');
  const parts = [
    '[SCRAP_SHOP]',
    `[Shop: ${params.shopName.trim()}]`,
    `[Rates: ${ratePairs}]`,
    params.location?.trim() ? `[Loc: ${params.location.trim()}]` : '',
    `[Categories: ${params.categories.join(', ')}]`,
    cleanNgoAddress(params.address),
  ].filter(Boolean);
  return parts.join(' ');
}

/**
 * Maps any of the 16 categories into the existing Supabase CHECK constraint
 */
export function mapCategoryToWasteType(category: string): 'plastic' | 'paper' | 'cardboard' | 'cloth' | 'metal' | 'e_waste' | 'organic' | 'other' {
  switch (category.toLowerCase()) {
    case 'food':
    case 'garden & agri-waste':
      return 'organic';
    case 'plastic':
      return 'plastic';
    case 'paper':
      return 'paper';
    case 'cardboard':
      return 'cardboard';
    case 'e-waste':
    case 'battery':
      return 'e_waste';
    case 'cloth and textile':
      return 'cloth';
    case 'metal':
      return 'metal';
    default:
      return 'other';
  }
}

/**
 * Extracts category from a recyclable listing description or falls back to waste_type
 */
export function extractListingCategory(listing: { waste_type?: string; description?: string }): string {
  if (listing.description) {
    const match = listing.description.match(/\[Category:\s*([^\]]+)\]/i);
    if (match) return match[1].trim().toLowerCase();
  }
  if (listing.waste_type) {
    if (listing.waste_type === 'cloth') return 'cloth and textile';
    if (listing.waste_type === 'e_waste') return 'e-waste';
    if (listing.waste_type === 'organic') return 'garden & agri-waste';
    return listing.waste_type.toLowerCase();
  }
  return 'other';
}

/**
 * Formats recyclable listing description with category and optional points/scrap-shop metadata
 */
export function formatListingDescription(
  category: string,
  description: string = '',
  points?: number,
  extra?: {
    mode?: 'ngo' | 'scrap_shop';
    targetShopId?: string;
    targetShopName?: string;
    agreedRate?: number;
    agreedTotal?: number;
    paidAmount?: number;
  }
): string {
  const clean = cleanListingDescription(description);
  const tags: string[] = [`[Category: ${category}]`];
  if (points && points > 0) tags.push(`[Points: ${points}]`);
  if (extra?.mode) tags.push(`[Mode: ${extra.mode}]`);
  if (extra?.targetShopId) tags.push(`[TargetShop: ${extra.targetShopId}]`);
  if (extra?.targetShopName) tags.push(`[ShopName: ${extra.targetShopName}]`);
  if (extra?.agreedRate !== undefined) tags.push(`[AgreedRate: ${extra.agreedRate}]`);
  if (extra?.agreedTotal !== undefined) tags.push(`[AgreedTotal: ${extra.agreedTotal}]`);
  if (extra?.paidAmount !== undefined) tags.push(`[Paid: ${extra.paidAmount}]`);
  return clean ? `${tags.join(' ')} ${clean}` : tags.join(' ');
}

/**
 * Cleans metadata tags from recyclable listing description
 */
export function cleanListingDescription(description: string | null | undefined): string {
  if (!description) return '';
  return description
    .replace(/\[Category:\s*[^\]]+\]/gi, '')
    .replace(/\[Points:\s*\d+\]/gi, '')
    .replace(/\[Mode:\s*[^\]]+\]/gi, '')
    .replace(/\[TargetShop:\s*[^\]]+\]/gi, '')
    .replace(/\[ShopName:\s*[^\]]+\]/gi, '')
    .replace(/\[AgreedRate:\s*[\d.]+\]/gi, '')
    .replace(/\[AgreedTotal:\s*[\d.]+\]/gi, '')
    .replace(/\[Paid:\s*[\d.]+\]/gi, '')
    .trim();
}

export interface ListingScrapMeta {
  mode: 'ngo' | 'scrap_shop';
  targetShopId: string | null;
  targetShopName: string | null;
  agreedRate: number | null;
  agreedTotal: number | null;
  paidAmount: number | null;
}

export function extractListingScrapMeta(description: string | null | undefined): ListingScrapMeta {
  if (!description) {
    return { mode: 'ngo', targetShopId: null, targetShopName: null, agreedRate: null, agreedTotal: null, paidAmount: null };
  }
  const modeMatch = description.match(/\[Mode:\s*([^\]]+)\]/i);
  const shopIdMatch = description.match(/\[TargetShop:\s*([^\]]+)\]/i);
  const shopNameMatch = description.match(/\[ShopName:\s*([^\]]+)\]/i);
  const rateMatch = description.match(/\[AgreedRate:\s*([\d.]+)\]/i);
  const totalMatch = description.match(/\[AgreedTotal:\s*([\d.]+)\]/i);
  const paidMatch = description.match(/\[Paid:\s*([\d.]+)\]/i);

  return {
    mode: modeMatch?.[1]?.trim().toLowerCase() === 'scrap_shop' || Boolean(shopIdMatch) ? 'scrap_shop' : 'ngo',
    targetShopId: shopIdMatch?.[1]?.trim() ?? null,
    targetShopName: shopNameMatch?.[1]?.trim() ?? null,
    agreedRate: rateMatch ? Number(rateMatch[1]) : null,
    agreedTotal: totalMatch ? Number(totalMatch[1]) : null,
    paidAmount: paidMatch ? Number(paidMatch[1]) : null,
  };
}

export interface ApprovedScrapShop {
  id: string; // profile.id
  areaRowId?: string;
  shopName: string;
  ownerName: string;
  phone: string;
  address: string;
  location: string;
  categories: string[];
  rates: Record<string, number>;
  approved: boolean;
}

export const SCRAP_SHOP_AREA_CITY = '__SCRAP_SHOP__';

/**
 * Extracts points awarded from listing description
 */
export function extractListingPoints(description: string | null | undefined): number {
  if (!description) return 0;
  const match = description.match(/\[Points:\s*(\d+)\]/i);
  return match ? parseInt(match[1], 10) : 0;
}

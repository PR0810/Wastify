/**
 * Food Donation OTP and Description Helper Utilities
 */

export function generateOtp(): string {
  return Math.floor(1000 + Math.random() * 9000).toString();
}

export function extractFoodOtp(description: string | null | undefined, foodId: string): string {
  if (description) {
    const match = description.match(/\[OTP:\s*([0-9]{4,6})\]/i);
    if (match) return match[1];
  }
  // Deterministic 4-digit code based on ID as fallback for legacy records
  let hash = 0;
  const str = foodId || 'wastify';
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 31 + str.charCodeAt(i)) % 9000;
  }
  return String(1000 + Math.abs(hash));
}

export function cleanFoodDescription(description: string | null | undefined): string {
  if (!description) return '';
  return description
    .replace(/\[OTP:\s*[0-9]{4,6}\]\s*/gi, '')
    .replace(/\[NGO_PHOTO:\s*[^\]]*\]\s*/gi, '')
    .replace(/\[NGO_LAT:\s*[^\]]*\]\s*/gi, '')
    .replace(/\[NGO_LNG:\s*[^\]]*\]\s*/gi, '')
    .trim();
}

// ======= NGO Pickup Proof Helpers =======

export function extractNgoPhoto(description: string | null | undefined): string | null {
  if (!description) return null;
  const match = description.match(/\[NGO_PHOTO:\s*([^\]]+)\]/i);
  return match ? match[1].trim() : null;
}

export function extractNgoPickupLocation(description: string | null | undefined): { lat: number; lng: number } | null {
  if (!description) return null;
  const latMatch = description.match(/\[NGO_LAT:\s*([^\]]+)\]/i);
  const lngMatch = description.match(/\[NGO_LNG:\s*([^\]]+)\]/i);
  if (latMatch && lngMatch) {
    const lat = parseFloat(latMatch[1]);
    const lng = parseFloat(lngMatch[1]);
    if (!isNaN(lat) && !isNaN(lng)) return { lat, lng };
  }
  return null;
}

export function embedNgoProof(description: string, photoUrl: string, lat: number, lng: number): string {
  // Remove old tags first
  let clean = description
    .replace(/\[NGO_PHOTO:\s*[^\]]*\]\s*/gi, '')
    .replace(/\[NGO_LAT:\s*[^\]]*\]\s*/gi, '')
    .replace(/\[NGO_LNG:\s*[^\]]*\]\s*/gi, '')
    .trim();
  return `[NGO_PHOTO: ${photoUrl}] [NGO_LAT: ${lat}] [NGO_LNG: ${lng}] ${clean}`;
}

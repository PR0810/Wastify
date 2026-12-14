import { supabase, type VehicleLocation, type Profile } from '@/lib/supabase';

export interface AutoDispatchResult {
  driverId: string;
  driverName: string;
  distanceKm: number | null;
  method: 'gps_nearest' | 'active_fallback';
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * AI Auto-Dispatch Agent:
 * Finds the nearest active driver based on live GPS (vehicle_locations),
 * or falls back to an active driver assignment if no live GPS is broadcasting.
 */
export async function findNearestDriverForReport(
  reportLat: number | null,
  reportLng: number | null
): Promise<AutoDispatchResult | null> {
  const { data: vehiclesData } = await supabase
    .from('vehicle_locations')
    .select('*, driver:profiles!vehicle_locations_driver_id_fkey(*)')
    .order('updated_at', { ascending: false });

  const vehicles = (vehiclesData as (VehicleLocation & { driver?: Profile })[]) ?? [];

  if (vehicles.length > 0) {
    if (reportLat !== null && reportLng !== null) {
      let best = vehicles[0];
      let minDist = haversineKm(reportLat, reportLng, best.latitude, best.longitude);

      for (const v of vehicles.slice(1)) {
        const dist = haversineKm(reportLat, reportLng, v.latitude, v.longitude);
        if (dist < minDist) {
          minDist = dist;
          best = v;
        }
      }

      return {
        driverId: best.driver_id,
        driverName: best.driver?.full_name || 'Nearest Driver',
        distanceKm: minDist,
        method: 'gps_nearest',
      };
    }

    const first = vehicles[0];
    return {
      driverId: first.driver_id,
      driverName: first.driver?.full_name || 'Active Driver',
      distanceKm: null,
      method: 'active_fallback',
    };
  }

  // Fallback: check active driver assignments if no vehicle is broadcasting GPS right now
  const { data: assignData } = await supabase
    .from('driver_assignments')
    .select('driver_id, driver:profiles!driver_assignments_driver_id_fkey(*)')
    .eq('status', 'active')
    .limit(1);

  const activeAssign = (assignData as Array<{ driver_id: string; driver?: Profile }> | null)?.[0];
  if (activeAssign?.driver_id) {
    return {
      driverId: activeAssign.driver_id,
      driverName: activeAssign.driver?.full_name || 'Assigned Zone Driver',
      distanceKm: null,
      method: 'active_fallback',
    };
  }

  return null;
}

export function extractAiDispatchInfo(description: string | null | undefined): string | null {
  if (!description) return null;
  const match = description.match(/\[AI_DISPATCH:\s*([^\]]+)\]/i);
  return match ? match[1].trim() : null;
}

export function stripAiDispatchTag(description: string): string {
  return description.replace(/\[AI_DISPATCH:\s*[^\]]+\]/gi, '').trim();
}

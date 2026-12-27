import { supabase, dustbinSupabase, type VehicleLocation, type Profile, type SmartDustbin } from '@/lib/supabase';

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
  const [{ data: vehiclesData }, { data: deletedRows }] = await Promise.all([
    supabase
      .from('vehicle_locations')
      .select('*, driver:profiles!vehicle_locations_driver_id_fkey(*)')
      .order('updated_at', { ascending: false }),
    supabase.from('areas').select('name').eq('city', '__DELETED_USER__'),
  ]);

  const deletedDriverIds = new Set(
    ((deletedRows as Array<{ name: string }> | null) ?? []).map((r) => r.name)
  );
  // Also respect local deleted list if in same browser
  try {
    const localDel = JSON.parse(localStorage.getItem('wastify_admin_deleted_users') || '[]') as string[];
    localDel.forEach((id) => deletedDriverIds.add(id));
  } catch {
    // ignore
  }

  const vehicles = ((vehiclesData as (VehicleLocation & { driver?: Profile })[]) ?? []).filter(
    (v) => v.driver_id && !deletedDriverIds.has(v.driver_id) && (!v.driver || v.driver.role === 'driver')
  );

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
    .limit(10);

  const activeAssign = ((assignData as Array<{ driver_id: string; driver?: Profile }> | null) ?? []).find(
    (a) => a.driver_id && !deletedDriverIds.has(a.driver_id)
  );
  if (activeAssign?.driver_id) {
    return {
      driverId: activeAssign.driver_id,
      driverName: activeAssign.driver?.full_name || 'Assigned Zone Driver',
      distanceKm: null,
      method: 'active_fallback',
    };
  }

  // Final fallback: pick any registered non-deleted driver from profiles
  const { data: driverProfiles } = await supabase
    .from('profiles')
    .select('id, full_name, role')
    .eq('role', 'driver')
    .limit(15);

  const validDriver = ((driverProfiles as Array<{ id: string; full_name: string; role: string }> | null) ?? []).find(
    (d) => d.id && !deletedDriverIds.has(d.id)
  );
  if (validDriver) {
    return {
      driverId: validDriver.id,
      driverName: validDriver.full_name || 'Driver',
      distanceKm: null,
      method: 'active_fallback',
    };
  }

  // Citizen-accessible fallback: read synced active driver roster from areas (readable by all authenticated users)
  const { data: rosterRow } = await supabase
    .from('areas')
    .select('boundary_geojson')
    .eq('city', '__ACTIVE_DRIVERS__')
    .eq('name', 'roster')
    .maybeSingle();

  const rosterDrivers =
    ((rosterRow?.boundary_geojson as { drivers?: Array<{ id: string; full_name: string }> } | null)
      ?.drivers ?? []);
  const rosterDriver = rosterDrivers.find((d) => d.id && !deletedDriverIds.has(d.id));
  if (rosterDriver) {
    return {
      driverId: rosterDriver.id,
      driverName: rosterDriver.full_name || 'Driver',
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

const activeBinDispatches = new Set<string>();

/**
 * AI Auto-Dispatch for Overflowing Smart Dustbins (>= 85%):
 * Checks for any Smart Dustbin at 85%+ without an active pickup task,
 * finds the nearest driver, and automatically assigns the pickup without Admin intervention.
 */
export async function autoDispatchOverflowingDustbins(actorUserId: string): Promise<number> {
  if (!actorUserId) return 0;

  const { data: fullBinsData, error: binsErr } = await dustbinSupabase
    .from('smart_dustbins')
    .select('*')
    .gte('fill_percentage', 85);

  if (binsErr || !fullBinsData || fullBinsData.length === 0) return 0;

  const fullBins = fullBinsData as SmartDustbin[];

  // Fetch existing open smart-bin tasks to prevent duplicate assignments
  const { data: openReports } = await supabase
    .from('waste_reports')
    .select('id, description')
    .neq('status', 'resolved')
    .ilike('description', '%[SMART_BIN:%');

  const alreadyDispatchedCodes = new Set<string>();
  for (const r of (openReports as Array<{ id: string; description: string }> | null) ?? []) {
    const match = r.description.match(/\[SMART_BIN:\s*([^\]]+)\]/i);
    if (match?.[1]) alreadyDispatchedCodes.add(match[1].trim().toUpperCase());
  }

  let dispatchedCount = 0;

  for (const bin of fullBins) {
    const code = bin.dustbin_code.toUpperCase();
    if (alreadyDispatchedCodes.has(code) || activeBinDispatches.has(code)) continue;

    activeBinDispatches.add(code);
    try {
      const nearest = await findNearestDriverForReport(bin.latitude, bin.longitude);
      if (!nearest) continue;

      const distLabel = nearest.distanceKm !== null ? ` • ${nearest.distanceKm.toFixed(2)} km` : '';
      const desc = `[SMART_BIN: ${bin.dustbin_code}] [Fill: ${bin.fill_percentage}%] [WasteType: ${bin.waste_type}] [AI_DISPATCH: ${nearest.driverName}${distLabel}] Smart Dustbin ${bin.dustbin_code} overflowed (${bin.fill_percentage}%). Auto-dispatched to nearest driver for collection at ${bin.location_name}.`;

      const { error: insertErr } = await supabase.from('waste_reports').insert({
        reporter_id: actorUserId,
        type: 'overflowing_bin',
        description: desc,
        address: bin.location_name,
        latitude: bin.latitude,
        longitude: bin.longitude,
        assigned_to: nearest.driverId,
        status: 'in_progress',
      });

      if (!insertErr) {
        alreadyDispatchedCodes.add(code);
        dispatchedCount++;

        await dustbinSupabase
          .from('dustbin_alerts')
          .update({
            status: 'Acknowledged',
            acknowledged_by: `AI_AUTO_DISPATCH:${nearest.driverName}`,
            updated_at: new Date().toISOString(),
          })
          .eq('dustbin_code', bin.dustbin_code)
          .eq('status', 'New');
      }
    } finally {
      activeBinDispatches.delete(code);
    }
  }

  return dispatchedCount;
}

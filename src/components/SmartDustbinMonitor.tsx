import { useState, useEffect, useCallback } from 'react';
import {
  Trash2,
  Wifi,
  WifiOff,
  AlertTriangle,
  AlertCircle,
  CheckCircle2,
  Bell,
  Plus,
  Cpu,
  Copy,
  Check,
  MapPin,
  Clock,
  RefreshCw,
  Truck,
} from 'lucide-react';
import { supabase, dustbinSupabase, type SmartDustbin, type DustbinAlert, type Profile } from '@/lib/supabase';
import { formatTimeAgo } from '@/lib/constants';
import { autoDispatchOverflowingDustbins, extractAiDispatchInfo } from '@/lib/autoDispatchAgent';
import { StatCard, Section } from '@/components/ui/StatCard';
import { Modal } from '@/components/ui/Modal';
import { EmptyState, Spinner } from '@/components/ui/Spinner';
import { DustbinMap } from '@/components/DustbinMap';

const SETUP_SQL_SNIPPET = `CREATE TABLE IF NOT EXISTS public.smart_dustbins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dustbin_code text UNIQUE NOT NULL,
  location_name text NOT NULL,
  latitude double precision NOT NULL DEFAULT 23.2599,
  longitude double precision NOT NULL DEFAULT 77.4126,
  waste_type text NOT NULL DEFAULT 'Dry' CHECK (waste_type IN ('Dry', 'Wet', 'E-Waste', 'Sanitary')),
  fill_percentage integer NOT NULL DEFAULT 0 CHECK (fill_percentage >= 0 AND fill_percentage <= 100),
  connection_status text NOT NULL DEFAULT 'Offline' CHECK (connection_status IN ('Online', 'Offline')),
  sensor_distance_cm double precision,
  weight_kg double precision NOT NULL DEFAULT 0,
  bin_height_cm double precision NOT NULL DEFAULT 20,
  device_id text DEFAULT '',
  last_updated timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.dustbin_readings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dustbin_id text,
  fill_level double precision,
  fill_percentage integer,
  distance_cm double precision,
  weight_grams double precision DEFAULT 0,
  weight_kg double precision DEFAULT 0,
  connection_status text NOT NULL DEFAULT 'Online',
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.dustbin_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dustbin_id uuid REFERENCES public.smart_dustbins(id) ON DELETE CASCADE,
  dustbin_code text NOT NULL,
  location_name text NOT NULL,
  fill_percentage integer NOT NULL CHECK (fill_percentage >= 0 AND fill_percentage <= 100),
  alert_type text NOT NULL CHECK (alert_type IN ('Warning', 'Critical')),
  status text NOT NULL DEFAULT 'New' CHECK (status IN ('New', 'Acknowledged', 'Resolved')),
  acknowledged_by text,
  resolved_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.smart_dustbins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dustbin_readings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dustbin_alerts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "public_rw_smart_dustbins" ON public.smart_dustbins;
CREATE POLICY "public_rw_smart_dustbins" ON public.smart_dustbins FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "public_rw_dustbin_readings" ON public.dustbin_readings;
CREATE POLICY "public_rw_dustbin_readings" ON public.dustbin_readings FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "public_rw_dustbin_alerts" ON public.dustbin_alerts;
CREATE POLICY "public_rw_dustbin_alerts" ON public.dustbin_alerts FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
CREATE OR REPLACE FUNCTION public.handle_dustbin_reading_alert() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_alert_type text; v_existing_id uuid;
BEGIN
  IF NEW.fill_percentage >= 85 THEN v_alert_type := 'Critical';
  ELSIF NEW.fill_percentage >= 70 THEN v_alert_type := 'Warning';
  ELSE RETURN NEW; END IF;
  IF v_alert_type = 'Critical' THEN
    UPDATE public.dustbin_alerts SET status = 'Resolved', updated_at = now()
    WHERE dustbin_id = NEW.id AND alert_type = 'Warning' AND status IN ('New', 'Acknowledged');
  END IF;
  SELECT id INTO v_existing_id FROM public.dustbin_alerts
  WHERE dustbin_id = NEW.id AND alert_type = v_alert_type AND status IN ('New', 'Acknowledged') LIMIT 1;
  IF v_existing_id IS NOT NULL THEN
    UPDATE public.dustbin_alerts SET fill_percentage = NEW.fill_percentage, location_name = NEW.location_name, updated_at = now() WHERE id = v_existing_id;
  ELSE
    INSERT INTO public.dustbin_alerts (dustbin_id, dustbin_code, location_name, fill_percentage, alert_type, status)
    VALUES (NEW.id, NEW.dustbin_code, NEW.location_name, NEW.fill_percentage, v_alert_type, 'New');
  END IF;
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS trg_smart_dustbin_alert ON public.smart_dustbins;
CREATE TRIGGER trg_smart_dustbin_alert AFTER INSERT OR UPDATE OF fill_percentage ON public.smart_dustbins FOR EACH ROW EXECUTE FUNCTION public.handle_dustbin_reading_alert();
CREATE OR REPLACE FUNCTION public.ingest_dustbin_reading(p_dustbin_code text, p_distance_cm double precision DEFAULT NULL, p_fill_percentage integer DEFAULT NULL, p_device_id text DEFAULT NULL, p_weight_grams double precision DEFAULT NULL, p_location_name text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_bin public.smart_dustbins%ROWTYPE; v_fill integer; v_weight_kg double precision;
BEGIN
  SELECT * INTO v_bin FROM public.smart_dustbins WHERE dustbin_code = p_dustbin_code LIMIT 1;
  IF NOT FOUND THEN
    INSERT INTO public.smart_dustbins (dustbin_code, location_name, latitude, longitude, waste_type, fill_percentage, connection_status, bin_height_cm, device_id)
    VALUES (p_dustbin_code, COALESCE(NULLIF(p_location_name, ''), 'ESP32 Smart Bin'), 23.2599, 77.4126, 'Dry', 0, 'Online', 20, COALESCE(p_device_id, ''))
    RETURNING * INTO v_bin;
  END IF;
  IF p_fill_percentage IS NOT NULL THEN v_fill := GREATEST(0, LEAST(100, p_fill_percentage));
  ELSIF p_distance_cm IS NOT NULL AND v_bin.bin_height_cm > 0 THEN v_fill := GREATEST(0, LEAST(100, ROUND(((v_bin.bin_height_cm - p_distance_cm) / v_bin.bin_height_cm) * 100)::integer));
  ELSE RAISE EXCEPTION 'Provide either p_fill_percentage or p_distance_cm'; END IF;
  v_weight_kg := CASE WHEN p_weight_grams IS NOT NULL THEN ROUND((GREATEST(0, p_weight_grams) / 1000.0)::numeric, 3) ELSE v_bin.weight_kg END;
  UPDATE public.smart_dustbins SET fill_percentage = v_fill, sensor_distance_cm = COALESCE(p_distance_cm, sensor_distance_cm), weight_kg = v_weight_kg, device_id = COALESCE(NULLIF(p_device_id, ''), device_id), location_name = COALESCE(NULLIF(p_location_name, ''), location_name), connection_status = 'Online', last_updated = now() WHERE id = v_bin.id;
  INSERT INTO public.dustbin_readings (dustbin_id, fill_percentage, distance_cm, weight_kg, connection_status) VALUES (p_dustbin_code, v_fill, p_distance_cm, v_weight_kg, 'Online');
  RETURN jsonb_build_object('ok', true, 'dustbin_code', p_dustbin_code, 'fill_percentage', v_fill, 'weight_kg', v_weight_kg, 'recorded_at', now());
END; $$;
GRANT EXECUTE ON FUNCTION public.ingest_dustbin_reading(text, double precision, integer, text, double precision, text) TO anon, authenticated;`;

function getFillSeverity(fill: number): {
  label: 'Normal' | 'Almost Full' | 'Full';
  badgeClass: string;
  barClass: string;
} {
  if (fill >= 85) {
    return {
      label: 'Full',
      badgeClass: 'bg-red-100 text-red-800 border-red-300',
      barClass: 'bg-red-600',
    };
  }
  if (fill >= 70) {
    return {
      label: 'Almost Full',
      badgeClass: 'bg-orange-100 text-orange-800 border-orange-300',
      barClass: 'bg-orange-500',
    };
  }
  return {
    label: 'Normal',
    badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-300',
    barClass: 'bg-emerald-600',
  };
}

export function SmartDustbinMonitor({
  adminId,
  drivers = [],
}: {
  adminId: string;
  drivers?: Profile[];
}) {
  const [dustbins, setDustbins] = useState<SmartDustbin[]>([]);
  const [alerts, setAlerts] = useState<DustbinAlert[]>([]);
  const [latestReadings, setLatestReadings] = useState<Record<string, { weight?: number | null; distance_cm?: number | null }>>({});
  const [dispatchedBinDrivers, setDispatchedBinDrivers] = useState<Record<string, string>>({});
  const [lastSyncedAt, setLastSyncedAt] = useState<Date>(new Date());
  const [loading, setLoading] = useState(true);
  const [schemaMissing, setSchemaMissing] = useState(false);
  const [dbErrorMessage, setDbErrorMessage] = useState<string | null>(null);
  const [alertFilter, setAlertFilter] = useState<'All' | 'New' | 'Acknowledged' | 'Resolved'>('All');
  const [wasteFilter, setWasteFilter] = useState<'All' | SmartDustbin['waste_type']>('All');

  // Modals
  const [showAddModal, setShowAddModal] = useState(false);
  const [showEspModal, setShowEspModal] = useState(false);
  const [assignBin, setAssignBin] = useState<{
    dustbin_code: string;
    location_name: string;
    fill_percentage: number;
    waste_type: string;
    latitude: number;
    longitude: number;
    alertId?: string;
  } | null>(null);
  const [selectedDriverId, setSelectedDriverId] = useState('');
  const [assigningDriver, setAssigningDriver] = useState(false);
  const [assignSuccessMsg, setAssignSuccessMsg] = useState<string | null>(null);
  const [copiedEsp, setCopiedEsp] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);

  // Add Dustbin form
  const [dustbinCode, setDustbinCode] = useState('');
  const [locationName, setLocationName] = useState('');
  const [latitude, setLatitude] = useState('28.6139');
  const [longitude, setLongitude] = useState('77.2090');
  const [wasteType, setWasteType] = useState<SmartDustbin['waste_type']>('Dry');
  const [binHeightCm, setBinHeightCm] = useState('100');
  const [deviceId, setDeviceId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const loadDustbinData = useCallback(async () => {
    if (adminId) {
      await autoDispatchOverflowingDustbins(adminId);
    }

    const [binsRes, alertsRes, readingsRes, openTasksRes] = await Promise.all([
      dustbinSupabase.from('smart_dustbins').select('*'),
      dustbinSupabase.from('dustbin_alerts').select('*'),
      dustbinSupabase.from('dustbin_readings').select('*').limit(200),
      supabase
        .from('waste_reports')
        .select('description, driver:profiles!waste_reports_assigned_to_fkey(full_name)')
        .neq('status', 'resolved')
        .ilike('description', '%[SMART_BIN:%'),
    ]);

    const binsMissing =
      !!binsRes.error &&
      (binsRes.error.code === '42P01' || binsRes.error.code === 'PGRST205');
    const readingsMissing =
      !!readingsRes.error &&
      (readingsRes.error.code === '42P01' || readingsRes.error.code === 'PGRST205');

    if (binsMissing && readingsMissing) {
      setDbErrorMessage(binsRes.error?.message || readingsRes.error?.message || 'Tables not found');
      setSchemaMissing(true);
      setLoading(false);
      return;
    }

    setSchemaMissing(false);
    setDbErrorMessage(null);

    const dispatchMap: Record<string, string> = {};
    for (const row of (openTasksRes.data as Array<{ description: string; driver?: { full_name?: string } | null }> | null) ?? []) {
      const m = row.description.match(/\[SMART_BIN:\s*([^\]]+)\]/i);
      if (m?.[1]) {
        const aiInfo = extractAiDispatchInfo(row.description);
        dispatchMap[m[1].trim().toUpperCase()] = aiInfo || row.driver?.full_name || 'Driver Assigned';
      }
    }
    setDispatchedBinDrivers(dispatchMap);

    type AnyRow = Record<string, unknown>;
    const rawBins = (binsRes.data as AnyRow[]) ?? [];
    const rawReadings = (readingsRes.data as AnyRow[]) ?? [];
    const rawAlerts = (alertsRes.data as AnyRow[]) ?? [];

    const readingMap: Record<string, { weight?: number | null; distance_cm?: number | null }> = {};
    // Sort readings newest-first by recorded_at / created_at
    const sortedReadings = [...rawReadings].sort((a, b) => {
      const ta = new Date(String(a.recorded_at ?? a.created_at ?? 0)).getTime();
      const tb = new Date(String(b.recorded_at ?? b.created_at ?? 0)).getTime();
      return tb - ta;
    });

    for (const r of sortedReadings) {
      const key = String(r.dustbin_id ?? r.dustbin_code ?? r.bin_id ?? '');
      if (key && !readingMap[key]) {
        const w = r.weight_kg ?? r.weight;
        const d = r.distance_cm ?? r.distance ?? r.sensor_distance_cm;
        readingMap[key] = {
          weight: w !== undefined && w !== null ? Number(w) : null,
          distance_cm: d !== undefined && d !== null ? Number(d) : null,
        };
      }
    }
    setLatestReadings(readingMap);

    let normalizedBins: SmartDustbin[] = rawBins.map((b) => {
      const code = String(b.dustbin_code ?? b.dustbin_id ?? b.bin_id ?? b.id ?? 'BIN');
      const id = String(b.id ?? code);
      const fill = Math.round(Number(b.fill_percentage ?? b.fill_level ?? b.fill ?? 0));
      const distRaw = b.sensor_distance_cm ?? b.distance_cm ?? b.distance ?? readingMap[id]?.distance_cm ?? readingMap[code]?.distance_cm ?? null;
      const wRaw = b.weight_kg ?? b.weight ?? readingMap[id]?.weight ?? readingMap[code]?.weight ?? null;
      const wasteRaw = String(b.waste_type ?? 'Dry');
      const wasteTypeNorm: SmartDustbin['waste_type'] =
        wasteRaw === 'Wet' || wasteRaw === 'E-Waste' || wasteRaw === 'Sanitary' ? wasteRaw : 'Dry';

      const binObj: SmartDustbin & { weight_kg?: number | null } = {
        id,
        dustbin_code: code,
        location_name: String(b.location_name ?? b.location ?? b.address ?? 'Smart Bin Location'),
        latitude: Number(b.latitude ?? 28.6139),
        longitude: Number(b.longitude ?? 77.209),
        waste_type: wasteTypeNorm,
        fill_percentage: Math.max(0, Math.min(100, fill)),
        connection_status: String(b.connection_status ?? 'Online') === 'Offline' ? 'Offline' : 'Online',
        sensor_distance_cm: distRaw !== null && distRaw !== undefined ? Number(distRaw) : null,
        bin_height_cm: Number(b.bin_height_cm ?? 100),
        device_id: String(b.device_id ?? ''),
        last_updated: String(b.last_updated ?? b.updated_at ?? b.recorded_at ?? b.created_at ?? new Date().toISOString()),
        created_at: String(b.created_at ?? new Date().toISOString()),
        weight_kg: wRaw !== null && wRaw !== undefined ? Number(wRaw) : null,
      };
      return binObj;
    });

    // Fallback: if smart_dustbins is empty/missing but dustbin_readings has rows (e.g. WB001)
    if (normalizedBins.length === 0 && sortedReadings.length > 0) {
      const seenCodes = new Set<string>();
      normalizedBins = sortedReadings
        .filter((r) => {
          const code = String(r.dustbin_code ?? r.dustbin_id ?? r.bin_id ?? '');
          if (!code || seenCodes.has(code)) return false;
          seenCodes.add(code);
          return true;
        })
        .map((r) => {
          const code = String(r.dustbin_code ?? r.dustbin_id ?? r.bin_id ?? 'BIN');
          const fill = Math.round(Number(r.fill_percentage ?? r.fill_level ?? r.fill ?? 0));
          const distRaw = r.distance_cm ?? r.distance ?? r.sensor_distance_cm ?? null;
          const wRaw = r.weight_kg ?? r.weight ?? null;
          const binObj: SmartDustbin & { weight_kg?: number | null } = {
            id: String(r.id ?? code),
            dustbin_code: code,
            location_name: String(r.location_name ?? r.location ?? 'ESP32 Connected Bin'),
            latitude: Number(r.latitude ?? 28.6139),
            longitude: Number(r.longitude ?? 77.209),
            waste_type: 'Dry',
            fill_percentage: Math.max(0, Math.min(100, fill)),
            connection_status: String(r.connection_status ?? 'Online') === 'Offline' ? 'Offline' : 'Online',
            sensor_distance_cm: distRaw !== null && distRaw !== undefined ? Number(distRaw) : null,
            bin_height_cm: 100,
            device_id: String(r.device_id ?? ''),
            last_updated: String(r.recorded_at ?? r.updated_at ?? r.created_at ?? new Date().toISOString()),
            created_at: String(r.created_at ?? new Date().toISOString()),
            weight_kg: wRaw !== null && wRaw !== undefined ? Number(wRaw) : null,
          };
          return binObj;
        });
    }

    normalizedBins.sort((a, b) => b.fill_percentage - a.fill_percentage);
    setDustbins(normalizedBins);

    const normalizedAlerts: DustbinAlert[] = rawAlerts.map((a) => ({
      id: String(a.id),
      dustbin_id: String(a.dustbin_id ?? ''),
      dustbin_code: String(a.dustbin_code ?? a.dustbin_id ?? 'BIN'),
      location_name: String(a.location_name ?? a.location ?? 'Smart Bin'),
      fill_percentage: Math.round(Number(a.fill_percentage ?? a.fill_level ?? 0)),
      alert_type: String(a.alert_type) === 'Warning' ? 'Warning' : 'Critical',
      status:
        String(a.status) === 'Resolved'
          ? 'Resolved'
          : String(a.status) === 'Acknowledged'
          ? 'Acknowledged'
          : 'New',
      acknowledged_by: a.acknowledged_by ? String(a.acknowledged_by) : null,
      resolved_by: a.resolved_by ? String(a.resolved_by) : null,
      created_at: String(a.created_at ?? new Date().toISOString()),
      updated_at: String(a.updated_at ?? a.created_at ?? new Date().toISOString()),
    }));
    normalizedAlerts.sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
    setAlerts(normalizedAlerts);

    setLastSyncedAt(new Date());
    setLoading(false);
  }, []);

  useEffect(() => {
    loadDustbinData();

    const channel = dustbinSupabase
      .channel('smart-dustbins-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'smart_dustbins' },
        () => {
          loadDustbinData();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'dustbin_alerts' },
        () => {
          loadDustbinData();
        }
      )
      .subscribe();

    // Auto-refresh every 30 seconds + Supabase Realtime
    const pollInterval = window.setInterval(() => {
      loadDustbinData();
    }, 30000);

    return () => {
      window.clearInterval(pollInterval);
      dustbinSupabase.removeChannel(channel);
    };
  }, [loadDustbinData]);

  async function handleAcknowledgeAlert(alertId: string) {
    await dustbinSupabase
      .from('dustbin_alerts')
      .update({
        status: 'Acknowledged',
        acknowledged_by: adminId,
        updated_at: new Date().toISOString(),
      })
      .eq('id', alertId);
    loadDustbinData();
  }

  async function handleResolveAlert(alertId: string) {
    await dustbinSupabase
      .from('dustbin_alerts')
      .update({
        status: 'Resolved',
        resolved_by: adminId,
        updated_at: new Date().toISOString(),
      })
      .eq('id', alertId);
    loadDustbinData();
  }

  async function handleAssignDriverSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!assignBin || !selectedDriverId) return;
    setAssigningDriver(true);

    const driverObj = drivers.find((d) => d.id === selectedDriverId);
    const desc = `[SMART_BIN: ${assignBin.dustbin_code}] [Fill: ${assignBin.fill_percentage}%] [WasteType: ${assignBin.waste_type}] Smart Dustbin ${assignBin.dustbin_code} is ${assignBin.fill_percentage}% full. Collect waste from ${assignBin.location_name}.`;

    const { error } = await supabase.from('waste_reports').insert({
      reporter_id: adminId,
      type: 'overflowing_bin',
      description: desc,
      address: assignBin.location_name,
      latitude: assignBin.latitude,
      longitude: assignBin.longitude,
      assigned_to: selectedDriverId,
      status: 'in_progress',
    });

    if (!error && assignBin.alertId) {
      await dustbinSupabase
        .from('dustbin_alerts')
        .update({
          status: 'Acknowledged',
          acknowledged_by: adminId,
          updated_at: new Date().toISOString(),
        })
        .eq('id', assignBin.alertId);
    }

    setAssigningDriver(false);
    if (error) {
      alert('Failed to assign driver: ' + error.message);
      return;
    }

    setAssignSuccessMsg(
      `Driver ${driverObj?.full_name || 'Driver'} notified with location for ${assignBin.dustbin_code}!`
    );
    setAssignBin(null);
    setSelectedDriverId('');
    loadDustbinData();
    setTimeout(() => setAssignSuccessMsg(null), 5000);
  }

  async function handleAddDustbin(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const latNum = parseFloat(latitude);
    const lngNum = parseFloat(longitude);
    const heightNum = parseFloat(binHeightCm) || 100;

    if (!dustbinCode.trim() || !locationName.trim()) {
      setFormError('Dustbin ID and Location are required.');
      return;
    }
    if (Number.isNaN(latNum) || Number.isNaN(lngNum)) {
      setFormError('Please enter valid Latitude and Longitude coordinates.');
      return;
    }

    setSubmitting(true);
    const { error } = await dustbinSupabase.from('smart_dustbins').insert({
      dustbin_code: dustbinCode.trim().toUpperCase(),
      location_name: locationName.trim(),
      latitude: latNum,
      longitude: lngNum,
      waste_type: wasteType,
      bin_height_cm: heightNum,
      device_id: deviceId.trim(),
      fill_percentage: 0,
      connection_status: 'Offline',
    });
    setSubmitting(false);

    if (error) {
      setFormError(error.message);
      return;
    }

    setDustbinCode('');
    setLocationName('');
    setDeviceId('');
    setShowAddModal(false);
    loadDustbinData();
  }

  const totalDustbins = dustbins.length;
  const onlineDustbins = dustbins.filter((d) => d.connection_status === 'Online').length;
  const offlineDustbins = dustbins.filter((d) => d.connection_status === 'Offline').length;
  const criticalAlertsCount = alerts.filter(
    (a) => a.alert_type === 'Critical' && a.status !== 'Resolved'
  ).length;
  const warningAlertsCount = alerts.filter(
    (a) => a.alert_type === 'Warning' && a.status !== 'Resolved'
  ).length;

  const criticalBins = dustbins.filter((d) => d.fill_percentage >= 85);

  const filteredDustbins =
    wasteFilter === 'All' ? dustbins : dustbins.filter((d) => d.waste_type === wasteFilter);

  const filteredAlerts =
    alertFilter === 'All' ? alerts : alerts.filter((a) => a.status === alertFilter);

  const dustbinDbUrl =
    import.meta.env.VITE_DUSTBIN_SUPABASE_URL || 'https://diahbgpdrtibolfvxygy.supabase.co';
  const espEndpoint = `${dustbinDbUrl}/rest/v1/rpc/ingest_dustbin_reading`;

  if (loading) return <Spinner label="Loading Smart Dustbin Monitoring..." />;

  if (schemaMissing) {
    return (
      <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-6 space-y-3">
        <div className="flex items-start gap-3">
          <AlertTriangle className="h-6 w-6 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <h3 className="text-base font-bold text-amber-950">
              Smart Dustbin Database Tables Not Yet Created
            </h3>
            <p className="text-xs text-amber-900 mt-1 leading-relaxed">
              Click <strong>Copy Full SQL</strong> below, paste it into your Supabase Dashboard (<code>diahbgpdrtibolfvxygy</code>) → <strong>SQL Editor → New Query → Run</strong>, then click <strong>Retry Connection</strong>.
            </p>
            {dbErrorMessage && (
              <p className="text-[11px] font-mono text-red-700 mt-1">Error: {dbErrorMessage}</p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              navigator.clipboard.writeText(SETUP_SQL_SNIPPET);
              setCopiedSql(true);
              setTimeout(() => setCopiedSql(false), 2500);
            }}
            className="btn-secondary text-xs inline-flex items-center gap-1.5 cursor-pointer"
          >
            {copiedSql ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copiedSql ? 'SQL Copied! Paste in Supabase' : 'Copy Full SQL'}</span>
          </button>
          <button
            type="button"
            onClick={loadDustbinData}
            className="btn-primary text-xs inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Retry Connection</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-gradient-to-r from-emerald-50 via-teal-50/70 to-white p-4">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
            <Trash2 className="h-5 w-5 text-emerald-600" />
            <span>Smart Dustbin Monitoring & Alert Management</span>
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Real-time IoT fill-level monitoring via Supabase Realtime & ESP32 (Auto-refreshes every 30s • Synced {lastSyncedAt.toLocaleTimeString()}).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => loadDustbinData()}
            className="btn-secondary text-xs flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5 text-emerald-600" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => setShowEspModal(true)}
            className="btn-secondary text-xs flex items-center gap-1.5 cursor-pointer"
          >
            <Cpu className="h-4 w-4 text-indigo-600" />
            <span>ESP32 Setup</span>
          </button>
          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="btn-primary text-xs flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>Register Dustbin</span>
          </button>
        </div>
      </div>

      {/* Immediate Critical Alert Banner (85%+) */}
      {assignSuccessMsg && (
        <div className="rounded-2xl border border-emerald-300 bg-emerald-50 p-3.5 text-xs font-bold text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
          <span>{assignSuccessMsg}</span>
        </div>
      )}

      {criticalBins.length > 0 && (
        <div className="rounded-2xl border-2 border-red-400 bg-red-50 p-4 shadow-sm">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-600 text-white animate-pulse">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div className="flex-1">
              <h4 className="text-sm font-extrabold text-red-950">
                🚨 CRITICAL ALERT: {criticalBins.length} Smart Dustbin{criticalBins.length > 1 ? 's' : ''} at 85%+ Capacity!
              </h4>
              <p className="text-xs text-red-800 mt-1">
                {criticalBins
                  .map((b) => `${b.dustbin_code} (${b.location_name}: ${b.fill_percentage}%)`)
                  .join(' • ')}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* 5 Dashboard Statistics Cards */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        <StatCard icon={Trash2} label="Total Smart Dustbins" value={totalDustbins} color="teal" />
        <StatCard icon={Wifi} label="Online Dustbins" value={onlineDustbins} color="green" />
        <StatCard icon={WifiOff} label="Offline Dustbins" value={offlineDustbins} color="slate" />
        <StatCard icon={AlertTriangle} label="Critical Alerts" value={criticalAlertsCount} color="red" />
        <StatCard icon={AlertCircle} label="Warning Alerts" value={warningAlertsCount} color="amber" />
      </div>

      {/* Map Integration (Leaflet + OpenStreetMap) */}
      <Section
        title="Smart Dustbin Live Map"
        action={
          <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold">
            <span className="flex items-center gap-1 text-emerald-700">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-600 inline-block" /> Normal (0–69%)
            </span>
            <span className="flex items-center gap-1 text-orange-700">
              <span className="h-2.5 w-2.5 rounded-full bg-orange-500 inline-block" /> Almost Full (70–84%)
            </span>
            <span className="flex items-center gap-1 text-red-700">
              <span className="h-2.5 w-2.5 rounded-full bg-red-600 inline-block" /> Full (85–100%)
            </span>
          </div>
        }
      >
        {dustbins.length === 0 ? (
          <EmptyState
            icon={<MapPin className="h-10 w-10" />}
            title="No Smart Dustbins Registered"
            message="Register your first ESP32-connected smart dustbin to view live locations on the map."
          />
        ) : (
          <DustbinMap dustbins={dustbins} height="360px" />
        )}
      </Section>

      {/* Alert Management Notification Panel */}
      <Section
        title={`Alert Management Notification Panel (${alerts.filter((a) => a.status !== 'Resolved').length} Open)`}
        action={
          <div className="flex flex-wrap gap-1.5">
            {(['All', 'New', 'Acknowledged', 'Resolved'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setAlertFilter(st)}
                className={`rounded-lg px-2.5 py-1 text-xs font-bold transition-colors cursor-pointer ${
                  alertFilter === st
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        }
      >
        {filteredAlerts.length === 0 ? (
          <EmptyState
            icon={<Bell className="h-10 w-10" />}
            title="No alerts in this view"
            message="Automatic alerts are generated when sensor fill readings reach 70% (Warning) or 85% (Critical)."
          />
        ) : (
          <div className="space-y-2.5">
            {filteredAlerts.map((alert) => {
              const isCritical = alert.alert_type === 'Critical';
              return (
                <div
                  key={alert.id}
                  className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white shadow-xs ${
                    isCritical && alert.status !== 'Resolved'
                      ? 'border-red-300 bg-red-50/30'
                      : 'border-slate-200'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`badge text-[11px] font-extrabold ${
                          isCritical
                            ? 'bg-red-100 text-red-800 border-red-300'
                            : 'bg-orange-100 text-orange-800 border-orange-300'
                        }`}
                      >
                        {isCritical ? '🚨 Critical Alert' : '⚠️ Warning Alert'}
                      </span>
                      <span className="font-mono text-xs font-extrabold text-slate-900">
                        {alert.dustbin_code}
                      </span>
                      <span className="badge bg-slate-100 text-slate-800 font-bold text-[11px]">
                        Fill: {alert.fill_percentage}%
                      </span>
                      <span
                        className={`badge text-[10px] font-bold ${
                          alert.status === 'New'
                            ? 'bg-red-50 text-red-700 border-red-200'
                            : alert.status === 'Acknowledged'
                            ? 'bg-blue-50 text-blue-700 border-blue-200'
                            : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        }`}
                      >
                        {alert.status}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 flex flex-wrap items-center gap-3">
                      <span className="flex items-center gap-1">
                        <MapPin className="h-3.5 w-3.5 text-slate-400" />
                        {alert.location_name}
                      </span>
                      <span className="flex items-center gap-1 text-slate-400">
                        <Clock className="h-3.5 w-3.5" />
                        {new Date(alert.created_at).toLocaleString()} ({formatTimeAgo(alert.created_at)})
                      </span>
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    {alert.status !== 'Resolved' && (
                      <button
                        type="button"
                        onClick={() => {
                          const matchingBin = dustbins.find((b) => b.dustbin_code === alert.dustbin_code);
                          setSelectedDriverId(drivers[0]?.id || '');
                          setAssignBin({
                            dustbin_code: alert.dustbin_code,
                            location_name: alert.location_name,
                            fill_percentage: alert.fill_percentage,
                            waste_type: matchingBin?.waste_type || 'Dry',
                            latitude: matchingBin?.latitude ?? 23.2599,
                            longitude: matchingBin?.longitude ?? 77.4126,
                            alertId: alert.id,
                          });
                        }}
                        className="rounded-xl bg-amber-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-700 transition-colors flex items-center gap-1 cursor-pointer"
                      >
                        <Truck className="h-3.5 w-3.5" />
                        <span>Assign Driver</span>
                      </button>
                    )}
                    {alert.status === 'New' && (
                      <button
                        type="button"
                        onClick={() => handleAcknowledgeAlert(alert.id)}
                        className="rounded-xl border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-bold text-blue-800 hover:bg-blue-100 transition-colors cursor-pointer"
                      >
                        Acknowledge
                      </button>
                    )}
                    {alert.status !== 'Resolved' && (
                      <button
                        type="button"
                        onClick={() => handleResolveAlert(alert.id)}
                        className="rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 transition-colors flex items-center gap-1 cursor-pointer"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Resolve</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Section>

      {/* Connected Smart Dustbins List */}
      <Section
        title={`Connected Smart Dustbins (${filteredDustbins.length})`}
        action={
          <div className="flex flex-wrap gap-1.5">
            {(['All', 'Dry', 'Wet', 'E-Waste', 'Sanitary'] as const).map((wt) => (
              <button
                key={wt}
                type="button"
                onClick={() => setWasteFilter(wt)}
                className={`rounded-lg px-2.5 py-1 text-xs font-bold transition-colors cursor-pointer ${
                  wasteFilter === wt
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {wt}
              </button>
            ))}
          </div>
        }
      >
        {filteredDustbins.length === 0 ? (
          <EmptyState
            icon={<Trash2 className="h-10 w-10" />}
            title="No Smart Dustbins Found"
            message="Click 'Register Dustbin' to add an ESP32 smart dustbin."
          />
        ) : (
          <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
            {filteredDustbins.map((bin) => {
              const sev = getFillSeverity(bin.fill_percentage);
              const isOnline = bin.connection_status === 'Online';
              const binAny = bin as SmartDustbin & { weight_kg?: number | null; weight?: number | null };
              const weightVal = binAny.weight_kg ?? binAny.weight ?? latestReadings[bin.id]?.weight ?? null;
              const distVal = bin.sensor_distance_cm ?? latestReadings[bin.id]?.distance_cm ?? null;
              return (
                <div
                  key={bin.id}
                  className="card-hover rounded-2xl border border-slate-200 bg-white p-4 space-y-3 shadow-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-mono text-sm font-extrabold text-slate-900">
                        {bin.dustbin_code}
                      </p>
                      <p className="text-xs text-slate-500 flex items-center gap-1 mt-0.5">
                        <MapPin className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                        <span>{bin.location_name}</span>
                      </p>
                    </div>
                    <span
                      className={`badge text-[10px] font-bold flex items-center gap-1 ${
                        isOnline
                          ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                          : 'bg-slate-100 text-slate-600 border-slate-200'
                      }`}
                    >
                      {isOnline ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
                      {bin.connection_status}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-xs">
                    <span className="badge bg-indigo-50 text-indigo-800 border-indigo-200 font-bold">
                      {bin.waste_type}
                    </span>
                    <span className={`badge border font-bold ${sev.badgeClass}`}>
                      {sev.label} • {bin.fill_percentage}%
                    </span>
                  </div>

                  <div>
                    <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${sev.barClass}`}
                        style={{ width: `${bin.fill_percentage}%` }}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 px-2.5 py-2 text-[11px] text-slate-700">
                    <div>
                      <span className="text-slate-400">Weight:</span>{' '}
                      <strong className="font-mono">
                        {weightVal !== null && weightVal !== undefined ? `${weightVal} kg` : 'N/A'}
                      </strong>
                    </div>
                    <div className="text-right">
                      <span className="text-slate-400">Distance:</span>{' '}
                      <strong className="font-mono">
                        {distVal !== null && distVal !== undefined ? `${distVal} cm` : 'N/A'}
                      </strong>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1 border-t border-slate-100">
                    <span>Updated {formatTimeAgo(bin.last_updated)}</span>
                    <span>{new Date(bin.last_updated).toLocaleTimeString()}</span>
                  </div>

                  {bin.fill_percentage >= 70 && (
                    dispatchedBinDrivers[bin.dustbin_code.toUpperCase()] ? (
                      <div className="w-full rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-[11px] font-bold text-indigo-800 flex items-center justify-center gap-1.5">
                        <span>🤖 AI Auto-Dispatched: {dispatchedBinDrivers[bin.dustbin_code.toUpperCase()]}</span>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedDriverId(drivers[0]?.id || '');
                          setAssignBin({
                            dustbin_code: bin.dustbin_code,
                            location_name: bin.location_name,
                            fill_percentage: bin.fill_percentage,
                            waste_type: bin.waste_type,
                            latitude: bin.latitude,
                            longitude: bin.longitude,
                          });
                        }}
                        className="w-full rounded-xl bg-amber-600 px-3 py-2 text-xs font-bold text-white hover:bg-amber-700 transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Truck className="h-3.5 w-3.5" />
                        <span>Assign Driver to Collect</span>
                      </button>
                    )
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Section>

      {/* Register New Smart Dustbin Modal */}
      <Modal
        open={showAddModal}
        onClose={() => setShowAddModal(false)}
        title="Register Smart Dustbin (ESP32)"
      >
        <form onSubmit={handleAddDustbin} className="space-y-3.5">
          {formError && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-2.5 text-xs text-red-700">
              {formError}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label">Dustbin ID *</label>
              <input
                type="text"
                required
                value={dustbinCode}
                onChange={(e) => setDustbinCode(e.target.value)}
                className="input font-mono"
                placeholder="e.g. BIN-101"
              />
            </div>
            <div>
              <label className="label">Waste Type *</label>
              <select
                value={wasteType}
                onChange={(e) => setWasteType(e.target.value as SmartDustbin['waste_type'])}
                className="input"
              >
                <option value="Dry">Dry</option>
                <option value="Wet">Wet</option>
                <option value="E-Waste">E-Waste</option>
                <option value="Sanitary">Sanitary</option>
              </select>
            </div>
          </div>

          <div>
            <label className="label">Location Name *</label>
            <input
              type="text"
              required
              value={locationName}
              onChange={(e) => setLocationName(e.target.value)}
              className="input"
              placeholder="e.g. Sector 14 Main Chowk"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Latitude *</label>
              <input
                type="number"
                step="any"
                required
                value={latitude}
                onChange={(e) => setLatitude(e.target.value)}
                className="input font-mono"
              />
            </div>
            <div>
              <label className="label">Longitude *</label>
              <input
                type="number"
                step="any"
                required
                value={longitude}
                onChange={(e) => setLongitude(e.target.value)}
                className="input font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Bin Height (cm)</label>
              <input
                type="number"
                min="10"
                value={binHeightCm}
                onChange={(e) => setBinHeightCm(e.target.value)}
                className="input"
              />
            </div>
            <div>
              <label className="label">ESP32 Device ID (Optional)</label>
              <input
                type="text"
                value={deviceId}
                onChange={(e) => setDeviceId(e.target.value)}
                className="input font-mono"
                placeholder="ESP32-MAC-01"
              />
            </div>
          </div>

          <button type="submit" disabled={submitting} className="btn-primary w-full">
            {submitting ? 'Registering...' : 'Register Smart Dustbin'}
          </button>
        </form>
      </Modal>

      {/* Assign Driver for Smart Dustbin Pickup Modal */}
      <Modal
        open={Boolean(assignBin)}
        onClose={() => setAssignBin(null)}
        title={`Assign Driver — ${assignBin?.dustbin_code || 'Smart Bin'}`}
      >
        {assignBin && (
          <form onSubmit={handleAssignDriverSubmit} className="space-y-4">
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950 space-y-1">
              <p>
                <strong>Dustbin:</strong> {assignBin.dustbin_code} ({assignBin.waste_type}) •{' '}
                <strong>Fill:</strong> {assignBin.fill_percentage}%
              </p>
              <p>
                <strong>Location:</strong> {assignBin.location_name}
              </p>
              <p className="font-mono text-[11px] text-amber-800">
                GPS: {assignBin.latitude.toFixed(5)}, {assignBin.longitude.toFixed(5)}
              </p>
            </div>

            <div>
              <label className="label">Select Driver to Notify & Dispatch *</label>
              {drivers.length === 0 ? (
                <p className="text-xs text-red-600">
                  No registered drivers found. Ask a driver to sign up first.
                </p>
              ) : (
                <select
                  required
                  value={selectedDriverId}
                  onChange={(e) => setSelectedDriverId(e.target.value)}
                  className="input"
                >
                  <option value="">-- Select Driver --</option>
                  {drivers.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.full_name || 'Driver'} {d.phone ? `(${d.phone})` : ''}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <button
              type="submit"
              disabled={assigningDriver || !selectedDriverId}
              className="btn-primary w-full flex items-center justify-center gap-1.5"
            >
              <Truck className="h-4 w-4" />
              <span>{assigningDriver ? 'Assigning...' : 'Assign & Notify Driver'}</span>
            </button>
          </form>
        )}
      </Modal>

      {/* ESP32 + Ultrasonic Sensor Integration Modal */}
      <Modal
        open={showEspModal}
        onClose={() => setShowEspModal(false)}
        title="ESP32 + Ultrasonic Sensor (HC-SR04) Integration"
      >
        <div className="space-y-3 text-xs text-slate-700">
          <p>
            Configure your <strong>ESP32</strong> to send Ultrasonic distance readings via HTTP{' '}
            <code className="rounded bg-slate-100 px-1 py-0.5 font-mono">POST</code> to Supabase RPC:
          </p>
          <div className="rounded-xl bg-slate-900 text-emerald-300 p-3 font-mono text-[11px] break-all">
            POST {espEndpoint}
          </div>
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 font-mono text-[11px] space-y-1">
            <p className="font-bold text-slate-900">Headers:</p>
            <p>apikey: YOUR_SUPABASE_ANON_KEY</p>
            <p>Content-Type: application/json</p>
            <p className="font-bold text-slate-900 pt-2">JSON Payload:</p>
            <pre className="whitespace-pre-wrap text-slate-800">{`{
  "p_dustbin_code": "BIN-101",
  "p_distance_cm": 12.5,
  "p_device_id": "ESP32-01"
}`}</pre>
          </div>
          <p className="text-[11px] text-slate-500">
            Supabase automatically calculates fill percentage from bin height, saves the reading in{' '}
            <code>dustbin_readings</code>, updates <code>smart_dustbins</code> to Online, generates{' '}
            <strong>Warning (70–84%)</strong> or <strong>Critical (85–100%)</strong> alerts without duplicates, and pushes live updates to this dashboard via Supabase Realtime.
          </p>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard.writeText(espEndpoint);
              setCopiedEsp(true);
              setTimeout(() => setCopiedEsp(false), 2000);
            }}
            className="btn-secondary w-full flex items-center justify-center gap-1.5"
          >
            {copiedEsp ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
            <span>{copiedEsp ? 'Endpoint Copied!' : 'Copy RPC Endpoint URL'}</span>
          </button>
        </div>
      </Modal>
    </div>
  );
}

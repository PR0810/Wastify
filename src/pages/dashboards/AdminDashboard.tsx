import { useState, useEffect, useCallback } from 'react';
import { Shield, MapPin, Trash2, Truck, Trophy, AlertCircle, CheckCircle2, Clock, Navigation, Award, Plus, Utensils, Bell, Camera, Eye, X, HeartHandshake, KeyRound, Users, Search } from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { Modal } from '@/components/ui/Modal';
import { StatCard, PageHeader, Section } from '@/components/ui/StatCard';
import { Spinner, EmptyState } from '@/components/ui/Spinner';
import { useAuth } from '@/context/AuthContext';
import { supabase, dustbinSupabase, type WasteReport, type Profile, type Area, type DriverAssignment, type VehicleLocation, type Reward, type SurplusFood } from '@/lib/supabase';
import { REPORT_TYPES, STATUS_COLORS, formatTimeAgo } from '@/lib/constants';
import { VehicleMap, type VehiclePos, MapPlaceholder } from '@/components/VehicleMap';
import { SmartDustbinMonitor } from '@/components/SmartDustbinMonitor';
import { cleanFoodDescription, extractNgoPhoto, extractNgoPickupLocation } from '@/lib/foodOtp';
import { extractAiDispatchInfo, stripAiDispatchTag, autoDispatchOverflowingDustbins, findNearestDriverForReport } from '@/lib/autoDispatchAgent';
import {
  isScrapShop,
  extractShopName,
  extractShopRates,
  extractShopLocation,
  extractNgoCategories,
  cleanNgoAddress,
  NGO_CATEGORIES,
  SCRAP_SHOP_AREA_CITY,
} from '@/lib/ngoCategories';

// ========= Admin Delete Helpers (localStorage backed) =========
const DELETED_REPORTS_KEY = 'wastify_admin_deleted_reports';
const DELETED_FOOD_KEY = 'wastify_admin_deleted_food';
const DELETED_USERS_KEY = 'wastify_admin_deleted_users';
const DELETED_USER_AREA_CITY = '__DELETED_USER__';
const ACTIVE_DRIVERS_AREA_CITY = '__ACTIVE_DRIVERS__';

function getDeletedIds(key: string): string[] {
  try { return JSON.parse(localStorage.getItem(key) || '[]'); } catch { return []; }
}

function addDeletedId(key: string, id: string) {
  const ids = getDeletedIds(key);
  if (!ids.includes(id)) { ids.push(id); localStorage.setItem(key, JSON.stringify(ids)); }
}

function extractProfileEmail(p?: Profile | null): string {
  if (p?.avatar_url && p.avatar_url.startsWith('email:')) {
    return p.avatar_url.slice('email:'.length);
  }
  return '';
}

export function AdminDashboard() {
  const { profile } = useAuth();
  const [activeTab, setActiveTab] = useState<'overview' | 'reports' | 'food' | 'drivers' | 'scrap_shops' | 'users' | 'smart_dustbins' | 'vehicles' | 'rewards' | 'learning'>('overview');
  const [userRoleFilter, setUserRoleFilter] = useState<'all' | 'citizen' | 'driver' | 'ngo' | 'scrap_shop' | 'admin'>('all');
  const [userSearch, setUserSearch] = useState('');
  const [reports, setReports] = useState<(WasteReport & { driver?: Profile; reporter?: Profile })[]>([]);
  const [foodListings, setFoodListings] = useState<(SurplusFood & { citizen?: Profile; ngo?: Profile })[]>([]);
  const [drivers, setDrivers] = useState<Profile[]>([]);
  const [allProfiles, setAllProfiles] = useState<Profile[]>([]);
  const [userEmailsMap, setUserEmailsMap] = useState<Record<string, string>>({});
  const [areas, setAreas] = useState<Area[]>([]);
  const [scrapShopAreas, setScrapShopAreas] = useState<Area[]>([]);
  const [deletedUserAreas, setDeletedUserAreas] = useState<Area[]>([]);
  const [assignments, setAssignments] = useState<(DriverAssignment & { driver: Profile; area: Area })[]>([]);
  const [vehicles, setVehicles] = useState<(VehicleLocation & { driver: Profile })[]>([]);
  const [rewards, setRewards] = useState<(Reward & { user: Profile })[]>([]);
  const [criticalDustbinAlerts, setCriticalDustbinAlerts] = useState<{ dustbin_code: string; location_name: string; fill_percentage: number }[]>([]);
  const [loading, setLoading] = useState(true);

  // Modals
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [showAreaModal, setShowAreaModal] = useState(false);
  const [showRewardModal, setShowRewardModal] = useState(false);
  const [showAssignFoodModal, setShowAssignFoodModal] = useState(false);
  const [assignReport, setAssignReport] = useState<WasteReport | null>(null);
  const [assignFood, setAssignFood] = useState<(SurplusFood & { citizen?: Profile; ngo?: Profile }) | null>(null);

  const loadData = useCallback(async () => {
    const [reportsRes, foodRes, profilesRes, areasRes, assignRes, vehiclesRes, rewardsRes] = await Promise.all([
      supabase.from('waste_reports').select('*, driver:profiles!waste_reports_assigned_to_fkey(*), reporter:profiles!waste_reports_reporter_id_fkey(*)').order('created_at', { ascending: false }),
      supabase.from('surplus_food').select('*, citizen:profiles!surplus_food_citizen_id_fkey(*), ngo:profiles!surplus_food_accepted_by_fkey(*)').order('created_at', { ascending: false }),
      supabase.from('profiles').select('*'),
      supabase.from('areas').select('*'),
      supabase.from('driver_assignments').select('*, driver:profiles!driver_assignments_driver_id_fkey(*), area:areas(*)').order('created_at', { ascending: false }),
      supabase.from('vehicle_locations').select('*, driver:profiles!vehicle_locations_driver_id_fkey(*)').order('updated_at', { ascending: false }),
      supabase.from('rewards').select('*, user:profiles!rewards_user_id_fkey(*)').order('created_at', { ascending: false }),
    ]);
    const deletedReportIds = getDeletedIds(DELETED_REPORTS_KEY);
    const deletedFoodIds = getDeletedIds(DELETED_FOOD_KEY);
    const loadedReports = ((reportsRes.data as (WasteReport & { driver?: Profile; reporter?: Profile })[]) ?? []).filter(r => r.description !== '[ADMIN_DELETED]' && !deletedReportIds.includes(r.id));
    setReports(loadedReports);
    setFoodListings(((foodRes.data as (SurplusFood & { citizen?: Profile; ngo?: Profile })[]) ?? []).filter(f => f.description !== '[ADMIN_DELETED]' && !deletedFoodIds.includes(f.id)));
    const allAreas = (areasRes.data as Area[]) ?? [];
    const dbDeletedUserIds = new Set(
      allAreas.filter(a => a.city === DELETED_USER_AREA_CITY).map(a => a.name)
    );
    const deletedUserIds = getDeletedIds(DELETED_USERS_KEY);
    const allDeletedSet = new Set<string>([...deletedUserIds, ...dbDeletedUserIds]);

    // Sync any previously local-deleted users into Supabase __DELETED_USER__ so AI Dispatch & login block apply everywhere
    for (const localId of deletedUserIds) {
      if (!dbDeletedUserIds.has(localId)) {
        void supabase.from('areas').insert({
          name: localId,
          city: DELETED_USER_AREA_CITY,
          boundary_geojson: { deleted: true, syncedAt: new Date().toISOString() },
        });
      }
    }

    const rawProfiles = (profilesRes.data as Profile[]) ?? [];
    const profiles = rawProfiles.filter(p => !allDeletedSet.has(p.id));
    const activeDriversList = profiles.filter(p => p.role === 'driver');
    setAllProfiles(profiles);
    setDrivers(activeDriversList);

    const emailLookup: Record<string, string> = {};
    for (const p of rawProfiles) {
      const em = extractProfileEmail(p);
      if (em) emailLookup[p.id] = em;
    }
    try {
      const { data: rpcEmails } = await supabase.rpc('admin_get_user_emails');
      if (Array.isArray(rpcEmails)) {
        for (const row of rpcEmails as { id: string; email: string }[]) {
          if (row?.id && row?.email) {
            emailLookup[row.id] = row.email;
          }
        }
      }
    } catch {
      // RPC optional if migration not yet run
    }
    setUserEmailsMap(emailLookup);
    setAreas(
      allAreas.filter(
        a =>
          a.city !== SCRAP_SHOP_AREA_CITY &&
          a.city !== DELETED_USER_AREA_CITY &&
          a.city !== ACTIVE_DRIVERS_AREA_CITY
      )
    );
    setDeletedUserAreas(allAreas.filter(a => a.city === DELETED_USER_AREA_CITY));

    // Sync active driver roster to areas so Citizens' AI Auto-Dispatch can always find a valid driver
    const rosterRow = allAreas.find(a => a.city === ACTIVE_DRIVERS_AREA_CITY && a.name === 'roster');
    const rosterPayload = {
      drivers: activeDriversList.map(d => ({ id: d.id, full_name: d.full_name || 'Driver' })),
      updatedAt: new Date().toISOString(),
    };
    if (rosterRow) {
      void supabase.from('areas').update({ boundary_geojson: rosterPayload }).eq('id', rosterRow.id);
    } else if (activeDriversList.length > 0) {
      void supabase.from('areas').insert({
        name: 'roster',
        city: ACTIVE_DRIVERS_AREA_CITY,
        boundary_geojson: rosterPayload,
      });
    }

    // Auto-dispatch any pending unassigned citizen reports
    const pendingUnassigned = loadedReports.filter(r => r.status === 'pending' && !r.assigned_to);
    if (pendingUnassigned.length > 0 && activeDriversList.length > 0) {
      void (async () => {
        for (const r of pendingUnassigned) {
          const nearest = await findNearestDriverForReport(r.latitude, r.longitude);
          if (nearest) {
            const distTag = nearest.distanceKm !== null ? ` • ${nearest.distanceKm.toFixed(2)} km` : '';
            const nextDesc = r.description.includes('[AI_DISPATCH:')
              ? r.description
              : `[AI_DISPATCH: ${nearest.driverName}${distTag}] ${r.description}`;
            await supabase
              .from('waste_reports')
              .update({
                assigned_to: nearest.driverId,
                status: 'in_progress',
                description: nextDesc,
              })
              .eq('id', r.id);
          }
        }
      })();
    }
    setScrapShopAreas(allAreas.filter(a => a.city === SCRAP_SHOP_AREA_CITY));
    setAssignments(
      ((assignRes.data as (DriverAssignment & { driver: Profile; area: Area })[]) ?? []).filter(
        a => !allDeletedSet.has(a.driver_id)
      )
    );
    setVehicles(
      ((vehiclesRes.data as (VehicleLocation & { driver: Profile })[]) ?? []).filter(
        v => !allDeletedSet.has(v.driver_id)
      )
    );
    setRewards((rewardsRes.data as (Reward & { user: Profile })[]) ?? []);
    setLoading(false);
  }, []);

  useEffect(() => { loadData(); }, [loadData]);

  // Realtime polling for live vehicle locations every 5 seconds
  useEffect(() => {
    const pollVehicles = async () => {
      const { data } = await supabase
        .from('vehicle_locations')
        .select('*, driver:profiles!vehicle_locations_driver_id_fkey(*)')
        .order('updated_at', { ascending: false });
      if (data) {
        setVehicles(data as (VehicleLocation & { driver: Profile })[]);
      }
    };
    const interval = setInterval(pollVehicles, 5000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const loadCriticalBins = async () => {
      if (profile?.id) {
        await autoDispatchOverflowingDustbins(profile.id);
      }
      const { data, error } = await dustbinSupabase
        .from('smart_dustbins')
        .select('dustbin_code, location_name, fill_percentage')
        .gte('fill_percentage', 85);
      if (!error && data) {
        setCriticalDustbinAlerts(data as { dustbin_code: string; location_name: string; fill_percentage: number }[]);
      }
    };
    loadCriticalBins();

    const binChannel = dustbinSupabase
      .channel('admin-critical-bins-banner')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'smart_dustbins' }, () => {
        loadCriticalBins();
      })
      .subscribe();

    const binInterval = window.setInterval(loadCriticalBins, 30000);

    return () => {
      window.clearInterval(binInterval);
      dustbinSupabase.removeChannel(binChannel);
    };
  }, []);

  useEffect(() => {
    function handleSwitchTab(e: Event) {
      const customEvent = e as CustomEvent<{ tab: string }>;
      if (customEvent.detail?.tab) {
        setActiveTab(customEvent.detail.tab as typeof activeTab);
      }
    }
    window.addEventListener('admin-switch-tab', handleSwitchTab);
    return () => window.removeEventListener('admin-switch-tab', handleSwitchTab);
  }, []);

  async function assignReportToDriver(reportId: string, driverId: string) {
    await supabase.from('waste_reports').update({ assigned_to: driverId, status: 'in_progress' }).eq('id', reportId);
    setShowAssignModal(false);
    setAssignReport(null);
    loadData();
  }

  async function updateReportStatus(reportId: string, status: WasteReport['status']) {
    await supabase.from('waste_reports').update({ status }).eq('id', reportId);
    loadData();
  }

  async function deleteReport(reportId: string) {
    if (!window.confirm('Are you sure you want to permanently delete this resolved waste report? This action cannot be undone.')) return;
    // Try DB soft-delete first, fallback to localStorage
    await supabase.from('waste_reports').update({ description: '[ADMIN_DELETED]' }).eq('id', reportId);
    addDeletedId(DELETED_REPORTS_KEY, reportId);
    loadData();
  }

  async function deleteFood(foodId: string) {
    if (!window.confirm('Are you sure you want to permanently delete this completed food donation record? This action cannot be undone.')) return;
    // Try DB soft-delete first, fallback to localStorage
    await supabase.from('surplus_food').update({ description: '[ADMIN_DELETED]' }).eq('id', foodId);
    addDeletedId(DELETED_FOOD_KEY, foodId);
    loadData();
  }

  async function deleteUserAccount(targetUser: Profile) {
    if (!profile || targetUser.id === profile.id) return;
    const roleLabel = isScrapShop(targetUser.address)
      ? 'Scrap Shop'
      : targetUser.role.toUpperCase();
    if (
      !window.confirm(
        `Are you sure you want to permanently delete ${roleLabel} account "${targetUser.full_name || 'User'}"?`
      )
    ) {
      return;
    }

    // 1. Try secure backend RPC (deletes from profiles + auth.users)
    const { error: rpcErr } = await supabase.rpc('admin_delete_user_account', {
      target_user_id: targetUser.id,
    });

    // 2. Fallback direct profile delete if RPC not yet deployed
    if (rpcErr) {
      await supabase.from('profiles').delete().eq('id', targetUser.id);
    }

    // 3. Record global account deletion block in Supabase so user cannot log in from any device
    const { data: existingDel } = await supabase
      .from('areas')
      .select('id')
      .eq('city', DELETED_USER_AREA_CITY)
      .eq('name', targetUser.id)
      .maybeSingle();

    if (!existingDel) {
      const targetEmail = userEmailsMap[targetUser.id] || extractProfileEmail(targetUser) || '';
      await supabase.from('areas').insert({
        name: targetUser.id,
        city: DELETED_USER_AREA_CITY,
        boundary_geojson: {
          deleted: true,
          fullName: targetUser.full_name || 'User',
          email: targetEmail,
          role: targetUser.role,
          deletedBy: profile.id,
          deletedAt: new Date().toISOString(),
        },
      });
    }

    // 4. Clean up any driver assignments or Scrap Shop registry rows
    if (targetUser.role === 'driver') {
      await supabase.from('driver_assignments').delete().eq('driver_id', targetUser.id);
    }
    if (isScrapShop(targetUser.address)) {
      await supabase
        .from('areas')
        .delete()
        .eq('city', SCRAP_SHOP_AREA_CITY)
        .eq('name', targetUser.id);
    }

    addDeletedId(DELETED_USERS_KEY, targetUser.id);
    loadData();
  }

  async function restoreUserAccount(areaRow: Area) {
    await supabase.from('areas').delete().eq('id', areaRow.id);
    try {
      const ids = getDeletedIds(DELETED_USERS_KEY).filter((id) => id !== areaRow.name);
      localStorage.setItem(DELETED_USERS_KEY, JSON.stringify(ids));
    } catch {
      // ignore
    }
    loadData();
  }

  if (!profile) return <Spinner label="Loading..." />;

  const pendingReports = reports.filter(r => r.status === 'pending').length;
  const inProgressReports = reports.filter(r => r.status === 'in_progress').length;
  const resolvedReports = reports.filter(r => r.status === 'resolved').length;
  const activeDrivers = assignments.filter(a => a.status === 'active').length;
  const availableFood = foodListings.filter(f => f.status === 'available').length;

  const vehiclePositions: VehiclePos[] = vehicles.map((v) => ({
    driver_id: v.driver_id,
    driver_name: v.driver?.full_name ?? 'Driver',
    latitude: v.latitude,
    longitude: v.longitude,
    speed: v.speed,
    heading: v.heading,
    updated_at: v.updated_at,
  }));

  const ngos = allProfiles.filter(p => p.role === 'ngo');
  const scrapShops = ngos.filter(p => isScrapShop(p.address));
  const approvedShopIds = new Set(
    scrapShopAreas
      .filter((a) => (a.boundary_geojson as { approved?: boolean } | null)?.approved)
      .map((a) => a.name)
  );
  const pendingScrapShopsCount = scrapShops.filter((s) => !approvedShopIds.has(s.id)).length;

  async function toggleScrapShopApproval(shop: Profile, approve: boolean) {
    const existing = scrapShopAreas.find((a) => a.name === shop.id);
    const payload = {
      shopName: extractShopName(shop.address) || shop.full_name || 'Scrap Shop',
      ownerName: shop.full_name || '',
      phone: shop.phone || '',
      address: cleanNgoAddress(shop.address),
      location: extractShopLocation(shop.address),
      categories: extractNgoCategories(shop.address),
      rates: extractShopRates(shop.address),
      approved: approve,
      updatedAt: new Date().toISOString(),
    };

    if (existing) {
      await supabase.from('areas').update({ boundary_geojson: payload }).eq('id', existing.id);
    } else {
      await supabase.from('areas').insert({
        name: shop.id,
        city: SCRAP_SHOP_AREA_CITY,
        boundary_geojson: payload,
      });
    }
    loadData();
  }

  async function assignFoodToNgo(foodId: string, ngoId: string) {
    const { error } = await supabase
      .from('surplus_food')
      .update({ accepted_by: ngoId, status: 'accepted' })
      .eq('id', foodId);
    if (error) {
      alert('Error assigning food to NGO: ' + error.message);
      return;
    }
    setShowAssignFoodModal(false);
    setAssignFood(null);
    loadData();
  }

  async function updateFoodStatus(id: string, status: SurplusFood['status']) {
    await supabase.from('surplus_food').update({ status }).eq('id', id);
    loadData();
  }

  return (
    <DashboardLayout>
      <PageHeader
        title="City Operations & Oversight"
        subtitle="Manage fleet telemetry, assign drivers to complaints, review food donations, and oversee municipal waste zones."
        action={
          <button onClick={() => setShowAreaModal(true)} className="btn-secondary">
            <Plus className="h-4 w-4" /> Add Area
          </button>
        }
      />

      {/* Immediate Critical Smart Dustbin Alert (85%+) */}
      {criticalDustbinAlerts.length > 0 && activeTab !== 'smart_dustbins' && (
        <div className="mb-4 rounded-2xl border-2 border-red-400 bg-red-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-600 text-white animate-pulse">
              <AlertCircle className="h-5 w-5" />
            </div>
            <div>
              <h4 className="text-sm font-extrabold text-red-950">
                🚨 Critical Smart Dustbin Alert ({criticalDustbinAlerts.length})
              </h4>
              <p className="text-xs text-red-800">
                {criticalDustbinAlerts.map((b) => `${b.dustbin_code} (${b.location_name}: ${b.fill_percentage}%)`).join(' • ')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('smart_dustbins')}
            className="rounded-xl bg-red-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-red-700 shrink-0 cursor-pointer"
          >
            Open Smart Dustbin Monitoring
          </button>
        </div>
      )}

      {/* Admin Notification Alert Banner */}
      {(pendingReports > 0 || availableFood > 0) && (
        <div className="mb-6 rounded-2xl border-2 border-emerald-500 bg-gradient-to-r from-emerald-50 via-teal-50 to-white p-4 text-emerald-950 shadow-sm animate-slide-up flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="rounded-xl bg-emerald-600 p-2.5 text-white shadow-xs">
              <Bell className="h-5 w-5 animate-bounce" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-slate-900">🔔 Admin Operations Center (New Operations Alerts)</h4>
              <p className="text-xs text-slate-600">
                You have received <strong>{pendingReports} new Waste Reports</strong> and <strong>{availableFood} Food Donations</strong> from citizens with live GPS coordinates.
              </p>
            </div>
          </div>
          <div className="flex gap-2">
            {pendingReports > 0 && (
              <button onClick={() => setActiveTab('reports')} className="rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 shadow-xs cursor-pointer">
                View Reports ({pendingReports})
              </button>
            )}
            {availableFood > 0 && (
              <button onClick={() => setActiveTab('food')} className="rounded-xl bg-amber-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-amber-700 shadow-xs cursor-pointer">
                View Food ({availableFood})
              </button>
            )}
          </div>
        </div>
      )}

      {/* Stats */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <StatCard icon={AlertCircle} label="Pending Reports" value={pendingReports} color="amber" />
        <StatCard icon={Clock} label="In Progress" value={inProgressReports} color="blue" />
        <StatCard icon={CheckCircle2} label="Resolved Reports" value={resolvedReports} color="green" />
        <StatCard icon={Utensils} label="Food Donations" value={availableFood} color="amber" />
        <StatCard icon={Truck} label="Active Drivers" value={activeDrivers} color="teal" />
      </div>

      {/* Tabs */}
      <div className="mt-8 flex gap-1 overflow-x-auto border-b border-slate-200">
        {[
          { id: 'overview', label: 'Overview' },
          { id: 'reports', label: `Waste Reports (${pendingReports})` },
          { id: 'food', label: `Food Donations (${availableFood})` },
          { id: 'drivers', label: 'Drivers & Areas' },
          { id: 'scrap_shops', label: `🏪 Scrap Shops (${scrapShops.length}${pendingScrapShopsCount > 0 ? ` • ${pendingScrapShopsCount} Pending` : ''})` },
          { id: 'users', label: `👥 Users (${allProfiles.filter((p) => p.id !== profile.id).length})` },
          { id: 'smart_dustbins', label: '🗑️ Smart Dustbin Monitoring' },
          { id: 'vehicles', label: 'Vehicle Tracking' },
          { id: 'rewards', label: 'Rewards' },
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id as typeof activeTab)}
            className={`whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-medium transition-colors ${
              activeTab === tab.id ? 'border-emerald-600 text-emerald-700' : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {loading ? (
        <Spinner label="Loading data..." />
      ) : (
        <div className="mt-6">
          {activeTab === 'overview' && (
            <div className="space-y-6">
              <Section title="Recent Reports">
                {reports.length === 0 ? (
                  <EmptyState icon={<Trash2 className="h-10 w-10" />} title="No reports" />
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {reports.slice(0, 6).map((report) => <AdminReportCard key={report.id} report={report} onAssign={(r) => { setAssignReport(r); setShowAssignModal(true); }} onUpdate={updateReportStatus} onDelete={deleteReport} />)}
                  </div>
                )}
              </Section>

              <Section title="Live Vehicle Locations">
                {vehicles.length === 0 ? (
                  <MapPlaceholder icon={<Navigation className="h-6 w-6" />} message="No vehicles tracking. Drivers need to start GPS tracking." />
                ) : (
                  <VehicleMap vehicles={vehiclePositions} height="350px" />
                )}
              </Section>
            </div>
          )}

          {activeTab === 'reports' && (
            <div>
              {reports.length === 0 ? (
                <EmptyState icon={<Trash2 className="h-10 w-10" />} title="No waste reports" />
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {reports.map((report) => <AdminReportCard key={report.id} report={report} onAssign={(r) => { setAssignReport(r); setShowAssignModal(true); }} onUpdate={updateReportStatus} onDelete={deleteReport} />)}
                </div>
              )}
            </div>
          )}

          {activeTab === 'food' && (
            <div>
              {foodListings.length === 0 ? (
                <EmptyState icon={<Utensils className="h-10 w-10" />} title="No food donations" message="No citizen has donated food yet." />
              ) : (
                <div className="grid gap-4 sm:grid-cols-2">
                  {foodListings.map((food) => {
                    const cleanDesc = cleanFoodDescription(food.description);
                    let badgeLabel = food.status;
                    let badgeStyle = 'bg-slate-100 text-slate-700 border-slate-200';
                    if (food.status === 'available') {
                      badgeLabel = 'Pending NGO Assignment';
                      badgeStyle = 'bg-amber-100 text-amber-800 border-amber-300';
                    } else if (food.status === 'accepted') {
                      badgeLabel = food.ngo ? `Assigned to ${food.ngo.full_name}` : 'Assigned to NGO (Pending Pickup)';
                      badgeStyle = 'bg-blue-100 text-blue-800 border-blue-300';
                    } else if (food.status === 'collected') {
                      badgeLabel = 'Collected / Done';
                      badgeStyle = 'bg-emerald-100 text-emerald-800 border-emerald-300';
                    } else if (food.status === 'rejected') {
                      badgeLabel = 'Rejected';
                      badgeStyle = 'bg-red-100 text-red-800 border-red-300';
                    }

                    return (
                      <div key={food.id} className="card-hover rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-3">
                            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-50 text-amber-600 text-xl font-bold">
                              🍱
                            </div>
                            <div>
                              <h4 className="font-bold text-slate-900 text-base">{food.food_type}</h4>
                              <p className="text-xs text-slate-500 font-medium">Quantity: {food.quantity || 'N/A'}</p>
                            </div>
                          </div>
                          <span className={`badge border font-semibold ${badgeStyle}`}>
                            {badgeLabel}
                          </span>
                        </div>

                        <div className="mt-4 space-y-2 text-xs text-slate-600">
                          {cleanDesc && <p className="italic bg-slate-50 p-2.5 rounded-lg text-slate-700">"{cleanDesc}"</p>}
                          <div className="flex items-center gap-2 text-emerald-800 font-medium">
                            <MapPin className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                            <span className="truncate">{food.address}</span>
                          </div>
                          {food.latitude && food.longitude && (
                            <p className="text-[11px] text-slate-400 pl-5">GPS: {food.latitude.toFixed(5)}, {food.longitude.toFixed(5)}</p>
                          )}
                          <p className="text-slate-500 pt-1 border-t border-slate-100">
                            Donor: <strong className="text-slate-800">{food.citizen?.full_name || 'Citizen'}</strong> • {formatTimeAgo(food.created_at)}
                          </p>

                          {/* Assigned NGO / OTP Info */}
                          {food.status === 'accepted' && (
                            <div className="space-y-2">
                              <div className="rounded-xl border border-blue-200 bg-blue-50/80 p-2.5 text-xs text-blue-900 font-medium flex items-center justify-between">
                                <span>🏢 Assigned NGO: <strong className="text-blue-950">{food.ngo?.full_name || 'Partner NGO'}</strong></span>
                              </div>
                              {extractNgoPhoto(food.description) ? (
                                <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-2.5 space-y-2">
                                  <p className="text-xs font-bold text-emerald-900 flex items-center gap-1.5">
                                    📸 NGO Pickup Photo Proof Uploaded
                                  </p>
                                  <img
                                    src={extractNgoPhoto(food.description)!}
                                    alt="NGO pickup proof"
                                    className="rounded-lg w-full max-h-32 object-cover border border-emerald-200"
                                  />
                                  {extractNgoPickupLocation(food.description) && (
                                    <p className="text-[11px] text-emerald-800 font-mono">
                                      📍 NGO GPS: {extractNgoPickupLocation(food.description)!.lat.toFixed(5)}, {extractNgoPickupLocation(food.description)!.lng.toFixed(5)}
                                    </p>
                                  )}
                                  <p className="text-[11px] text-emerald-800 font-medium">⏳ Awaiting Citizen OTP Verification</p>
                                </div>
                              ) : (
                                <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-2.5 text-xs text-amber-900 font-medium flex items-center gap-2">
                                  <span>⏳ Assigned to NGO — Awaiting NGO Pickup Photo Proof</span>
                                </div>
                              )}
                            </div>
                          )}

                          {food.status === 'collected' && (
                            <div className="space-y-2">
                              {extractNgoPhoto(food.description) && (
                                <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-2.5 space-y-2">
                                  <p className="text-xs font-bold text-emerald-900 flex items-center gap-1.5">
                                    📸 NGO Pickup Photo Proof
                                  </p>
                                  <img
                                    src={extractNgoPhoto(food.description)!}
                                    alt="NGO pickup proof"
                                    className="rounded-lg w-full max-h-28 object-cover border border-emerald-200"
                                  />
                                </div>
                              )}
                              <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-2.5 text-xs text-emerald-900 font-medium flex items-center gap-2">
                                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                                <span>Pickup verified with Citizen OTP & collected by <strong>{food.ngo?.full_name || 'NGO Partner'}</strong></span>
                              </div>
                            </div>
                          )}
                        </div>

                        <div className="mt-4 flex flex-wrap gap-2 pt-3 border-t border-slate-100">
                          {food.status === 'available' && (
                            <>
                              <button
                                onClick={() => { setAssignFood(food); setShowAssignFoodModal(true); }}
                                className="btn-primary text-xs py-2 px-3 flex-1 justify-center flex items-center gap-1.5"
                              >
                                <HeartHandshake className="h-4 w-4" />
                                <span>Assign to NGO</span>
                              </button>
                              <button
                                onClick={() => updateFoodStatus(food.id, 'rejected')}
                                className="btn-secondary text-xs py-2 px-3 text-red-600 hover:bg-red-50 justify-center"
                              >
                                Reject
                              </button>
                            </>
                          )}
                          {food.status === 'accepted' && (
                            <>
                              <button
                                onClick={() => { setAssignFood(food); setShowAssignFoodModal(true); }}
                                className="btn-secondary text-xs py-1.5 px-3 flex items-center gap-1.5 justify-center"
                              >
                                <HeartHandshake className="h-3.5 w-3.5 text-blue-600" />
                                <span>Reassign NGO</span>
                              </button>
                              <button
                                onClick={() => updateFoodStatus(food.id, 'collected')}
                                className="btn-secondary text-xs py-1.5 px-3 text-emerald-700 hover:bg-emerald-50 justify-center ml-auto"
                              >
                                Mark Collected (Admin Override)
                              </button>
                            </>
                          )}
                          {food.status === 'collected' && (
                            <div className="flex items-center justify-between w-full">
                              <span className="text-xs text-emerald-700 font-bold flex items-center gap-1.5 py-1">
                                <CheckCircle2 className="h-4 w-4 text-emerald-600" /> Done — Food Handed Over to NGO with Citizen OTP Verification
                              </span>
                              <button
                                onClick={() => deleteFood(food.id)}
                                className="rounded-xl bg-red-50 border border-red-200 px-3 py-1.5 text-xs font-bold text-red-600 hover:bg-red-100 hover:border-red-300 transition-colors flex items-center gap-1.5 cursor-pointer shrink-0"
                                title="Delete this completed food donation record"
                              >
                                <Trash2 className="h-3.5 w-3.5" /> Delete
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === 'drivers' && (
            <div className="space-y-6">
              <Section title="Driver Assignments" action={
                <button onClick={() => setShowAssignModal(true)} className="btn-secondary text-sm">
                  <Plus className="h-4 w-4" /> Assign Driver
                </button>
              }>
                {assignments.length === 0 ? (
                  <EmptyState icon={<Truck className="h-10 w-10" />} title="No driver assignments" message="Assign drivers to areas to get started." />
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {assignments.map((a) => (
                      <div key={a.id} className="card-hover p-4">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
                              <Truck className="h-4.5 w-4.5" />
                            </div>
                            <div>
                              <p className="text-sm font-semibold text-slate-900">{a.driver?.full_name ?? 'Driver'}</p>
                              <p className="text-xs text-slate-500">{a.area?.name ?? 'No area'}</p>
                            </div>
                          </div>
                          <span className={`badge ${STATUS_COLORS[a.status]}`}>{a.status}</span>
                        </div>
                        {(a.house_no || a.full_address || a.city) && (
                          <div className="mt-3 space-y-1 text-xs text-slate-500">
                            {a.house_no && <p>House: {a.house_no}</p>}
                            {a.full_address && <p>Address: {a.full_address}</p>}
                            <p>City: {a.city || a.area?.city || 'N/A'}</p>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </Section>

              <Section title="Areas">
                {areas.length === 0 ? (
                  <EmptyState icon={<MapPin className="h-10 w-10" />} title="No areas defined" message="Add areas to assign drivers to." />
                ) : (
                  <div className="grid gap-3 sm:grid-cols-3">
                    {areas.map((area) => (
                      <div key={area.id} className="card-hover p-4">
                        <div className="flex items-center gap-2">
                          <MapPin className="h-4 w-4 text-blue-500" />
                          <div>
                            <p className="text-sm font-semibold text-slate-900">{area.name}</p>
                            <p className="text-xs text-slate-500">{area.city}</p>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Section>
            </div>
          )}

          {activeTab === 'scrap_shops' && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-amber-950">Registered Scrap Shops Approval</h3>
                  <p className="text-xs text-amber-800 mt-0.5">
                    Only Admin-approved Scrap Shops are visible to Citizens under "Sell to Scrap Shop".
                  </p>
                </div>
                <span className="badge bg-white border border-amber-300 text-amber-900 font-bold text-xs self-start sm:self-center">
                  Approved: {scrapShops.length - pendingScrapShopsCount} / {scrapShops.length}
                </span>
              </div>

              {scrapShops.length === 0 ? (
                <EmptyState
                  icon={<Shield className="h-10 w-10" />}
                  title="No Scrap Shops registered yet"
                  message="When scrap shops register on Sign Up, they will appear here for approval."
                />
              ) : (
                <div className="grid gap-3.5 sm:grid-cols-2">
                  {scrapShops.map((shop) => {
                    const isApproved = approvedShopIds.has(shop.id);
                    const sName = extractShopName(shop.address) || 'Scrap Shop';
                    const sAddr = cleanNgoAddress(shop.address);
                    const sLoc = extractShopLocation(shop.address);
                    const sCats = extractNgoCategories(shop.address);
                    const sRates = extractShopRates(shop.address);
                    return (
                      <div key={shop.id} className="card-hover rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <h4 className="text-sm font-bold text-slate-900">🏪 {sName}</h4>
                            <p className="text-xs text-slate-500">Owner: {shop.full_name || 'N/A'} • 📞 {shop.phone || 'N/A'}</p>
                          </div>
                          <span
                            className={`badge text-[10px] font-bold ${
                              isApproved
                                ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                : 'bg-amber-100 text-amber-800 border-amber-300'
                            }`}
                          >
                            {isApproved ? '✅ Admin Approved' : '⏳ Pending Approval'}
                          </span>
                        </div>

                        <div className="text-xs text-slate-600 space-y-1 bg-slate-50 rounded-xl p-2.5">
                          <p><strong>Address:</strong> {sAddr || 'N/A'}</p>
                          {sLoc && <p><strong>Location:</strong> {sLoc}</p>}
                        </div>

                        <div className="flex flex-wrap gap-1">
                          {sCats.map((catId) => {
                            const catObj = NGO_CATEGORIES.find((c) => c.id === catId);
                            const rate = sRates[catId];
                            return (
                              <span
                                key={catId}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-semibold text-emerald-900"
                              >
                                <span>{catObj?.icon || '♻️'}</span>
                                <span>{catObj?.label || catId}</span>
                                {rate !== undefined && <strong className="text-amber-800">₹{rate}/kg</strong>}
                              </span>
                            );
                          })}
                        </div>

                        <div className="flex gap-2 pt-1">
                          {isApproved ? (
                            <button
                              type="button"
                              onClick={() => toggleScrapShopApproval(shop, false)}
                              className="w-full rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700 hover:bg-red-100 transition-colors cursor-pointer"
                            >
                              Revoke Approval
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => toggleScrapShopApproval(shop, true)}
                              className="w-full rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700 transition-colors cursor-pointer shadow-xs"
                            >
                              Approve Scrap Shop
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === 'users' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { id: 'all', label: 'All Users' },
                    { id: 'citizen', label: 'Citizens' },
                    { id: 'driver', label: 'Drivers' },
                    { id: 'ngo', label: 'NGOs' },
                    { id: 'scrap_shop', label: 'Scrap Shops' },
                    { id: 'admin', label: 'Admins' },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setUserRoleFilter(f.id as typeof userRoleFilter)}
                      className={`rounded-xl px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer ${
                        userRoleFilter === f.id
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <div className="relative w-full sm:w-64">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder="Search name, ID, or phone..."
                    className="input pl-9 py-1.5 text-xs"
                  />
                </div>
              </div>

              {(() => {
                const filteredUsers = allProfiles.filter((u) => {
                  if (u.id === profile.id) return false;
                  const uIsScrap = u.role === 'ngo' && isScrapShop(u.address);
                  if (userRoleFilter === 'scrap_shop' && !uIsScrap) return false;
                  if (userRoleFilter === 'ngo' && (u.role !== 'ngo' || uIsScrap)) return false;
                  if (userRoleFilter === 'citizen' && u.role !== 'citizen') return false;
                  if (userRoleFilter === 'driver' && u.role !== 'driver') return false;
                  if (userRoleFilter === 'admin' && u.role !== 'admin') return false;

                  if (userSearch.trim()) {
                    const q = userSearch.toLowerCase();
                    const uEmail = (userEmailsMap[u.id] || extractProfileEmail(u) || '').toLowerCase();
                    return (
                      (u.full_name || '').toLowerCase().includes(q) ||
                      uEmail.includes(q) ||
                      (u.id || '').toLowerCase().includes(q) ||
                      (u.phone || '').toLowerCase().includes(q) ||
                      cleanNgoAddress(u.address).toLowerCase().includes(q)
                    );
                  }
                  return true;
                });

                if (filteredUsers.length === 0) {
                  return (
                    <EmptyState
                      icon={<Users className="h-10 w-10" />}
                      title="No matching users found"
                      message="Try switching the role filter or clearing the search box."
                    />
                  );
                }

                return (
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {filteredUsers.map((u) => {
                      const uIsScrap = u.role === 'ngo' && isScrapShop(u.address);
                      const roleBadge = uIsScrap
                        ? '🏪 Scrap Shop'
                        : u.role === 'ngo'
                        ? '🤝 NGO'
                        : u.role === 'driver'
                        ? '🚛 Driver'
                        : u.role === 'admin'
                        ? '🛡️ Admin'
                        : '👤 Citizen';
                      const displayAddress = cleanNgoAddress(u.address);
                      const userEmail = userEmailsMap[u.id] || extractProfileEmail(u);
                      return (
                        <div key={u.id} className="card-hover rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-sm font-bold text-slate-900 truncate">
                                {uIsScrap ? extractShopName(u.address) || u.full_name || 'Scrap Shop' : u.full_name || 'Unnamed User'}
                              </p>
                              {uIsScrap && (
                                <p className="text-xs text-slate-500">Owner: {u.full_name || 'N/A'}</p>
                              )}
                            </div>
                            <span className="badge bg-slate-100 text-slate-800 border-slate-200 text-[10px] font-bold shrink-0">
                              {roleBadge}
                            </span>
                          </div>

                          <div className="text-xs text-slate-600 space-y-1 bg-slate-50 rounded-xl p-2.5">
                            {userEmail && (
                              <p className="text-[11px] font-semibold text-slate-700 truncate" title={userEmail}>
                                ✉️ {userEmail}
                              </p>
                            )}
                            <p className="font-mono text-[10px] text-slate-500 truncate" title={u.id}>
                              🆔 ID: {u.id}
                            </p>
                            <p>📞 {u.phone || 'No phone'}</p>
                            {displayAddress && <p className="truncate">📍 {displayAddress}</p>}
                            <p className="text-[11px] text-slate-400">
                              Points: {u.points || 0} • Joined {new Date(u.created_at).toLocaleDateString()}
                            </p>
                          </div>

                          <button
                            type="button"
                            onClick={() => deleteUserAccount(u)}
                            className="w-full rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700 hover:bg-red-100 transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Delete Account</span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}

              {deletedUserAreas.length > 0 && (
                <div className="mt-6 rounded-2xl border border-amber-200 bg-amber-50/70 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-sm font-bold text-amber-950">
                        Blocked / Deleted Accounts ({deletedUserAreas.length})
                      </h4>
                      <p className="text-xs text-amber-800">
                        These accounts are blocked from logging in. Click Restore to allow them to log in again.
                      </p>
                    </div>
                  </div>
                  <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                    {deletedUserAreas.map((dRow) => {
                      const meta = dRow.boundary_geojson as { fullName?: string; email?: string; role?: string; deletedAt?: string } | null;
                      const deletedEmail = meta?.email || userEmailsMap[dRow.name] || '';
                      return (
                        <div key={dRow.id} className="rounded-xl border border-amber-200 bg-white p-3 flex items-center justify-between gap-2">
                          <div className="min-w-0 space-y-0.5">
                            <p className="text-xs font-bold text-slate-900 truncate">
                              {meta?.fullName || 'Deleted User'} ({meta?.role || 'user'})
                            </p>
                            <p className="text-[11px] font-medium text-slate-700 truncate" title={deletedEmail || 'Email not available'}>
                              ✉️ {deletedEmail || 'Email not recorded'}
                            </p>
                            <p className="font-mono text-[10px] text-slate-400 truncate">{dRow.name}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => restoreUserAccount(dRow)}
                            className="rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-700 shrink-0 cursor-pointer"
                          >
                            Restore
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === 'smart_dustbins' && (
            <SmartDustbinMonitor adminId={profile.id} drivers={drivers} />
          )}

          {activeTab === 'vehicles' && (
            <div className="space-y-4">
              {vehicles.length === 0 ? (
                <MapPlaceholder icon={<Navigation className="h-6 w-6" />} message="No vehicles tracking. Drivers need to start GPS tracking from their dashboard." />
              ) : (
                <>
                  <VehicleMap vehicles={vehiclePositions} height="400px" />
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {vehicles.map((v) => (
                      <div key={v.id} className="card-hover p-4">
                        <div className="flex items-center gap-2">
                          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
                            <Truck className="h-4.5 w-4.5" />
                          </div>
                          <div>
                            <p className="text-sm font-semibold text-slate-900">{v.driver?.full_name ?? 'Driver'}</p>
                            <p className="text-xs text-slate-400">Updated {formatTimeAgo(v.updated_at)}</p>
                          </div>
                        </div>
                        <div className="mt-3 space-y-1 text-xs text-slate-500">
                          <p>Lat: {v.latitude.toFixed(4)}, Lng: {v.longitude.toFixed(4)}</p>
                          {v.speed > 0 && <p>Speed: {v.speed.toFixed(1)} m/s</p>}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {activeTab === 'rewards' && (
            <div>
              <div className="mb-4 flex justify-end">
                <button onClick={() => setShowRewardModal(true)} className="btn-secondary">
                  <Award className="h-4 w-4" /> Award Points
                </button>
              </div>
              {rewards.length === 0 ? (
                <EmptyState icon={<Trophy className="h-10 w-10" />} title="No rewards given yet" message="Reward good-performing drivers and citizens." />
              ) : (
                <div className="space-y-3">
                  {rewards.map((r) => (
                    <div key={r.id} className="card-hover flex items-center gap-3 p-4">
                      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
                        <Trophy className="h-4.5 w-4.5" />
                      </div>
                      <div className="flex-1">
                        <p className="text-sm font-semibold text-slate-900">{r.user?.full_name ?? 'User'}</p>
                        <p className="text-xs text-slate-500">{r.reason}</p>
                      </div>
                      <div className="text-right">
                        <p className="text-sm font-bold text-amber-600">+{r.points} pts</p>
                        <p className="text-xs text-slate-400">{formatTimeAgo(r.created_at)}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

        </div>
      )}

      {/* Modals */}
      <AssignDriverModal
        open={showAssignModal && !assignReport}
        onClose={() => setShowAssignModal(false)}
        drivers={drivers}
        areas={areas}
        adminId={profile.id}
        onCreated={loadData}
      />
      <AssignReportModal
        open={showAssignModal && !!assignReport}
        onClose={() => { setShowAssignModal(false); setAssignReport(null); }}
        report={assignReport}
        drivers={drivers}
        onAssign={assignReportToDriver}
      />
      <AreaModal open={showAreaModal} onClose={() => setShowAreaModal(false)} onCreated={loadData} />
      <RewardModal open={showRewardModal} onClose={() => setShowRewardModal(false)} profiles={allProfiles} adminId={profile.id} onCreated={loadData} />
      <AssignFoodModal
        open={showAssignFoodModal}
        onClose={() => { setShowAssignFoodModal(false); setAssignFood(null); }}
        food={assignFood}
        ngos={ngos}
        onAssign={assignFoodToNgo}
      />
    </DashboardLayout>
  );
}

// ============ Admin Report Card ============
function AdminReportCard({ report, onAssign, onUpdate, onDelete }: { report: WasteReport & { driver?: Profile; reporter?: Profile }; onAssign: (r: WasteReport) => void; onUpdate: (id: string, status: WasteReport['status']) => void; onDelete: (id: string) => void }) {
  const reportType = REPORT_TYPES.find(t => t.id === report.type);
  const [showPhotoModal, setShowPhotoModal] = useState(false);
  const aiDispatchInfo = extractAiDispatchInfo(report.description);
  const cleanDesc = stripAiDispatchTag(cleanFoodDescription(report.description));

  let statusBadgeLabel = report.status.replace('_', ' ');
  let statusBadgeClass = STATUS_COLORS[report.status] || 'bg-slate-100 text-slate-700';
  if (report.status === 'pending') {
    statusBadgeLabel = 'Pending Driver Assignment';
    statusBadgeClass = 'bg-amber-100 text-amber-800 border border-amber-300';
  } else if (report.status === 'in_progress') {
    statusBadgeLabel = report.driver ? `Assigned to ${report.driver.full_name}` : 'Assigned to Driver (In Progress)';
    statusBadgeClass = 'bg-blue-100 text-blue-800 border border-blue-300';
  } else if (report.status === 'resolved') {
    statusBadgeLabel = 'Done / Resolved';
    statusBadgeClass = 'bg-emerald-100 text-emerald-800 border border-emerald-300';
  }

  return (
    <div className="card-hover rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
      <div className="flex items-start justify-between">
        <div className="flex items-center gap-2.5">
          <span className="text-2xl">{reportType?.icon}</span>
          <div>
            <p className="text-sm font-bold text-slate-900">{reportType?.label}</p>
            <p className="text-xs text-slate-400">{formatTimeAgo(report.created_at)}</p>
          </div>
        </div>
        <span className={`badge font-semibold ${statusBadgeClass}`}>{statusBadgeLabel}</span>
      </div>
      {cleanDesc && <p className="mt-2 text-xs text-slate-600 bg-slate-50 p-2 rounded-lg italic">"{cleanDesc}"</p>}
      <p className="mt-1 text-[11px] text-slate-500">
        Reporter: <strong className="text-slate-800">{report.reporter?.full_name || 'Citizen'}</strong>
      </p>

      {/* Driver assignment & OTP verification info */}
      {report.status === 'in_progress' && (
        <div className="mt-2.5 rounded-xl border border-blue-200 bg-blue-50/80 p-2.5 text-xs text-blue-900 flex items-center justify-between font-medium">
          <span>🚛 Driver: <strong className="text-blue-950">{report.driver?.full_name || 'Assigned Driver'}</strong></span>
          <span className="text-[11px] text-blue-700">⏳ Waiting for Waste Pickup & Citizen OTP</span>
        </div>
      )}

      {report.status === 'resolved' && (
        <div className="mt-2.5 rounded-xl border border-emerald-200 bg-emerald-50/80 p-2.5 text-xs text-emerald-900 flex items-center gap-2 font-medium">
          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
          <span>Waste collected & verified via Citizen OTP by <strong>{report.driver?.full_name || 'Assigned Driver'}</strong></span>
        </div>
      )}

      {/* Uploaded Citizen Photo Proof for Admin */}
      {report.photo_url ? (
        <div className="mt-3">
          <div
            onClick={() => setShowPhotoModal(true)}
            className="group relative h-44 w-full overflow-hidden rounded-xl border-2 border-slate-200 bg-slate-900 cursor-pointer shadow-xs"
          >
            <img
              src={report.photo_url}
              alt="Citizen uploaded proof"
              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent flex items-end justify-between p-3">
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-black/70 px-2.5 py-1 text-[11px] font-bold text-white backdrop-blur-xs">
                <Camera className="h-3.5 w-3.5 text-emerald-400" />
                Citizen Photo Attached
              </span>
              <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white shadow-xs group-hover:bg-emerald-500">
                <Eye className="h-3.5 w-3.5" />
                Click to Enlarge
              </span>
            </div>
          </div>
        </div>
      ) : (
        <div className="mt-2.5 flex items-center gap-2 rounded-xl bg-slate-50 border border-slate-200/60 p-2 text-xs text-slate-400">
          <Camera className="h-4 w-4 text-slate-300" />
          <span>No photo was attached by citizen</span>
        </div>
      )}

      {/* Enlarged Photo Modal for Admin */}
      {showPhotoModal && report.photo_url && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4 animate-fade-in"
          onClick={() => setShowPhotoModal(false)}
        >
          <div
            className="relative max-w-2xl w-full bg-white rounded-3xl p-4 shadow-2xl animate-scale-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Camera className="h-5 w-5 text-emerald-600" />
                <h3 className="font-bold text-slate-900 text-sm">Citizen Uploaded Photo Proof</h3>
              </div>
              <button
                onClick={() => setShowPhotoModal(false)}
                className="rounded-full p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-3 overflow-hidden rounded-2xl bg-black max-h-[70vh] flex items-center justify-center">
              <img
                src={report.photo_url}
                alt="Waste proof enlarged"
                className="max-h-[70vh] w-auto object-contain"
              />
            </div>
            <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
              <span>📍 {report.address}</span>
              <span className="font-semibold text-emerald-700">Report #{report.id.slice(0, 8)}</span>
            </div>
          </div>
        </div>
      )}

      {/* Live Geo-Tag Badge Card */}
      <div className="mt-3 rounded-xl bg-gradient-to-r from-emerald-50 to-teal-50 border border-emerald-200 p-2.5 text-xs">
        <div className="flex items-center justify-between text-emerald-900 font-bold mb-1">
          <span className="flex items-center gap-1.5 text-[11px] uppercase tracking-wide">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-600"></span>
            </span>
            📍 Live Geo-Tagged Location
          </span>
          {report.latitude && report.longitude && (
            <a
              href={`https://www.google.com/maps?q=${report.latitude},${report.longitude}`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[11px] text-blue-700 hover:text-blue-900 font-bold underline flex items-center gap-0.5"
            >
              🗺️ Open in Google Maps
            </a>
          )}
        </div>
        <p className="text-slate-700 font-medium leading-snug">{report.address}</p>
        {report.latitude && report.longitude && (
          <p className="text-[10px] text-emerald-800 font-mono mt-1 pt-1 border-t border-emerald-200/60">
            GPS: {report.latitude.toFixed(6)}°, {report.longitude.toFixed(6)}°
          </p>
        )}
      </div>

      <div className="mt-3 flex flex-wrap gap-2 pt-2 border-t border-slate-100">
        {report.status === 'pending' && (
          <button onClick={() => onAssign(report)} className="btn-primary text-xs py-1.5 px-3">
            Assign to Driver
          </button>
        )}
        {report.status === 'in_progress' && (
          <>
            <button onClick={() => onAssign(report)} className="btn-secondary text-xs py-1.5 px-3">
              Reassign Driver
            </button>
            <button
              onClick={() => onUpdate(report.id, 'resolved')}
              className="btn-secondary text-xs py-1.5 px-3 text-emerald-700 hover:bg-emerald-50 ml-auto"
            >
              Mark Resolved (Admin Override)
            </button>
          </>
        )}
        {report.status === 'resolved' && (
          <div className="flex items-center justify-between w-full">
            <span className="text-xs text-emerald-700 font-bold flex items-center gap-1.5 py-1">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" /> Done — Collection Verified via Citizen OTP
            </span>
            <button
              onClick={() => onDelete(report.id)}
              className="rounded-xl bg-red-50 border border-red-200 px-3 py-1.5 text-xs font-bold text-red-600 hover:bg-red-100 hover:border-red-300 transition-colors flex items-center gap-1.5 cursor-pointer"
              title="Delete this resolved report"
            >
              <Trash2 className="h-3.5 w-3.5" /> Delete
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ============ Assign Driver to Area Modal ============
function AssignDriverModal({ open, onClose, drivers, areas, adminId, onCreated }: {
  open: boolean; onClose: () => void; drivers: Profile[]; areas: Area[]; adminId: string; onCreated: () => void;
}) {
  const [driverId, setDriverId] = useState('');
  const [areaId, setAreaId] = useState('');
  const [houseNo, setHouseNo] = useState('');
  const [fullAddress, setFullAddress] = useState('');
  const [city, setCity] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true); setError(null);
    const { error } = await supabase.from('driver_assignments').insert({
      driver_id: driverId, area_id: areaId, assigned_by: adminId, status: 'active',
      house_no: houseNo, full_address: fullAddress, city,
    });
    setLoading(false);
    if (error) { setError(error.message); return; }
    setDriverId(''); setAreaId(''); setHouseNo(''); setFullAddress(''); setCity('');
    onCreated(); onClose();
  }

  return (
    <Modal open={open} onClose={onClose} title="Assign Driver to Area">
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"><AlertCircle className="h-4 w-4" />{error}</div>}
        {drivers.length === 0 ? (
          <p className="text-sm text-slate-500">No drivers registered yet. Ask drivers to sign up first.</p>
        ) : areas.length === 0 ? (
          <p className="text-sm text-slate-500">No areas defined. Add an area first.</p>
        ) : (
          <>
            <div>
              <label className="label">Driver</label>
              <select value={driverId} onChange={(e) => setDriverId(e.target.value)} required className="input">
                <option value="">Select driver...</option>
                {drivers.map(d => <option key={d.id} value={d.id}>{d.full_name}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Area</label>
              <select value={areaId} onChange={(e) => setAreaId(e.target.value)} required className="input">
                <option value="">Select area...</option>
                {areas.map(a => <option key={a.id} value={a.id}>{a.name}, {a.city}</option>)}
              </select>
            </div>
            <div>
              <label className="label">House No.</label>
              <input value={houseNo} onChange={(e) => setHouseNo(e.target.value)} className="input" placeholder="e.g., 42A" />
            </div>
            <div>
              <label className="label">Full Address</label>
              <input value={fullAddress} onChange={(e) => setFullAddress(e.target.value)} className="input" placeholder="e.g., MG Road, Near Park" />
            </div>
            <div>
              <label className="label">City</label>
              <input value={city} onChange={(e) => setCity(e.target.value)} className="input" placeholder="e.g., Mumbai" />
            </div>
            <button type="submit" disabled={loading} className="btn-primary w-full">{loading ? 'Assigning...' : 'Assign Driver'}</button>
          </>
        )}
      </form>
    </Modal>
  );
}

// ============ Assign Report to Driver Modal ============
function AssignReportModal({ open, onClose, report, drivers, onAssign }: {
  open: boolean; onClose: () => void; report: WasteReport | null; drivers: Profile[]; onAssign: (reportId: string, driverId: string) => void;
}) {
  const [driverId, setDriverId] = useState('');
  return (
    <Modal open={open} onClose={onClose} title="Assign Report to Driver">
      <div className="space-y-4">
        {report && (
          <div className="rounded-xl bg-slate-50 p-3 text-sm">
            <p className="font-semibold text-slate-900">{REPORT_TYPES.find(t => t.id === report.type)?.label}</p>
            {extractAiDispatchInfo(report.description) && (
              <p className="mt-1 text-[11px] font-bold text-indigo-700">
                🤖 AI Auto-Dispatched: {extractAiDispatchInfo(report.description)}
              </p>
            )}
            {report.description && <p className="mt-1 text-slate-600">{stripAiDispatchTag(cleanFoodDescription(report.description))}</p>}
            {report.address && <p className="mt-1 text-xs text-slate-400">{report.address}</p>}
          </div>
        )}
        {drivers.length === 0 ? (
          <p className="text-sm text-slate-500">No drivers registered yet.</p>
        ) : (
          <>
            <div>
              <label className="label">Select Driver</label>
              <select value={driverId} onChange={(e) => setDriverId(e.target.value)} className="input">
                <option value="">Select driver...</option>
                {drivers.map(d => <option key={d.id} value={d.id}>{d.full_name}</option>)}
              </select>
            </div>
            <button
              disabled={!driverId || !report}
              onClick={() => report && onAssign(report.id, driverId)}
              className="btn-primary w-full"
            >
              Assign & Start
            </button>
          </>
        )}
      </div>
    </Modal>
  );
}

// ============ Assign Food to NGO Modal ============
function AssignFoodModal({
  open,
  onClose,
  food,
  ngos,
  onAssign,
}: {
  open: boolean;
  onClose: () => void;
  food: (SurplusFood & { citizen?: Profile; ngo?: Profile }) | null;
  ngos: Profile[];
  onAssign: (foodId: string, ngoId: string) => Promise<void>;
}) {
  const [selectedNgo, setSelectedNgo] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (food?.accepted_by) {
      setSelectedNgo(food.accepted_by);
    } else if (ngos.length > 0) {
      setSelectedNgo(ngos[0].id);
    }
  }, [food, ngos]);

  async function handleConfirm() {
    if (!food || !selectedNgo) return;
    setSubmitting(true);
    await onAssign(food.id, selectedNgo);
    setSubmitting(false);
  }

  const cleanDesc = cleanFoodDescription(food?.description);

  return (
    <Modal open={open} onClose={onClose} title="Assign Food Donation to NGO">
      <div className="space-y-4">
        {food && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-900 text-sm">{food.food_type}</span>
              <span className="badge bg-amber-100 text-amber-800 font-semibold">{food.quantity || 'N/A'}</span>
            </div>
            {cleanDesc && <p className="italic text-slate-600">"{cleanDesc}"</p>}
            <p>Donor: <strong className="text-slate-900">{food.citizen?.full_name || 'Citizen'}</strong></p>
            <p className="text-emerald-800 font-medium">📍 {food.address}</p>
          </div>
        )}

        <div>
          <label className="label">Select Registered NGO for Collection</label>
          {ngos.length === 0 ? (
            <p className="text-xs text-amber-700 font-medium bg-amber-50 p-2.5 rounded-lg border border-amber-200">
              No registered NGO accounts found in the database. Please register an NGO profile first.
            </p>
          ) : (
            <select
              value={selectedNgo}
              onChange={(e) => setSelectedNgo(e.target.value)}
              className="input font-medium"
            >
              {ngos.map((n) => (
                <option key={n.id} value={n.id}>
                  🏢 {n.full_name || 'NGO Partner'} ({n.phone || n.address || 'Verified NGO'})
                </option>
              ))}
            </select>
          )}
        </div>

        <p className="text-[11px] text-slate-500 leading-relaxed">
          The assigned NGO will be notified to collect the food. Upon collection, the NGO must enter the secret 4-digit OTP provided by the citizen to mark it complete.
        </p>

        <div className="flex gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="btn-secondary flex-1 justify-center text-xs"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!selectedNgo || submitting || ngos.length === 0}
            onClick={handleConfirm}
            className="btn-primary flex-1 justify-center text-xs flex items-center gap-1.5"
          >
            <HeartHandshake className="h-4 w-4" />
            <span>{submitting ? 'Assigning...' : 'Confirm Assignment'}</span>
          </button>
        </div>
      </div>
    </Modal>
  );
}

// ============ Area Modal ============
function AreaModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: () => void }) {
  const [name, setName] = useState('');
  const [city, setCity] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true); setError(null);
    const { error } = await supabase.from('areas').insert({ name, city });
    setLoading(false);
    if (error) { setError(error.message); return; }
    setName(''); setCity('');
    onCreated(); onClose();
  }

  return (
    <Modal open={open} onClose={onClose} title="Add New Area">
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"><AlertCircle className="h-4 w-4" />{error}</div>}
        <div>
          <label className="label">Area Name</label>
          <input value={name} onChange={(e) => setName(e.target.value)} required className="input" placeholder="e.g., Sector 22" />
        </div>
        <div>
          <label className="label">City</label>
          <input value={city} onChange={(e) => setCity(e.target.value)} required className="input" placeholder="e.g., Mumbai" />
        </div>
        <button type="submit" disabled={loading} className="btn-primary w-full">{loading ? 'Adding...' : 'Add Area'}</button>
      </form>
    </Modal>
  );
}

// ============ Reward Modal ============
function RewardModal({ open, onClose, profiles, adminId, onCreated }: {
  open: boolean; onClose: () => void; profiles: Profile[]; adminId: string; onCreated: () => void;
}) {
  const [userId, setUserId] = useState('');
  const [points, setPoints] = useState('');
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true); setError(null);
    const pts = parseInt(points);
    if (!pts || pts <= 0) { setError('Enter a valid point value.'); setLoading(false); return; }
    const { error } = await supabase.from('rewards').insert({
      user_id: userId, points: pts, reason, awarded_by: adminId,
    });
    if (error) { setError(error.message); setLoading(false); return; }
    const userProfile = profiles.find(p => p.id === userId);
    if (userProfile) {
      await supabase.from('profiles').update({ points: userProfile.points + pts }).eq('id', userId);
    }
    setLoading(false);
    setUserId(''); setPoints(''); setReason('');
    onCreated(); onClose();
  }

  return (
    <Modal open={open} onClose={onClose} title="Award Points">
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"><AlertCircle className="h-4 w-4" />{error}</div>}
        <div>
          <label className="label">Select User</label>
          <select value={userId} onChange={(e) => setUserId(e.target.value)} required className="input">
            <option value="">Select user...</option>
            {profiles.map(p => <option key={p.id} value={p.id}>{p.full_name} ({p.role})</option>)}
          </select>
        </div>
        <div>
          <label className="label">Points</label>
          <input type="number" value={points} onChange={(e) => setPoints(e.target.value)} required className="input" placeholder="e.g., 50" />
        </div>
        <div>
          <label className="label">Reason</label>
          <input value={reason} onChange={(e) => setReason(e.target.value)} required className="input" placeholder="e.g., Excellent waste collection performance" />
        </div>
        <button type="submit" disabled={loading} className="btn-primary w-full">{loading ? 'Awarding...' : 'Award Points'}</button>
      </form>
    </Modal>
  );
}

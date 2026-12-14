import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Trash2, Recycle, Utensils, Camera, MapPin, Trophy, BookOpen, Clock, CheckCircle2, AlertCircle, Plus, Award, Loader2, Navigation, X, Eye, Truck, Radio, KeyRound, ShieldCheck, HeartHandshake, Coins } from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { Modal } from '@/components/ui/Modal';
import { StatCard, PageHeader, Section } from '@/components/ui/StatCard';
import { Spinner, EmptyState } from '@/components/ui/Spinner';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { supabase, type WasteReport, type RecyclableListing, type SurplusFood, type Certificate, type VehicleLocation, type Profile } from '@/lib/supabase';
import { WASTE_TYPES, REPORT_TYPES, STATUS_COLORS, formatTimeAgo } from '@/lib/constants';
import { VehicleMap, type VehiclePos, MapPlaceholder } from '@/components/VehicleMap';
import { CitizenChatbot, type ChatbotAction } from '@/components/CitizenChatbot';
import { generateOtp, extractFoodOtp, cleanFoodDescription, extractNgoPhoto, extractNgoPickupLocation } from '@/lib/foodOtp';
import { findNearestDriverForReport, extractAiDispatchInfo, stripAiDispatchTag, type AutoDispatchResult } from '@/lib/autoDispatchAgent';
import {
  NGO_CATEGORIES,
  extractListingCategory,
  extractListingPoints,
  formatListingDescription,
  cleanListingDescription,
  mapCategoryToWasteType,
  extractListingScrapMeta,
  SCRAP_SHOP_AREA_CITY,
  type ApprovedScrapShop,
} from '@/lib/ngoCategories';

export function CitizenDashboard() {
  const { profile } = useAuth();
  const { t } = useLanguage();
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<'overview' | 'tracking' | 'reports' | 'recyclable' | 'food'>('overview');

  const [reports, setReports] = useState<WasteReport[]>([]);
  const [recyclables, setRecyclables] = useState<RecyclableListing[]>([]);
  const [foodListings, setFoodListings] = useState<(SurplusFood & { ngo?: Profile })[]>([]);
  const [certificates, setCertificates] = useState<Certificate[]>([]);
  const [vehicles, setVehicles] = useState<(VehicleLocation & { driver?: Profile })[]>([]);
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [loading, setLoading] = useState(true);

  // Modal state
  const [showReportModal, setShowReportModal] = useState(false);
  const [showRecyclableModal, setShowRecyclableModal] = useState(false);
  const [showFoodModal, setShowFoodModal] = useState(false);

  const loadData = useCallback(async () => {
    if (!profile) return;
    const [reportsRes, recycRes, foodRes, certRes, vehiclesRes] = await Promise.all([
      supabase.from('waste_reports').select('*').eq('reporter_id', profile.id).order('created_at', { ascending: false }),
      supabase.from('recyclable_listings').select('*').eq('citizen_id', profile.id).order('created_at', { ascending: false }),
      supabase.from('surplus_food').select('*, ngo:profiles!surplus_food_accepted_by_fkey(*)').eq('citizen_id', profile.id).order('created_at', { ascending: false }),
      supabase.from('certificates').select('*').eq('user_id', profile.id).order('issued_at', { ascending: false }),
      supabase.from('vehicle_locations').select('*, driver:profiles!vehicle_locations_driver_id_fkey(*)').order('updated_at', { ascending: false }),
    ]);
    setReports(((reportsRes.data as WasteReport[]) ?? []).filter(r => r.description !== '[ADMIN_DELETED]'));
    setRecyclables((recycRes.data as RecyclableListing[]) ?? []);
    setFoodListings(((foodRes.data as (SurplusFood & { ngo?: Profile })[]) ?? []).filter(f => f.description !== '[ADMIN_DELETED]'));
    setCertificates((certRes.data as Certificate[]) ?? []);
    setVehicles((vehiclesRes.data as (VehicleLocation & { driver?: Profile })[]) ?? []);
    setLoading(false);
  }, [profile]);

  useEffect(() => { loadData(); }, [loadData]);

  // Realtime polling for live vehicle locations every 5 seconds
  useEffect(() => {
    const pollVehicles = async () => {
      const { data } = await supabase
        .from('vehicle_locations')
        .select('*, driver:profiles!vehicle_locations_driver_id_fkey(*)')
        .order('updated_at', { ascending: false });
      if (data) {
        setVehicles(data as (VehicleLocation & { driver?: Profile })[]);
      }
    };
    const interval = setInterval(pollVehicles, 5000);
    return () => clearInterval(interval);
  }, []);

  // Fetch current user GPS location for map centering and distance calculation
  useEffect(() => {
    if ('geolocation' in navigator) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setUserLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        },
        () => { },
        { enableHighAccuracy: true, timeout: 10000 }
      );
    }
  }, []);

  // Listen to sidebar action events (e.g. Red Report Waste button)
  useEffect(() => {
    function handleOpenReport() {
      setShowReportModal(true);
    }
    function handleOpenFood() {
      setShowFoodModal(true);
    }
    window.addEventListener('open-report-modal', handleOpenReport);
    window.addEventListener('open-food-modal', handleOpenFood);
    return () => {
      window.removeEventListener('open-report-modal', handleOpenReport);
      window.removeEventListener('open-food-modal', handleOpenFood);
    };
  }, []);

  if (!profile) return <Spinner label="Loading..." />;

  const pendingReports = reports.filter(r => r.status === 'pending').length;
  const resolvedReports = reports.filter(r => r.status === 'resolved').length;
  const availableRecyc = recyclables.filter(r => r.status === 'available').length;
  const availableFood = foodListings.filter(f => f.status === 'available').length;
  const soldWastePoints = recyclables
    .filter((r) => r.status === 'collected')
    .reduce((sum, r) => sum + extractListingPoints(r.description), 0);
  const totalCitizenPoints = (profile.points || 0) + soldWastePoints;

  const vehiclePositions: VehiclePos[] = vehicles.map((v) => ({
    driver_id: v.driver_id,
    driver_name: v.driver?.full_name ?? 'Collection Driver',
    latitude: v.latitude,
    longitude: v.longitude,
    speed: v.speed,
    heading: v.heading,
    updated_at: v.updated_at,
  }));

  const navItems = [
    { label: 'Dashboard', path: '/app', icon: <Trash2 className="h-5 w-5 text-indigo-500" /> },
    { label: 'Learn', path: '/app/learning', icon: <BookOpen className="h-5 w-5 text-emerald-500" /> },
    {
      label: 'Report Waste',
      path: '#report',
      icon: <AlertCircle className="h-5 w-5 text-white" />,
      isAction: true,
      actionType: 'open-report-modal',
      variant: 'danger' as const,
    },
    {
      label: 'Sell Waste',
      path: '#sell',
      icon: <Coins className="h-5 w-5 text-teal-500" />,
      isAction: true,
      actionType: 'open-recyclable-modal',
    },
    {
      label: 'Donate Food',
      path: '#food',
      icon: <Utensils className="h-5 w-5 text-orange-500" />,
      isAction: true,
      actionType: 'open-food-modal',
    },
  ];

  return (
    <DashboardLayout>
      {/* ------------------------------------------------------------------ */}
      {/* HERO BANNER SECTION (MATCHES SCREENSHOT LAYOUT)                    */}
      {/* ------------------------------------------------------------------ */}
      <div className="mb-8 grid grid-cols-1 gap-5 lg:grid-cols-3">
        {/* Left Hero Greeting (2 columns on lg) */}
        <div className="lg:col-span-2 relative overflow-hidden rounded-3xl bg-gradient-to-br from-emerald-600 via-teal-700 to-slate-900 p-7 sm:p-9 text-white shadow-lg shadow-emerald-900/20 flex flex-col justify-between">
          {/* Subtle decorative glow */}
          <div className="pointer-events-none absolute -right-16 -top-16 h-64 w-64 rounded-full bg-white/10 blur-2xl" />

          <div className="relative z-10">
            <div className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold text-emerald-100 backdrop-blur-md mb-3">
              <span>🌱 {t('citizen.heroBadge')}</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-white">
              {t('citizen.greeting')}, {profile.full_name || 'Citizen'}!
            </h1>
            <p className="mt-2 text-sm text-emerald-100/90 max-w-xl leading-relaxed">
              {t('citizen.heroSub')}
            </p>
          </div>

          <div className="relative z-10 mt-6 flex flex-wrap gap-3">
            <button
              onClick={() => setShowReportModal(true)}
              className="inline-flex items-center gap-2 rounded-2xl bg-white px-5 py-2.5 text-xs font-bold text-slate-900 shadow-sm transition-all hover:bg-emerald-50 active:scale-95 cursor-pointer"
            >
              <Plus className="h-4 w-4 text-emerald-600" />
              <span>Report Waste</span>
            </button>
            <button
              onClick={() => setActiveTab('tracking')}
              className="inline-flex items-center gap-2 rounded-2xl bg-white/20 border border-white/20 px-5 py-2.5 text-xs font-bold text-white backdrop-blur-md transition-all hover:bg-white/30 active:scale-95 cursor-pointer"
            >
              <Truck className="h-4 w-4" />
              <span>Track Driver</span>
            </button>
            <button
              onClick={() => setShowFoodModal(true)}
              className="inline-flex items-center gap-2 rounded-2xl bg-white/20 border border-white/20 px-5 py-2.5 text-xs font-bold text-white backdrop-blur-md transition-all hover:bg-white/30 active:scale-95 cursor-pointer"
            >
              <Utensils className="h-4 w-4" />
              <span>Donate Food</span>
            </button>
          </div>
        </div>

        {/* Right Hero Widget (Matches the Vibrant Purple/Blue Card in screenshot) */}
        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-indigo-600 via-indigo-700 to-purple-800 p-6 text-white shadow-xl shadow-indigo-600/20 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4">
              <span className="rounded-full bg-white/20 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-indigo-100 backdrop-blur-md">
                Active Learning
              </span>
              <span className="text-xs font-bold text-indigo-200">
                {certificates.length > 0 ? `${certificates.length} Badge` : 'In Progress'}
              </span>
            </div>

            <div className="flex items-center gap-3.5 mb-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-indigo-600 shadow-md">
                <BookOpen className="h-6 w-6" />
              </div>
              <div>
                <h3 className="font-extrabold text-base leading-tight">{t('citizen.ecoHub')}</h3>
                <p className="text-xs text-indigo-200 mt-0.5">{t('citizen.ecoSub')}</p>
              </div>
            </div>

            {/* Progress bar */}
            <div className="mt-4">
              <div className="flex items-center justify-between text-xs font-semibold mb-1.5 text-indigo-100">
                <span>Modules Progress</span>
                <span>{certificates.length > 0 ? '100%' : '65%'}</span>
              </div>
              <div className="h-2 w-full rounded-full bg-white/20 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-teal-300 transition-all duration-500"
                  style={{ width: certificates.length > 0 ? '100%' : '65%' }}
                />
              </div>
            </div>
          </div>

          <button
            onClick={() => navigate('/app/learning')}
            className="mt-6 flex w-full items-center justify-center gap-2 rounded-2xl bg-white/15 border border-white/25 py-2.5 text-xs font-bold text-white backdrop-blur-md transition-all hover:bg-white/25 active:scale-95 cursor-pointer"
          >
            <span>{t('citizen.continueLearning')}</span>
            <span>→</span>
          </button>
        </div>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        <StatCard icon={AlertCircle} label={t('citizen.pendingReports')} value={pendingReports} color="amber" />
        <StatCard icon={CheckCircle2} label={t('citizen.resolvedReports')} value={resolvedReports} color="green" />
        <StatCard icon={Coins} label={t('citizen.wasteSold')} value={recyclables.length} color="teal" />
        <StatCard icon={Truck} label={t('citizen.activeTrucks')} value={vehicles.length} color="blue" />
        <StatCard icon={Trophy} label={t('citizen.rewardPoints')} value={totalCitizenPoints} color="amber" />
      </div>

      {/* Quick Actions */}
      <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <button onClick={() => setShowReportModal(true)} className="card-hover flex items-center gap-3 p-4 text-left">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
            <Trash2 className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-semibold text-slate-900">Report Waste</p>
            <p className="text-xs text-slate-500">Auto GPS geo-tagged</p>
          </div>
        </button>
        <button onClick={() => setShowRecyclableModal(true)} className="card-hover flex items-center gap-3 p-4 text-left border-teal-200 bg-teal-50/40 shadow-xs">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-100 text-teal-700">
            <Coins className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
              <span>Sell Waste</span>
              <span className="badge bg-emerald-100 text-emerald-800 text-[9px] font-black">Earn Points</span>
            </p>
            <p className="text-xs text-slate-500">Sell to NGOs & scrap shops</p>
          </div>
        </button>
        <button onClick={() => setActiveTab('tracking')} className="card-hover flex items-center gap-3 p-4 text-left border-blue-100 bg-blue-50/20">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
            <Truck className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
              <span>Track Driver</span>
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-blue-500"></span>
              </span>
            </p>
            <p className="text-xs text-slate-500">Live garbage trucks</p>
          </div>
        </button>
        <button onClick={() => setShowFoodModal(true)} className="card-hover flex items-center gap-3 p-4 text-left">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-50 text-orange-600">
            <Utensils className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-semibold text-slate-900">Donate Food</p>
            <p className="text-xs text-slate-500">Help those in need</p>
          </div>
        </button>
        <button onClick={() => navigate('/app/learning')} className="card-hover flex items-center gap-3 p-4 text-left">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
            <BookOpen className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-semibold text-slate-900">Learning Hub</p>
            <p className="text-xs text-slate-500">Lessons & certificates</p>
          </div>
        </button>
      </div>

      {/* Active Verification OTPs Banner */}
      {(reports.some(r => r.status !== 'resolved') || foodListings.some(f => f.status === 'available' || f.status === 'accepted')) && (
        <div className="mt-6 rounded-2xl border-2 border-amber-300 bg-gradient-to-r from-amber-50 via-orange-50/50 to-amber-50 p-4 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-200/80 text-amber-900 shadow-xs">
                <KeyRound className="h-6 w-6" />
              </div>
              <div>
                <h4 className="text-sm font-bold text-amber-950 flex items-center gap-2">
                  <span>Secret Collection Verification Codes Active</span>
                  <span className="badge bg-amber-200 text-amber-900 border border-amber-400 text-[10px] font-bold">
                    Action Required Upon Pickup
                  </span>
                </h4>
                <p className="text-xs text-amber-800 mt-1 leading-relaxed">
                  You have pending waste collection or surplus food requests. Your secret 4-digit verification OTP is displayed on each card below. Share it with the Wastify driver or NGO partner only after the collection is completed.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {reports.some(r => r.status !== 'resolved') && (
                <button
                  onClick={() => setActiveTab('reports')}
                  className="rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-bold text-white shadow-xs hover:bg-amber-700 transition-colors cursor-pointer"
                >
                  View Waste OTPs
                </button>
              )}
              {foodListings.some(f => f.status === 'available' || f.status === 'accepted') && (
                <button
                  onClick={() => setActiveTab('food')}
                  className="rounded-xl bg-orange-600 px-3.5 py-2 text-xs font-bold text-white shadow-xs hover:bg-orange-700 transition-colors cursor-pointer"
                >
                  View Food OTPs
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Tabs */}
      <div className="mt-8 flex gap-1 border-b border-slate-200 overflow-x-auto">
        {[
          { id: 'overview', label: t('nav.overview') },
          { id: 'tracking', label: `🚚 ${t('citizen.trackDriver')}` },
          { id: 'reports', label: t('nav.myReports') },
          { id: 'recyclable', label: `💰 ${t('nav.sellWaste')}` },
          { id: 'food', label: t('nav.surplusFood') },
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id as typeof activeTab)}
            className={`border-b-2 px-4 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${activeTab === tab.id
              ? 'border-emerald-600 text-emerald-700'
              : 'border-transparent text-slate-500 hover:text-slate-700'
              }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {loading ? (
        <Spinner label="Loading your data..." />
      ) : (
        <div className="mt-6">
          {activeTab === 'overview' && (
            <div className="space-y-6">
              {/* Live Driver / Truck Location Tracking */}
              <Section
                title="Live Garbage Collection Trucks (Real-Time Tracking)"
                action={
                  <button
                    onClick={() => setActiveTab('tracking')}
                    className="text-sm font-semibold text-emerald-600 hover:text-emerald-700 flex items-center gap-1"
                  >
                    <span>Full Screen Track</span>
                    <span>→</span>
                  </button>
                }
              >
                {vehicles.length === 0 ? (
                  <MapPlaceholder
                    icon={<Navigation className="h-6 w-6" />}
                    message="No collection vehicles currently broadcasting GPS. Trucks appear here live as soon as drivers begin rounds."
                  />
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs text-slate-600 px-1">
                      <span className="flex items-center gap-2">
                        <span className="relative flex h-2 w-2">
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                          <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                        </span>
                        <strong className="text-slate-800">{vehicles.length}</strong> active vehicle{vehicles.length > 1 ? 's' : ''} nearby
                      </span>
                      <span className="text-slate-400">Updates live every 5s</span>
                    </div>
                    <VehicleMap vehicles={vehiclePositions} userPos={userLocation} height="320px" />
                  </div>
                )}
              </Section>

              <Section title="Recent Reports" action={<button onClick={() => setActiveTab('reports')} className="text-sm text-emerald-600 hover:text-emerald-700">View all</button>}>
                {reports.length === 0 ? (
                  <EmptyState icon={<Trash2 className="h-10 w-10" />} title="No reports yet" message="Report waste in your area to get started." />
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {reports.slice(0, 4).map((report) => <ReportCard key={report.id} report={report} />)}
                  </div>
                )}
              </Section>

              <Section title="Recent Recyclables" action={<button onClick={() => setActiveTab('recyclable')} className="text-sm text-emerald-600 hover:text-emerald-700">View all</button>}>
                {recyclables.length === 0 ? (
                  <EmptyState icon={<Recycle className="h-10 w-10" />} title="No recyclables listed" message="List your recyclable waste for NGO pickup." />
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {recyclables.slice(0, 4).map((item) => <RecyclableCard key={item.id} item={item} />)}
                  </div>
                )}
              </Section>

              {certificates.length > 0 && (
                <Section title="Your Certificates">
                  <div className="grid gap-3 sm:grid-cols-2">
                    {certificates.map((cert) => (
                      <div key={cert.id} className="card-hover flex items-center gap-3 p-4">
                        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                          <Award className="h-5 w-5" />
                        </div>
                        <div>
                          <p className="text-sm font-semibold text-slate-900">Certificate of Completion</p>
                          <p className="text-xs text-slate-500">{new Date(cert.issued_at).toLocaleDateString()}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </Section>
              )}
            </div>
          )}

          {activeTab === 'tracking' && (
            <div className="space-y-6">
              <div className="rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-700 p-6 text-white shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="relative flex h-3 w-3">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-200 opacity-75"></span>
                      <span className="relative inline-flex rounded-full h-3 w-3 bg-white"></span>
                    </span>
                    <span className="text-xs uppercase tracking-wider font-bold text-emerald-100">Live Satellite GPS</span>
                  </div>
                  <h2 className="text-xl font-bold mt-1 text-white">Garbage Collection Vehicle Tracking</h2>
                  <p className="text-xs text-emerald-100/90 mt-1 max-w-xl">
                    Track real-time locations of municipal garbage collection trucks and drivers near your home.
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <div className="bg-white/15 backdrop-blur-md rounded-xl px-4 py-2.5 text-center">
                    <span className="text-xl font-black">{vehicles.length}</span>
                    <p className="text-[10px] text-emerald-100 uppercase tracking-wider font-semibold">Active Trucks</p>
                  </div>
                </div>
              </div>

              {vehicles.length === 0 ? (
                <MapPlaceholder
                  icon={<Navigation className="h-8 w-8" />}
                  message="No garbage collection trucks currently broadcasting live GPS. Trucks will automatically appear on this map as soon as drivers begin their morning or evening rounds."
                />
              ) : (
                <div className="space-y-4">
                  <VehicleMap vehicles={vehiclePositions} userPos={userLocation} height="460px" />

                  <div>
                    <h3 className="text-sm font-bold text-slate-800 mb-3 flex items-center gap-2">
                      <Truck className="h-4 w-4 text-emerald-600" />
                      Active Drivers on Duty ({vehicles.length})
                    </h3>
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {vehicles.map((v) => (
                        <div key={v.id} className="card-hover rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-3">
                              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 text-lg">
                                🚛
                              </div>
                              <div>
                                <p className="text-sm font-bold text-slate-900">{v.driver?.full_name ?? 'Municipal Driver'}</p>
                                <p className="text-[11px] text-slate-400">Updated {formatTimeAgo(v.updated_at)}</p>
                              </div>
                            </div>
                            <span className="badge bg-emerald-100 text-emerald-800 flex items-center gap-1 text-[11px]">
                              <Radio className="h-3 w-3 animate-pulse text-emerald-600" /> Live
                            </span>
                          </div>
                          <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                            <span>GPS: {v.latitude.toFixed(4)}, {v.longitude.toFixed(4)}</span>
                            <span>Speed: {v.speed > 0 ? `${(v.speed * 3.6).toFixed(1)} km/h` : 'Stopped'}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === 'reports' && (
            <div>
              <div className="mb-4 flex justify-end">
                <button onClick={() => setShowReportModal(true)} className="btn-secondary">
                  <Plus className="h-4 w-4" /> New Report
                </button>
              </div>
              {reports.length === 0 ? (
                <EmptyState icon={<Trash2 className="h-10 w-10" />} title="No waste reports yet" message="Report road waste or overflowing bins in your area." />
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {reports.map((report) => <ReportCard key={report.id} report={report} />)}
                </div>
              )}
            </div>
          )}

          {activeTab === 'recyclable' && (
            <div>
              <div className="mb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-gradient-to-r from-teal-50 to-emerald-50/50 p-4 rounded-2xl border border-teal-200">
                <div>
                  <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <Coins className="h-5 w-5 text-teal-600" />
                    <span>Sell Waste for Reward Points</span>
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Sell plastic, metal, paper, e-waste & scrap materials directly to specialized NGOs and scrap dealers.
                  </p>
                </div>
                <button
                  onClick={() => setShowRecyclableModal(true)}
                  className="btn-primary flex items-center gap-1.5 self-start sm:self-auto shadow-xs"
                >
                  <Coins className="h-4 w-4" />
                  <span>Sell Waste</span>
                </button>
              </div>
              {recyclables.length === 0 ? (
                <EmptyState
                  icon={<Coins className="h-10 w-10 text-teal-600" />}
                  title="No waste listed for sale yet"
                  message="Click 'Sell Waste' to list your recyclable items. NGOs and scrap dealers will collect it and award you points!"
                />
              ) : (
                <div className="grid gap-3.5 sm:grid-cols-2">
                  {recyclables.map((item) => <RecyclableCard key={item.id} item={item} />)}
                </div>
              )}
            </div>
          )}

          {activeTab === 'food' && (
            <div>
              <div className="mb-4 flex justify-end">
                <button onClick={() => setShowFoodModal(true)} className="btn-secondary">
                  <Plus className="h-4 w-4" /> Donate Food
                </button>
              </div>
              {foodListings.length === 0 ? (
                <EmptyState icon={<Utensils className="h-10 w-10" />} title="No food donations yet" message="Donate fresh surplus food to help those in need." />
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {foodListings.map((food) => <FoodCard key={food.id} food={food} />)}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Modals */}
      <ReportWasteModal open={showReportModal} onClose={() => setShowReportModal(false)} userId={profile.id} onCreated={loadData} />
      <RecyclableModal open={showRecyclableModal} onClose={() => setShowRecyclableModal(false)} userId={profile.id} onCreated={loadData} />
      <SurplusFoodModal open={showFoodModal} onClose={() => setShowFoodModal(false)} userId={profile.id} onCreated={loadData} />

      {/* Citizen AI Chatbot */}
      <CitizenChatbot
        citizenName={profile.full_name || 'Citizen'}
        vehicles={vehicles}
        userLocation={userLocation}
        reports={reports}
        totalPoints={totalCitizenPoints}
        onAction={(action: ChatbotAction) => {
          switch (action) {
            case 'open-report':
              setShowReportModal(true);
              break;
            case 'open-recyclable':
              setShowRecyclableModal(true);
              break;
            case 'open-food':
              setShowFoodModal(true);
              break;
            case 'open-tracking':
              setActiveTab('tracking');
              break;
            case 'open-learning':
              navigate('/app/learning');
              break;
          }
        }}
      />
    </DashboardLayout>
  );
}

// ============ Report Card ============
function ReportCard({ report }: { report: WasteReport }) {
  const reportType = REPORT_TYPES.find(t => t.id === report.type);
  const [showFull, setShowFull] = useState(false);
  const cleanDesc = stripAiDispatchTag(cleanFoodDescription(report.description));
  const aiDispatchInfo = extractAiDispatchInfo(report.description);
  const otp = extractFoodOtp(report.description, report.id);

  let statusBadgeLabel = report.status.replace('_', ' ');
  let statusBadgeClass = STATUS_COLORS[report.status] || 'bg-slate-100 text-slate-700';
  if (report.status === 'pending') {
    statusBadgeLabel = 'Pending Driver Assignment';
    statusBadgeClass = 'bg-amber-100 text-amber-800 border border-amber-300';
  } else if (report.status === 'in_progress') {
    statusBadgeLabel = 'Assigned to Driver (In Progress)';
    statusBadgeClass = 'bg-blue-100 text-blue-800 border border-blue-300';
  } else if (report.status === 'resolved') {
    statusBadgeLabel = 'Resolved / Done';
    statusBadgeClass = 'bg-emerald-100 text-emerald-800 border border-emerald-300';
  }

  return (
    <div className="card-hover p-4 rounded-2xl border border-slate-200 bg-white">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xl">{reportType?.icon}</span>
          <div>
            <p className="text-sm font-bold text-slate-900">{reportType?.label ?? 'Report'}</p>
            <p className="text-xs text-slate-400">{formatTimeAgo(report.created_at)}</p>
          </div>
        </div>
        <span className={`badge font-semibold ${statusBadgeClass}`}>
          {statusBadgeLabel}
        </span>
      </div>
      {cleanDesc && <p className="mt-2 text-xs text-slate-600 bg-slate-50 p-2 rounded-lg italic">"{cleanDesc}"</p>}

      {/* Uploaded Photo Display */}
      {report.photo_url && (
        <div className="mt-2.5">
          <div
            onClick={() => setShowFull(true)}
            className="relative h-32 w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-900 cursor-pointer group"
          >
            <img src={report.photo_url} alt="Uploaded complaint proof" className="h-full w-full object-cover transition-transform group-hover:scale-105" />
            <div className="absolute inset-0 bg-black/30 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
              <span className="bg-black/70 text-white text-xs px-2.5 py-1 rounded-lg font-bold flex items-center gap-1">
                <Eye className="h-3.5 w-3.5" /> View Photo
              </span>
            </div>
          </div>
        </div>
      )}

      {showFull && report.photo_url && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" onClick={() => setShowFull(false)}>
          <div className="relative max-w-lg w-full bg-white rounded-2xl p-3" onClick={(e) => e.stopPropagation()}>
            <button onClick={() => setShowFull(false)} className="absolute top-2 right-2 rounded-full p-1 bg-slate-100 text-slate-600 hover:bg-slate-200">
              <X className="h-4 w-4" />
            </button>
            <img src={report.photo_url} alt="Enlarged proof" className="w-full max-h-[70vh] object-contain rounded-xl mt-4" />
          </div>
        </div>
      )}

      {aiDispatchInfo && (
        <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg bg-indigo-50 border border-indigo-200 px-2.5 py-1 text-[11px] font-bold text-indigo-800">
          <span>🤖 AI Dispatched: {aiDispatchInfo}</span>
        </div>
      )}

      {report.address && (
        <div className="mt-2.5 flex items-center gap-1.5 text-xs text-slate-500 font-medium">
          <MapPin className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
          <span className="truncate">{report.address}</span>
        </div>
      )}

      {/* Secret Collection Verification OTP for Citizen */}
      {report.status !== 'resolved' && (
        <div className="mt-3.5 rounded-2xl border-2 border-amber-300 bg-gradient-to-br from-amber-50 to-orange-50/60 p-3.5 shadow-xs">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-amber-950 flex items-center gap-1.5">
                <KeyRound className="h-4 w-4 text-amber-700" />
                Collection Verification OTP
              </p>
              <p className="text-[11px] text-amber-800 mt-1 leading-snug">
                Give this 4-digit secret code to the Wastify truck driver <strong>only after</strong> they collect your reported waste.
              </p>
            </div>
            <div className="flex flex-col items-center shrink-0">
              <span className="font-mono text-2xl font-black tracking-widest text-amber-950 bg-white px-3.5 py-1 rounded-xl border-2 border-amber-300 shadow-sm">
                {otp}
              </span>
              <span className="text-[9px] uppercase tracking-wider text-amber-700 font-extrabold mt-0.5">Secret Code</span>
            </div>
          </div>
        </div>
      )}

      {report.status === 'resolved' && (
        <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 flex items-center gap-2 text-xs font-semibold text-emerald-800">
          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
          <span>Waste successfully collected & verified via Citizen OTP</span>
        </div>
      )}
    </div>
  );
}

// ============ Recyclable Card (Sell Waste Item) ============
function RecyclableCard({ item }: { item: RecyclableListing }) {
  const categoryId = extractListingCategory(item);
  const category = NGO_CATEGORIES.find((c) => c.id === categoryId) || {
    id: categoryId,
    label: categoryId.toUpperCase(),
    icon: '♻️',
    suggestedRate: 10,
    description: '',
  };
  const cleanDesc = cleanListingDescription(item.description);
  const earnedPoints = extractListingPoints(item.description);
  const scrapMeta = extractListingScrapMeta(item.description);

  let statusBadgeLabel = item.status;
  let statusBadgeColor = STATUS_COLORS[item.status] || 'bg-slate-100 text-slate-700';
  if (item.status === 'available') {
    statusBadgeLabel = scrapMeta.mode === 'scrap_shop' ? `Requested: ${scrapMeta.targetShopName || 'Scrap Shop'}` : 'Broadcasted to NGOs & Dealers';
    statusBadgeColor = 'bg-teal-100 text-teal-800 border-teal-300';
  } else if (item.status === 'accepted') {
    statusBadgeLabel = scrapMeta.mode === 'scrap_shop' ? `Accepted & Locked (${scrapMeta.targetShopName || 'Scrap Shop'})` : 'Accepted by NGO / Dealer';
    statusBadgeColor = 'bg-blue-100 text-blue-800 border-blue-300';
  } else if (item.status === 'collected') {
    statusBadgeLabel = scrapMeta.mode === 'scrap_shop'
      ? `Completed • Paid ₹${scrapMeta.paidAmount ?? scrapMeta.agreedTotal ?? 0}`
      : 'Collected & Points Credited';
    statusBadgeColor = 'bg-emerald-100 text-emerald-800 border-emerald-300';
  }

  return (
    <div className="card-hover p-4.5 rounded-2xl border border-slate-200 bg-white shadow-xs">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="text-2xl">{category.icon}</span>
          <div>
            <p className="text-sm font-bold text-slate-900">{category.label}</p>
            <p className="text-xs text-slate-400">Listed {formatTimeAgo(item.created_at)}</p>
          </div>
        </div>
        <span className={`badge font-semibold ${statusBadgeColor}`}>
          {statusBadgeLabel}
        </span>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="badge bg-slate-100 text-slate-800 font-bold text-xs py-1 px-2.5">
          ⚖️ {item.quantity_kg > 0 ? `${item.quantity_kg} kg` : 'Quantity not specified'}
        </span>
        {scrapMeta.mode === 'scrap_shop' ? (
          <span className="badge bg-amber-50 text-amber-900 border border-amber-200 text-xs font-semibold py-1 px-2.5">
            🏪 {scrapMeta.targetShopName || 'Scrap Shop'} • ₹{scrapMeta.agreedRate ?? 0}/kg (Total ₹{scrapMeta.agreedTotal ?? 0})
          </span>
        ) : (
          <span className="badge bg-amber-50 text-amber-800 border border-amber-200 text-xs font-semibold py-1 px-2.5">
            💰 Rate: ~{category.suggestedRate} pts/kg
          </span>
        )}
      </div>
      {item.photo_url && (
        <img src={item.photo_url} alt={category.label} className="mt-2.5 h-32 w-full rounded-xl object-cover border border-slate-200" />
      )}

      {cleanDesc && (
        <p className="mt-2.5 text-xs text-slate-600 bg-slate-50 p-2.5 rounded-xl italic">
          "{cleanDesc}"
        </p>
      )}

      {item.address && (
        <div className="mt-2.5 flex items-center gap-1.5 text-xs text-slate-500">
          <MapPin className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
          <span className="truncate">{item.address}</span>
        </div>
      )}

      {item.status === 'collected' && (
        <div className="mt-3 rounded-xl border border-emerald-300 bg-gradient-to-r from-emerald-50 to-teal-50 px-3.5 py-2.5 flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-bold text-emerald-900">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            <span>Waste Collected by NGO / Scrap Dealer</span>
          </div>
          {earnedPoints > 0 && (
            <span className="font-mono font-black text-xs text-emerald-800 bg-white px-2.5 py-1 rounded-lg border border-emerald-300 shadow-xs">
              +{earnedPoints} POINTS EARNED
            </span>
          )}
        </div>
      )}
    </div>
  );
}

// ============ Food Card ============
function FoodCard({ food }: { food: SurplusFood & { ngo?: Profile } }) {
  const displayDesc = cleanFoodDescription(food.description);
  const otp = extractFoodOtp(food.description, food.id);
  const ngoPhoto = extractNgoPhoto(food.description);
  const ngoLocation = extractNgoPickupLocation(food.description);

  let statusLabel = 'Available';
  let badgeColor = 'bg-amber-100 text-amber-800 border-amber-300';
  if (food.status === 'available') {
    statusLabel = 'Pending NGO Assignment';
    badgeColor = 'bg-amber-100 text-amber-800 border-amber-200';
  } else if (food.status === 'accepted') {
    statusLabel = ngoPhoto ? 'NGO Arrived — Verify & Share OTP' : 'Pending Pickup';
    badgeColor = ngoPhoto ? 'bg-emerald-100 text-emerald-800 border-emerald-200' : 'bg-blue-100 text-blue-800 border-blue-200';
  } else if (food.status === 'collected') {
    statusLabel = 'Collected / Completed';
    badgeColor = 'bg-emerald-100 text-emerald-800 border-emerald-200';
  } else if (food.status === 'rejected') {
    statusLabel = 'Rejected';
    badgeColor = 'bg-red-100 text-red-800 border-red-200';
  }

  return (
    <div className="card-hover p-4 rounded-2xl border border-slate-200 bg-white shadow-xs">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-50 text-orange-600">
            <Utensils className="h-4.5 w-4.5" />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-900">{food.food_type}</p>
            <p className="text-xs text-slate-400">{formatTimeAgo(food.created_at)}</p>
          </div>
        </div>
        <span className={`badge border font-semibold ${badgeColor}`}>
          {statusLabel}
        </span>
      </div>

      {food.quantity && <p className="mt-2 text-sm text-slate-600 font-medium">Quantity: {food.quantity}</p>}
      {displayDesc && <p className="mt-1 text-sm text-slate-500 italic">"{displayDesc}"</p>}
      {food.preparation_time && (
        <div className="mt-2 flex items-center gap-1 text-xs text-slate-400">
          <Clock className="h-3 w-3" /> Prepared: {new Date(food.preparation_time).toLocaleString()}
        </div>
      )}
      {food.address && (
        <div className="mt-2 flex items-center gap-1 text-xs text-slate-500">
          <MapPin className="h-3 w-3 text-emerald-600 shrink-0" /> {food.address}
        </div>
      )}

      {/* NGO Photo Proof & Arrival Status for accepted food */}
      {food.status === 'accepted' && (
        <div className="mt-3.5 space-y-3">
          {ngoPhoto ? (
            <>
              {/* NGO has uploaded proof — show photo, GPS, and verification prompt */}
              <div className="rounded-xl border border-emerald-300 bg-emerald-50/90 p-3 space-y-2.5">
                <p className="text-xs font-bold text-emerald-900 flex items-center gap-1.5">
                  📸 NGO Pickup Photo Proof
                </p>
                <img
                  src={ngoPhoto}
                  alt="NGO pickup proof"
                  className="rounded-lg w-full max-h-48 object-cover border border-emerald-200"
                />
                {ngoLocation && (
                  <div className="flex items-center gap-2 text-xs text-emerald-800">
                    <MapPin className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                    <span className="font-mono font-semibold">{ngoLocation.lat.toFixed(5)}, {ngoLocation.lng.toFixed(5)}</span>
                    <a
                      href={`https://www.google.com/maps?q=${ngoLocation.lat},${ngoLocation.lng}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ml-auto text-blue-600 font-bold hover:underline"
                    >
                      View on Map →
                    </a>
                  </div>
                )}
              </div>
              <div className="rounded-xl border border-blue-200 bg-blue-50/80 p-2.5 text-xs text-blue-900 font-medium">
                ✅ NGO has arrived! Verify the photo above and share your OTP below to complete the handover.
              </div>
            </>
          ) : (
            <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-2.5 text-xs text-amber-900 font-medium flex items-center gap-2">
              <Clock className="h-3.5 w-3.5 text-amber-700" />
              <span>⏳ NGO is on the way — waiting for pickup photo proof</span>
            </div>
          )}
        </div>
      )}

      {/* Secret Verification OTP for Citizen */}
      {food.status !== 'collected' && food.status !== 'rejected' && (
        <div className="mt-3.5 rounded-xl border border-amber-300 bg-amber-50/90 p-3 shadow-xs">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-amber-900 flex items-center gap-1.5">
                <KeyRound className="h-3.5 w-3.5 text-amber-700" />
                Pickup Verification OTP
              </p>
              <p className="text-[11px] text-amber-800 mt-0.5 leading-tight">
                Share this OTP with the NGO collector upon food handover
              </p>
            </div>
            <div className="flex flex-col items-center shrink-0">
              <span className="font-mono text-lg font-black tracking-widest text-amber-950 bg-white px-3 py-0.5 rounded-lg border border-amber-300 shadow-xs">
                {otp}
              </span>
              <span className="text-[9px] uppercase tracking-wider text-amber-700 font-bold mt-0.5">Secret Code</span>
            </div>
          </div>
        </div>
      )}

      {food.status === 'collected' && (
        <div className="mt-3 space-y-2">
          {ngoPhoto && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-2.5 space-y-2">
              <p className="text-xs font-bold text-emerald-900 flex items-center gap-1.5">
                📸 NGO Pickup Photo Proof
              </p>
              <img
                src={ngoPhoto}
                alt="NGO pickup proof"
                className="rounded-lg w-full max-h-36 object-cover border border-emerald-200"
              />
            </div>
          )}
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 flex items-center gap-2 text-xs font-semibold text-emerald-800">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            <span>Food successfully collected & verified via Citizen OTP</span>
          </div>
        </div>
      )}
    </div>
  );
}

// ============ Report Waste Modal ============
function ReportWasteModal({ open, onClose, userId, onCreated }: { open: boolean; onClose: () => void; userId: string; onCreated: () => void }) {
  const [type, setType] = useState<WasteReport['type']>('road_waste');
  const [description, setDescription] = useState('');
  const [address, setAddress] = useState('');
  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [detectingLocation, setDetectingLocation] = useState(false);
  const [locationSuccess, setLocationSuccess] = useState(false);
  const [photoUrl, setPhotoUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedOtp, setSubmittedOtp] = useState<string | null>(null);
  const [dispatchedDriver, setDispatchedDriver] = useState<AutoDispatchResult | null>(null);

  const fetchLiveLocation = useCallback(() => {
    if (!navigator.geolocation) {
      setAddress('GPS not supported on this device');
      return;
    }
    setDetectingLocation(true);
    setLocationSuccess(false);

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        setLatitude(lat);
        setLongitude(lng);

        try {
          const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`, {
            headers: { 'Accept-Language': 'en' },
          });
          if (res.ok) {
            const data = await res.json();
            const addr = data.display_name || `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
            setAddress(addr);
          } else {
            setAddress(`Live GPS: ${lat.toFixed(5)}, ${lng.toFixed(5)}`);
          }
        } catch {
          setAddress(`Live GPS: ${lat.toFixed(5)}, ${lng.toFixed(5)}`);
        }
        setDetectingLocation(false);
        setLocationSuccess(true);
      },
      (err) => {
        console.warn('Geolocation error:', err);
        setDetectingLocation(false);
        setAddress('GPS location unavailable - please enable device location');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }, []);

  useEffect(() => {
    if (open) {
      fetchLiveLocation();
    }
  }, [open, fetchLiveLocation]);

  function handleUpload(file: File) {
    setLoading(true);
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const MAX_WIDTH = 800;
        const MAX_HEIGHT = 800;
        let width = img.width;
        let height = img.height;

        if (width > height) {
          if (width > MAX_WIDTH) {
            height *= MAX_WIDTH / width;
            width = MAX_WIDTH;
          }
        } else {
          if (height > MAX_HEIGHT) {
            width *= MAX_HEIGHT / height;
            height = MAX_HEIGHT;
          }
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, width, height);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
          setPhotoUrl(dataUrl);
        } else {
          setPhotoUrl(e.target?.result as string || '');
        }
        setLoading(false);
      };
      img.src = e.target?.result as string;
    };
    reader.readAsDataURL(file);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const otp = generateOtp();
    const nearest = await findNearestDriverForReport(latitude, longitude);
    const dispatchTag = nearest
      ? `[AI_DISPATCH: ${nearest.driverName}${nearest.distanceKm !== null ? ` • ${nearest.distanceKm.toFixed(2)} km` : ''}] `
      : '';
    const fullDescription = `[OTP: ${otp}] ${dispatchTag}${description.trim()}`;
    const { error } = await supabase.from('waste_reports').insert({
      reporter_id: userId,
      type,
      description: fullDescription,
      address: address || 'Auto-detected Citizen Location',
      latitude,
      longitude,
      photo_url: photoUrl,
      assigned_to: nearest?.driverId ?? null,
      status: nearest ? 'in_progress' : 'pending',
    });
    setLoading(false);
    if (error) { setError(error.message); return; }
    onCreated();
    setDispatchedDriver(nearest);
    setSubmittedOtp(otp);
  }

  function handleCloseModal() {
    setSubmittedOtp(null);
    setDispatchedDriver(null);
    setType('road_waste');
    setDescription('');
    setAddress('');
    setPhotoUrl('');
    onClose();
  }

  return (
    <Modal
      open={open}
      onClose={handleCloseModal}
      title={submittedOtp ? 'Report Submitted — Secret Verification OTP' : 'Report Waste'}
    >
      {submittedOtp ? (
        <div className="py-2 text-center space-y-4">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700 shadow-xs">
            <CheckCircle2 className="h-8 w-8" />
          </div>
          <div>
            <h3 className="text-lg font-bold text-slate-900">
              {dispatchedDriver
                ? '🤖 AI Agent Dispatched Nearest Driver!'
                : 'Waste Report Submitted!'}
            </h3>
            <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
              {dispatchedDriver ? (
                <>
                  Our AI Auto-Dispatch Agent found the nearest driver{' '}
                  <strong>{dispatchedDriver.driverName}</strong>
                  {dispatchedDriver.distanceKm !== null
                    ? ` (${dispatchedDriver.distanceKm.toFixed(2)} km away)`
                    : ''}{' '}
                  and sent them your pickup location directly—no admin wait needed!
                </>
              ) : (
                'Your roadside waste report has been submitted with auto-detected GPS location and photo. No live driver is broadcasting GPS right now, so it is queued for the next available driver.'
              )}
            </p>
          </div>

          <div className="rounded-2xl border-2 border-amber-300 bg-amber-50/90 p-4 max-w-xs mx-auto shadow-xs">
            <p className="text-xs font-bold uppercase tracking-wider text-amber-900 flex items-center justify-center gap-1.5 mb-1.5">
              <KeyRound className="h-4 w-4 text-amber-700" />
              Your Secret Collection OTP
            </p>
            <div className="my-2 inline-block rounded-xl bg-white px-6 py-2 border-2 border-amber-300 shadow-xs">
              <span className="font-mono text-3xl font-black tracking-widest text-amber-950">
                {submittedOtp}
              </span>
            </div>
            <p className="text-[11px] text-amber-800 leading-relaxed font-medium">
              Keep this secret 4-digit code. Share it with the Wastify garbage truck driver <strong>only when they arrive and collect the waste</strong>.
            </p>
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs text-slate-600">
            💡 This OTP is permanently saved and visible anytime on your dashboard under <strong>"My Reports"</strong>.
          </div>

          <button
            type="button"
            onClick={handleCloseModal}
            className="btn-primary w-full py-3 text-sm font-bold shadow-xs cursor-pointer"
          >
            Got it! View Report on Dashboard
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"><AlertCircle className="h-4 w-4" />{error}</div>}
          <div>
            <label className="label">Type of Waste</label>
            <select value={type} onChange={(e) => setType(e.target.value as WasteReport['type'])} className="input">
              {REPORT_TYPES.map(t => <option key={t.id} value={t.id}>{t.icon} {t.label}</option>)}
            </select>
          </div>
          <div>
            <label className="label">Description</label>
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} className="input min-h-[80px] resize-none" placeholder="Describe the waste situation..." />
          </div>
          {/* 100% Automated Live GPS Geo-Tag (No manual entry) */}
          <div className="rounded-2xl border-2 border-emerald-500/40 bg-gradient-to-br from-emerald-50/90 to-teal-50/50 p-4 shadow-xs">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-emerald-950 flex items-center gap-2">
                <span className="relative flex h-2.5 w-2.5">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-600"></span>
                </span>
                🛰️ Automatic GPS Geo-Tag
              </span>
              <button
                type="button"
                onClick={fetchLiveLocation}
                disabled={detectingLocation}
                className="text-xs font-semibold text-emerald-700 hover:text-emerald-900 flex items-center gap-1 cursor-pointer"
              >
                {detectingLocation ? <Loader2 className="h-3 w-3 animate-spin" /> : <Navigation className="h-3 w-3" />}
                <span>{detectingLocation ? 'Locating...' : 'Re-sync GPS'}</span>
              </button>
            </div>

            {detectingLocation ? (
              <div className="py-2 flex items-center gap-2 text-xs font-medium text-emerald-800">
                <Loader2 className="h-4 w-4 animate-spin text-emerald-600 shrink-0" />
                <span>Fetching live GPS satellite coordinates for geo-tagging...</span>
              </div>
            ) : (
              <div>
                <p className="text-xs font-bold text-slate-900 leading-snug">
                  📍 {address || 'Live Satellite GPS Location'}
                </p>
                {latitude && longitude ? (
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] font-mono text-emerald-900 bg-white/90 rounded-lg px-2.5 py-1 border border-emerald-200">
                    <span>GPS Lat: {latitude.toFixed(6)}°</span>
                    <span>•</span>
                    <span>Lng: {longitude.toFixed(6)}°</span>
                    <span className="ml-auto text-emerald-700 font-sans font-bold flex items-center gap-1">
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> Geo-Tagged Complaint
                    </span>
                  </div>
                ) : (
                  <p className="mt-1 text-[11px] text-amber-700">Please enable device GPS for precise geo-tagging.</p>
                )}
              </div>
            )}
          </div>
          <div>
            <label className="label">Waste Photo</label>
            {photoUrl ? (
              <div className="relative rounded-2xl overflow-hidden border-2 border-emerald-500/40 max-h-48 w-full bg-slate-900">
                <img src={photoUrl} alt="Waste preview" className="h-44 w-full object-cover" />
                <button
                  type="button"
                  onClick={() => setPhotoUrl('')}
                  className="absolute top-2 right-2 rounded-full bg-slate-900/80 p-1.5 text-white hover:bg-red-600 transition-colors cursor-pointer"
                  title="Remove photo"
                >
                  <X className="h-4 w-4" />
                </button>
                <div className="absolute bottom-2 left-2 rounded-md bg-emerald-600/90 px-2 py-0.5 text-[10px] font-bold text-white backdrop-blur-xs flex items-center gap-1">
                  <CheckCircle2 className="h-3 w-3" /> Photo Attached (Visible to Admin)
                </div>
              </div>
            ) : (

              <div className="flex flex-wrap items-center gap-3">

                {/* Gallery Upload */}
                <label className="btn-secondary cursor-pointer py-2 px-4 text-xs font-bold border-2 border-dashed border-slate-300 hover:border-emerald-500 flex items-center gap-2">
                  <Camera className="h-4 w-4 text-emerald-600" />
                  Upload Waste Photo

                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.currentTarget.files?.[0];
                      if (file) handleUpload(file);
                      e.currentTarget.value = '';
                    }}
                  />
                </label>

                {/* Camera Capture */}
                <label className="btn-secondary cursor-pointer py-2 px-4 text-xs font-bold border-2 border-dashed border-emerald-300 hover:border-emerald-500 flex items-center gap-2">
                  <Camera className="h-4 w-4 text-emerald-600" />
                  Take Photo

                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.currentTarget.files?.[0];
                      if (file) handleUpload(file);
                      e.currentTarget.value = '';
                    }}
                  />
                </label>

                <span className="text-xs text-slate-400">
                  Photo will be sent directly to Admin
                </span>

              </div>

            )}
          </div>
          <button type="submit" disabled={loading} className="btn-primary w-full">{loading ? 'Finding Nearest Driver & Submitting...' : 'Submit & Auto-Dispatch Nearest Driver'}</button>
        </form>
      )}
    </Modal>
  );
}

// ============ Recyclable Modal (Sell Waste) ============
function RecyclableModal({ open, onClose, userId, onCreated }: { open: boolean; onClose: () => void; userId: string; onCreated: () => void }) {
  const [selectedCategory, setSelectedCategory] = useState<string>('plastic');
  const [quantity, setQuantity] = useState('');
  const [description, setDescription] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [address, setAddress] = useState('');
  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [detectingLocation, setDetectingLocation] = useState(false);
  const [locationSuccess, setLocationSuccess] = useState(false);
  const [sellMode, setSellMode] = useState<'ngo' | 'scrap_shop'>('ngo');
  const [approvedShops, setApprovedShops] = useState<ApprovedScrapShop[]>([]);
  const [loadingShops, setLoadingShops] = useState(false);
  const [selectedShopId, setSelectedShopId] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedInfo, setSubmittedInfo] = useState<{
    category: string;
    quantity: string;
    points: number;
    mode: 'ngo' | 'scrap_shop';
    shopName?: string;
    agreedTotal?: number;
  } | null>(null);

  const activeCategory = NGO_CATEGORIES.find(c => c.id === selectedCategory) || NGO_CATEGORIES[1];
  const qtyNumber = parseFloat(quantity) || 0;
  const estimatedPoints = Math.round(qtyNumber * activeCategory.suggestedRate);

  const loadApprovedShops = useCallback(async () => {
    setLoadingShops(true);
    const { data } = await supabase
      .from('areas')
      .select('*')
      .eq('city', SCRAP_SHOP_AREA_CITY);
    const parsed: ApprovedScrapShop[] = [];
    for (const row of data ?? []) {
      const meta = row.boundary_geojson as {
        shopName?: string;
        ownerName?: string;
        phone?: string;
        address?: string;
        location?: string;
        categories?: string[];
        rates?: Record<string, number>;
        approved?: boolean;
      } | null;
      if (meta?.approved) {
        parsed.push({
          id: row.name,
          areaRowId: row.id,
          shopName: meta.shopName || 'Scrap Shop',
          ownerName: meta.ownerName || '',
          phone: meta.phone || '',
          address: meta.address || '',
          location: meta.location || '',
          categories: meta.categories ?? [],
          rates: meta.rates ?? {},
          approved: true,
        });
      }
    }
    setApprovedShops(parsed);
    setLoadingShops(false);
  }, []);

  function handlePhotoUpload(file: File) {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const max = 800;
        let w = img.width;
        let h = img.height;
        if (w > max) {
          h = Math.round((h * max) / w);
          w = max;
        }
        canvas.width = w;
        canvas.height = h;
        canvas.getContext('2d')?.drawImage(img, 0, 0, w, h);
        setPhotoUrl(canvas.toDataURL('image/jpeg', 0.72));
      };
      img.src = String(e.target?.result || '');
    };
    reader.readAsDataURL(file);
  }

  const fetchLiveLocation = useCallback(() => {
    if (!navigator.geolocation) return;
    setDetectingLocation(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        setLatitude(lat);
        setLongitude(lng);
        try {
          const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`, {
            headers: { 'Accept-Language': 'en' },
          });
          if (res.ok) {
            const data = await res.json();
            setAddress(data.display_name || `${lat.toFixed(5)}, ${lng.toFixed(5)}`);
          } else {
            setAddress(`GPS: ${lat.toFixed(5)}, ${lng.toFixed(5)}`);
          }
        } catch {
          setAddress(`GPS: ${lat.toFixed(5)}, ${lng.toFixed(5)}`);
        }
        setDetectingLocation(false);
        setLocationSuccess(true);
      },
      () => setDetectingLocation(false),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }, []);

  useEffect(() => {
    if (open) {
      fetchLiveLocation();
      loadApprovedShops();
    }
  }, [open, fetchLiveLocation, loadApprovedShops]);

  const sortedShops = [...approvedShops].sort((a, b) => {
    const rateA = a.rates[selectedCategory] ?? 0;
    const rateB = b.rates[selectedCategory] ?? 0;
    return rateB - rateA;
  });

  const chosenShop = approvedShops.find((s) => s.id === selectedShopId) ?? null;
  const chosenRate = chosenShop
    ? chosenShop.rates[selectedCategory] ?? activeCategory.suggestedRate
    : activeCategory.suggestedRate;
  const agreedTotal = Math.round(qtyNumber * chosenRate);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (sellMode === 'scrap_shop' && !chosenShop) {
      setError('Please select an Admin-approved Scrap Shop to send your collection request.');
      return;
    }

    setLoading(true);

    const mappedType = mapCategoryToWasteType(selectedCategory);
    const formattedDesc =
      sellMode === 'scrap_shop' && chosenShop
        ? formatListingDescription(selectedCategory, description, undefined, {
          mode: 'scrap_shop',
          targetShopId: chosenShop.id,
          targetShopName: chosenShop.shopName,
          agreedRate: chosenRate,
          agreedTotal,
        })
        : formatListingDescription(selectedCategory, description, undefined, { mode: 'ngo' });

    const { error } = await supabase.from('recyclable_listings').insert({
      citizen_id: userId,
      waste_type: mappedType,
      quantity_kg: qtyNumber,
      description: formattedDesc,
      photo_url: photoUrl || '',
      address: address || 'Auto-detected Citizen Location',
      latitude,
      longitude,
      status: 'available',
    });

    setLoading(false);
    if (error) { setError(error.message); return; }

    onCreated();
    setSubmittedInfo({
      category: activeCategory.label,
      quantity: quantity || '0',
      points: estimatedPoints,
      mode: sellMode,
      shopName: chosenShop?.shopName,
      agreedTotal: sellMode === 'scrap_shop' ? agreedTotal : undefined,
    });
  }

  function handleCloseModal() {
    setSubmittedInfo(null);
    setSelectedCategory('plastic');
    setQuantity('');
    setDescription('');
    setPhotoUrl('');
    setAddress('');
    setSellMode('ngo');
    setSelectedShopId('');
    onClose();
  }

  return (
    <Modal
      open={open}
      onClose={handleCloseModal}
      title={submittedInfo ? 'Waste Sell Request Published!' : 'Sell Recyclable Waste for Points'}
    >
      {submittedInfo ? (
        <div className="py-2 text-center space-y-4">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-teal-100 text-teal-700 shadow-xs">
            <Coins className="h-8 w-8" />
          </div>
          <div>
            <h3 className="text-lg font-bold text-slate-900">
              {submittedInfo.mode === 'scrap_shop'
                ? `Collection Request Sent to ${submittedInfo.shopName}!`
                : 'Broadcasted to Verified Waste NGOs!'}
            </h3>
            <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
              Your request for <strong>{submittedInfo.quantity} kg of {submittedInfo.category}</strong> has been dispatched.
            </p>
          </div>

          <div className="rounded-2xl border-2 border-emerald-300 bg-emerald-50/90 p-4 max-w-xs mx-auto shadow-xs">
            <p className="text-xs font-bold uppercase tracking-wider text-emerald-900 mb-1">
              {submittedInfo.mode === 'scrap_shop' ? 'Agreed Estimated Payout' : 'Estimated Reward Points'}
            </p>
            <div className="my-2 inline-block rounded-xl bg-white px-6 py-2 border-2 border-emerald-300 shadow-xs">
              <span className="font-mono text-3xl font-black tracking-widest text-emerald-950">
                {submittedInfo.mode === 'scrap_shop'
                  ? `₹${submittedInfo.agreedTotal ?? 0}`
                  : `+${submittedInfo.points} PTS`}
              </span>
            </div>
            <p className="text-[11px] text-emerald-800 leading-relaxed font-medium">
              {submittedInfo.mode === 'scrap_shop'
                ? 'Once the selected Scrap Shop accepts your request, your listing is locked. They will collect waste from your home and pay the agreed amount!'
                : 'When an NGO collects your waste from your pickup location, they will credit reward points to your account!'}
            </p>
          </div>

          <button
            type="button"
            onClick={handleCloseModal}
            className="btn-primary w-full py-3 text-sm font-bold shadow-xs cursor-pointer"
          >
            Got it! View in My Dashboard
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"><AlertCircle className="h-4 w-4" />{error}</div>}

          {/* Select Category */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="label mb-0">Select Waste Category to Sell</label>
              <span className="text-xs font-semibold text-emerald-700">
                Rate: ~{activeCategory.suggestedRate} pts/kg
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 max-h-48 overflow-y-auto pr-1">
              {NGO_CATEGORIES.map((cat) => {
                const isSelected = selectedCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCategory(cat.id)}
                    className={`flex items-center gap-1.5 rounded-xl border p-2 text-left transition-all cursor-pointer ${isSelected
                      ? 'border-emerald-600 bg-emerald-50 text-emerald-900 font-bold shadow-xs ring-1 ring-emerald-500'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                      }`}
                  >
                    <span className="text-lg">{cat.icon}</span>
                    <span className="text-xs truncate">{cat.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Quantity & Estimated Points */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label">Quantity (kg / count)</label>
              <input
                type="number"
                step="0.1"
                min="0.1"
                required
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="input font-semibold"
                placeholder="e.g. 10.5"
              />
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 flex flex-col justify-center">
              <span className="text-[10px] font-bold uppercase tracking-wider text-amber-800">
                Estimated Reward
              </span>
              <span className="font-mono text-xl font-black text-amber-950">
                +{estimatedPoints} Points
              </span>
            </div>
          </div>

          <div>
            <label className="label">Waste Photo (Optional)</label>
            {photoUrl ? (
              <div className="relative rounded-xl overflow-hidden border border-slate-200">
                <img src={photoUrl} alt="Waste preview" className="h-32 w-full object-cover" />
                <button
                  type="button"
                  onClick={() => setPhotoUrl('')}
                  className="absolute top-2 right-2 rounded-full bg-slate-900/70 p-1 text-white hover:bg-slate-900 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (

              <div className="flex flex-wrap items-center gap-3">
                {/* Gallery Upload */}
                <label className="btn-secondary cursor-pointer py-2 px-4 text-xs font-bold flex items-center gap-2">
                  <Camera className="h-4 w-4 text-emerald-600" />
                  Upload from Gallery
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.currentTarget.files?.[0];
                      if (file) handlePhotoUpload(file);
                      e.currentTarget.value = '';
                    }}
                  />
                </label>

                {/* Camera Capture */}
                <label className="btn-secondary cursor-pointer py-2 px-4 text-xs font-bold flex items-center gap-2">
                  <Camera className="h-4 w-4 text-emerald-600" />
                  Take Photo
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.currentTarget.files?.[0];
                      if (file) handlePhotoUpload(file);
                      e.currentTarget.value = '';
                    }}
                  />
                </label>
              </div>

            )}
          </div>

          <div>
            <label className="label">Description / Condition</label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="input min-h-[60px] resize-none"
              placeholder="e.g. Clean segregated plastic bottles, packed in bags..."
            />
          </div>

          {/* 100% Automated Live GPS Geo-Tag (No manual entry) */}
          <div className="rounded-2xl border-2 border-emerald-500/40 bg-gradient-to-br from-emerald-50/90 to-teal-50/50 p-4 shadow-xs">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-emerald-950 flex items-center gap-2">
                <span className="relative flex h-2.5 w-2.5">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-600"></span>
                </span>
                🛰️ Automatic Pickup GPS Location
              </span>
              <button
                type="button"
                onClick={fetchLiveLocation}
                disabled={detectingLocation}
                className="text-xs font-semibold text-emerald-700 hover:text-emerald-900 flex items-center gap-1 cursor-pointer"
              >
                {detectingLocation ? <Loader2 className="h-3 w-3 animate-spin" /> : <Navigation className="h-3 w-3" />}
                <span>{detectingLocation ? 'Locating...' : 'Re-sync GPS'}</span>
              </button>
            </div>
            <p className="text-xs font-bold text-slate-900 leading-snug">
              📍 {address || 'Live Satellite GPS Pickup Point'}
            </p>
            {latitude && longitude && (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] font-mono text-emerald-900 bg-white/90 rounded-lg px-2.5 py-1 border border-emerald-200">
                <span>GPS Lat: {latitude.toFixed(6)}°</span>
                <span>•</span>
                <span>Lng: {longitude.toFixed(6)}°</span>
                <span className="ml-auto text-emerald-700 font-sans font-bold flex items-center gap-1">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> Geo-Verified
                </span>
              </div>
            )}
          </div>

          {/* Two Options: Donate to NGO vs Sell to Scrap Shop */}
          <div className="space-y-3">
            <label className="label mb-1">Choose How to Proceed</label>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setSellMode('ngo');
                  setSelectedShopId('');
                }}
                className={`rounded-2xl border-2 p-3 text-left transition-all cursor-pointer ${sellMode === 'ngo'
                  ? 'border-emerald-600 bg-emerald-50 ring-1 ring-emerald-500'
                  : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
              >
                <p className="text-xs font-extrabold text-slate-900">🤝 Donate to NGO</p>
                <p className="text-[11px] text-slate-500 mt-0.5">Earn +{estimatedPoints} Reward Points</p>
              </button>
              <button
                type="button"
                onClick={() => setSellMode('scrap_shop')}
                className={`rounded-2xl border-2 p-3 text-left transition-all cursor-pointer ${sellMode === 'scrap_shop'
                  ? 'border-amber-500 bg-amber-50 ring-1 ring-amber-500'
                  : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
              >
                <p className="text-xs font-extrabold text-slate-900">🏪 Sell to Scrap Shop</p>
                <p className="text-[11px] text-slate-500 mt-0.5">Compare ₹/kg rates & get paid</p>
              </button>
            </div>

            {sellMode === 'ngo' ? (
              <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3 text-xs text-blue-900 leading-relaxed">
                📢 <strong>Donate to NGO:</strong> Your listing will be visible to registered Waste NGOs. When an NGO collects it, you earn <strong>+{estimatedPoints} Reward Points</strong>!
              </div>
            ) : (
              <div className="rounded-2xl border border-amber-300 bg-amber-50/60 p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-amber-950">
                    Admin-Approved Scrap Shops (Compare Rates)
                  </p>
                  <span className="text-[10px] font-bold text-amber-800">
                    {sortedShops.length} Available
                  </span>
                </div>

                {loadingShops ? (
                  <p className="text-xs text-slate-500 py-2">Loading approved scrap shops...</p>
                ) : sortedShops.length === 0 ? (
                  <div className="rounded-xl bg-white border border-amber-200 p-3 text-xs text-amber-900">
                    No Admin-approved Scrap Shops available yet. Ask Admin to approve registered Scrap Shops, or choose <strong>Donate to NGO</strong>.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                    {sortedShops.map((shop) => {
                      const catRate = shop.rates[selectedCategory];
                      const payout = catRate !== undefined ? Math.round(qtyNumber * catRate) : null;
                      const isPicked = selectedShopId === shop.id;
                      return (
                        <button
                          key={shop.id}
                          type="button"
                          onClick={() => setSelectedShopId(shop.id)}
                          className={`w-full text-left rounded-xl border-2 p-2.5 transition-all cursor-pointer ${isPicked
                            ? 'border-amber-600 bg-white shadow-xs ring-1 ring-amber-500'
                            : 'border-slate-200 bg-white hover:border-amber-300'
                            }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <p className="text-xs font-bold text-slate-900">🏪 {shop.shopName}</p>
                              <p className="text-[11px] text-slate-500">
                                📍 {shop.location || shop.address || 'Verified Location'}
                                {shop.phone ? ` • 📞 ${shop.phone}` : ''}
                              </p>
                            </div>
                            <div className="text-right shrink-0">
                              {catRate !== undefined ? (
                                <>
                                  <span className="badge bg-emerald-100 text-emerald-900 font-extrabold text-[11px]">
                                    ₹{catRate}/kg
                                  </span>
                                  {payout !== null && qtyNumber > 0 && (
                                    <p className="text-[10px] font-bold text-amber-800 mt-0.5">
                                      Est: ₹{payout}
                                    </p>
                                  )}
                                </>
                              ) : (
                                <span className="badge bg-slate-100 text-slate-600 text-[10px]">
                                  Other categories
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="mt-2 flex flex-wrap gap-1">
                            {Object.entries(shop.rates).slice(0, 6).map(([catId, r]) => {
                              const catLabel = NGO_CATEGORIES.find((c) => c.id === catId)?.label || catId;
                              return (
                                <span
                                  key={catId}
                                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold border ${catId === selectedCategory
                                    ? 'bg-amber-100 border-amber-300 text-amber-950 font-bold'
                                    : 'bg-slate-50 border-slate-200 text-slate-600'
                                    }`}
                                >
                                  {catLabel}: ₹{r}/kg
                                </span>
                              );
                            })}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          <button type="submit" disabled={loading || (sellMode === 'scrap_shop' && !chosenShop)} className="btn-primary w-full py-3 text-sm font-bold shadow-xs disabled:opacity-50">
            {loading
              ? 'Sending Request...'
              : sellMode === 'scrap_shop'
                ? chosenShop
                  ? `Send Collection Request to ${chosenShop.shopName}`
                  : 'Select a Scrap Shop Above'
                : 'Donate Waste to NGOs'}
          </button>
        </form>
      )}
    </Modal>
  );
}

// ============ Surplus Food Modal ============
function SurplusFoodModal({ open, onClose, userId, onCreated }: { open: boolean; onClose: () => void; userId: string; onCreated: () => void }) {
  const [foodType, setFoodType] = useState('');
  const [quantity, setQuantity] = useState('');
  const [prepTime, setPrepTime] = useState('');
  const [description, setDescription] = useState('');
  const [address, setAddress] = useState('');
  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [detectingLocation, setDetectingLocation] = useState(false);
  const [locationSuccess, setLocationSuccess] = useState(false);
  const [isFresh, setIsFresh] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedOtp, setSubmittedOtp] = useState<string | null>(null);
  const [dispatchedDriver, setDispatchedDriver] = useState<AutoDispatchResult | null>(null);

  const fetchLiveLocation = useCallback(() => {
    if (!navigator.geolocation) {
      setAddress('GPS not supported on this device');
      return;
    }
    setDetectingLocation(true);
    setLocationSuccess(false);

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        setLatitude(lat);
        setLongitude(lng);

        try {
          const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`, {
            headers: { 'Accept-Language': 'en' },
          });
          if (res.ok) {
            const data = await res.json();
            const addr = data.display_name || `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
            setAddress(addr);
          } else {
            setAddress(`Live GPS: ${lat.toFixed(5)}, ${lng.toFixed(5)}`);
          }
        } catch {
          setAddress(`Live GPS: ${lat.toFixed(5)}, ${lng.toFixed(5)}`);
        }
        setDetectingLocation(false);
        setLocationSuccess(true);
      },
      (err) => {
        console.warn('Geolocation error:', err);
        setDetectingLocation(false);
        setAddress('GPS location unavailable - please enable device location');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }, []);

  useEffect(() => {
    if (open) {
      fetchLiveLocation();
    }
  }, [open, fetchLiveLocation]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const otp = generateOtp();
    const fullDescription = `[OTP: ${otp}] ${description.trim()}`;
    const { error } = await supabase.from('surplus_food').insert({
      citizen_id: userId,
      food_type: foodType,
      quantity,
      preparation_time: prepTime ? new Date(prepTime).toISOString() : null,
      description: fullDescription,
      address: address || 'Auto-detected Citizen Location',
      latitude,
      longitude,
      is_fresh: isFresh,
      status: 'available',
    });
    setLoading(false);
    if (error) { setError(error.message); return; }
    onCreated();
    setSubmittedOtp(otp);
  }

  function handleCloseModal() {
    setSubmittedOtp(null);
    setFoodType('');
    setQuantity('');
    setPrepTime('');
    setDescription('');
    setAddress('');
    setIsFresh(true);
    onClose();
  }

  return (
    <Modal
      open={open}
      onClose={handleCloseModal}
      title={submittedOtp ? 'Donation Listed — Secret Verification OTP' : 'Donate Surplus Food'}
    >
      {submittedOtp ? (
        <div className="py-2 text-center space-y-4">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-orange-100 text-orange-700 shadow-xs">
            <HeartHandshake className="h-8 w-8" />
          </div>
          <div>
            <h3 className="text-lg font-bold text-slate-900">Food Donation Listed!</h3>
            <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
              Your donation has been sent to the municipal admin to assign a verified NGO partner for collection.
            </p>
          </div>

          <div className="rounded-2xl border-2 border-amber-300 bg-amber-50/90 p-4 max-w-xs mx-auto shadow-xs">
            <p className="text-xs font-bold uppercase tracking-wider text-amber-900 flex items-center justify-center gap-1.5 mb-1.5">
              <KeyRound className="h-4 w-4 text-amber-700" />
              Your Secret Food Pickup OTP
            </p>
            <div className="my-2 inline-block rounded-xl bg-white px-6 py-2 border-2 border-amber-300 shadow-xs">
              <span className="font-mono text-3xl font-black tracking-widest text-amber-950">
                {submittedOtp}
              </span>
            </div>
            <p className="text-[11px] text-amber-800 leading-relaxed font-medium">
              Keep this 4-digit code safe. Share it with the NGO collector <strong>only after you have handed over the food</strong>.
            </p>
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs text-slate-600">
            💡 This OTP is permanently saved and visible anytime on your dashboard under <strong>"Surplus Food"</strong>.
          </div>

          <button
            type="button"
            onClick={handleCloseModal}
            className="btn-primary w-full py-3 text-sm font-bold shadow-xs cursor-pointer"
          >
            Got it! View Donation on Dashboard
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"><AlertCircle className="h-4 w-4" />{error}</div>}
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            Only fresh, safe food is accepted. Expired or unsafe food will be rejected.
          </div>
          <div>
            <label className="label">Food Type</label>
            <input value={foodType} onChange={(e) => setFoodType(e.target.value)} required className="input" placeholder="e.g., Cooked rice, dal, vegetables..." />
          </div>
          <div>
            <label className="label">Quantity</label>
            <input value={quantity} onChange={(e) => setQuantity(e.target.value)} className="input" placeholder="e.g., 5 kg, 20 servings..." />
          </div>
          <div>
            <label className="label">Preparation Time</label>
            <input type="datetime-local" value={prepTime} onChange={(e) => setPrepTime(e.target.value)} className="input" />
          </div>
          <div>
            <label className="label">Description</label>
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} className="input min-h-[60px] resize-none" placeholder="Describe the food..." />
          </div>
          {/* 100% Automated Live GPS Geo-Tag (No manual entry) */}
          <div className="rounded-2xl border-2 border-emerald-500/40 bg-gradient-to-br from-emerald-50/90 to-teal-50/50 p-4 shadow-xs">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-emerald-950 flex items-center gap-2">
                <span className="relative flex h-2.5 w-2.5">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-600"></span>
                </span>
                🛰️ Automatic Pickup GPS Location
              </span>
              <button
                type="button"
                onClick={fetchLiveLocation}
                disabled={detectingLocation}
                className="text-xs font-semibold text-emerald-700 hover:text-emerald-900 flex items-center gap-1 cursor-pointer"
              >
                {detectingLocation ? <Loader2 className="h-3 w-3 animate-spin" /> : <Navigation className="h-3 w-3" />}
                <span>{detectingLocation ? 'Locating...' : 'Re-sync GPS'}</span>
              </button>
            </div>

            {detectingLocation ? (
              <div className="py-2 flex items-center gap-2 text-xs font-medium text-emerald-800">
                <Loader2 className="h-4 w-4 animate-spin text-emerald-600 shrink-0" />
                <span>Fetching live GPS satellite coordinates for food donation pickup...</span>
              </div>
            ) : (
              <div>
                <p className="text-xs font-bold text-slate-900 leading-snug">
                  📍 {address || 'Live Satellite GPS Pickup Point'}
                </p>
                {latitude && longitude ? (
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] font-mono text-emerald-900 bg-white/90 rounded-lg px-2.5 py-1 border border-emerald-200">
                    <span>GPS Lat: {latitude.toFixed(6)}°</span>
                    <span>•</span>
                    <span>Lng: {longitude.toFixed(6)}°</span>
                    <span className="ml-auto text-emerald-700 font-sans font-bold flex items-center gap-1">
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> Geo-Tagged Pickup
                    </span>
                  </div>
                ) : (
                  <p className="mt-1 text-[11px] text-amber-700">Please enable device GPS for pickup point geo-tagging.</p>
                )}
              </div>
            )}
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={isFresh} onChange={(e) => setIsFresh(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-emerald-600" />
            I confirm this food is fresh and safe for consumption
          </label>
          <button type="submit" disabled={loading} className="btn-primary w-full">{loading ? 'Submitting...' : 'List for Donation (Notify Admin)'}</button>
        </form>
      )}
    </Modal>
  );
}

import { useState, useEffect, useCallback } from 'react';
import {
  Recycle,
  Utensils,
  MapPin,
  Clock,
  CheckCircle2,
  Package,
  AlertCircle,
  Activity,
  Trash2,
  KeyRound,
  ShieldCheck,
  Lock,
  HeartHandshake,
  Coins,
  Sparkles,
  Filter,
  SlidersHorizontal,
  Building2,
  User,
  Award,
  Camera,
  X,
} from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { Modal } from '@/components/ui/Modal';
import { StatCard, PageHeader, Section } from '@/components/ui/StatCard';
import { Spinner, EmptyState } from '@/components/ui/Spinner';
import { useAuth } from '@/context/AuthContext';
import { supabase, type RecyclableListing, type SurplusFood, type Profile } from '@/lib/supabase';
import { WASTE_TYPES, STATUS_COLORS, formatTimeAgo } from '@/lib/constants';
import { cleanFoodDescription, extractFoodOtp, extractNgoPhoto, embedNgoProof } from '@/lib/foodOtp';
import {
  NGO_CATEGORIES,
  extractNgoCategories,
  formatNgoAddress,
  cleanNgoAddress,
  extractListingCategory,
  extractListingPoints,
  formatListingDescription,
  cleanListingDescription,
  isScrapShop,
  extractShopName,
  extractShopRates,
  extractShopLocation,
  formatScrapShopAddress,
  extractListingScrapMeta,
} from '@/lib/ngoCategories';

export function NgoDashboard() {
  const { profile, refreshProfile } = useAuth();
  const [activeTab, setActiveTab] = useState<'recyclable' | 'food'>('recyclable');
  const [recyclables, setRecyclables] = useState<(RecyclableListing & { citizen: Profile })[]>([]);
  const [foodListings, setFoodListings] = useState<(SurplusFood & { citizen: Profile })[]>([]);
  const [loading, setLoading] = useState(true);

  // Category filter state for recyclables: 'matched' (default) vs 'all'
  const [categoryFilter, setCategoryFilter] = useState<'matched' | 'all'>('matched');

  // NGO Categories / Scrap Shop Price List modal
  const [showEditCategoriesModal, setShowEditCategoriesModal] = useState(false);
  const [editCategories, setEditCategories] = useState<string[]>([]);
  const [editAddress, setEditAddress] = useState('');
  const [editShopName, setEditShopName] = useState('');
  const [editRates, setEditRates] = useState<Record<string, number>>({});
  const [savingCategories, setSavingCategories] = useState(false);

  // Award Points to Citizen Modal state
  const [awardModalItem, setAwardModalItem] = useState<(RecyclableListing & { citizen: Profile }) | null>(null);
  const [awardPointsInput, setAwardPointsInput] = useState<string>('');
  const [awardSubmitting, setAwardSubmitting] = useState(false);

  // OTP Verification Modal state for food donations
  const [otpModalFood, setOtpModalFood] = useState<(SurplusFood & { citizen: Profile }) | null>(null);
  const [enteredOtp, setEnteredOtp] = useState('');
  const [otpError, setOtpError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  // Photo Proof Upload Modal state for food donations
  const [photoProofFood, setPhotoProofFood] = useState<(SurplusFood & { citizen: Profile }) | null>(null);
  const [proofPhotoUrl, setProofPhotoUrl] = useState('');
  const [proofGpsLat, setProofGpsLat] = useState<number | null>(null);
  const [proofGpsLng, setProofGpsLng] = useState<number | null>(null);
  const [proofGpsStatus, setProofGpsStatus] = useState<'idle' | 'detecting' | 'done' | 'error'>('idle');
  const [proofUploading, setProofUploading] = useState(false);
  const [proofSubmitting, setProofSubmitting] = useState(false);

  // Extract NGO / Scrap Shop details registered in address
  const myCategories = extractNgoCategories(profile?.address);
  const scrapShop = isScrapShop(profile?.address);
  const shopName = extractShopName(profile?.address);
  const shopRates = extractShopRates(profile?.address);
  const shopLoc = extractShopLocation(profile?.address);

  useEffect(() => {
    if (profile) {
      setEditCategories(extractNgoCategories(profile.address));
      setEditAddress(cleanNgoAddress(profile.address));
      setEditShopName(extractShopName(profile.address));
      setEditRates(extractShopRates(profile.address));
    }
  }, [profile]);

  const loadData = useCallback(async () => {
    const [recycRes, foodRes] = await Promise.all([
      supabase.from('recyclable_listings').select('*, citizen:profiles!recyclable_listings_citizen_id_fkey(*)').order('created_at', { ascending: false }),
      supabase.from('surplus_food').select('*, citizen:profiles!surplus_food_citizen_id_fkey(*)').order('created_at', { ascending: false }),
    ]);
    setRecyclables((recycRes.data as (RecyclableListing & { citizen: Profile })[]) ?? []);
    setFoodListings(((foodRes.data as (SurplusFood & { citizen: Profile })[]) ?? []).filter(f => f.description !== '[ADMIN_DELETED]'));
    setLoading(false);
  }, []);

  useEffect(() => { loadData(); }, [loadData]);

  useEffect(() => {
    function handleSwitchTab(e: Event) {
      const customEvent = e as CustomEvent<{ tab: string }>;
      const tab = customEvent.detail?.tab;
      if (tab === 'food' && !scrapShop) setActiveTab('food');
      if (tab === 'recyclable' || tab === 'recyclables') setActiveTab('recyclable');
    }
    window.addEventListener('ngo-switch-tab', handleSwitchTab);

    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get('tab');
    if (tabParam === 'food' && !scrapShop) setActiveTab('food');
    if (tabParam === 'recyclable' || tabParam === 'recyclables') setActiveTab('recyclable');

    return () => window.removeEventListener('ngo-switch-tab', handleSwitchTab);
  }, [scrapShop]);

  // Check if a recyclable listing matches this NGO / Scrap Shop
  function isListingMatched(item: RecyclableListing): boolean {
    const meta = extractListingScrapMeta(item.description);
    if (scrapShop) {
      if (meta.mode === 'scrap_shop') {
        return !meta.targetShopId || meta.targetShopId === profile?.id;
      }
      return false;
    }
    if (meta.mode === 'scrap_shop') return false;
    const cat = extractListingCategory(item);
    if (myCategories.includes('scrap shop and dealer') || myCategories.includes('other')) return true;
    return myCategories.includes(cat);
  }

  async function completeScrapShopCollection(item: RecyclableListing & { citizen: Profile }) {
    if (!profile) return;
    const meta = extractListingScrapMeta(item.description);
    const catId = extractListingCategory(item);
    const cleanDesc = cleanListingDescription(item.description);
    const paid = meta.agreedTotal ?? Math.round((item.quantity_kg || 0) * (meta.agreedRate ?? 0));
    const updatedDesc = formatListingDescription(catId, cleanDesc, undefined, {
      mode: 'scrap_shop',
      targetShopId: meta.targetShopId ?? profile.id,
      targetShopName: meta.targetShopName ?? (shopName || profile.full_name),
      agreedRate: meta.agreedRate ?? undefined,
      agreedTotal: meta.agreedTotal ?? undefined,
      paidAmount: paid,
    });
    await supabase
      .from('recyclable_listings')
      .update({ status: 'collected', description: updatedDesc })
      .eq('id', item.id);
    loadData();
  }

  async function updateRecyclable(id: string, status: RecyclableListing['status']) {
    const update: Record<string, unknown> = { status };
    if (status === 'accepted' && profile) update.accepted_by = profile.id;
    await supabase.from('recyclable_listings').update(update).eq('id', id);
    loadData();
  }

  async function updateFood(id: string, status: SurplusFood['status']) {
    const update: Record<string, unknown> = { status };
    if (status === 'accepted' && profile) update.accepted_by = profile.id;
    await supabase.from('surplus_food').update(update).eq('id', id);
    loadData();
  }

  // Handle Awarding Points to Citizen upon collection
  async function handleConfirmAwardPoints(e: React.FormEvent) {
    e.preventDefault();
    if (!awardModalItem || !profile) return;
    setAwardSubmitting(true);

    const pts = parseInt(awardPointsInput, 10) || 0;
    const catId = extractListingCategory(awardModalItem);
    const catObj = NGO_CATEGORIES.find(c => c.id === catId);
    const cleanDesc = cleanListingDescription(awardModalItem.description);
    const updatedDesc = formatListingDescription(catId, cleanDesc, pts);

    // 1. Update listing status to collected with recorded points in description
    await supabase
      .from('recyclable_listings')
      .update({
        status: 'collected',
        accepted_by: profile.id,
        description: updatedDesc,
      })
      .eq('id', awardModalItem.id);

    // 2. Award points directly to citizen profile
    if (pts > 0) {
      try {
        const citizenCurrentPoints = awardModalItem.citizen?.points || 0;
        await supabase
          .from('profiles')
          .update({ points: citizenCurrentPoints + pts })
          .eq('id', awardModalItem.citizen_id);
      } catch (err) {
        console.warn('Profile points update note:', err);
      }

      // 3. Log transaction in rewards table
      try {
        await supabase.from('rewards').insert({
          user_id: awardModalItem.citizen_id,
          points: pts,
          reason: `Sold ${awardModalItem.quantity_kg}kg ${catObj?.label || 'recyclable'} waste to ${profile.full_name}`,
          awarded_by: profile.id,
        });
      } catch (err) {
        console.warn('Rewards log note:', err);
      }
    }

    setAwardSubmitting(false);
    setAwardModalItem(null);
    setAwardPointsInput('');
    loadData();
  }

  // Handle saving updated NGO categories
  async function handleSaveCategories(e: React.FormEvent) {
    e.preventDefault();
    if (!profile) return;
    setSavingCategories(true);
    const formatted = scrapShop
      ? formatScrapShopAddress({
          shopName: editShopName.trim() || shopName || profile.full_name || 'Scrap Shop',
          categories: editCategories,
          rates: editRates,
          address: editAddress,
          location: shopLoc,
        })
      : formatNgoAddress(editCategories, editAddress);
    await supabase.from('profiles').update({ address: formatted }).eq('id', profile.id);
    await refreshProfile();
    setSavingCategories(false);
    setShowEditCategoriesModal(false);
  }

  async function handleVerifyOtpSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!otpModalFood) return;
    setOtpError(null);

    const expectedOtp = extractFoodOtp(otpModalFood.description, otpModalFood.id);
    if (enteredOtp.trim() !== expectedOtp.trim()) {
      setOtpError('Invalid OTP! Please ask the citizen for the 4-digit code shown on their Wastify dashboard.');
      return;
    }

    setVerifying(true);
    await updateFood(otpModalFood.id, 'collected');
    setVerifying(false);
    setOtpModalFood(null);
    setEnteredOtp('');
    setOtpError(null);
  }

  // ======== Photo Proof Upload Helpers ========
  function handleProofPhotoUpload(file: File) {
    setProofUploading(true);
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
          if (width > MAX_WIDTH) { height *= MAX_WIDTH / width; width = MAX_WIDTH; }
        } else {
          if (height > MAX_HEIGHT) { width *= MAX_HEIGHT / height; height = MAX_HEIGHT; }
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, width, height);
          setProofPhotoUrl(canvas.toDataURL('image/jpeg', 0.72));
        } else {
          setProofPhotoUrl(e.target?.result as string || '');
        }
        setProofUploading(false);
      };
      img.src = e.target?.result as string;
    };
    reader.readAsDataURL(file);
  }

  function fetchProofGps() {
    if (!navigator.geolocation) {
      setProofGpsStatus('error');
      return;
    }
    setProofGpsStatus('detecting');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setProofGpsLat(pos.coords.latitude);
        setProofGpsLng(pos.coords.longitude);
        setProofGpsStatus('done');
      },
      () => { setProofGpsStatus('error'); },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  async function handleSubmitPhotoProof(e: React.FormEvent) {
    e.preventDefault();
    if (!photoProofFood || !proofPhotoUrl || proofGpsLat === null || proofGpsLng === null) return;
    setProofSubmitting(true);

    const newDescription = embedNgoProof(photoProofFood.description || '', proofPhotoUrl, proofGpsLat, proofGpsLng);
    await supabase.from('surplus_food').update({ description: newDescription }).eq('id', photoProofFood.id);

    setProofSubmitting(false);
    setPhotoProofFood(null);
    setProofPhotoUrl('');
    setProofGpsLat(null);
    setProofGpsLng(null);
    setProofGpsStatus('idle');
    loadData();
  }

  function openPhotoProofModal(food: SurplusFood & { citizen: Profile }) {
    setPhotoProofFood(food);
    setProofPhotoUrl('');
    setProofGpsLat(null);
    setProofGpsLng(null);
    setProofGpsStatus('idle');
    // Auto-detect GPS when modal opens
    if (navigator.geolocation) {
      setProofGpsStatus('detecting');
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setProofGpsLat(pos.coords.latitude);
          setProofGpsLng(pos.coords.longitude);
          setProofGpsStatus('done');
        },
        () => { setProofGpsStatus('error'); },
        { enableHighAccuracy: true, timeout: 10000 }
      );
    }
  }

  if (!profile) return <Spinner label="Loading..." />;

  const matchedRecyclables = recyclables.filter(isListingMatched);
  const displayRecyclables = categoryFilter === 'matched' ? matchedRecyclables : recyclables;
  const availableMatched = matchedRecyclables.filter(r => r.status === 'available').length;

  const availableRecyc = recyclables.filter(r => r.status === 'available').length;
  const collectedRecyc = recyclables.filter(r => r.status === 'collected').length;
  const availableFood = foodListings.filter(f => f.status === 'available').length;
  const collectedFood = foodListings.filter(f => f.status === 'collected').length;

  return (
    <DashboardLayout>
      <PageHeader
        title={
          scrapShop
            ? `🏪 ${shopName || 'Scrap Shop'} (Owner: ${profile.full_name || 'Partner'})`
            : `NGO / Scrap Dealer: ${profile.full_name || 'Partner'}`
        }
        subtitle={
          scrapShop
            ? `Address: ${cleanNgoAddress(profile.address) || 'N/A'}${shopLoc ? ` • Location: ${shopLoc}` : ''}`
            : 'Collect citizen recyclable waste, purchase scrap materials, and award reward points.'
        }
      />

      {/* Specialization Categories Card */}
      <div className="rounded-2xl border-2 border-emerald-500/30 bg-gradient-to-r from-emerald-50/90 via-teal-50/50 to-emerald-50/90 p-4 shadow-xs mb-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-600 text-white text-xs">
                <Building2 className="h-4 w-4" />
              </span>
              <h3 className="text-sm font-bold text-emerald-950">
                {scrapShop
                  ? `Scrap Shop Categories & Price List (${myCategories.length})`
                  : `Registered Waste Specializations (${myCategories.length})`}
              </h3>
            </div>
            <p className="text-xs text-emerald-800 mt-1 leading-snug">
              You will automatically receive targeted notifications when citizens sell waste in these categories:
            </p>
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {myCategories.map((catId) => {
                const catObj = NGO_CATEGORIES.find(c => c.id === catId);
                const rate = shopRates[catId];
                return (
                  <span
                    key={catId}
                    className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-xs font-bold text-emerald-900 border border-emerald-200 shadow-xs"
                  >
                    <span>{catObj?.icon || '♻️'}</span>
                    <span>{catObj?.label || catId}</span>
                    {scrapShop && rate !== undefined && (
                      <span className="ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-extrabold text-amber-900">
                        ₹{rate}/kg
                      </span>
                    )}
                  </span>
                );
              })}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowEditCategoriesModal(true)}
            className="self-start sm:self-center shrink-0 rounded-xl bg-white border border-emerald-300 px-3.5 py-2 text-xs font-bold text-emerald-800 shadow-xs hover:bg-emerald-50 transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-emerald-600" />
            <span>{scrapShop ? 'Edit Categories & Prices' : 'Edit Categories'}</span>
          </button>
        </div>
      </div>

      {/* Stats */}
      <div className={`grid grid-cols-2 gap-4 ${scrapShop ? 'lg:grid-cols-2' : 'lg:grid-cols-4'}`}>
        <StatCard icon={Coins} label="Matching Sell Requests" value={availableMatched} color="teal" />
        <StatCard icon={CheckCircle2} label="Waste Collected" value={collectedRecyc} color="green" />
        {!scrapShop && (
          <>
            <StatCard icon={Utensils} label="Available Food Donations" value={availableFood} color="orange" />
            <StatCard icon={CheckCircle2} label="Food Rescued" value={collectedFood} color="green" />
          </>
        )}
      </div>

      {/* Tabs */}
      <div className="mt-8 flex gap-1 border-b border-slate-200 overflow-x-auto">
        {(scrapShop
          ? [{ id: 'recyclable', label: `🏪 Scrap Collection Requests (${availableMatched})` }]
          : [
              { id: 'recyclable', label: `💰 Citizen Waste Sell Requests (${availableRecyc})` },
              { id: 'food', label: `🍲 Surplus Food Donations (${availableFood})` },
            ]
        ).map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id as typeof activeTab)}
            className={`border-b-2 px-4 py-2.5 text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === tab.id ? 'border-emerald-600 text-emerald-700 font-bold' : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {loading ? (
        <Spinner label="Loading listings..." />
      ) : (
        <div className="mt-6">
          {activeTab === 'recyclable' && (
            <div className="space-y-4">
              {/* Category Filter and Notification Bar */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3 rounded-2xl border border-slate-200 shadow-xs">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-bold text-slate-600 flex items-center gap-1 mr-1">
                    <Filter className="h-3.5 w-3.5 text-emerald-600" /> Filter:
                  </span>
                  <button
                    type="button"
                    onClick={() => setCategoryFilter('matched')}
                    className={`rounded-xl px-3 py-1.5 text-xs font-bold transition-all cursor-pointer ${
                      categoryFilter === 'matched'
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    🎯 Matching My Specialization ({matchedRecyclables.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setCategoryFilter('all')}
                    className={`rounded-xl px-3 py-1.5 text-xs font-bold transition-all cursor-pointer ${
                      categoryFilter === 'all'
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    🌐 All Requests ({recyclables.length})
                  </button>
                </div>
                {availableMatched > 0 && (
                  <span className="text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-xl self-start sm:self-auto">
                    🔔 {availableMatched} request{availableMatched > 1 ? 's' : ''} matching your categories!
                  </span>
                )}
              </div>

              {displayRecyclables.length === 0 ? (
                <EmptyState
                  icon={<Recycle className="h-10 w-10 text-emerald-600" />}
                  title={categoryFilter === 'matched' ? "No requests matching your categories right now" : "No recyclable listings"}
                  message={
                    categoryFilter === 'matched'
                      ? "When citizens list waste in your registered categories, they will appear here. You can also switch to 'All Requests' above."
                      : "Citizen recyclable listings will appear here for pickup."
                  }
                />
              ) : (
                <div className="grid gap-4 sm:grid-cols-2">
                  {displayRecyclables.map((item) => {
                    const catId = extractListingCategory(item);
                    const catObj = NGO_CATEGORIES.find(c => c.id === catId) || {
                      id: catId,
                      label: catId.toUpperCase(),
                      icon: '♻️',
                      suggestedRate: 10,
                      description: '',
                    };
                    const isMatched = isListingMatched(item);
                    const cleanDesc = cleanListingDescription(item.description);
                    const awardedPts = extractListingPoints(item.description);
                    const scrapMeta = extractListingScrapMeta(item.description);
                    const isLockedByOther =
                      (item.status === 'accepted' && item.accepted_by && item.accepted_by !== profile.id) ||
                      (scrapMeta.mode === 'scrap_shop' && scrapMeta.targetShopId && scrapMeta.targetShopId !== profile.id);

                    let statusBadgeLabel = item.status;
                    let statusBadgeClass = STATUS_COLORS[item.status] || 'bg-slate-100 text-slate-700';
                    if (item.status === 'available') {
                      statusBadgeLabel = 'Available for Pickup';
                      statusBadgeClass = 'bg-teal-100 text-teal-800 border-teal-200';
                    } else if (item.status === 'accepted') {
                      statusBadgeLabel = item.accepted_by === profile.id ? 'Assigned to You' : 'Accepted';
                      statusBadgeClass = 'bg-blue-100 text-blue-800 border-blue-200';
                    } else if (item.status === 'collected') {
                      statusBadgeLabel = 'Collected & Points Awarded';
                      statusBadgeClass = 'bg-emerald-100 text-emerald-800 border-emerald-200';
                    }

                    return (
                      <div
                        key={item.id}
                        className={`card-hover rounded-2xl border p-5 shadow-xs transition-all bg-white ${
                          isMatched ? 'border-emerald-300 ring-1 ring-emerald-200/60' : 'border-slate-200'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <span className="text-2xl">{catObj.icon}</span>
                            <div>
                              <p className="text-sm font-bold text-slate-900">{catObj.label}</p>
                              <p className="text-xs text-slate-400">
                                Seller: <strong>{item.citizen?.full_name ?? 'Citizen'}</strong> · {formatTimeAgo(item.created_at)}
                              </p>
                            </div>
                          </div>
                          <span className={`badge font-semibold ${statusBadgeClass}`}>{statusBadgeLabel}</span>
                        </div>

                        {/* Match indicator pill */}
                        {isMatched && (
                          <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg bg-emerald-100/90 text-emerald-900 border border-emerald-300 px-2.5 py-0.5 text-[11px] font-bold">
                            <span>🎯 Matches your category: {catObj.label}</span>
                          </div>
                        )}

                        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                          <span className="badge bg-slate-100 text-slate-900 font-bold py-1 px-2.5">
                            ⚖️ {item.quantity_kg > 0 ? `${item.quantity_kg} kg` : 'Quantity not specified'}
                          </span>
                          {scrapMeta.mode === 'scrap_shop' ? (
                            <span className="badge bg-amber-50 text-amber-900 border border-amber-200 font-bold py-1 px-2.5">
                              💵 ₹{scrapMeta.agreedRate ?? 0}/kg • Total ₹{scrapMeta.agreedTotal ?? 0}
                            </span>
                          ) : (
                            <span className="badge bg-amber-50 text-amber-900 border border-amber-200 font-semibold py-1 px-2.5">
                              💰 Standard Rate: ~{catObj.suggestedRate} pts/kg
                            </span>
                          )}
                        </div>

                        {item.photo_url && (
                          <img src={item.photo_url} alt={catObj.label} className="mt-2.5 h-36 w-full rounded-xl object-cover border border-slate-200" />
                        )}

                        {cleanDesc && (
                          <p className="mt-2.5 text-xs text-slate-600 bg-slate-50 p-2.5 rounded-xl italic">
                            "{cleanDesc}"
                          </p>
                        )}

                        {item.address && (
                          <div className="mt-2.5 flex items-center gap-1.5 text-xs text-slate-600">
                            <MapPin className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                            <span className="truncate">{item.address}</span>
                          </div>
                        )}

                        {item.latitude && item.longitude && (
                          <div className="mt-1 text-[10px] text-slate-400 font-mono pl-5">
                            GPS Coordinates: {item.latitude.toFixed(5)}°, {item.longitude.toFixed(5)}°
                          </div>
                        )}

                        {/* Action Buttons */}
                        <div className="mt-4 pt-3 border-t border-slate-100">
                          {isLockedByOther && item.status !== 'collected' ? (
                            <div className="rounded-xl border border-slate-200 bg-slate-100 px-3 py-2 text-center text-xs font-bold text-slate-600">
                              🔒 Locked / Assigned to Selected Scrap Shop
                            </div>
                          ) : (
                            <>
                              {item.status === 'available' && (
                                <button
                                  type="button"
                                  onClick={() => updateRecyclable(item.id, 'accepted')}
                                  className="btn-primary text-xs w-full py-2.5 flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
                                >
                                  <CheckCircle2 className="h-4 w-4" />
                                  <span>
                                    {scrapMeta.mode === 'scrap_shop'
                                      ? 'Accept Request & Lock Listing'
                                      : 'Accept & Schedule Pickup'}
                                  </span>
                                </button>
                              )}

                              {item.status === 'accepted' && scrapMeta.mode === 'scrap_shop' && (
                                <button
                                  type="button"
                                  onClick={() => completeScrapShopCollection(item)}
                                  className="btn-primary text-xs w-full py-2.5 flex items-center justify-center gap-1.5 bg-gradient-to-r from-emerald-600 to-teal-600 shadow-xs cursor-pointer"
                                >
                                  <CheckCircle2 className="h-4 w-4" />
                                  <span>Mark Completed (Paid ₹{scrapMeta.agreedTotal ?? 0})</span>
                                </button>
                              )}

                              {item.status === 'accepted' && scrapMeta.mode !== 'scrap_shop' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAwardModalItem(item);
                                    const defaultPts = Math.round((item.quantity_kg || 1) * catObj.suggestedRate);
                                    setAwardPointsInput(defaultPts > 0 ? defaultPts.toString() : '50');
                                  }}
                                  className="btn-primary text-xs w-full py-2.5 flex items-center justify-center gap-1.5 bg-gradient-to-r from-emerald-600 to-teal-600 shadow-xs cursor-pointer"
                                >
                                  <Coins className="h-4 w-4" />
                                  <span>Collect & Award Points to Citizen</span>
                                </button>
                              )}
                            </>
                          )}

                          {item.status === 'collected' && (
                            <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 flex items-center justify-between text-xs font-semibold text-emerald-900">
                              <span className="flex items-center gap-1.5">
                                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                                {scrapMeta.mode === 'scrap_shop'
                                  ? `Completed • Paid ₹${scrapMeta.paidAmount ?? scrapMeta.agreedTotal ?? 0}`
                                  : 'Waste Collected & Verified'}
                              </span>
                              {awardedPts > 0 && (
                                <span className="font-mono font-black text-xs text-emerald-800 bg-white px-2 py-0.5 rounded-md border border-emerald-200">
                                  +{awardedPts} Points Credited
                                </span>
                              )}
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

          {activeTab === 'food' && !scrapShop && (
            <div>
              {foodListings.length === 0 ? (
                <EmptyState icon={<Utensils className="h-10 w-10" />} title="No food donations" message="Citizen surplus food listings will appear here." />
              ) : (
                <div className="grid gap-4 sm:grid-cols-2">
                  {foodListings.map((food) => {
                    const cleanDesc = cleanFoodDescription(food.description);
                    const isAssignedToMe = food.accepted_by === profile.id;

                    let statusBadgeLabel = food.status;
                    let statusBadgeClass = STATUS_COLORS[food.status];
                    if (food.status === 'accepted') {
                      statusBadgeLabel = isAssignedToMe ? 'Assigned to You' : 'Assigned';
                      statusBadgeClass = 'bg-blue-100 text-blue-800 border-blue-200';
                    } else if (food.status === 'collected') {
                      statusBadgeLabel = 'Collected / Done';
                      statusBadgeClass = 'bg-emerald-100 text-emerald-800 border-emerald-200';
                    }

                    return (
                      <div key={food.id} className="card-hover rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
                        <div className="flex items-start justify-between">
                          <div className="flex items-center gap-2">
                            <Utensils className="h-4 w-4 text-orange-500" />
                            <div>
                              <p className="text-sm font-semibold text-slate-900">{food.food_type}</p>
                              <p className="text-xs text-slate-400">by {food.citizen?.full_name ?? 'Citizen'} · {formatTimeAgo(food.created_at)}</p>
                            </div>
                          </div>
                          <span className={`badge border font-semibold ${statusBadgeClass}`}>
                            {statusBadgeLabel}
                          </span>
                        </div>

                        {food.quantity && <p className="mt-2 text-sm text-slate-600 font-medium">Quantity: {food.quantity}</p>}
                        {cleanDesc && <p className="mt-1 text-sm text-slate-500 italic">"{cleanDesc}"</p>}
                        {food.preparation_time && (
                          <div className="mt-2 flex items-center gap-1 text-xs text-slate-400">
                            <Clock className="h-3 w-3" /> Prepared: {new Date(food.preparation_time).toLocaleString()}
                          </div>
                        )}
                        {food.address && (
                          <div className="mt-2 flex items-center gap-1.5 text-xs text-emerald-800 font-medium">
                            <MapPin className="h-3.5 w-3.5 text-emerald-600 shrink-0" /> {food.address}
                          </div>
                        )}
                        {food.latitude && food.longitude && (
                          <div className="mt-1 text-[11px] text-slate-400 font-mono pl-5">
                            GPS: {food.latitude.toFixed(5)}, {food.longitude.toFixed(5)}
                          </div>
                        )}

                        {/* Action buttons */}
                        <div className="mt-4 pt-3 border-t border-slate-100">
                          {food.status === 'available' && (
                            <div className="flex gap-2">
                              <button onClick={() => updateFood(food.id, 'accepted')} className="btn-primary text-xs">
                                Accept & Assign to Me
                              </button>
                              <button onClick={() => updateFood(food.id, 'rejected')} className="btn-danger text-xs">
                                Reject
                              </button>
                            </div>
                          )}

                          {food.status === 'accepted' && (
                            <div className="space-y-2">
                              {extractNgoPhoto(food.description) ? (
                                <>
                                  {/* Photo proof already uploaded — show preview and OTP button */}
                                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-2.5 space-y-2">
                                    <p className="text-[11px] font-bold text-emerald-900 flex items-center gap-1.5">
                                      <Camera className="h-3.5 w-3.5 text-emerald-700" />
                                      📸 Photo Proof Uploaded — Waiting for Citizen OTP
                                    </p>
                                    <img
                                      src={extractNgoPhoto(food.description)!}
                                      alt="Pickup proof"
                                      className="rounded-lg w-full max-h-40 object-cover border border-emerald-200"
                                    />
                                  </div>
                                  <button
                                    onClick={() => {
                                      setOtpModalFood(food);
                                      setEnteredOtp('');
                                      setOtpError(null);
                                    }}
                                    className="btn-primary text-xs py-2 px-3 w-full justify-center flex items-center gap-1.5 shadow-sm cursor-pointer"
                                  >
                                    <KeyRound className="h-4 w-4" />
                                    <span>Enter Citizen OTP to Complete</span>
                                  </button>
                                </>
                              ) : (
                                <>
                                  {/* No photo proof yet — show upload button */}
                                  <button
                                    onClick={() => openPhotoProofModal(food)}
                                    className="btn-primary text-xs py-2 px-3 w-full justify-center flex items-center gap-1.5 shadow-sm cursor-pointer bg-gradient-to-r from-blue-600 to-indigo-600"
                                  >
                                    <Camera className="h-4 w-4" />
                                    <span>Upload Pickup Photo Proof</span>
                                  </button>
                                  <p className="text-[11px] text-slate-400 text-center">
                                    Take a photo at the pickup location to verify your arrival
                                  </p>
                                </>
                              )}
                            </div>
                          )}

                          {food.status === 'collected' && (
                            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 flex items-center gap-2 text-xs font-semibold text-emerald-800">
                              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                              <span>Food successfully collected & verified via Citizen OTP</span>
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
        </div>
      )}

      {/* Award Points to Citizen Modal */}
      {awardModalItem && (
        <Modal
          open={Boolean(awardModalItem)}
          onClose={() => setAwardModalItem(null)}
          title="Award Reward Points to Citizen for Waste Collection"
        >
          <form onSubmit={handleConfirmAwardPoints} className="space-y-4">
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs text-emerald-950 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-sm text-emerald-900">
                  {extractListingCategory(awardModalItem).toUpperCase()} Waste Collection
                </span>
                <span className="badge bg-emerald-200 text-emerald-900 font-bold">
                  {awardModalItem.quantity_kg > 0 ? `${awardModalItem.quantity_kg} kg` : 'Quantity Item'}
                </span>
              </div>
              <p>
                Selling Citizen: <strong>{awardModalItem.citizen?.full_name || 'Citizen'}</strong>
              </p>
              <p className="text-slate-600">
                📍 {awardModalItem.address}
              </p>
            </div>

            <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-3 text-xs text-amber-900 leading-relaxed">
              🪙 <strong>Citizen Points Reward:</strong> As the purchasing scrap dealer / NGO partner, enter the reward points you are granting to the citizen in return for this collected waste material.
            </div>

            <div>
              <label className="label">Reward Points to Credit Citizen</label>
              <div className="relative">
                <input
                  type="number"
                  min="1"
                  required
                  value={awardPointsInput}
                  onChange={(e) => setAwardPointsInput(e.target.value)}
                  className="input font-mono text-xl font-bold pl-10"
                  placeholder="e.g. 100"
                />
                <Coins className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-amber-600" />
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                Points will be instantly credited to the citizen's balance and reflected on their leaderboard and rewards dashboard.
              </p>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAwardModalItem(null)}
                className="btn-secondary flex-1 justify-center text-xs"
                disabled={awardSubmitting}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={awardSubmitting || !awardPointsInput}
                className="btn-primary flex-1 justify-center text-xs flex items-center gap-1.5 shadow-sm"
              >
                <Award className="h-4 w-4" />
                <span>{awardSubmitting ? 'Crediting...' : 'Confirm & Credit Points'}</span>
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Edit Specialization Categories / Price List Modal */}
      {showEditCategoriesModal && (
        <Modal
          open={showEditCategoriesModal}
          onClose={() => setShowEditCategoriesModal(false)}
          title={scrapShop ? 'Manage Scrap Shop Categories & Price List (₹/kg)' : 'Manage NGO / Scrap Dealer Specializations'}
        >
          <form onSubmit={handleSaveCategories} className="space-y-4">
            {scrapShop && (
              <div>
                <label className="label">Shop Name</label>
                <input
                  type="text"
                  required
                  value={editShopName}
                  onChange={(e) => setEditShopName(e.target.value)}
                  className="input"
                  placeholder="e.g. Sharma Scrap Center"
                />
              </div>
            )}

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="label mb-0">
                  {scrapShop ? `Categories & Rates (${editCategories.length})` : `Select Categories You Collect (${editCategories.length})`}
                </label>
                <div className="flex gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() =>
                      setEditCategories(
                        (scrapShop ? NGO_CATEGORIES.filter((c) => c.id !== 'food') : NGO_CATEGORIES).map((c) => c.id)
                      )
                    }
                    className="text-emerald-700 font-bold hover:underline cursor-pointer"
                  >
                    Select All
                  </button>
                  <span>•</span>
                  <button
                    type="button"
                    onClick={() => setEditCategories([])}
                    className="text-slate-500 hover:underline cursor-pointer"
                  >
                    Clear All
                  </button>
                </div>
              </div>

              {scrapShop ? (
                <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                  {NGO_CATEGORIES.filter((c) => c.id !== 'food').map((cat) => {
                    const isSelected = editCategories.includes(cat.id);
                    return (
                      <div
                        key={cat.id}
                        className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                          isSelected
                            ? 'border-emerald-500 bg-emerald-50/40'
                            : 'border-slate-200 bg-white opacity-80'
                        }`}
                      >
                        <label className="flex items-center gap-2 cursor-pointer flex-1 min-w-0">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => {
                              if (isSelected) {
                                setEditCategories(editCategories.filter((c) => c !== cat.id));
                              } else {
                                setEditCategories([...editCategories, cat.id]);
                              }
                            }}
                            className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                          />
                          <span>{cat.icon}</span>
                          <span className="truncate font-semibold text-slate-800">{cat.label}</span>
                        </label>
                        {isSelected && (
                          <div className="flex items-center gap-1 shrink-0">
                            <span className="text-xs font-bold text-emerald-700">₹</span>
                            <input
                              type="number"
                              min="0"
                              step="1"
                              value={editRates[cat.id] ?? cat.suggestedRate}
                              onChange={(e) =>
                                setEditRates((prev) => ({
                                  ...prev,
                                  [cat.id]: Math.max(0, Number(e.target.value) || 0),
                                }))
                              }
                              className="w-16 rounded-lg border border-amber-300 bg-white px-2 py-1 text-right text-xs font-bold text-slate-900 focus:border-emerald-600 focus:outline-none"
                            />
                            <span className="text-[11px] text-slate-500 font-medium">/kg</span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-1.5 max-h-56 overflow-y-auto pr-1">
                  {NGO_CATEGORIES.map((cat) => {
                    const isSelected = editCategories.includes(cat.id);
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => {
                          if (isSelected) {
                            setEditCategories(editCategories.filter(c => c !== cat.id));
                          } else {
                            setEditCategories([...editCategories, cat.id]);
                          }
                        }}
                        className={`flex items-center gap-1.5 rounded-xl border p-2 text-left text-xs transition-all cursor-pointer ${
                          isSelected
                            ? 'border-emerald-600 bg-emerald-600 text-white font-bold shadow-xs'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                        }`}
                      >
                        <span>{cat.icon}</span>
                        <span className="truncate">{cat.label}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div>
              <label className="label">Shop / Office Address</label>
              <input
                type="text"
                value={editAddress}
                onChange={(e) => setEditAddress(e.target.value)}
                className="input"
                placeholder="e.g. Shop 42, Kabadi Market, Sector 12"
              />
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowEditCategoriesModal(false)}
                className="btn-secondary flex-1"
                disabled={savingCategories}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingCategories || editCategories.length === 0}
                className="btn-primary flex-1"
              >
                {savingCategories ? 'Saving...' : 'Save Specializations'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Citizen OTP Verification Modal for Food Rescue */}
      {otpModalFood && (
        <Modal
          open={Boolean(otpModalFood)}
          onClose={() => { setOtpModalFood(null); setOtpError(null); }}
          title="Verify Citizen OTP & Complete Collection"
        >
          <form onSubmit={handleVerifyOtpSubmit} className="space-y-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700 space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-900 text-sm">{otpModalFood.food_type}</span>
                <span className="badge bg-amber-100 text-amber-800 font-semibold">{otpModalFood.quantity || 'N/A'}</span>
              </div>
              <p>Donor: <strong className="text-slate-900">{otpModalFood.citizen?.full_name || 'Citizen'}</strong></p>
              <p className="text-emerald-800 font-medium">📍 {otpModalFood.address}</p>
            </div>

            <div className="rounded-xl border border-blue-200 bg-blue-50/80 p-3.5 text-xs text-blue-900 leading-relaxed">
              <p className="font-bold flex items-center gap-1 text-blue-950 mb-1">
                <Lock className="h-3.5 w-3.5 text-blue-700" />
                Citizen Verification Required
              </p>
              Please collect the physical food package and ask the citizen (<strong>{otpModalFood.citizen?.full_name || 'Donor'}</strong>) for the <strong>4-digit Pickup Verification OTP</strong> displayed on their Wastify dashboard.
            </div>

            {otpError && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700 flex items-center gap-2">
                <AlertCircle className="h-4 w-4 text-red-600 shrink-0" />
                <span>{otpError}</span>
              </div>
            )}

            <div>
              <label className="label text-center block mb-1">Enter 4-Digit Citizen OTP</label>
              <input
                type="text"
                maxLength={6}
                value={enteredOtp}
                onChange={(e) => setEnteredOtp(e.target.value.replace(/\D/g, ''))}
                placeholder="• • • •"
                required
                autoFocus
                className="input text-center font-mono text-2xl tracking-widest font-black py-2.5 max-w-[200px] mx-auto block"
              />
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setOtpModalFood(null)}
                className="btn-secondary flex-1 justify-center text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={enteredOtp.length < 4 || verifying}
                className="btn-primary flex-1 justify-center text-xs flex items-center gap-1.5"
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>{verifying ? 'Verifying...' : 'Verify OTP & Complete'}</span>
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Photo Proof Upload Modal for Food Pickup */}
      {photoProofFood && (
        <Modal
          open={Boolean(photoProofFood)}
          onClose={() => setPhotoProofFood(null)}
          title="Upload Pickup Photo Proof"
        >
          <form onSubmit={handleSubmitPhotoProof} className="space-y-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700 space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-900 text-sm">{photoProofFood.food_type}</span>
                <span className="badge bg-amber-100 text-amber-800 font-semibold">{photoProofFood.quantity || 'N/A'}</span>
              </div>
              <p>Donor: <strong className="text-slate-900">{photoProofFood.citizen?.full_name || 'Citizen'}</strong></p>
              <p className="text-emerald-800 font-medium">📍 {photoProofFood.address}</p>
            </div>

            <div className="rounded-xl border border-blue-200 bg-blue-50/80 p-3.5 text-xs text-blue-900 leading-relaxed">
              <p className="font-bold flex items-center gap-1 text-blue-950 mb-1">
                <Camera className="h-3.5 w-3.5 text-blue-700" />
                Photo Proof Required
              </p>
              Take a photo at the pickup location to verify your arrival. Your GPS location will be captured automatically.
            </div>

            {/* Photo Upload */}
            <div>
              <label className="label">Pickup Photo</label>
              {proofPhotoUrl ? (
                <div className="relative">
                  <img src={proofPhotoUrl} alt="Proof" className="rounded-xl w-full max-h-48 object-cover border border-slate-200" />
                  <button
                    type="button"
                    onClick={() => setProofPhotoUrl('')}
                    className="absolute top-2 right-2 bg-white/90 rounded-full p-1 shadow cursor-pointer hover:bg-red-50"
                  >
                    <X className="h-4 w-4 text-red-600" />
                  </button>
                </div>
              ) : (
                <label className="flex flex-col items-center justify-center w-full h-32 border-2 border-dashed border-slate-300 rounded-xl cursor-pointer hover:border-blue-400 hover:bg-blue-50/30 transition-colors">
                  <Camera className="h-8 w-8 text-slate-400 mb-1" />
                  <span className="text-xs text-slate-500 font-medium">
                    {proofUploading ? 'Compressing...' : 'Click to upload photo'}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleProofPhotoUpload(f);
                    }}
                  />
                </label>
              )}
            </div>

            {/* GPS Location */}
            <div>
              <label className="label">GPS Location</label>
              {proofGpsStatus === 'detecting' && (
                <div className="flex items-center gap-2 text-xs text-blue-700 bg-blue-50 rounded-xl p-2.5 border border-blue-200">
                  <Activity className="h-4 w-4 animate-pulse" />
                  <span>Detecting your GPS location...</span>
                </div>
              )}
              {proofGpsStatus === 'done' && proofGpsLat !== null && proofGpsLng !== null && (
                <div className="flex items-center gap-2 text-xs text-emerald-800 bg-emerald-50 rounded-xl p-2.5 border border-emerald-200">
                  <MapPin className="h-4 w-4 text-emerald-600" />
                  <span className="font-mono font-semibold">{proofGpsLat.toFixed(5)}, {proofGpsLng.toFixed(5)}</span>
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 ml-auto" />
                </div>
              )}
              {proofGpsStatus === 'error' && (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-xs text-red-700 bg-red-50 rounded-xl p-2.5 border border-red-200">
                    <AlertCircle className="h-4 w-4 text-red-600" />
                    <span>Could not detect GPS. Please enable location access.</span>
                  </div>
                  <button
                    type="button"
                    onClick={fetchProofGps}
                    className="btn-secondary text-xs w-full justify-center cursor-pointer"
                  >
                    Retry GPS Detection
                  </button>
                </div>
              )}
              {proofGpsStatus === 'idle' && (
                <button
                  type="button"
                  onClick={fetchProofGps}
                  className="btn-secondary text-xs w-full justify-center flex items-center gap-1.5 cursor-pointer"
                >
                  <MapPin className="h-4 w-4" />
                  <span>Detect GPS Location</span>
                </button>
              )}
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPhotoProofFood(null)}
                className="btn-secondary flex-1 justify-center text-xs"
                disabled={proofSubmitting}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={proofSubmitting || !proofPhotoUrl || proofGpsLat === null || proofGpsLng === null}
                className="btn-primary flex-1 justify-center text-xs flex items-center gap-1.5"
              >
                <Camera className="h-4 w-4" />
                <span>{proofSubmitting ? 'Uploading...' : 'Submit Photo Proof'}</span>
              </button>
            </div>
          </form>
        </Modal>
      )}
    </DashboardLayout>
  );
}

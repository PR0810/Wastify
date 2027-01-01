import { useState, useEffect } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import {
  Mail,
  User,
  ArrowLeft,
  AlertCircle,
  Eye,
  EyeOff,
  Calendar,
  Sparkles,
  MapPin,
  Loader2,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { ROLES } from '@/lib/constants';
import { NGO_CATEGORIES, formatScrapShopAddress } from '@/lib/ngoCategories';
import type { Profile } from '@/lib/supabase';

interface SlantedAuthCardProps {
  initialMode?: 'signin' | 'signup';
}

export function SlantedAuthCard({ initialMode = 'signin' }: SlantedAuthCardProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const { signIn, signUp, authError, clearAuthError } = useAuth();
  const { t } = useLanguage();

  const [isSignUp, setIsSignUp] = useState(initialMode === 'signup');

  // Keep state synced with route if user navigates back/forward
  useEffect(() => {
    setIsSignUp(location.pathname === '/signup');
  }, [location.pathname]);

  // Login form state
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  // Sign up form state
  const [fullName, setFullName] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [showSignupPassword, setShowSignupPassword] = useState(false);
  const [role, setRole] = useState<Profile['role']>('citizen');
  const [accountType, setAccountType] = useState<'citizen' | 'ngo' | 'scrap_shop' | 'driver' | 'admin'>('citizen');
  const [shopName, setShopName] = useState('');
  const [shopLocation, setShopLocation] = useState('');
  const [detectingShopLoc, setDetectingShopLoc] = useState(false);
  const [shopRates, setShopRates] = useState<Record<string, number>>(() => {
    const defaults: Record<string, number> = {};
    NGO_CATEGORIES.forEach((c) => {
      defaults[c.id] = c.suggestedRate;
    });
    return defaults;
  });
  const [age, setAge] = useState('');
  const [ngoCategories, setNgoCategories] = useState<string[]>(['plastic', 'paper', 'scrap shop and dealer']);
  const [ngoAddress, setNgoAddress] = useState('');
  const [ngoPhone, setNgoPhone] = useState('');
  const [signupLoading, setSignupLoading] = useState(false);
  const [signupError, setSignupError] = useState<string | null>(null);

  // Toggle modes and sync route
  function toggleToSignUp() {
    setIsSignUp(true);
    setLoginError(null);
    window.history.replaceState(null, '', '/signup');
  }

  function toggleToSignIn() {
    setIsSignUp(false);
    setSignupError(null);
    window.history.replaceState(null, '', '/signin');
  }

  // Handle Login
  async function handleLoginSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoginError(null);
    setLoginLoading(true);
    const { error } = await signIn(loginEmail, loginPassword);
    setLoginLoading(false);
    if (error) {
      setLoginError(error);
    } else {
      navigate('/app');
    }
  }

  function handleDetectShopLocation() {
    if (!navigator.geolocation) {
      setSignupError('GPS is not supported on this browser.');
      return;
    }
    setDetectingShopLoc(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        try {
          const res = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`,
            { headers: { 'Accept-Language': 'en' } }
          );
          if (res.ok) {
            const data = await res.json();
            const shortAddr = data.display_name ? String(data.display_name).split(',').slice(0, 3).join(',') : '';
            setShopLocation(`${shortAddr || 'GPS'} (${lat.toFixed(4)}, ${lng.toFixed(4)})`);
          } else {
            setShopLocation(`${lat.toFixed(5)}, ${lng.toFixed(5)}`);
          }
        } catch {
          setShopLocation(`${lat.toFixed(5)}, ${lng.toFixed(5)}`);
        }
        setDetectingShopLoc(false);
      },
      () => {
        setDetectingShopLoc(false);
        setSignupError('Could not detect GPS location. Please enter your shop location manually.');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  // Handle Sign Up
  async function handleSignUpSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSignupError(null);

    if (signupPassword.length < 6) {
      setSignupError('Password must be at least 6 characters long.');
      return;
    }

    const ageNum = accountType === 'citizen' ? parseInt(age) : undefined;
    if (accountType === 'citizen' && (!ageNum || ageNum < 1 || ageNum > 120)) {
      setSignupError('Please enter a valid age (1-120).');
      return;
    }

    setSignupLoading(true);
    if ((accountType === 'ngo' || accountType === 'scrap_shop') && ngoCategories.length === 0) {
      setSignupError('Please select at least one waste category.');
      return;
    }
    if (accountType === 'scrap_shop') {
      if (!shopName.trim()) {
        setSignupError('Please enter your Scrap Shop Name.');
        return;
      }
      if (!ngoPhone.trim()) {
        setSignupError('Please enter your Mobile Number.');
        return;
      }
      if (!ngoAddress.trim()) {
        setSignupError('Please enter your Shop Address.');
        return;
      }
    }
    const finalAddress =
      accountType === 'scrap_shop'
        ? formatScrapShopAddress({
            shopName,
            categories: ngoCategories,
            rates: shopRates,
            address: ngoAddress,
            location: shopLocation,
          })
        : accountType === 'ngo'
          ? ngoAddress
          : undefined;

    setSignupLoading(true);
    const { error } = await signUp(
      signupEmail,
      signupPassword,
      fullName,
      role,
      ageNum,
      accountType === 'ngo' || accountType === 'scrap_shop' ? ngoCategories : undefined,
      finalAddress,
      accountType === 'ngo' || accountType === 'scrap_shop' ? ngoPhone : undefined
    );
    setSignupLoading(false);
    if (error) {
      setSignupError(error);
    } else {
      setIsSignUp(false);
      window.history.replaceState(null, '', '/signin');
      setLoginEmail(signupEmail);
      setLoginPassword(signupPassword);
      setLoginError(null);
      alert('Account created successfully! Click Login to proceed.');
    }
  }

  // Quick Demo credentials auto-fill
  function fillDemo(email: string) {
    setLoginEmail(email);
    setLoginPassword('password123');
    setLoginError(null);
  }

  return (
    <div className="relative min-h-screen flex flex-col justify-center items-center bg-slate-900 px-4 py-8 overflow-x-hidden selection:bg-emerald-500 selection:text-white">
      {/* Background ambient subtle glow */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-32 left-1/4 h-96 w-96 rounded-full bg-emerald-500/15 blur-3xl" />
        <div className="absolute -bottom-32 right-1/4 h-96 w-96 rounded-full bg-teal-500/15 blur-3xl" />
      </div>

      {/* Top bar */}
      <div className="relative z-20 w-full max-w-[880px] mb-4 flex items-center justify-between gap-2">
        <LanguageSwitcher />
        <Link
          to="/"
          className="group inline-flex items-center gap-2 rounded-full border border-slate-700/80 bg-slate-800/80 px-4 py-1.5 text-xs font-semibold text-slate-300 backdrop-blur-md transition-all hover:border-emerald-500 hover:text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5 transition-transform group-hover:-translate-x-0.5" />
          {t('auth.backHome')}
        </Link>


      </div>

      {/* ============================================================ */}
      {/* SLANTED ROTATING CONTAINER                                   */}
      {/* ============================================================ */}
      <div className={`slanted-auth-box ${isSignUp ? 'active' : ''}`}>
        {/* ROTATING SHAPE 1 (Sits on Right for Login) */}
        <div className="curved-shape" />

        {/* ROTATING SHAPE 2 (Rotates to Left for Register) */}
        <div className="curved-shape-2" />

        {/* ------------------------------------------------------------ */}
        {/* LOGIN FORM (Left half on Desktop)                            */}
        {/* ------------------------------------------------------------ */}
        <div className="form-panel login-panel">
          <div className="form-content">
            <div className="mb-5">
              <img
                src="/wastify-logo.png"
                alt="Wastify"
                className="h-8 w-auto object-contain mb-3"
              />
              <h2 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">{t('nav.signIn')}</h2>
              <p className="text-xs text-slate-500 mt-1">{t('auth.signInSub')}</p>
            </div>

            {(loginError || authError) && (
              <div className="mb-4 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-2.5 text-xs text-red-700">
                <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
                <span>{loginError || authError}</span>
              </div>
            )}

            <form onSubmit={handleLoginSubmit} className="space-y-4">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                  {t('auth.email')}
                </label>
                <div className="relative">
                  <input
                    type="email"
                    required
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50/60 pl-3.5 pr-10 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                    placeholder="name@example.com"
                  />
                  <Mail className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600">
                    Password
                  </label>
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => alert('Password reset instructions will be sent to your email.')}
                    className="text-[11px] font-semibold text-emerald-700 hover:underline"
                  >
                    Forgot?
                  </button>
                </div>
                <div className="relative">
                  <input
                    type={showLoginPassword ? 'text' : 'password'}
                    required
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50/60 pl-3.5 pr-10 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                    placeholder="••••••••"
                  />
                  <button
                    type="button"
                    onClick={() => setShowLoginPassword(!showLoginPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5 cursor-pointer"
                  >
                    {showLoginPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loginLoading}
                className="w-full rounded-full bg-slate-950 py-3 text-sm font-bold text-white shadow-md transition-all hover:bg-slate-800 active:scale-[0.98] disabled:opacity-50 mt-2 cursor-pointer"
              >
                {loginLoading ? 'Signing In...' : 'Login'}
              </button>
            </form>

            <p className="mt-5 text-center text-xs text-slate-600">
              Don't have an account?{' '}
              <button
                type="button"
                onClick={toggleToSignUp}
                className="font-bold text-emerald-700 hover:text-emerald-800 hover:underline cursor-pointer"
              >
                Sign Up
              </button>
            </p>


          </div>
        </div>

        {/* ------------------------------------------------------------ */}
        {/* LOGIN INFO TEXT (Right half over the dark slanted shape)     */}
        {/* ------------------------------------------------------------ */}
        <div className="info-panel login-info">
          <div className="info-content text-right">
            <h2 className="text-3xl sm:text-4xl font-black tracking-tight text-white uppercase leading-none">
              Welcome <br />
              <span className="text-emerald-400">Back!</span>
            </h2>
            <p className="mt-3 text-xs sm:text-sm text-slate-300 leading-relaxed max-w-[280px] ml-auto">
              To keep connected with your waste management operations, please login with your personal account.
            </p>
          </div>
        </div>

        {/* ------------------------------------------------------------ */}
        {/* REGISTER INFO TEXT (Left half when active)                   */}
        {/* ------------------------------------------------------------ */}
        <div className="info-panel register-info">
          <div className="info-content text-left">
            <h2 className="text-3xl sm:text-4xl font-black tracking-tight text-white uppercase leading-none">
              Hello, <br />
              <span className="text-emerald-400">Friend!</span>
            </h2>
            <p className="mt-3 text-xs sm:text-sm text-slate-300 leading-relaxed max-w-[280px]">
              Enter your personal details and start your journey with Wastify today.
            </p>
          </div>
        </div>

        {/* ------------------------------------------------------------ */}
        {/* REGISTER FORM (Right half when active)                       */}
        {/* ------------------------------------------------------------ */}
        <div className="form-panel register-panel">
          <div className="form-content">
            <div className="mb-4">
              <img
                src="/wastify-logo.png"
                alt="Wastify"
                className="h-7 w-auto object-contain mb-2"
              />
              <h2 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">Registration</h2>
              <p className="text-xs text-slate-500 mt-0.5">Fill in your information to register</p>
            </div>

            {signupError && (
              <div className="mb-3 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-2 text-xs text-red-700">
                <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
                <span>{signupError}</span>
              </div>
            )}

            <form onSubmit={handleSignUpSubmit} className="space-y-3">
              {/* Account Type Selection */}
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                  Account Type
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {[
                    { id: 'citizen', label: 'Citizen', icon: '👤', dbRole: 'citizen' },
                    { id: 'ngo', label: 'NGO / Recycler', icon: '🤝', dbRole: 'ngo' },
                    { id: 'scrap_shop', label: 'Scrap Shop', icon: '🏪', dbRole: 'ngo' },
                    { id: 'driver', label: 'Driver', icon: '🚛', dbRole: 'driver' },
                    { id: 'admin', label: 'Admin', icon: '🛡️', dbRole: 'admin' },
                  ].map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => {
                        setAccountType(r.id as typeof accountType);
                        setRole(r.dbRole as Profile['role']);
                      }}
                      className={`rounded-xl border py-1.5 px-2 text-[10px] font-bold transition-all flex items-center justify-center gap-1 cursor-pointer ${
                        accountType === r.id
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-800 shadow-xs ring-1 ring-emerald-500'
                          : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                      }`}
                    >
                      <span>{r.icon}</span>
                      <span className="truncate">{r.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* NGO / Scrap Dealer Categories Selection */}
              {accountType === 'ngo' && (
                <div className="rounded-xl border border-emerald-400 bg-emerald-50/60 p-2.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="block text-[10px] font-bold uppercase tracking-wider text-emerald-950">
                      NGO / Scrap Dealer Categories ({ngoCategories.length})
                    </label>
                    <div className="flex gap-1.5 text-[10px]">
                      <button
                        type="button"
                        onClick={() => setNgoCategories(NGO_CATEGORIES.map(c => c.id))}
                        className="text-emerald-700 font-bold hover:underline cursor-pointer"
                      >
                        Select All
                      </button>
                      <span className="text-slate-300">•</span>
                      <button
                        type="button"
                        onClick={() => setNgoCategories([])}
                        className="text-slate-500 font-medium hover:underline cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                  <p className="text-[10px] text-emerald-800 leading-tight">
                    Select the categories of waste your NGO or scrap shop collects/purchases:
                  </p>
                  <div className="grid grid-cols-2 gap-1 max-h-36 overflow-y-auto pr-1">
                    {NGO_CATEGORIES.map((cat) => {
                      const isSelected = ngoCategories.includes(cat.id);
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => {
                            if (isSelected) {
                              setNgoCategories(ngoCategories.filter(c => c !== cat.id));
                            } else {
                              setNgoCategories([...ngoCategories, cat.id]);
                            }
                          }}
                          className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 text-left text-[10px] font-medium transition-all cursor-pointer ${
                            isSelected
                              ? 'border-emerald-600 bg-emerald-600 text-white font-bold shadow-xs'
                              : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                          }`}
                        >
                          <span className="text-xs">{cat.icon}</span>
                          <span className="truncate">{cat.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                    <div>
                      <label className="block text-[9px] font-bold uppercase tracking-wider text-slate-600 mb-0.5">
                        Shop / Organization Address
                      </label>
                      <input
                        type="text"
                        value={ngoAddress}
                        onChange={(e) => setNgoAddress(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none"
                        placeholder="e.g. Shop 12, Market Rd"
                      />
                    </div>
                    <div>
                      <label className="block text-[9px] font-bold uppercase tracking-wider text-slate-600 mb-0.5">
                        Contact Phone
                      </label>
                      <input
                        type="tel"
                        value={ngoPhone}
                        onChange={(e) => setNgoPhone(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none"
                        placeholder="e.g. +91 9876543210"
                      />
                    </div>
                  </div>
                </div>
              )}


              {/* Age field for Citizen */}
              {/* Scrap Shop Registration Box */}
              {accountType === 'scrap_shop' && (
                <div className="rounded-xl border border-amber-400 bg-amber-50/60 p-2.5 space-y-2 max-h-56 overflow-y-auto pr-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-extrabold uppercase tracking-wider text-amber-950">
                      🏪 Scrap Shop Details & Price List
                    </span>
                    <button
                      type="button"
                      onClick={() => setNgoCategories(NGO_CATEGORIES.filter((c) => c.id !== 'food').map((c) => c.id))}
                      className="text-[10px] font-bold text-amber-800 hover:underline cursor-pointer"
                    >
                      Select All
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    <div>
                      <label className="block text-[9px] font-bold uppercase tracking-wider text-slate-700 mb-0.5">
                        Shop Name *
                      </label>
                      <input
                        type="text"
                        required
                        value={shopName}
                        onChange={(e) => setShopName(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-amber-600 focus:outline-none"
                        placeholder="e.g. Sharma Scrap Center"
                      />
                    </div>
                    <div>
                      <label className="block text-[9px] font-bold uppercase tracking-wider text-slate-700 mb-0.5">
                        Mobile Number *
                      </label>
                      <input
                        type="tel"
                        required
                        value={ngoPhone}
                        onChange={(e) => setNgoPhone(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-amber-600 focus:outline-none"
                        placeholder="e.g. +91 9876543210"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[9px] font-bold uppercase tracking-wider text-slate-700 mb-0.5">
                      Shop Address *
                    </label>
                    <input
                      type="text"
                      required
                      value={ngoAddress}
                      onChange={(e) => setNgoAddress(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-amber-600 focus:outline-none"
                      placeholder="e.g. Shop 12, Main Market Road, Ward 5"
                    />
                  </div>

                  <div>
                    <label className="block text-[9px] font-bold uppercase tracking-wider text-slate-700 mb-0.5">
                      Shop Location (GPS / Area)
                    </label>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={shopLocation}
                        onChange={(e) => setShopLocation(e.target.value)}
                        className="flex-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-amber-600 focus:outline-none"
                        placeholder="Click GPS or type area/city"
                      />
                      <button
                        type="button"
                        onClick={handleDetectShopLocation}
                        disabled={detectingShopLoc}
                        className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-amber-700 disabled:opacity-60 cursor-pointer shrink-0"
                      >
                        {detectingShopLoc ? <Loader2 className="h-3 w-3 animate-spin" /> : <MapPin className="h-3 w-3" />}
                        <span>GPS</span>
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[9px] font-bold uppercase tracking-wider text-slate-700 mb-1">
                      Waste Categories & Price List (₹/kg) *
                    </label>
                    <div className="space-y-1">
                      {NGO_CATEGORIES.filter((c) => c.id !== 'food').map((cat) => {
                        const isSelected = ngoCategories.includes(cat.id);
                        return (
                          <div
                            key={cat.id}
                            className={`flex items-center justify-between gap-2 rounded-lg border px-2 py-1 text-[10px] ${
                              isSelected
                                ? 'border-amber-500 bg-white'
                                : 'border-slate-200 bg-slate-50/70 opacity-80'
                            }`}
                          >
                            <label className="flex items-center gap-1.5 cursor-pointer flex-1 min-w-0">
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => {
                                  if (isSelected) {
                                    setNgoCategories(ngoCategories.filter((c) => c !== cat.id));
                                  } else {
                                    setNgoCategories([...ngoCategories, cat.id]);
                                  }
                                }}
                                className="h-3.5 w-3.5 rounded border-slate-300 text-amber-600"
                              />
                              <span>{cat.icon}</span>
                              <span className="truncate font-semibold text-slate-800">{cat.label}</span>
                            </label>
                            {isSelected && (
                              <div className="flex items-center gap-1 shrink-0">
                                <span className="text-[10px] font-bold text-emerald-700">₹</span>
                                <input
                                  type="number"
                                  min="0"
                                  step="1"
                                  value={shopRates[cat.id] ?? cat.suggestedRate}
                                  onChange={(e) =>
                                    setShopRates((prev) => ({
                                      ...prev,
                                      [cat.id]: Math.max(0, Number(e.target.value) || 0),
                                    }))
                                  }
                                  className="w-14 rounded border border-amber-300 bg-amber-50/40 px-1.5 py-0.5 text-right text-[10px] font-bold text-slate-900 focus:border-amber-600 focus:outline-none"
                                />
                                <span className="text-[9px] text-slate-500 font-medium">/kg</span>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {accountType === 'citizen' && (
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-emerald-800 mb-1">
                    Learner Age
                  </label>
                  <div className="relative">
                    <input
                      type="number"
                      required
                      min="1"
                      max="120"
                      value={age}
                      onChange={(e) => setAge(e.target.value)}
                      className="w-full rounded-xl border border-emerald-300 bg-emerald-50/50 pl-3 pr-10 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:bg-white focus:outline-none"
                      placeholder="e.g. 15"
                    />
                    <Calendar className="absolute right-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-emerald-600" />
                  </div>
                </div>
              )}

              {/* Full Name */}
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                  {accountType === 'scrap_shop' ? 'Owner Name' : 'Full Name'}
                </label>
                <div className="relative">
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50/60 pl-3 pr-10 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:bg-white focus:outline-none"
                    placeholder="Your full name"
                  />
                  <User className="absolute right-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                </div>
              </div>

              {/* Email */}
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                  {t('auth.email')}
                </label>
                <div className="relative">
                  <input
                    type="email"
                    required
                    value={signupEmail}
                    onChange={(e) => setSignupEmail(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50/60 pl-3 pr-10 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:bg-white focus:outline-none"
                    placeholder="name@example.com"
                  />
                  <Mail className="absolute right-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                </div>
              </div>

              {/* Password */}
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                  Password
                </label>
                <div className="relative">
                  <input
                    type={showSignupPassword ? 'text' : 'password'}
                    required
                    value={signupPassword}
                    onChange={(e) => setSignupPassword(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50/60 pl-3 pr-10 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:bg-white focus:outline-none"
                    placeholder="Min 6 characters"
                  />
                  <button
                    type="button"
                    onClick={() => setShowSignupPassword(!showSignupPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5 cursor-pointer"
                  >
                    {showSignupPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={signupLoading}
                className="w-full rounded-full bg-slate-950 py-2.5 text-xs font-bold text-white shadow-md transition-all hover:bg-slate-800 active:scale-[0.98] disabled:opacity-50 mt-1 cursor-pointer"
              >
                {signupLoading ? 'Registering...' : 'Register'}
              </button>
            </form>

            <p className="mt-3.5 text-center text-xs text-slate-600">
              Already have an account?{' '}
              <button
                type="button"
                onClick={toggleToSignIn}
                className="font-bold text-emerald-700 hover:text-emerald-800 hover:underline cursor-pointer"
              >
                Sign In
              </button>
            </p>
          </div>
        </div>
      </div>

      {/* Embedded CSS for the Exact Rotating Slanted Shape Mechanism */}
      <style>{`
        /* Container */
        .slanted-auth-box {
          position: relative;
          width: 880px;
          max-width: 100%;
          min-height: 570px;
          background: #ffffff;
          border-radius: 28px;
          box-shadow: 0 25px 60px -15px rgba(0, 0, 0, 0.5);
          overflow: hidden;
        }

        /* The Rotating Slanted Shapes */
        .curved-shape {
          position: absolute;
          right: -80px;
          top: -120px;
          height: 850px;
          width: 620px;
          background: linear-gradient(135deg, #022c22 0%, #064e3b 45%, #0f172a 100%);
          transform: rotate(10deg) skewY(38deg);
          transform-origin: bottom right;
          transition: transform 1.2s cubic-bezier(0.77, 0, 0.175, 1);
          transition-delay: 0.3s;
          z-index: 10;
        }

        .slanted-auth-box.active .curved-shape {
          transform: rotate(0deg) skewY(0deg) translateY(-120%);
          transition-delay: 0s;
        }

        .curved-shape-2 {
          position: absolute;
          left: -120px;
          bottom: -150px;
          height: 850px;
          width: 620px;
          background: linear-gradient(135deg, #0f172a 0%, #064e3b 55%, #022c22 100%);
          transform: rotate(0deg) skewY(0deg) translateY(120%);
          transform-origin: bottom left;
          transition: transform 1.2s cubic-bezier(0.77, 0, 0.175, 1);
          transition-delay: 0s;
          z-index: 10;
        }

        .slanted-auth-box.active .curved-shape-2 {
          transform: rotate(-10deg) skewY(-38deg) translateY(0);
          transition-delay: 0.3s;
        }

        /* Form Panels */
        .form-panel {
          position: absolute;
          top: 0;
          width: 50%;
          height: 100%;
          display: flex;
          flex-direction: column;
          justify-content: center;
          padding: 32px 40px;
          z-index: 15;
          transition: transform 0.8s cubic-bezier(0.77, 0, 0.175, 1), opacity 0.6s ease;
        }

        .form-panel.login-panel {
          left: 0;
          transform: translateX(0);
          opacity: 1;
          pointer-events: auto;
        }

        .slanted-auth-box.active .form-panel.login-panel {
          transform: translateX(-120%);
          opacity: 0;
          pointer-events: none;
        }

        .form-panel.register-panel {
          right: 0;
          transform: translateX(120%);
          opacity: 0;
          pointer-events: none;
        }

        .slanted-auth-box.active .form-panel.register-panel {
          transform: translateX(0);
          opacity: 1;
          pointer-events: auto;
        }

        /* Info Panels */
        .info-panel {
          position: absolute;
          top: 0;
          width: 50%;
          height: 100%;
          display: flex;
          flex-direction: column;
          justify-content: center;
          padding: 40px;
          z-index: 15;
          transition: transform 0.8s cubic-bezier(0.77, 0, 0.175, 1), opacity 0.6s ease;
        }

        .info-panel.login-info {
          right: 0;
          transform: translateX(0);
          opacity: 1;
        }

        .slanted-auth-box.active .info-panel.login-info {
          transform: translateX(120%);
          opacity: 0;
          pointer-events: none;
        }

        .info-panel.register-info {
          left: 0;
          transform: translateX(-120%);
          opacity: 0;
          pointer-events: none;
        }

        .slanted-auth-box.active .info-panel.register-info {
          transform: translateX(0);
          opacity: 1;
          pointer-events: auto;
        }

        /* Mobile Responsiveness */
        @media (max-width: 768px) {
          .curved-shape, .curved-shape-2, .info-panel {
            display: none !important;
          }
          .slanted-auth-box {
            width: 100%;
            min-height: auto;
            border-radius: 20px;
          }
          .form-panel {
            position: relative;
            width: 100%;
            padding: 24px 20px;
          }
          .form-panel.login-panel {
            display: ${isSignUp ? 'none' : 'flex'} !important;
            transform: none !important;
            opacity: 1 !important;
          }
          .form-panel.register-panel {
            display: ${isSignUp ? 'flex' : 'none'} !important;
            transform: none !important;
            opacity: 1 !important;
          }
        }
      `}</style>
    </div>
  );
}

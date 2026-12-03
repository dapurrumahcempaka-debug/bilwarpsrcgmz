import { useEffect, useState } from 'react';
import { Check, Copy, ShieldCheck, Store, UserCheck } from 'lucide-react';
import { apiFetch } from '../api.ts';
import cyberBackdropImg from '../assets/images/rc_cyber_backdrop_1796258839352.jpg';
import { applyAppTheme, getSavedTheme } from '../theme.ts';
import type { AuthUser, StoreProfile } from '../types.ts';
import { StoreLogo } from './StoreLogo.tsx';

interface AuthGateProps {
  initialized: boolean;
  stores: Array<{ uuid: string; code: string; name: string; logoUrl?: string }>;
  onAuthenticated: (token: string, store: StoreProfile, user: AuthUser) => void;
}

export function AuthGate({ initialized, stores, onAuthenticated }: AuthGateProps) {
  const [loginMode, setLoginMode] = useState<'owner' | 'employee'>('owner');
  const [storeName, setStoreName] = useState('RC Game Zone');
  const [storeCode, setStoreCode] = useState(stores[0]?.code || 'RC-MAIN');
  const [username, setUsername] = useState('');
  const [passcode, setPasscode] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    applyAppTheme(getSavedTheme());
  }, []);

  const [createdSession, setCreatedSession] = useState<{
    token: string;
    store: StoreProfile;
    user: AuthUser;
    bridgeToken: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  async function handleSetup(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{
        token: string;
        bridgeTokenOnce: string;
        store: StoreProfile;
        user: AuthUser;
      }>('/auth/setup', null, {
        method: 'POST',
        body: {
          storeName,
          storeCode,
          address,
          phone,
          adminPasscode: passcode,
        },
      });
      setCreatedSession({
        token: res.token,
        store: res.store,
        user: res.user,
        bridgeToken: res.bridgeTokenOnce,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat toko');
    } finally {
      setLoading(false);
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; store: StoreProfile; user: AuthUser }>(
        '/auth/login',
        null,
        {
          method: 'POST',
          body:
            loginMode === 'employee'
              ? { storeCode, mode: 'employee', username, passcode }
              : { storeCode, mode: 'owner', passcode },
        }
      );
      onAuthenticated(res.token, res.store, res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login gagal');
    } finally {
      setLoading(false);
    }
  }

  if (createdSession) {
    const configSnippet = JSON.stringify(
      {
        onlineServerUrl: window.location.origin,
        storeId: createdSession.store.code,
        bridgeToken: createdSession.bridgeToken,
        bridgeName: `${createdSession.store.name} Bridge`,
        localPort: 3000,
        discoveryPort: 41234,
        localAdminPin: '1234',
      },
      null,
      2
    );

    return (
      <div className="min-h-screen text-slate-100 flex items-center justify-center p-6">
        <div className="w-full max-w-xl rc-surface-card border rounded-xl p-8 shadow-2xl">
          <div className="flex items-center gap-3 text-emerald-400 mb-3">
            <ShieldCheck className="w-6 h-6 shrink-0" />
            <h1 className="text-xl font-semibold text-white">Toko & Token Local Bridge Siap</h1>
          </div>
          <p className="text-sm text-slate-300 leading-relaxed mb-5">
            Simpan konfigurasi di bawah ini ke file{' '}
            <code className="font-mono-tabular text-sky-300">local-bridge/bridge-config.json</code> pada PC kasir di
            toko. Token hanya ditampilkan satu kali demi keamanan.
          </p>

          <div className="rc-surface-inset border rounded-lg p-4 mb-5">
            <div className="flex items-center justify-between gap-4 mb-2">
              <span className="text-xs font-medium text-slate-400">bridge-config.json</span>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(configSnippet);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-slate-800 hover:bg-slate-700 text-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Disalin' : 'Salin Konfigurasi'}
              </button>
            </div>
            <pre className="text-xs font-mono-tabular text-slate-200 overflow-x-auto leading-relaxed">
              {configSnippet}
            </pre>
          </div>

          <button
            type="button"
            onClick={() => onAuthenticated(createdSession.token, createdSession.store, createdSession.user)}
            className="w-full py-2.5 px-4 rounded-lg rc-btn-primary text-sm font-semibold transition-all cursor-pointer"
          >
            Masuk ke Dashboard
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen text-slate-100 flex items-center justify-center p-6 relative">
      <div className="fixed inset-0 z-0 pointer-events-none overflow-hidden">
        <img
          src={cyberBackdropImg}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover object-bottom opacity-40"
        />
        <div
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(180deg, rgba(6,11,25,0.78) 0%, rgba(6,11,25,0.72) 50%, rgba(6,11,25,0.88) 100%)',
          }}
        />
      </div>
      <div className="relative z-10 w-full max-w-md rc-surface-card border rounded-xl p-8 shadow-2xl">
        <div className="flex items-center gap-3.5 mb-2">
          {!initialized ? (
            <div className="w-12 h-12 rounded-xl rc-btn-primary flex items-center justify-center text-white shrink-0">
              <Store className="w-5 h-5" />
            </div>
          ) : (
            (() => {
              const matchedStore = stores.find((s) => s.code === storeCode) || stores[0];
              if (matchedStore?.logoUrl) {
                return <StoreLogo logoUrl={matchedStore.logoUrl} alt={matchedStore.name} size="lg" />;
              }
              if (loginMode === 'employee') {
                return (
                  <div className="w-12 h-12 rounded-xl rc-btn-primary flex items-center justify-center text-white shrink-0">
                    <UserCheck className="w-5 h-5" />
                  </div>
                );
              }
              return <StoreLogo logoUrl="" alt="RC Game Zone" size="lg" />;
            })()
          )}
          <div>
            <h1 className="text-lg font-bold text-white tracking-tight">RC Game Zone Billing</h1>
            <p className="text-xs text-slate-400">
              {initialized
                ? loginMode === 'employee'
                  ? 'Masuk menggunakan akun pegawai & hak akses toko'
                  : 'Masuk sebagai Owner / Admin Toko'
                : 'Pengaturan awal toko & kredensial admin'}
            </p>
          </div>
        </div>

        {initialized && (
          <div className="mt-5 grid grid-cols-2 gap-1 p-1 rounded-lg rc-surface-inset border">
            <button
              type="button"
              onClick={() => {
                setLoginMode('owner');
                setError('');
              }}
              className={`py-2 text-xs font-medium rounded-md transition-all cursor-pointer ${
                loginMode === 'owner' ? 'rc-btn-primary text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Owner / Admin
            </button>
            <button
              type="button"
              onClick={() => {
                setLoginMode('employee');
                setError('');
              }}
              className={`py-2 text-xs font-medium rounded-md transition-all cursor-pointer ${
                loginMode === 'employee' ? 'rc-btn-primary text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Login Pegawai
            </button>
          </div>
        )}

        <form onSubmit={initialized ? handleLogin : handleSetup} className="mt-5 space-y-4">
          {!initialized && (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Nama Toko / Rental</label>
                <input
                  type="text"
                  required
                  value={storeName}
                  onChange={(e) => setStoreName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white focus:outline-none focus:border-blue-500"
                  placeholder="RC Game Zone"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">Alamat</label>
                  <input
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white focus:outline-none focus:border-blue-500"
                    placeholder="Opsional"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">No. Telepon</label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white focus:outline-none focus:border-blue-500"
                    placeholder="Opsional"
                  />
                </div>
              </div>
            </>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Kode Toko</label>
            {initialized && stores.length > 0 ? (
              <select
                value={storeCode}
                onChange={(e) => setStoreCode(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white focus:outline-none focus:border-blue-500"
              >
                {stores.map((s) => (
                  <option key={s.uuid} value={s.code}>
                    {s.name} ({s.code})
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                required
                value={storeCode}
                onChange={(e) => setStoreCode(e.target.value.toUpperCase())}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0b1120] border border-slate-700 text-sm font-mono-tabular text-white focus:outline-none focus:border-blue-500"
                placeholder="RC-MAIN"
              />
            )}
          </div>

          {initialized && loginMode === 'employee' && (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Username Pegawai</label>
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value.trim().toLowerCase())}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0b1120] border border-slate-700 text-sm font-mono-tabular text-white focus:outline-none focus:border-blue-500"
                placeholder="mis. kasir1"
                autoFocus
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              {!initialized
                ? 'Buat PIN / Password Admin (min. 4 karakter)'
                : loginMode === 'employee'
                  ? 'Password / PIN Pegawai'
                  : 'PIN / Password Admin'}
            </label>
            <input
              type="password"
              required
              minLength={4}
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white focus:outline-none focus:border-blue-500"
              placeholder="••••••"
              autoFocus={!initialized || loginMode === 'owner'}
            />
          </div>

          {error && (
            <div className="text-xs text-red-400 bg-red-950/40 border border-red-900/60 rounded-lg px-3 py-2">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 px-4 rounded-lg rc-btn-primary disabled:opacity-50 text-sm font-semibold transition-all cursor-pointer"
          >
            {loading
              ? 'Memproses...'
              : !initialized
                ? 'Buat Toko & Dapatkan Token Bridge'
                : loginMode === 'employee'
                  ? 'Masuk sebagai Pegawai'
                  : 'Masuk sebagai Owner'}
          </button>
        </form>
      </div>
    </div>
  );
}

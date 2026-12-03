import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  Coffee,
  Gamepad2,
  HardDrive,
  Image,
  Lock,
  LogOut,
  Menu,
  Palette,
  Settings,
  Tag,
  Ticket,
  UserCog,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { ApiError, apiFetch, registerUnauthorizedHandler } from './api.ts';
import cyberBackdropImg from './assets/images/rc_cyber_backdrop_1796258839352.jpg';
import { ActiveAndQueueView } from './components/ActiveAndQueueView.tsx';
import { AuthGate } from './components/AuthGate.tsx';
import { EmployeesView } from './components/EmployeesView.tsx';
import { FnbView } from './components/FnbView.tsx';
import { GoogleDriveView } from './components/GoogleDriveView.tsx';
import { MediaApkView } from './components/MediaApkView.tsx';
import { MemberView } from './components/MemberView.tsx';
import { RentalView } from './components/RentalView.tsx';
import { ReportView } from './components/ReportView.tsx';
import { SettingsBridgeView } from './components/SettingsBridgeView.tsx';
import { StoreLogo } from './components/StoreLogo.tsx';
import { TariffPromoView } from './components/TariffPromoView.tsx';
import { VoucherView } from './components/VoucherView.tsx';
import { APP_THEMES, applyAppTheme, getSavedTheme, type AppThemeId } from './theme.ts';
import type { AuthUser, BridgeSummary, PermissionKey, StoreProfile, UnitView } from './types.ts';

type NavTab =
  | 'rental'
  | 'active'
  | 'fnb'
  | 'member'
  | 'tariff'
  | 'voucher'
  | 'media'
  | 'report'
  | 'drive'
  | 'employees'
  | 'settings';

const NAV_ITEMS: Array<{ id: NavTab; label: string; perm: PermissionKey; icon: typeof Gamepad2 }> = [
  { id: 'rental', label: 'Rental & Unit', perm: 'rental', icon: Gamepad2 },
  { id: 'active', label: 'Sesi & Antrean', perm: 'active', icon: Activity },
  { id: 'fnb', label: 'FnB & Stok', perm: 'fnb', icon: Coffee },
  { id: 'member', label: 'Membership', perm: 'member', icon: Users },
  { id: 'tariff', label: 'Tarif & Promo', perm: 'tariff', icon: Tag },
  { id: 'voucher', label: 'Voucher', perm: 'voucher', icon: Ticket },
  { id: 'media', label: 'Tampilan & TV APK', perm: 'media', icon: Image },
  { id: 'report', label: 'Laporan', perm: 'report', icon: BarChart3 },
  { id: 'drive', label: 'Google Drive', perm: 'drive', icon: HardDrive },
  { id: 'employees', label: 'Pegawai & Akses', perm: 'employees', icon: UserCog },
  { id: 'settings', label: 'Pengaturan & Bridge', perm: 'settings', icon: Settings },
];

const EMPTY_BRIDGE: BridgeSummary = {
  bridgeOnline: false,
  pendingCommands: 0,
  bridges: [],
};

export default function App() {
  const [authStatus, setAuthStatus] = useState<{
    loaded: boolean;
    initialized: boolean;
    stores: Array<{ uuid: string; code: string; name: string; logoUrl?: string }>;
  }>({ loaded: false, initialized: false, stores: [] });

  // Session token strictly kept in React memory
  const [token, setToken] = useState<string | null>(null);
  const [store, setStore] = useState<StoreProfile | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);

  const [tab, setTab] = useState<NavTab>('rental');
  const [themeId, setThemeId] = useState<AppThemeId>(() => getSavedTheme());
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const [clockNow, setClockNow] = useState(() => new Date());
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [units, setUnits] = useState<UnitView[]>([]);
  const [bridge, setBridge] = useState<BridgeSummary>(EMPTY_BRIDGE);
  const [screenFrame, setScreenFrame] = useState<{ unitUuid: string; data: string } | null>(null);
  const [toast, setToast] = useState<string>('');

  const wsRef = useRef<WebSocket | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    applyAppTheme(themeId);
  }, [themeId]);

  useEffect(() => {
    const id = window.setInterval(() => setClockNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const hasPerm = useCallback(
    (perm: PermissionKey) => {
      if (!user) return false;
      if (user.role === 'owner') return true;
      return user.permissions.includes(perm);
    },
    [user]
  );

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(''), 3600);
  }, []);

  const loadAuthStatus = useCallback(async () => {
    try {
      const res = await apiFetch<{
        initialized: boolean;
        stores: Array<{ uuid: string; code: string; name: string; logoUrl?: string }>;
      }>('/auth/status', null);
      setAuthStatus({ loaded: true, initialized: res.initialized, stores: res.stores || [] });
    } catch {
      setAuthStatus({ loaded: true, initialized: false, stores: [] });
    }
  }, []);

  useEffect(() => {
    void loadAuthStatus();
  }, [loadAuthStatus]);

  useEffect(() => {
    registerUnauthorizedHandler(() => {
      setToken(null);
      setStore(null);
      setUser(null);
      setUnits([]);
      setBridge(EMPTY_BRIDGE);
      showToast('Sesi login berakhir, silakan masuk kembali');
      void loadAuthStatus();
    });
    return () => registerUnauthorizedHandler(null);
  }, [loadAuthStatus, showToast]);

  const refreshUnits = useCallback(async () => {
    if (!token || !store || !user) return;
    if (!hasPerm('rental') && !hasPerm('active') && !hasPerm('media')) return;
    try {
      const res = await apiFetch<{ units: UnitView[]; bridge: BridgeSummary }>(
        `/stores/${store.uuid}/units`,
        token
      );
      setUnits(res.units);
      setBridge(res.bridge);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setToken(null);
        setStore(null);
        setUser(null);
        void loadAuthStatus();
      }
    }
  }, [token, store, user, hasPerm, loadAuthStatus]);

  // Connect real-time WebSocket /ws/admin
  useEffect(() => {
    if (!token || !store || !user) return;

    let cancelled = false;
    let reconnectTimer: number | null = null;

    const connect = () => {
      if (cancelled) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws/admin`);
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'admin:hello', token }));
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
          if (msg.type === 'store:tick') {
            if (Array.isArray(msg.units)) setUnits(msg.units as UnitView[]);
            if (msg.bridge) setBridge(msg.bridge as BridgeSummary);
          } else if (msg.type === 'screen:frame') {
            setScreenFrame({
              unitUuid: String(msg.unitUuid || ''),
              data: String(msg.data || ''),
            });
          }
        } catch {
          // ignore malformed frames
        }
      };

      ws.onclose = (ev) => {
        wsRef.current = null;
        if (ev.code === 4001) {
          setToken(null);
          setStore(null);
          setUser(null);
          void loadAuthStatus();
          return;
        }
        if (!cancelled) {
          reconnectTimer = window.setTimeout(connect, 2500);
        }
      };
    };

    void refreshUnits();
    connect();

    return () => {
      cancelled = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [token, store, user, refreshUnits, loadAuthStatus]);

  function handleWatchUnit(unitUuid: string | null) {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    if (unitUuid) {
      setScreenFrame(null);
      ws.send(JSON.stringify({ type: 'admin:watch', unitUuid, width: 960 }));
    } else {
      ws.send(JSON.stringify({ type: 'admin:unwatch' }));
      setScreenFrame(null);
    }
  }

  function handleLogout() {
    setToken(null);
    setStore(null);
    setUser(null);
    setUnits([]);
    setBridge(EMPTY_BRIDGE);
    void loadAuthStatus();
  }

  if (!authStatus.loaded) {
    return (
      <div className="min-h-screen text-slate-400 flex items-center justify-center text-sm">
        Memuat status server...
      </div>
    );
  }

  if (!token || !store || !user) {
    return (
      <AuthGate
        initialized={authStatus.initialized}
        stores={authStatus.stores}
        onAuthenticated={(newToken, newStore, newUser) => {
          setToken(newToken);
          setStore(newStore);
          setUser(newUser);
          const firstTab = NAV_ITEMS.find(
            (n) => newUser.role === 'owner' || newUser.permissions.includes(n.perm)
          );
          if (firstTab) setTab(firstTab.id);
        }}
      />
    );
  }

  const visibleNavItems = NAV_ITEMS.filter((item) => hasPerm(item.perm));
  const activeNav = visibleNavItems.find((n) => n.id === tab) || visibleNavItems[0];
  const currentTab = activeNav?.id;

  const primaryBridge = bridge.bridges[0];
  const bridgeIpLabel =
    primaryBridge && primaryBridge.localIps.length > 0
      ? `${primaryBridge.localIps[0]}:${primaryBridge.local_port}`
      : '';

  const activeTheme = APP_THEMES.find((t) => t.id === themeId) || APP_THEMES[0];
  const dateLabel = clockNow.toLocaleDateString('id-ID', {
    weekday: 'long',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const timeLabel = clockNow.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  return (
    <div className="min-h-screen text-slate-100 flex relative">
      {/* Subtle Gaming Arena Backdrop matching RC Game Zone theme */}
      <div className="fixed inset-0 z-0 pointer-events-none overflow-hidden">
        <img
          src={cyberBackdropImg}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover object-bottom opacity-35"
        />
        <div
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(180deg, rgba(6,11,25,0.82) 0%, rgba(6,11,25,0.68) 55%, rgba(6,11,25,0.86) 100%)',
          }}
        />
      </div>

      {/* Mobile backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/60 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed lg:static inset-y-0 left-0 z-40 w-64 rc-surface-sidebar/95 backdrop-blur-md border-r flex flex-col transition-transform duration-200 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="h-20 px-5 border-b border-slate-800/70 flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <StoreLogo logoUrl={store.logoUrl} alt={store.name} size="md" />
            <div className="min-w-0">
              <div className="text-sm font-bold text-white tracking-tight truncate">
                RC Game Zone
              </div>
              <div className="text-xs font-semibold text-amber-300 tracking-tight truncate">
                Zone Billing
              </div>
              <div className="text-[11px] font-mono-tabular text-slate-400 truncate">
                {store.name} · {store.code}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1 text-slate-400 hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 p-3 space-y-1.5 overflow-y-auto">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const active = currentTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-all whitespace-nowrap cursor-pointer border ${
                  active
                    ? 'rc-nav-active'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/40 border-transparent'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'rc-accent-text' : ''}`} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800/70 space-y-2.5">
          <div className="rounded-xl rc-surface-inset border p-3 flex items-center gap-3">
            <StoreLogo logoUrl={store.logoUrl} alt="" size="sm" />
            <div className="min-w-0">
              <div className="text-xs font-bold italic text-amber-300 tracking-wide truncate">
                {activeTheme.tagline}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400 font-mono-tabular truncate">
                {user.displayName} · {user.roleLabel}
              </div>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="relative z-10 flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="h-16 px-4 sm:px-6 border-b rc-surface-header/95 backdrop-blur-md flex items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-lg bg-slate-800 text-slate-200"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-1.5 h-5 rounded-sm rc-btn-primary shrink-0" aria-hidden="true" />
              <h1 className="text-base font-bold text-white truncate tracking-tight">
                {activeNav ? activeNav.label : 'Akses Terbatas'}
              </h1>
            </div>
            <div className="hidden xl:flex items-center gap-2 pl-4 border-l border-slate-800 text-xs text-slate-400 font-mono-tabular">
              <span>{dateLabel}</span>
              <span>·</span>
              <span className="text-slate-200">Pukul {timeLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div
              className={`hidden sm:flex items-center gap-2 text-xs font-mono-tabular ${
                bridge.bridgeOnline ? 'text-emerald-400' : 'text-amber-400'
              }`}
            >
              {bridge.bridgeOnline ? <Wifi className="w-4 h-4" /> : <WifiOff className="w-4 h-4" />}
              <span>
                {bridge.bridgeOnline
                  ? `Bridge Online${bridgeIpLabel ? ` · ${bridgeIpLabel}` : ''}`
                  : 'Bridge Offline (Antrean)'}
              </span>
            </div>

            {/* Theme Switcher */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setThemeMenuOpen((o) => !o)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg rc-surface-card border text-xs font-medium text-slate-200 hover:text-white cursor-pointer"
                title="Ganti Tema Tampilan"
              >
                <Palette className="w-3.5 h-3.5 rc-accent-text" />
                <span className="hidden md:inline">{activeTheme.name.split(' (')[0]}</span>
              </button>

              {themeMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setThemeMenuOpen(false)}
                  />
                  <div className="absolute right-0 mt-2 w-72 z-50 rc-surface-card border rounded-xl p-2 shadow-2xl space-y-1">
                    <div className="px-2.5 py-1.5 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                      Pilih Tema Tampilan
                    </div>
                    {APP_THEMES.map((t) => {
                      const selected = t.id === themeId;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => {
                            setThemeId(t.id);
                            setThemeMenuOpen(false);
                            showToast(`Tema diubah ke ${t.name}`);
                          }}
                          className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                            selected
                              ? 'bg-slate-800/80 text-white border border-slate-700'
                              : 'hover:bg-slate-800/40 text-slate-300 border border-transparent'
                          }`}
                        >
                          <span
                            className="w-5 h-5 rounded-md shrink-0 border border-white/15"
                            style={{
                              background: `linear-gradient(135deg, ${t.swatchPrimary}, ${t.swatchSecondary})`,
                            }}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold truncate">{t.name}</div>
                            <div className="text-[11px] text-slate-400 truncate">{t.subtitle}</div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>

            <div className="hidden md:flex items-center gap-1.5 text-xs text-slate-300 font-mono-tabular">
              <span className="w-2 h-2 rounded-full bg-emerald-400" />
              <span>{user.displayName}</span>
            </div>

            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800/90 hover:bg-slate-700 text-xs font-medium text-slate-200 whitespace-nowrap cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" /> Keluar
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto">
          {!currentTab && (
            <div className="rc-surface-card border rounded-xl p-8 text-center text-sm text-slate-400 flex flex-col items-center gap-2">
              <Lock className="w-5 h-5 text-slate-500" />
              <span>
                Akun pegawai Anda belum diberi izin mengakses fitur apa pun. Hubungi Owner toko untuk mengatur hak akses.
              </span>
            </div>
          )}
          {currentTab === 'rental' && (
            <RentalView
              token={token}
              storeUuid={store.uuid}
              units={units}
              bridge={bridge}
              themeId={themeId}
              canManageUnits={hasPerm('units_manage')}
              canViewReport={hasPerm('report')}
              screenFrame={screenFrame}
              onWatchUnit={handleWatchUnit}
              onRefresh={() => void refreshUnits()}
              onToast={showToast}
            />
          )}
          {currentTab === 'active' && (
            <ActiveAndQueueView token={token} storeUuid={store.uuid} units={units} />
          )}
          {currentTab === 'fnb' && <FnbView token={token} storeUuid={store.uuid} onToast={showToast} />}
          {currentTab === 'member' && <MemberView token={token} storeUuid={store.uuid} onToast={showToast} />}
          {currentTab === 'tariff' && (
            <TariffPromoView token={token} storeUuid={store.uuid} onToast={showToast} />
          )}
          {currentTab === 'voucher' && <VoucherView token={token} storeUuid={store.uuid} onToast={showToast} />}
          {currentTab === 'media' && (
            <MediaApkView
              token={token}
              storeId={store.id}
              storeUuid={store.uuid}
              onToast={showToast}
            />
          )}
          {currentTab === 'report' && <ReportView token={token} storeUuid={store.uuid} onToast={showToast} />}
          {currentTab === 'drive' && (
            <GoogleDriveView
              token={token}
              store={store}
              isOwner={user.role === 'owner'}
              permissions={user.permissions}
              onStoreUpdated={(patch) => setStore((prev) => (prev ? { ...prev, ...patch } : prev))}
              onToast={showToast}
            />
          )}
          {currentTab === 'employees' && (
            <EmployeesView
              token={token}
              storeUuid={store.uuid}
              currentEmployeeUuid={user.employeeUuid}
              onToast={showToast}
            />
          )}
          {currentTab === 'settings' && (
            <SettingsBridgeView
              token={token}
              store={store}
              bridge={bridge}
              onStoreUpdated={(patch) => setStore((prev) => (prev ? { ...prev, ...patch } : prev))}
              onToast={showToast}
            />
          )}
        </main>
      </div>

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 bg-[#111827] border border-slate-700 text-slate-100 text-xs font-medium px-4 py-3 rounded-lg shadow-xl max-w-sm">
          {toast}
        </div>
      )}
    </div>
  );
}

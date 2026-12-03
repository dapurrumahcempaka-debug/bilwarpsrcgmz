import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Coins,
  Eye,
  Gamepad2,
  Lock,
  Monitor,
  Pause,
  Play,
  Plus,
  Search,
  Square,
  Trash2,
  Tv,
  Unlock,
  Zap,
} from 'lucide-react';
import { apiFetch, formatDuration, formatRp } from '../api.ts';
import type { AppThemeId } from '../theme.ts';
import type {
  BridgeSummary,
  CategoryRow,
  FnbItemRow,
  MemberRow,
  PackageRow,
  ReportResponse,
  UnitView,
} from '../types.ts';
import { DeviceVisual } from './DeviceVisual.tsx';

interface RentalViewProps {
  token: string;
  storeUuid: string;
  units: UnitView[];
  bridge: BridgeSummary;
  themeId: AppThemeId;
  canManageUnits: boolean;
  canViewReport: boolean;
  screenFrame: { unitUuid: string; data: string } | null;
  onWatchUnit: (unitUuid: string | null) => void;
  onRefresh: () => void;
  onToast: (msg: string) => void;
}

type FilterMode = 'all' | 'active' | 'idle' | 'TV' | 'PC';

export function RentalView({
  token,
  storeUuid,
  units,
  bridge,
  themeId,
  canManageUnits,
  canViewReport,
  screenFrame,
  onWatchUnit,
  onRefresh,
  onToast,
}: RentalViewProps) {
  const [filter, setFilter] = useState<FilterMode>('all');
  const [search, setSearch] = useState('');
  const [categories, setCategories] = useState<CategoryRow[]>([]);
  const [today, setToday] = useState<{ count: number; total: number }>({ count: 0, total: 0 });
  const [now, setNow] = useState(() => Date.now());

  // Modals state
  const [startUnit, setStartUnit] = useState<UnitView | null>(null);
  const [extendUnit, setExtendUnit] = useState<UnitView | null>(null);
  const [itemUnit, setItemUnit] = useState<UnitView | null>(null);
  const [stopUnit, setStopUnit] = useState<UnitView | null>(null);
  const [watchUnit, setWatchUnit] = useState<UnitView | null>(null);
  const [showAddUnit, setShowAddUnit] = useState(false);

  // Modal form state
  const [packages, setPackages] = useState<PackageRow[]>([]);
  const [members, setMembers] = useState<MemberRow[]>([]);
  const [fnbList, setFnbList] = useState<FnbItemRow[]>([]);
  const [selMinutes, setSelMinutes] = useState<string>('60');
  const [customMinutes, setCustomMinutes] = useState<string>('');
  const [payMethod, setPayMethod] = useState<string>('TUNAI');
  const [selMember, setSelMember] = useState<string>('');
  const [selFnb, setSelFnb] = useState<string>('');
  const [fnbQty, setFnbQty] = useState<number>(1);

  const [newName, setNewName] = useState('');
  const [newKind, setNewKind] = useState<'TV' | 'PC'>('TV');
  const [newIp, setNewIp] = useState('');
  const [newCat, setNewCat] = useState('');

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    apiFetch<CategoryRow[]>(`/stores/${storeUuid}/categories`, token)
      .then((c) => {
        setCategories(c);
        if (c.length > 0 && !newCat) setNewCat(c[0].uuid);
      })
      .catch(() => {});

    if (!canViewReport) return;
    const loadToday = () => {
      apiFetch<ReportResponse>(`/stores/${storeUuid}/report`, token)
        .then((r) => setToday({ count: r.count, total: r.total }))
        .catch(() => {});
    };
    loadToday();
    const id = setInterval(loadToday, 20000);
    return () => clearInterval(id);
  }, [storeUuid, token, canViewReport]);

  const activeCount = units.filter((u) => Boolean(u.session)).length;
  const freeCount = units.length - activeCount;

  const filtered = units.filter((u) => {
    if (filter === 'active' && !u.session) return false;
    if (filter === 'idle' && u.session) return false;
    if (filter === 'TV' && u.kind !== 'TV') return false;
    if (filter === 'PC' && u.kind !== 'PC') return false;
    if (search && !u.name.toLowerCase().includes(search.toLowerCase()) && !u.localIp.includes(search)) {
      return false;
    }
    return true;
  });

  async function sendUnitCommand(unitUuid: string, action: string, body: Record<string, unknown> = {}) {
    try {
      const res = await apiFetch<{ dispatched: boolean; status: string }>(
        `/stores/${storeUuid}/units/${unitUuid}/${action}`,
        token,
        { method: 'POST', body }
      );
      onToast(
        res.dispatched
          ? 'Perintah dikirim ke Local Bridge'
          : 'Bridge sedang offline — perintah masuk antrean sinkronisasi'
      );
      onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mengirim perintah');
    }
  }

  async function openStartModal(u: UnitView) {
    setStartUnit(u);
    setCustomMinutes('');
    setPayMethod('TUNAI');
    setSelMember('');
    const [pkgs, mems] = await Promise.all([
      u.categoryUuid
        ? apiFetch<PackageRow[]>(`/stores/${storeUuid}/packages/${u.categoryUuid}`, token).catch(() => [])
        : Promise.resolve([]),
      apiFetch<MemberRow[]>(`/stores/${storeUuid}/members`, token).catch(() => []),
    ]);
    setPackages(pkgs);
    setMembers(mems);
    setSelMinutes(pkgs[0] ? String(pkgs[0].minutes) : '60');
  }

  async function openExtendModal(u: UnitView) {
    setExtendUnit(u);
    setCustomMinutes('');
    const pkgs = u.categoryUuid
      ? await apiFetch<PackageRow[]>(`/stores/${storeUuid}/packages/${u.categoryUuid}`, token).catch(() => [])
      : [];
    setPackages(pkgs);
    setSelMinutes(pkgs[0] ? String(pkgs[0].minutes) : '30');
  }

  async function openItemModal(u: UnitView) {
    setItemUnit(u);
    setFnbQty(1);
    const list = await apiFetch<FnbItemRow[]>(`/stores/${storeUuid}/fnb`, token).catch(() => []);
    setFnbList(list);
    if (list[0]) setSelFnb(list[0].uuid);
  }

  async function handleCreateUnit(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch(`/stores/${storeUuid}/units`, token, {
        method: 'POST',
        body: { name: newName, kind: newKind, localIp: newIp, categoryUuid: newCat || null },
      });
      setShowAddUnit(false);
      setNewName('');
      setNewIp('');
      onToast('Unit ditambahkan');
      onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menambah unit');
    }
  }

  async function handleDeleteUnit(u: UnitView) {
    try {
      await apiFetch(`/stores/${storeUuid}/units/${u.uuid}`, token, { method: 'DELETE' });
      onToast(`Unit ${u.name} dihapus`);
      onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menghapus unit');
    }
  }

  function liveRemainingMs(u: UnitView): number {
    if (!u.session) return 0;
    if (u.session.paused) return Math.max(0, u.session.remainingMs);
    return Math.max(0, u.session.end - now);
  }

  return (
    <div className="space-y-6">
      {/* Top Action Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-white tracking-tight">
            Rental <span className="rc-accent-text">Management</span>
          </h2>
          <p className="text-xs text-slate-400">
            Pantau status PC &amp; PlayStation secara langsung via Local Bridge maupun antrean cloud.
          </p>
        </div>
        {canManageUnits && (
          <button
            type="button"
            onClick={() => setShowAddUnit(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg rc-btn-primary text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Tambah Unit
          </button>
        )}
      </div>

      {/* KPI Strip matching RC Game Zone cards */}
      <div className={`grid grid-cols-2 ${canViewReport ? 'lg:grid-cols-4' : 'lg:grid-cols-2'} gap-4`}>
        <div className="rc-surface-card border border-sky-500/30 rounded-xl p-4 relative overflow-hidden">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-400 shrink-0">
              <Gamepad2 className="w-5 h-5" />
            </div>
            <div>
              <div className="text-2xl font-bold text-white font-mono-tabular leading-none">{freeCount}</div>
              <div className="mt-1 text-xs text-slate-400">Unit Tersedia</div>
            </div>
          </div>
          <div className="mt-3 h-1 rounded-full bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-sky-400 rounded-full"
              style={{ width: `${units.length ? Math.round((freeCount / units.length) * 100) : 0}%` }}
            />
          </div>
        </div>

        <div className="rc-surface-card border border-emerald-500/30 rounded-xl p-4 relative overflow-hidden">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
              <Monitor className="w-5 h-5" />
            </div>
            <div>
              <div className="text-2xl font-bold text-white font-mono-tabular leading-none">{activeCount}</div>
              <div className="mt-1 text-xs text-slate-400">Unit Digunakan</div>
            </div>
          </div>
          <div className="mt-3 h-1 rounded-full bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-emerald-400 rounded-full"
              style={{ width: `${units.length ? Math.round((activeCount / units.length) * 100) : 0}%` }}
            />
          </div>
        </div>

        {canViewReport && (
          <>
            <div className="rc-surface-card border border-violet-500/30 rounded-xl p-4 relative overflow-hidden">
              <div className="flex items-center gap-3.5">
                <div className="w-11 h-11 rounded-xl bg-violet-500/15 border border-violet-500/30 flex items-center justify-center text-violet-400 shrink-0">
                  <Zap className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-2xl font-bold text-white font-mono-tabular leading-none">{today.count}</div>
                  <div className="mt-1 text-xs text-slate-400">Transaksi Hari Ini</div>
                </div>
              </div>
              <div className="mt-3 h-1 rounded-full bg-slate-800 overflow-hidden">
                <div className="h-full bg-violet-400 rounded-full w-2/3" />
              </div>
            </div>

            <div className="rc-surface-card border border-amber-500/30 rounded-xl p-4 relative overflow-hidden">
              <div className="flex items-center gap-3.5">
                <div className="w-11 h-11 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
                  <Coins className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-xl sm:text-2xl font-bold text-amber-300 font-mono-tabular leading-none truncate">
                    {formatRp(today.total)}
                  </div>
                  <div className="mt-1 text-xs text-slate-400">Pendapatan Hari Ini</div>
                </div>
              </div>
              <div className="mt-3 h-1 rounded-full bg-slate-800 overflow-hidden">
                <div className="h-full bg-amber-400 rounded-full w-3/4" />
              </div>
            </div>
          </>
        )}
      </div>

      {/* Filter & Search Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1 p-1 rc-surface-card border rounded-lg">
          {(
            [
              ['all', 'Semua'],
              ['active', 'Dipakai'],
              ['idle', 'Kosong'],
              ['TV', 'TV / Konsol'],
              ['PC', 'PC'],
            ] as Array<[FilterMode, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                filter === key ? 'rc-btn-primary text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari unit atau IP..."
            className="pl-9 pr-3 py-2 rounded-lg rc-surface-card border text-sm text-white focus:outline-none focus:border-sky-400 w-56"
          />
        </div>
      </div>

      {!bridge.bridgeOnline && (
        <div className="bg-amber-950/30 border border-amber-700/50 rounded-xl px-4 py-3 text-sm text-amber-200">
          Local Bridge sedang offline. Perintah yang Anda kirim akan masuk antrean sinkronisasi dan dieksekusi saat Bridge kembali tersambung. Sementara itu, toko tetap beroperasi normal melalui IP lokal.
        </div>
      )}

      {/* Unit Cards Grid */}
      {filtered.length === 0 ? (
        <div className="rc-surface-card border rounded-xl p-10 text-center">
          <p className="text-sm text-slate-400 mb-3">Belum ada unit pada filter ini.</p>
          {canManageUnits && (
            <button
              type="button"
              onClick={() => setShowAddUnit(true)}
              className="px-4 py-2 rounded-lg rc-btn-primary text-sm font-medium cursor-pointer"
            >
              Tambah Unit Pertama
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((u) => {
            const s = u.session;
            const rem = liveRemainingMs(u);
            const isLow = Boolean(s && !s.paused && rem < 300000);
            const stateText = !s
              ? u.locked
                ? 'Terkunci · Siap'
                : 'Terbuka'
              : s.paused
                ? 'Dijeda'
                : isLow
                  ? 'Hampir Habis'
                  : 'Aktif';

            const isGemuActive = themeId === 'gemu-violet' && Boolean(s);
            const cardFrameClass = !s
              ? u.kind === 'PC'
                ? 'rc-surface-card border-sky-500/35 shadow-[0_0_20px_rgba(14,165,233,0.1)]'
                : 'rc-surface-card border-violet-500/35 shadow-[0_0_20px_rgba(139,92,246,0.1)]'
              : isLow
                ? themeId === 'gemu-violet'
                  ? 'bg-gradient-to-br from-rose-600 to-red-700 border-rose-400/60 shadow-[0_0_26px_rgba(244,63,94,0.28)]'
                  : 'rc-surface-card border-rose-500/60 shadow-[0_0_24px_rgba(244,63,94,0.2)]'
                : s?.paused
                  ? 'rc-surface-card border-amber-500/50 shadow-[0_0_20px_rgba(245,158,11,0.14)]'
                  : themeId === 'gemu-violet'
                    ? 'bg-gradient-to-br from-violet-600 to-purple-800 border-violet-400/60 shadow-[0_0_26px_rgba(139,92,246,0.28)]'
                    : themeId === 'emerald-neon'
                      ? 'rc-surface-card border-emerald-400/55 shadow-[0_0_24px_rgba(16,185,129,0.18)]'
                      : themeId === 'amber-dark'
                        ? 'rc-surface-card border-amber-400/55 shadow-[0_0_24px_rgba(245,158,11,0.18)]'
                        : 'rc-surface-card border-sky-400/60 shadow-[0_0_26px_rgba(14,165,233,0.2)]';

            const DeviceIcon = u.kind === 'PC' ? Monitor : Tv;
            const stateColor = !s
              ? 'text-emerald-400'
              : isGemuActive
                ? 'text-white'
                : s.paused
                  ? 'text-amber-400'
                  : isLow
                    ? 'text-rose-400'
                    : 'text-sky-400';

            return (
              <div
                key={u.uuid}
                className={`border rounded-xl p-5 flex flex-col justify-between transition-all ${cardFrameClass}`}
              >
                <div>
                  {/* Card Header */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border ${
                          isGemuActive
                            ? 'bg-white/15 border-white/25 text-white'
                            : u.kind === 'PC'
                              ? 'bg-sky-500/15 border-sky-500/30 text-sky-300'
                              : 'bg-violet-500/15 border-violet-500/30 text-violet-300'
                        }`}
                      >
                        <DeviceIcon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-base font-bold text-white tracking-tight truncate">{u.name}</h3>
                        <div
                          className={`mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] font-mono-tabular ${
                            isGemuActive ? 'text-white/85' : 'text-slate-400'
                          }`}
                        >
                          <span className={isGemuActive ? 'text-white font-semibold' : 'text-slate-200 font-semibold'}>
                            {u.category || u.kind}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{u.localIp || 'IP Auto LAN'}</span>
                          <span aria-hidden="true">·</span>
                          <span className={u.onlineLan ? 'text-emerald-300' : 'text-slate-500'}>
                            {u.onlineLan ? 'LAN Online' : 'Offline'}
                          </span>
                        </div>
                      </div>
                    </div>

                    <span className={`text-xs font-semibold whitespace-nowrap ${stateColor}`}>
                      {stateText}
                    </span>
                  </div>

                  {/* Body: Active Countdown + Artwork vs Ready Device Visual */}
                  {s ? (
                    <div className="mt-4 space-y-3">
                      <div
                        className={`grid grid-cols-12 gap-3 items-center rounded-lg p-3 ${
                          isGemuActive ? 'bg-black/25' : 'bg-[#070c1b]/85'
                        }`}
                      >
                        <div className="col-span-5">
                          <DeviceVisual kind={u.kind} category={u.category} unitName={u.name} compact />
                        </div>
                        <div className="col-span-7">
                          <div className="text-[11px] text-slate-400">Sisa Waktu Sesi</div>
                          <div
                            className={`mt-0.5 text-2xl sm:text-3xl font-bold font-mono-tabular tracking-tight ${
                              s.paused
                                ? 'text-amber-300'
                                : isLow
                                  ? isGemuActive
                                    ? 'text-white'
                                    : 'text-rose-400'
                                  : 'text-white'
                            }`}
                          >
                            {formatDuration(rem)}
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-2 text-xs font-mono-tabular pt-1">
                        <div>
                          <div className="text-[11px] text-slate-400">Rental</div>
                          <div className="font-semibold text-white truncate">{formatRp(s.rental)}</div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-400">FnB</div>
                          <div className="font-semibold text-white truncate">{formatRp(s.fnb)}</div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-400">Total</div>
                          <div className={`font-bold truncate ${isGemuActive ? 'text-white' : 'text-amber-300'}`}>
                            {formatRp(s.total)}
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-4 grid grid-cols-12 gap-3 items-center rounded-lg p-2.5 bg-[#070c1b]/80">
                      <div className="col-span-6">
                        <DeviceVisual kind={u.kind} category={u.category} unitName={u.name} />
                      </div>
                      <div className="col-span-6 space-y-1">
                        <div className="flex items-center gap-1.5 text-emerald-400 font-bold text-base">
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <span>Kosong</span>
                        </div>
                        <div className="text-xs text-slate-300">Siap untuk digunakan</div>
                        <div className="text-[11px] font-mono-tabular text-slate-500">
                          {u.appVersion ? `TV App v${u.appVersion.name}` : 'Timer 00:00:00'}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Footer Action Controls */}
                <div className="mt-4 pt-3.5 border-t border-slate-800/70 flex flex-wrap items-center gap-2">
                  {s ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void openExtendModal(u)}
                        className="px-3 py-1.5 rounded-lg bg-slate-900/80 hover:bg-slate-800 border border-slate-700/70 text-xs font-medium text-slate-100 whitespace-nowrap cursor-pointer"
                      >
                        + Waktu
                      </button>
                      {s.paused ? (
                        <button
                          type="button"
                          onClick={() => void sendUnitCommand(u.uuid, 'resume')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600/25 hover:bg-emerald-600/35 border border-emerald-500/30 text-emerald-200 text-xs font-medium whitespace-nowrap cursor-pointer"
                        >
                          <Play className="w-3.5 h-3.5" /> Lanjut
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void sendUnitCommand(u.uuid, 'pause')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-600/25 hover:bg-amber-600/35 border border-amber-500/30 text-amber-200 text-xs font-medium whitespace-nowrap cursor-pointer"
                        >
                          <Pause className="w-3.5 h-3.5" /> Pause
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void openItemModal(u)}
                        className="px-3 py-1.5 rounded-lg bg-slate-900/80 hover:bg-slate-800 border border-slate-700/70 text-xs font-medium text-slate-100 whitespace-nowrap cursor-pointer"
                      >
                        + FnB
                      </button>
                      <button
                        type="button"
                        onClick={() => setStopUnit(u)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-600/30 hover:bg-rose-600/45 border border-rose-500/40 text-rose-100 text-xs font-semibold whitespace-nowrap cursor-pointer ml-auto"
                      >
                        <Square className="w-3.5 h-3.5" /> Selesai
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => void openStartModal(u)}
                        className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold whitespace-nowrap cursor-pointer shadow-lg shadow-emerald-600/20"
                      >
                        <Play className="w-3.5 h-3.5" /> Mulai
                      </button>
                      <button
                        type="button"
                        onClick={() => void sendUnitCommand(u.uuid, u.locked ? 'unlock' : 'lock', { minutes: 15 })}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-800/90 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 whitespace-nowrap cursor-pointer"
                        title={u.locked ? 'Buka sementara 15 menit' : 'Kunci layar'}
                      >
                        {u.locked ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                        {u.locked ? 'Buka' : 'Kunci'}
                      </button>
                      {canManageUnits && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteUnit(u)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-slate-800 ml-auto cursor-pointer"
                          title="Hapus unit"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </>
                  )}
                  {u.kind === 'PC' && u.onlineLan && (
                    <button
                      type="button"
                      onClick={() => {
                        setWatchUnit(u);
                        onWatchUnit(u.uuid);
                      }}
                      className="p-1.5 rounded-lg text-slate-300 hover:text-sky-300 hover:bg-slate-800 cursor-pointer"
                      title="Lihat layar PC"
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal Start Session */}
      {startUnit && (
        <Modal title={`Mulai Sesi — ${startUnit.name}`} onClose={() => setStartUnit(null)}>
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Paket Tarif</label>
              <select
                value={selMinutes}
                onChange={(e) => setSelMinutes(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white"
              >
                {packages.length > 0 ? (
                  packages.map((p) => (
                    <option key={p.uuid} value={p.minutes}>
                      {p.minutes} menit — {formatRp(p.price)}
                    </option>
                  ))
                ) : (
                  <>
                    <option value="30">30 menit</option>
                    <option value="60">60 menit</option>
                    <option value="120">120 menit</option>
                  </>
                )}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Atau Durasi Bebas (menit)</label>
              <input
                type="number"
                value={customMinutes}
                onChange={(e) => setCustomMinutes(e.target.value)}
                placeholder="Kosongkan jika pakai paket"
                className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Metode Pembayaran</label>
              <select
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white"
              >
                <option value="TUNAI">TUNAI</option>
                <option value="QRIS">QRIS</option>
                <option value="MEMBER">SALDO MEMBER</option>
              </select>
            </div>
            {payMethod === 'MEMBER' && (
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Pilih Member</label>
                <select
                  value={selMember}
                  onChange={(e) => setSelMember(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white"
                >
                  <option value="">-- Pilih Member --</option>
                  {members.map((m) => (
                    <option key={m.uuid} value={m.uuid}>
                      {m.name} ({formatRp(m.balance)})
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setStartUnit(null)}
                className="px-4 py-2 rounded-lg bg-slate-800 text-sm text-slate-200 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  const mins = Number(customMinutes || selMinutes || 60);
                  void sendUnitCommand(startUnit.uuid, 'start', {
                    minutes: mins,
                    payMethod,
                    memberUuid: selMember || null,
                  });
                  setStartUnit(null);
                }}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-semibold text-white cursor-pointer"
              >
                Mulai Sekarang
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Modal Extend */}
      {extendUnit && (
        <Modal title={`Tambah Waktu — ${extendUnit.name}`} onClose={() => setExtendUnit(null)}>
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Pilih Paket Tambahan</label>
              <select
                value={selMinutes}
                onChange={(e) => setSelMinutes(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white"
              >
                {packages.length > 0 ? (
                  packages.map((p) => (
                    <option key={p.uuid} value={p.minutes}>
                      +{p.minutes} menit — {formatRp(p.price)}
                    </option>
                  ))
                ) : (
                  <>
                    <option value="30">+30 menit</option>
                    <option value="60">+60 menit</option>
                  </>
                )}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Atau Menit Kustom</label>
              <input
                type="number"
                value={customMinutes}
                onChange={(e) => setCustomMinutes(e.target.value)}
                placeholder="Kosongkan jika pakai paket"
                className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setExtendUnit(null)}
                className="px-4 py-2 rounded-lg bg-slate-800 text-sm text-slate-200 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  const mins = Number(customMinutes || selMinutes || 30);
                  void sendUnitCommand(extendUnit.uuid, 'extend', { minutes: mins });
                  setExtendUnit(null);
                }}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-semibold text-white cursor-pointer"
              >
                Tambah Waktu
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Modal Add FnB */}
      {itemUnit && (
        <Modal title={`Tambah FnB — ${itemUnit.name}`} onClose={() => setItemUnit(null)}>
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Menu FnB</label>
              <select
                value={selFnb}
                onChange={(e) => setSelFnb(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white"
              >
                {fnbList.map((i) => (
                  <option key={i.uuid} value={i.uuid}>
                    {i.name} — {formatRp(i.price)} (stok {i.stock})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Jumlah</label>
              <input
                type="number"
                min={1}
                value={fnbQty}
                onChange={(e) => setFnbQty(Math.max(1, Number(e.target.value) || 1))}
                className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setItemUnit(null)}
                className="px-4 py-2 rounded-lg bg-slate-800 text-sm text-slate-200 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={!selFnb}
                onClick={() => {
                  void sendUnitCommand(itemUnit.uuid, 'item', { itemUuid: selFnb, qty: fnbQty });
                  setItemUnit(null);
                }}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-sm font-semibold text-white cursor-pointer"
              >
                Tambahkan
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Modal Stop & Pay */}
      {stopUnit && stopUnit.session && (
        <Modal title={`Selesaikan Sesi — ${stopUnit.name}`} onClose={() => setStopUnit(null)}>
          <div className="space-y-4">
            <div className="bg-[#0b1120] border border-slate-800 rounded-lg p-4 space-y-1.5 text-sm font-mono-tabular">
              <div className="flex justify-between text-slate-400">
                <span>Biaya Rental</span>
                <span className="text-slate-100">{formatRp(stopUnit.session.rental)}</span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>Biaya FnB</span>
                <span className="text-slate-100">{formatRp(stopUnit.session.fnb)}</span>
              </div>
              <div className="flex justify-between pt-2 border-t border-slate-800 font-semibold text-white">
                <span>Total Bayar</span>
                <span>{formatRp(stopUnit.session.total)}</span>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Metode Pembayaran</label>
              <select
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white"
              >
                <option value="TUNAI">TUNAI</option>
                <option value="QRIS">QRIS</option>
                <option value="MEMBER">MEMBER</option>
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setStopUnit(null)}
                className="px-4 py-2 rounded-lg bg-slate-800 text-sm text-slate-200 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  void sendUnitCommand(stopUnit.uuid, 'stop', { payMethod });
                  setStopUnit(null);
                }}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-sm font-semibold text-white cursor-pointer"
              >
                Selesai & Kunci Unit
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Modal Add Unit */}
      {showAddUnit && (
        <Modal title="Tambah Unit Baru" onClose={() => setShowAddUnit(false)}>
          <form onSubmit={handleCreateUnit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Nama Unit</label>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="PS4-01 atau PC-01"
                className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Tipe Perangkat</label>
                <select
                  value={newKind}
                  onChange={(e) => setNewKind(e.target.value === 'PC' ? 'PC' : 'TV')}
                  className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white"
                >
                  <option value="TV">TV Android (PlayStation)</option>
                  <option value="PC">PC Client</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Kategori Tarif</label>
                <select
                  value={newCat}
                  onChange={(e) => setNewCat(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white"
                >
                  {categories.map((c) => (
                    <option key={c.uuid} value={c.uuid}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">IP Lokal LAN (opsional)</label>
              <input
                type="text"
                value={newIp}
                onChange={(e) => setNewIp(e.target.value)}
                placeholder="192.168.1.51"
                className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm font-mono-tabular text-white"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAddUnit(false)}
                className="px-4 py-2 rounded-lg bg-slate-800 text-sm text-slate-200 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-semibold text-white cursor-pointer"
              >
                Simpan Unit
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Modal Watch PC Screen */}
      {watchUnit && (
        <Modal
          title={`Layar Live — ${watchUnit.name}`}
          wide
          onClose={() => {
            setWatchUnit(null);
            onWatchUnit(null);
          }}
        >
          <div className="bg-black rounded-lg border border-slate-800 min-h-[280px] flex items-center justify-center overflow-hidden">
            {screenFrame && screenFrame.unitUuid === watchUnit.uuid ? (
              <img
                src={`data:image/jpeg;base64,${screenFrame.data}`}
                alt={`Layar ${watchUnit.name}`}
                className="max-w-full max-h-[70vh] object-contain"
              />
            ) : (
              <p className="text-sm text-slate-400 px-6 text-center">
                Menunggu tangkapan layar dari PC Client melalui Local Bridge...
              </p>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}

function Modal({
  title,
  children,
  onClose,
  wide = false,
}: {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`bg-[#111827] border border-slate-800 rounded-xl p-6 w-full ${
          wide ? 'max-w-3xl' : 'max-w-md'
        } max-h-[90vh] overflow-y-auto`}
      >
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-base font-semibold text-white">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="text-xs text-slate-400 hover:text-white px-2 py-1 cursor-pointer"
          >
            Tutup
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

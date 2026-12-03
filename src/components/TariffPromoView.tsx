import { useEffect, useState } from 'react';
import { Plus, Sparkles, Tag, Trash2 } from 'lucide-react';
import { apiFetch, formatRp } from '../api.ts';
import type { CategoryRow, PackageRow, PromoRow } from '../types.ts';

interface TariffPromoViewProps {
  token: string;
  storeUuid: string;
  onToast: (msg: string) => void;
}

export function TariffPromoView({ token, storeUuid, onToast }: TariffPromoViewProps) {
  const [categories, setCategories] = useState<CategoryRow[]>([]);
  const [selectedCatUuid, setSelectedCatUuid] = useState<string>('');
  const [packages, setPackages] = useState<PackageRow[]>([]);
  const [promos, setPromos] = useState<PromoRow[]>([]);

  const [newCatName, setNewCatName] = useState('');
  const [pkgMinutes, setPkgMinutes] = useState('60');
  const [pkgPrice, setPkgPrice] = useState('10000');

  const [promoMinMinutes, setPromoMinMinutes] = useState('120');
  const [promoBonusMinutes, setPromoBonusMinutes] = useState('15');
  const [promoCatUuid, setPromoCatUuid] = useState('');

  async function loadCategoriesAndPromos() {
    try {
      const [cats, prs] = await Promise.all([
        apiFetch<CategoryRow[]>(`/stores/${storeUuid}/categories`, token),
        apiFetch<PromoRow[]>(`/stores/${storeUuid}/promos`, token),
      ]);
      setCategories(cats);
      setPromos(prs);
      if (cats.length > 0 && !cats.some((c) => c.uuid === selectedCatUuid)) {
        setSelectedCatUuid(cats[0].uuid);
      } else if (cats.length === 0) {
        setSelectedCatUuid('');
        setPackages([]);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memuat kategori & promo');
    }
  }

  async function loadPackages(catUuid: string) {
    if (!catUuid) {
      setPackages([]);
      return;
    }
    try {
      const pkgs = await apiFetch<PackageRow[]>(`/stores/${storeUuid}/packages/${catUuid}`, token);
      setPackages(pkgs);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memuat paket tarif');
    }
  }

  useEffect(() => {
    void loadCategoriesAndPromos();
  }, [storeUuid, token]);

  useEffect(() => {
    void loadPackages(selectedCatUuid);
  }, [selectedCatUuid, storeUuid, token]);

  async function handleAddCategory(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await apiFetch<{ uuid: string }>(`/stores/${storeUuid}/categories`, token, {
        method: 'POST',
        body: { name: newCatName },
      });
      setNewCatName('');
      onToast('Kategori tarif ditambahkan');
      await loadCategoriesAndPromos();
      setSelectedCatUuid(res.uuid);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menambah kategori');
    }
  }

  async function handleDeleteCategory(catUuid: string) {
    try {
      await apiFetch(`/stores/${storeUuid}/categories/${catUuid}`, token, { method: 'DELETE' });
      onToast('Kategori dan paketnya dihapus');
      await loadCategoriesAndPromos();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menghapus kategori');
    }
  }

  async function handleAddPackage(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedCatUuid) return;
    try {
      await apiFetch(`/stores/${storeUuid}/packages`, token, {
        method: 'POST',
        body: {
          categoryUuid: selectedCatUuid,
          minutes: Number(pkgMinutes),
          price: Number(pkgPrice),
        },
      });
      onToast('Paket tarif disimpan & dikirim ke Bridge');
      await loadPackages(selectedCatUuid);
      await loadCategoriesAndPromos();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menambah paket');
    }
  }

  async function handleDeletePackage(pkgUuid: string) {
    try {
      await apiFetch(`/stores/${storeUuid}/packages/${pkgUuid}`, token, { method: 'DELETE' });
      onToast('Paket dihapus');
      await loadPackages(selectedCatUuid);
      await loadCategoriesAndPromos();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menghapus paket');
    }
  }

  async function handleAddPromo(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch(`/stores/${storeUuid}/promos`, token, {
        method: 'POST',
        body: {
          min_minutes: Number(promoMinMinutes),
          bonus_minutes: Number(promoBonusMinutes),
          category_uuid: promoCatUuid || null,
        },
      });
      onToast('Promo bonus waktu ditambahkan');
      await loadCategoriesAndPromos();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menambah promo');
    }
  }

  async function handleDeletePromo(promoUuid: string) {
    try {
      await apiFetch(`/stores/${storeUuid}/promos/${promoUuid}`, token, { method: 'DELETE' });
      onToast('Promo dihapus');
      await loadCategoriesAndPromos();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menghapus promo');
    }
  }

  const activeCategory = categories.find((c) => c.uuid === selectedCatUuid);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Categories panel */}
        <div className="lg:col-span-5 bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Tag className="w-4 h-4 text-blue-400" />
            <h2 className="text-sm font-semibold text-white">Kategori Unit & Tarif</h2>
          </div>

          <form onSubmit={handleAddCategory} className="flex gap-2">
            <input
              type="text"
              required
              value={newCatName}
              onChange={(e) => setNewCatName(e.target.value)}
              placeholder="Contoh: PS5 VIP / PC RTX"
              className="flex-1 px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-medium text-white whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" /> Tambah
            </button>
          </form>

          <div className="divide-y divide-slate-800/80 border border-slate-800 rounded-lg overflow-hidden">
            {categories.length === 0 ? (
              <div className="p-4 text-xs text-slate-500 text-center">Belum ada kategori.</div>
            ) : (
              categories.map((cat) => {
                const selected = cat.uuid === selectedCatUuid;
                return (
                  <div
                    key={cat.uuid}
                    className={`flex items-center justify-between px-3.5 py-2.5 cursor-pointer transition-colors ${
                      selected ? 'bg-blue-600/15 text-white' : 'hover:bg-slate-800/40 text-slate-300'
                    }`}
                    onClick={() => setSelectedCatUuid(cat.uuid)}
                  >
                    <div>
                      <div className="text-sm font-medium">{cat.name}</div>
                      <div className="text-xs text-slate-400 font-mono-tabular">{cat.paket} paket tarif</div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteCategory(cat.uuid);
                      }}
                      className="p-1.5 rounded text-slate-400 hover:text-red-400 cursor-pointer"
                      title="Hapus kategori"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Packages editor for selected category */}
        <div className="lg:col-span-7 bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">
              Paket Durasi {activeCategory ? `— ${activeCategory.name}` : ''}
            </h2>
            <span className="text-xs text-slate-400">Otomatis disinkronkan ke Local Bridge</span>
          </div>

          {selectedCatUuid ? (
            <>
              <form onSubmit={handleAddPackage} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Durasi (Menit)</label>
                  <input
                    type="number"
                    required
                    min={1}
                    value={pkgMinutes}
                    onChange={(e) => setPkgMinutes(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm font-mono-tabular text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Harga Paket (Rp)</label>
                  <input
                    type="number"
                    required
                    min={0}
                    value={pkgPrice}
                    onChange={(e) => setPkgPrice(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm font-mono-tabular text-white"
                  />
                </div>
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-medium text-white whitespace-nowrap cursor-pointer"
                >
                  <Plus className="w-4 h-4" /> Tambah Paket
                </button>
              </form>

              <div className="border border-slate-800 rounded-lg overflow-hidden">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-800 text-xs text-slate-400 text-left">
                      <th className="px-4 py-2.5 font-medium">Durasi</th>
                      <th className="px-4 py-2.5 font-medium text-right">Tarif</th>
                      <th className="px-4 py-2.5 font-medium text-right">Per Jam (Est.)</th>
                      <th className="px-4 py-2.5 font-medium text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {packages.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                          Belum ada paket pada kategori ini.
                        </td>
                      </tr>
                    ) : (
                      packages.map((p) => (
                        <tr key={p.uuid} className="hover:bg-slate-800/30">
                          <td className="px-4 py-2.5 font-mono-tabular text-white">{p.minutes} menit</td>
                          <td className="px-4 py-2.5 text-right font-mono-tabular text-emerald-400 font-medium">
                            {formatRp(p.price)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono-tabular text-slate-400">
                            {formatRp(Math.round((p.price / p.minutes) * 60))}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => void handleDeletePackage(p.uuid)}
                              className="p-1 text-slate-400 hover:text-red-400 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <div className="py-10 text-center text-sm text-slate-500">Pilih atau buat kategori terlebih dahulu.</div>
          )}
        </div>
      </div>

      {/* Bonus-minute Promos */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-amber-400" />
          <h2 className="text-sm font-semibold text-white">Promo Bonus Waktu Otomatis</h2>
        </div>

        <form onSubmit={handleAddPromo} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Minimal Main (Menit)</label>
            <input
              type="number"
              required
              min={1}
              value={promoMinMinutes}
              onChange={(e) => setPromoMinMinutes(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm font-mono-tabular text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Bonus Waktu (Menit)</label>
            <input
              type="number"
              required
              min={1}
              value={promoBonusMinutes}
              onChange={(e) => setPromoBonusMinutes(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm font-mono-tabular text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Berlaku Untuk Kategori</label>
            <select
              value={promoCatUuid}
              onChange={(e) => setPromoCatUuid(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white"
            >
              <option value="">Semua Kategori</option>
              {categories.map((c) => (
                <option key={c.uuid} value={c.uuid}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-medium text-white whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4" /> Tambah Promo
          </button>
        </form>

        <div className="border border-slate-800 rounded-lg overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-xs text-slate-400 text-left">
                <th className="px-4 py-2.5 font-medium">Minimal Durasi</th>
                <th className="px-4 py-2.5 font-medium">Bonus Waktu</th>
                <th className="px-4 py-2.5 font-medium">Kategori</th>
                <th className="px-4 py-2.5 font-medium text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {promos.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                    Belum ada promo aktif.
                  </td>
                </tr>
              ) : (
                promos.map((pr) => (
                  <tr key={pr.uuid} className="hover:bg-slate-800/30">
                    <td className="px-4 py-2.5 font-mono-tabular text-white">{pr.min_minutes} menit</td>
                    <td className="px-4 py-2.5 font-mono-tabular text-emerald-400">+{pr.bonus_minutes} menit</td>
                    <td className="px-4 py-2.5 text-slate-300">{pr.category || 'Semua Kategori'}</td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => void handleDeletePromo(pr.uuid)}
                        className="p-1 text-slate-400 hover:text-red-400 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

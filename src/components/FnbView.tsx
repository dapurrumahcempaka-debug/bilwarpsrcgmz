import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { apiFetch, formatRp } from '../api.ts';
import type { FnbItemRow } from '../types.ts';

interface FnbViewProps {
  token: string;
  storeUuid: string;
  onToast: (msg: string) => void;
}

export function FnbView({ token, storeUuid, onToast }: FnbViewProps) {
  const [items, setItems] = useState<FnbItemRow[]>([]);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Makanan');
  const [cost, setCost] = useState('');
  const [price, setPrice] = useState('');
  const [stock, setStock] = useState('');
  const [stockInputs, setStockInputs] = useState<Record<string, string>>({});

  async function load() {
    try {
      const list = await apiFetch<FnbItemRow[]>(`/stores/${storeUuid}/fnb`, token);
      setItems(list);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memuat menu FnB');
    }
  }

  useEffect(() => {
    void load();
  }, [storeUuid, token]);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch(`/stores/${storeUuid}/fnb`, token, {
        method: 'POST',
        body: {
          name,
          category,
          cost: Number(cost) || 0,
          price: Number(price) || 0,
          stock: Number(stock) || 0,
        },
      });
      setName('');
      setCost('');
      setPrice('');
      setStock('');
      onToast('Menu FnB disimpan & disinkronkan ke Bridge');
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menyimpan menu');
    }
  }

  async function addStock(uuid: string) {
    const qty = parseInt(stockInputs[uuid] || '10', 10);
    if (Number.isNaN(qty) || qty === 0) return;
    try {
      await apiFetch(`/stores/${storeUuid}/fnb/${uuid}/stock`, token, {
        method: 'POST',
        body: { add: qty },
      });
      setStockInputs((prev) => ({ ...prev, [uuid]: '' }));
      onToast('Stok diperbarui');
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memperbarui stok');
    }
  }

  async function remove(uuid: string) {
    try {
      await apiFetch(`/stores/${storeUuid}/fnb/${uuid}`, token, { method: 'DELETE' });
      onToast('Menu dihapus');
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menghapus menu');
    }
  }

  return (
    <div className="space-y-6">
      <form onSubmit={handleAdd} className="bg-[#111827] border border-slate-800 rounded-xl p-5">
        <h2 className="text-sm font-semibold text-white mb-4">Tambah Menu FnB</h2>
        <div className="grid grid-cols-1 md:grid-cols-6 gap-3 items-end">
          <div className="md:col-span-2">
            <label className="block text-xs text-slate-400 mb-1">Nama Menu</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Indomie Goreng / Es Teh"
              className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Kategori</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white"
            >
              <option>Makanan</option>
              <option>Minuman</option>
              <option>Snack</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Modal (Rp)</label>
            <input
              type="number"
              value={cost}
              onChange={(e) => setCost(e.target.value)}
              placeholder="0"
              className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm font-mono-tabular text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Harga Jual (Rp)</label>
            <input
              type="number"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              placeholder="0"
              className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm font-mono-tabular text-white"
            />
          </div>
          <div className="flex gap-2 items-end">
            <div className="flex-1">
              <label className="block text-xs text-slate-400 mb-1">Stok</label>
              <input
                type="number"
                value={stock}
                onChange={(e) => setStock(e.target.value)}
                placeholder="0"
                className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm font-mono-tabular text-white"
              />
            </div>
            <button
              type="submit"
              className="inline-flex items-center gap-1 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-medium text-white whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" /> Simpan
            </button>
          </div>
        </div>
      </form>

      <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-xs text-slate-400 text-left">
                <th className="px-5 py-3 font-medium">Menu</th>
                <th className="px-5 py-3 font-medium">Kategori</th>
                <th className="px-5 py-3 font-medium text-right">Modal</th>
                <th className="px-5 py-3 font-medium text-right">Harga Jual</th>
                <th className="px-5 py-3 font-medium text-right">Stok</th>
                <th className="px-5 py-3 font-medium text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-8 text-center text-slate-500">
                    Belum ada menu FnB.
                  </td>
                </tr>
              ) : (
                items.map((item) => (
                  <tr key={item.uuid} className="hover:bg-slate-800/30">
                    <td className="px-5 py-3 font-medium text-white">{item.name}</td>
                    <td className="px-5 py-3 text-slate-400">{item.category}</td>
                    <td className="px-5 py-3 text-right font-mono-tabular text-slate-300">{formatRp(item.cost)}</td>
                    <td className="px-5 py-3 text-right font-mono-tabular text-white">{formatRp(item.price)}</td>
                    <td className="px-5 py-3 text-right font-mono-tabular">{item.stock}</td>
                    <td className="px-5 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <input
                          type="number"
                          value={stockInputs[item.uuid] ?? ''}
                          onChange={(e) => setStockInputs((prev) => ({ ...prev, [item.uuid]: e.target.value }))}
                          placeholder="+10"
                          className="w-16 px-2 py-1 rounded bg-[#0b1120] border border-slate-700 text-xs font-mono-tabular text-white"
                        />
                        <button
                          type="button"
                          onClick={() => void addStock(item.uuid)}
                          className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 cursor-pointer"
                        >
                          +Stok
                        </button>
                        <button
                          type="button"
                          onClick={() => void remove(item.uuid)}
                          className="p-1 rounded text-slate-400 hover:text-red-400 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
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

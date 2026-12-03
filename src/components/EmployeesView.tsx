import { useEffect, useState } from 'react';
import { KeyRound, Plus, Shield, Trash2, UserCheck, UserX, X } from 'lucide-react';
import { apiFetch } from '../api.ts';
import type { EmployeeAccount, PermissionKey } from '../types.ts';

interface EmployeesViewProps {
  token: string;
  storeUuid: string;
  currentEmployeeUuid?: string;
  onToast: (msg: string) => void;
}

export const PERMISSION_CATALOG: Array<{
  key: PermissionKey;
  label: string;
  desc: string;
}> = [
  { key: 'rental', label: 'Rental & Kontrol Unit', desc: 'Mulai, tambah waktu, pause/resume, stop, FnB sesi, lock/unlock & pantau layar' },
  { key: 'units_manage', label: 'Tambah / Hapus Unit', desc: 'Mendaftarkan atau menghapus unit TV/PC baru di toko' },
  { key: 'active', label: 'Sesi & Antrean Perintah', desc: 'Melihat daftar sesi berjalan dan audit status command queue' },
  { key: 'fnb', label: 'FnB & Kelola Stok', desc: 'Menambah menu makanan/minuman, mengubah stok, atau menghapus menu' },
  { key: 'member', label: 'Membership & Top Up', desc: 'Mendaftarkan member baru, isi saldo deposit & melihat mutasi saldo' },
  { key: 'tariff', label: 'Tarif & Promo', desc: 'Mengatur kategori unit, paket harga durasi, dan promo bonus menit' },
  { key: 'voucher', label: 'Voucher', desc: 'Membuat kode voucher baru dan menghapus voucher' },
  { key: 'media', label: 'Tampilan & TV APK', desc: 'Upload wallpaper/video lock screen, tata letak & rollout OTA APK TV' },
  { key: 'report', label: 'Laporan Omzet & CSV', desc: 'Melihat rekap pendapatan rental/FnB dan unduh CSV' },
  { key: 'settings', label: 'Pengaturan & Bridge', desc: 'Mengatur tarif dasar, PIN klien, mode install & rotasi token Local Bridge' },
  { key: 'employees', label: 'Pegawai & Hak Akses', desc: 'Membuat akun pegawai, ubah fitur yang diizinkan & reset password' },
  { key: 'drive', label: 'Google Drive & Backup', desc: 'Hubungkan Google Drive untuk backup laporan, kelola file & impor media klien' },
];

const ROLE_PRESETS: Array<{ label: string; roleName: string; perms: PermissionKey[] }> = [
  {
    label: 'Kasir Standar',
    roleName: 'Kasir',
    perms: ['rental', 'active', 'fnb', 'member', 'voucher'],
  },
  {
    label: 'Supervisor Shift',
    roleName: 'Supervisor',
    perms: ['rental', 'units_manage', 'active', 'fnb', 'member', 'tariff', 'voucher', 'report'],
  },
  {
    label: 'Teknisi / Maintenance',
    roleName: 'Teknisi',
    perms: ['rental', 'units_manage', 'media', 'settings'],
  },
  {
    label: 'Semua Fitur',
    roleName: 'Manajer',
    perms: PERMISSION_CATALOG.map((p) => p.key),
  },
];

const PERM_LABEL_MAP = Object.fromEntries(PERMISSION_CATALOG.map((p) => [p.key, p.label])) as Record<
  PermissionKey,
  string
>;

export function EmployeesView({
  token,
  storeUuid,
  currentEmployeeUuid,
  onToast,
}: EmployeesViewProps) {
  const [employees, setEmployees] = useState<EmployeeAccount[]>([]);
  const [loading, setLoading] = useState(true);

  // Create form
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [roleLabel, setRoleLabel] = useState('Kasir');
  const [password, setPassword] = useState('');
  const [permissions, setPermissions] = useState<PermissionKey[]>([
    'rental',
    'active',
    'fnb',
    'member',
    'voucher',
  ]);
  const [saving, setSaving] = useState(false);

  // Edit permissions modal
  const [editEmp, setEditEmp] = useState<EmployeeAccount | null>(null);
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editRoleLabel, setEditRoleLabel] = useState('');
  const [editPermissions, setEditPermissions] = useState<PermissionKey[]>([]);
  const [editActive, setEditActive] = useState(true);

  // Reset password modal
  const [resetEmp, setResetEmp] = useState<EmployeeAccount | null>(null);
  const [resetPasswordVal, setResetPasswordVal] = useState('');

  // Confirm 2-step delete
  const [confirmDeleteUuid, setConfirmDeleteUuid] = useState<string | null>(null);

  async function load() {
    try {
      const list = await apiFetch<EmployeeAccount[]>(`/stores/${storeUuid}/employees`, token);
      setEmployees(list);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memuat daftar pegawai');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [storeUuid, token]);

  function togglePerm(list: PermissionKey[], key: PermissionKey): PermissionKey[] {
    return list.includes(key) ? list.filter((p) => p !== key) : [...list, key];
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch(`/stores/${storeUuid}/employees`, token, {
        method: 'POST',
        body: {
          displayName,
          username,
          roleLabel,
          password,
          permissions,
          isActive: true,
        },
      });
      setDisplayName('');
      setUsername('');
      setPassword('');
      onToast('Akun pegawai berhasil dibuat');
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal membuat akun pegawai');
    } finally {
      setSaving(false);
    }
  }

  function openEditModal(emp: EmployeeAccount) {
    setEditEmp(emp);
    setEditDisplayName(emp.displayName);
    setEditRoleLabel(emp.roleLabel);
    setEditPermissions([...emp.permissions]);
    setEditActive(emp.isActive);
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editEmp) return;
    try {
      await apiFetch(`/stores/${storeUuid}/employees/${editEmp.uuid}`, token, {
        method: 'PATCH',
        body: {
          displayName: editDisplayName,
          roleLabel: editRoleLabel,
          permissions: editPermissions,
          isActive: editActive,
        },
      });
      setEditEmp(null);
      onToast('Hak akses pegawai diperbarui');
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memperbarui pegawai');
    }
  }

  async function handleToggleActive(emp: EmployeeAccount) {
    try {
      await apiFetch(`/stores/${storeUuid}/employees/${emp.uuid}`, token, {
        method: 'PATCH',
        body: { isActive: !emp.isActive },
      });
      onToast(emp.isActive ? `Akun ${emp.displayName} dinonaktifkan` : `Akun ${emp.displayName} diaktifkan`);
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mengubah status pegawai');
    }
  }

  async function handleResetPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!resetEmp) return;
    try {
      await apiFetch(`/stores/${storeUuid}/employees/${resetEmp.uuid}/reset-password`, token, {
        method: 'POST',
        body: { password: resetPasswordVal },
      });
      setResetEmp(null);
      setResetPasswordVal('');
      onToast(`Password untuk ${resetEmp.username} berhasil direset`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mereset password');
    }
  }

  async function handleDelete(empUuid: string) {
    try {
      await apiFetch(`/stores/${storeUuid}/employees/${empUuid}`, token, { method: 'DELETE' });
      setConfirmDeleteUuid(null);
      onToast('Akun pegawai dihapus');
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menghapus pegawai');
    }
  }

  const activeCount = employees.filter((e) => e.isActive).length;
  const inactiveCount = employees.length - activeCount;

  return (
    <div className="space-y-6">
      {/* KPI */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400">Total Akun Pegawai</div>
          <div className="mt-1 text-2xl font-semibold text-white font-mono-tabular">{employees.length}</div>
        </div>
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400">Pegawai Aktif</div>
          <div className="mt-1 text-2xl font-semibold text-emerald-400 font-mono-tabular">{activeCount}</div>
        </div>
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400">Dinonaktifkan</div>
          <div className="mt-1 text-2xl font-semibold text-amber-400 font-mono-tabular">{inactiveCount}</div>
        </div>
      </div>

      {/* Create Employee Form */}
      <form onSubmit={handleCreate} className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-blue-400" />
            <h2 className="text-sm font-semibold text-white">Buat Login Pegawai & Atur Fitur</h2>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-400">Preset cepat:</span>
            {ROLE_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  setRoleLabel(preset.roleName);
                  setPermissions([...preset.perms]);
                }}
                className="px-2.5 py-1 rounded-md bg-[#0b1120] hover:bg-slate-800 border border-slate-700 text-slate-200 whitespace-nowrap cursor-pointer"
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Nama Lengkap</label>
            <input
              type="text"
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="mis. Budi Santoso"
              className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Username Login</label>
            <input
              type="text"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, ''))}
              placeholder="mis. kasir_pagi"
              className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm font-mono-tabular text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Jabatan / Label</label>
            <input
              type="text"
              required
              value={roleLabel}
              onChange={(e) => setRoleLabel(e.target.value)}
              placeholder="Kasir"
              className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Password / PIN Awal (min. 4)</label>
            <input
              type="password"
              required
              minLength={4}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••"
              className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white"
            />
          </div>
        </div>

        <div>
          <div className="text-xs font-medium text-slate-300 mb-2">
            Fitur yang Dapat Diakses Pegawai ({permissions.length} dipilih)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {PERMISSION_CATALOG.map((item) => {
              const checked = permissions.includes(item.key);
              return (
                <label
                  key={item.key}
                  className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer transition-colors ${
                    checked
                      ? 'bg-blue-600/10 border-blue-500/40 text-white'
                      : 'bg-[#0b1120] border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => setPermissions((prev) => togglePerm(prev, item.key))}
                    className="mt-0.5 accent-blue-500"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold">{item.label}</div>
                    <div className="text-[11px] text-slate-400 leading-snug mt-0.5">{item.desc}</div>
                  </div>
                </label>
              );
            })}
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-sm font-medium text-white whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            {saving ? 'Menyimpan...' : 'Buat Akun Pegawai'}
          </button>
        </div>
      </form>

      {/* Employee List */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">Daftar Akun Pegawai</h3>
          <span className="text-xs text-slate-400">Login via tab "Login Pegawai" di halaman masuk</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-xs text-slate-400 text-left">
                <th className="px-5 py-3 font-medium">Pegawai</th>
                <th className="px-5 py-3 font-medium">Username</th>
                <th className="px-5 py-3 font-medium">Fitur Diizinkan</th>
                <th className="px-5 py-3 font-medium">Status</th>
                <th className="px-5 py-3 font-medium">Login Terakhir</th>
                <th className="px-5 py-3 font-medium text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-5 py-8 text-center text-slate-500">
                    Memuat data pegawai...
                  </td>
                </tr>
              ) : employees.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-8 text-center text-slate-500">
                    Belum ada akun pegawai. Gunakan formulir di atas untuk menambahkan kasir atau staf.
                  </td>
                </tr>
              ) : (
                employees.map((emp) => {
                  const isSelf = currentEmployeeUuid === emp.uuid;
                  const permNames =
                    emp.permissions.length === PERMISSION_CATALOG.length
                      ? 'Akses Penuh'
                      : emp.permissions.length === 0
                        ? 'Tidak ada fitur'
                        : emp.permissions.map((k) => PERM_LABEL_MAP[k] || k).join(' · ');

                  return (
                    <tr key={emp.uuid} className="hover:bg-slate-800/30">
                      <td className="px-5 py-3">
                        <div className="font-medium text-white">{emp.displayName}</div>
                        <div className="text-xs text-slate-400">{emp.roleLabel}</div>
                      </td>
                      <td className="px-5 py-3 font-mono-tabular text-sky-300">{emp.username}</td>
                      <td className="px-5 py-3 text-xs text-slate-300 max-w-sm">{permNames}</td>
                      <td className="px-5 py-3 text-xs font-semibold">
                        <span className={emp.isActive ? 'text-emerald-400' : 'text-amber-400'}>
                          {emp.isActive ? 'AKTIF' : 'NONAKTIF'}
                        </span>
                      </td>
                      <td className="px-5 py-3 font-mono-tabular text-xs text-slate-400">
                        {emp.lastLoginAt ? new Date(emp.lastLoginAt).toLocaleString('id-ID') : 'Belum pernah'}
                      </td>
                      <td className="px-5 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(emp)}
                            className="px-2.5 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-100 whitespace-nowrap cursor-pointer"
                          >
                            Atur Fitur
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setResetEmp(emp);
                              setResetPasswordVal('');
                            }}
                            className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                            title="Reset Password"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                          </button>
                          {!isSelf && (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleToggleActive(emp)}
                                className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                                title={emp.isActive ? 'Nonaktifkan akun' : 'Aktifkan akun'}
                              >
                                {emp.isActive ? (
                                  <UserX className="w-3.5 h-3.5 text-amber-400" />
                                ) : (
                                  <UserCheck className="w-3.5 h-3.5 text-emerald-400" />
                                )}
                              </button>
                              {confirmDeleteUuid === emp.uuid ? (
                                <button
                                  type="button"
                                  onClick={() => void handleDelete(emp.uuid)}
                                  className="px-2.5 py-1.5 rounded bg-red-600 hover:bg-red-500 text-xs text-white whitespace-nowrap cursor-pointer"
                                >
                                  Konfirmasi Hapus
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteUuid(emp.uuid)}
                                  className="p-1.5 rounded bg-slate-800 hover:bg-red-900/60 text-slate-400 hover:text-red-300 cursor-pointer"
                                  title="Hapus akun"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit Permissions Modal */}
      {editEmp && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEdit}
            className="w-full max-w-2xl bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-white">
                  Edit Akses Pegawai — {editEmp.username}
                </h3>
                <p className="text-xs text-slate-400">Perubahan fitur langsung berlaku pada sesi pegawai aktif.</p>
              </div>
              <button
                type="button"
                onClick={() => setEditEmp(null)}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Nama Lengkap</label>
                <input
                  type="text"
                  required
                  value={editDisplayName}
                  onChange={(e) => setEditDisplayName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Jabatan</label>
                <input
                  type="text"
                  required
                  value={editRoleLabel}
                  onChange={(e) => setEditRoleLabel(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Status Akun</label>
                <select
                  value={editActive ? '1' : '0'}
                  onChange={(e) => setEditActive(e.target.value === '1')}
                  className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white"
                >
                  <option value="1">Aktif</option>
                  <option value="0">Nonaktif</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {PERMISSION_CATALOG.map((item) => {
                const checked = editPermissions.includes(item.key);
                return (
                  <label
                    key={item.key}
                    className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer ${
                      checked
                        ? 'bg-blue-600/10 border-blue-500/40 text-white'
                        : 'bg-[#0b1120] border-slate-800 text-slate-300'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => setEditPermissions((prev) => togglePerm(prev, item.key))}
                      className="mt-0.5 accent-blue-500"
                    />
                    <div>
                      <div className="text-xs font-semibold">{item.label}</div>
                      <div className="text-[11px] text-slate-400">{item.desc}</div>
                    </div>
                  </label>
                );
              })}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditEmp(null)}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white cursor-pointer"
              >
                Simpan Perubahan
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Reset Password Modal */}
      {resetEmp && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={handleResetPassword}
            className="w-full max-w-sm bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">Reset Password — {resetEmp.username}</h3>
              <button
                type="button"
                onClick={() => setResetEmp(null)}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Password / PIN Baru (min. 4 karakter)</label>
              <input
                type="password"
                required
                minLength={4}
                value={resetPasswordVal}
                onChange={(e) => setResetPasswordVal(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-sm text-white"
                autoFocus
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setResetEmp(null)}
                className="px-3.5 py-2 rounded-lg bg-slate-800 text-xs text-slate-200 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white cursor-pointer"
              >
                Simpan Password
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  Cloud,
  DatabaseBackup,
  Download,
  ExternalLink,
  FileCode2,
  FileImage,
  FileText,
  Folder,
  FolderOpen,
  HardDrive,
  LogOut,
  Pencil,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch } from '../api.ts';
import {
  clearCachedToken,
  getAccessToken,
  getCurrentGoogleUser,
  googleDriveLogout,
  googleDriveSignIn,
  subscribeGoogleAuth,
} from '../googleDriveAuth.ts';
import type { PermissionKey, ReportResponse, StoreProfile } from '../types.ts';

interface GoogleDriveViewProps {
  token: string;
  store: StoreProfile;
  isOwner: boolean;
  permissions: PermissionKey[];
  onStoreUpdated: (patch: Partial<StoreProfile>) => void;
  onToast: (msg: string) => void;
}

interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
  parents?: string[];
}

type FilterMode = 'all' | 'folders' | 'images' | 'backups';

type PendingMutation =
  | {
      kind: 'upload_file';
      file: File;
      folderId: string | null;
      folderName: string;
    }
  | {
      kind: 'backup_store';
      folderName: string;
      backupFileName: string;
      csvFileName: string;
      payloadJson: string;
      payloadCsv: string;
      summaryText: string;
    }
  | {
      kind: 'rename_file';
      file: DriveFileItem;
      newName: string;
    }
  | {
      kind: 'trash_file';
      file: DriveFileItem;
    }
  | {
      kind: 'import_media';
      file: DriveFileItem;
      slot: 'logo' | 'lock';
    };

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

function isSafeHttpsUrl(url: string | undefined | null): url is string {
  if (!url) return false;
  return /^https:\/\/[^\s]+$/i.test(url);
}

function formatBytes(sizeStr?: string): string {
  const bytes = Number(sizeStr || 0);
  if (!Number.isFinite(bytes) || bytes <= 0) return '-';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDateTime(iso?: string): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function isImageMime(mimeType: string, name: string): boolean {
  if (mimeType.startsWith('image/')) return true;
  return /\.(png|jpe?g|webp)$/i.test(name);
}

function sanitizeUploadExt(mimeType: string, name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.png') || mimeType === 'image/png') return '.png';
  if (lower.endsWith('.webp') || mimeType === 'image/webp') return '.webp';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg') || mimeType === 'image/jpeg') return '.jpg';
  return '.png';
}

function escapeDriveQueryValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function csvCell(val: unknown): string {
  const s = String(val ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function GoogleDriveView({
  token,
  store,
  isOwner,
  permissions,
  onStoreUpdated,
  onToast,
}: GoogleDriveViewProps) {
  const [googleUser, setGoogleUser] = useState<User | null>(() => getCurrentGoogleUser());
  const [accessToken, setAccessToken] = useState<string | null>(() => getAccessToken());
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState('');

  const [files, setFiles] = useState<DriveFileItem[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [driveError, setDriveError] = useState('');
  const [searchText, setSearchText] = useState('');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [scopeFolderOnly, setScopeFolderOnly] = useState(false);
  const [storeFolderId, setStoreFolderId] = useState<string | null>(null);

  const [preparingBackup, setPreparingBackup] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [pendingMutation, setPendingMutation] = useState<PendingMutation | null>(null);
  const [renameTarget, setRenameTarget] = useState<DriveFileItem | null>(null);
  const [renameInput, setRenameInput] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const storeFolderName = `RC Game Zone - ${store.code}`;

  const canImportLogo = isOwner || permissions.includes('settings') || permissions.includes('media');
  const canImportLock = isOwner || permissions.includes('media');
  const canBackupReport = isOwner || permissions.includes('report');
  const canBackupUnits =
    isOwner || permissions.includes('rental') || permissions.includes('active') || permissions.includes('media');
  const canBackupFnb = isOwner || permissions.includes('fnb');
  const canBackupMember = isOwner || permissions.includes('member');
  const canBackupTariff = isOwner || permissions.includes('tariff');

  useEffect(() => {
    const unsub = subscribeGoogleAuth((u) => {
      setGoogleUser(u);
      setAccessToken(getAccessToken());
    });
    return unsub;
  }, []);

  const handleUnauthorizedDrive = useCallback((message?: string) => {
    clearCachedToken();
    setAccessToken(null);
    setFiles([]);
    setStoreFolderId(null);
    setAuthError(
      message || 'Sesi Google Drive berakhir atau perlu otorisasi ulang. Silakan masuk kembali dengan Google.'
    );
  }, []);

  const driveFetch = useCallback(
    async (url: string, init: RequestInit = {}, overrideToken?: string): Promise<Response> => {
      const tok = overrideToken || getAccessToken();
      if (!tok) {
        handleUnauthorizedDrive('Silakan hubungkan akun Google Drive terlebih dahulu.');
        throw new Error('Token Google Drive tidak tersedia');
      }
      const headers = new Headers(init.headers || {});
      headers.set('Authorization', `Bearer ${tok}`);
      const res = await fetch(url, { ...init, headers });
      if (res.status === 401) {
        handleUnauthorizedDrive();
        throw new Error('Otorisasi Google Drive berakhir (401).');
      }
      return res;
    },
    [handleUnauthorizedDrive]
  );

  const findStoreFolder = useCallback(
    async (overrideToken?: string): Promise<string | null> => {
      const q = `name = '${escapeDriveQueryValue(storeFolderName)}' and mimeType = '${FOLDER_MIME}' and trashed = false`;
      const params = new URLSearchParams({
        q,
        fields: 'files(id,name)',
        pageSize: '5',
      });
      const res = await driveFetch(`${DRIVE_API}/files?${params.toString()}`, {}, overrideToken);
      if (!res.ok) return null;
      const data = (await res.json()) as { files?: Array<{ id: string; name: string }> };
      const found = data.files?.[0]?.id || null;
      setStoreFolderId(found);
      return found;
    },
    [driveFetch, storeFolderName]
  );

  const loadFiles = useCallback(
    async (overrideToken?: string) => {
      const tok = overrideToken || getAccessToken();
      if (!tok) return;
      setLoadingFiles(true);
      setDriveError('');
      try {
        let activeFolderId = storeFolderId;
        if (!activeFolderId) {
          activeFolderId = await findStoreFolder(tok);
        }

        const clauses: string[] = ['trashed = false'];
        if (scopeFolderOnly && activeFolderId) {
          clauses.push(`'${escapeDriveQueryValue(activeFolderId)}' in parents`);
        }
        if (searchText.trim()) {
          clauses.push(`name contains '${escapeDriveQueryValue(searchText.trim())}'`);
        }
        if (filterMode === 'folders') {
          clauses.push(`mimeType = '${FOLDER_MIME}'`);
        } else if (filterMode === 'images') {
          clauses.push(`mimeType contains 'image/'`);
        } else if (filterMode === 'backups') {
          clauses.push(
            `(name contains 'backup' or mimeType = 'application/json' or mimeType = 'text/csv')`
          );
        }

        const params = new URLSearchParams({
          q: clauses.join(' and '),
          fields: 'files(id,name,mimeType,size,modifiedTime,webViewLink,parents)',
          orderBy: 'modifiedTime desc',
          pageSize: '60',
        });

        const res = await driveFetch(`${DRIVE_API}/files?${params.toString()}`, {}, tok);
        if (!res.ok) {
          const errJson = (await res.json().catch(() => ({}))) as {
            error?: { message?: string };
          };
          throw new Error(errJson.error?.message || `Gagal memuat Google Drive (HTTP ${res.status})`);
        }
        const data = (await res.json()) as { files?: DriveFileItem[] };
        setFiles(data.files || []);
      } catch (err) {
        setDriveError(err instanceof Error ? err.message : 'Gagal memuat daftar file Drive');
      } finally {
        setLoadingFiles(false);
      }
    },
    [driveFetch, filterMode, findStoreFolder, scopeFolderOnly, searchText, storeFolderId]
  );

  useEffect(() => {
    if (accessToken) {
      void loadFiles(accessToken);
    }
  }, [accessToken, filterMode, scopeFolderOnly, loadFiles]);

  async function handleGoogleSignIn() {
    setSigningIn(true);
    setAuthError('');
    try {
      const { user, accessToken: tok } = await googleDriveSignIn();
      setGoogleUser(user);
      setAccessToken(tok);
      onToast(`Google Drive terhubung (${user.email || user.displayName || 'Akun Google'})`);
      await loadFiles(tok);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Gagal masuk dengan Google');
    } finally {
      setSigningIn(false);
    }
  }

  async function handleGoogleSignOut() {
    await googleDriveLogout();
    setGoogleUser(null);
    setAccessToken(null);
    setFiles([]);
    setStoreFolderId(null);
    onToast('Koneksi Google Drive diputuskan');
  }

  async function ensureStoreFolder(tok: string): Promise<string> {
    const existing = await findStoreFolder(tok);
    if (existing) return existing;

    const createRes = await driveFetch(
      `${DRIVE_API}/files?fields=id,name`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: storeFolderName,
          mimeType: FOLDER_MIME,
        }),
      },
      tok
    );
    if (!createRes.ok) {
      const errJson = (await createRes.json().catch(() => ({}))) as { error?: { message?: string } };
      throw new Error(errJson.error?.message || 'Gagal membuat folder backup toko di Drive');
    }
    const created = (await createRes.json()) as { id: string };
    setStoreFolderId(created.id);
    return created.id;
  }

  async function uploadMultipartToDrive(
    tok: string,
    fileName: string,
    mimeType: string,
    content: Blob | string,
    parentId?: string | null
  ): Promise<DriveFileItem> {
    const metadata: Record<string, unknown> = {
      name: fileName,
      mimeType,
    };
    if (parentId) {
      metadata.parents = [parentId];
    }

    const form = new FormData();
    form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
    form.append(
      'file',
      typeof content === 'string' ? new Blob([content], { type: mimeType }) : content
    );

    const res = await driveFetch(
      `${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id,name,mimeType,size,modifiedTime,webViewLink,parents`,
      {
        method: 'POST',
        body: form,
      },
      tok
    );
    if (!res.ok) {
      const errJson = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      throw new Error(errJson.error?.message || 'Gagal mengunggah file ke Google Drive');
    }
    return (await res.json()) as DriveFileItem;
  }

  async function prepareStoreBackupModal() {
    setPreparingBackup(true);
    try {
      const todayFrom = new Date();
      todayFrom.setDate(todayFrom.getDate() - 30);
      const fromStr = todayFrom.toISOString().slice(0, 10);
      const toStr = new Date().toISOString().slice(0, 10);

      const [unitsRes, fnbRes, membersRes, categoriesRes, reportRes] = await Promise.all([
        canBackupUnits
          ? apiFetch<{ units: unknown[] }>(`/stores/${store.uuid}/units`, token).catch(() => null)
          : Promise.resolve(null),
        canBackupFnb
          ? apiFetch<unknown[]>(`/stores/${store.uuid}/fnb`, token).catch(() => null)
          : Promise.resolve(null),
        canBackupMember
          ? apiFetch<unknown[]>(`/stores/${store.uuid}/members`, token).catch(() => null)
          : Promise.resolve(null),
        canBackupTariff
          ? apiFetch<unknown[]>(`/stores/${store.uuid}/categories`, token).catch(() => null)
          : Promise.resolve(null),
        canBackupReport
          ? apiFetch<ReportResponse>(
              `/stores/${store.uuid}/report?from=${fromStr}&to=${toStr}`,
              token
            ).catch(() => null)
          : Promise.resolve(null),
      ]);

      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const backupFileName = `rc-backup-${store.code}-${stamp}.json`;
      const csvFileName = `rc-laporan-${store.code}-${stamp}.csv`;

      const backupDoc = {
        app: 'RC Game Zone Billing',
        exportedAt: new Date().toISOString(),
        store: {
          code: store.code,
          name: store.name,
          address: store.address,
          phone: store.phone,
        },
        period30Days: { from: fromStr, to: toStr },
        units: unitsRes?.units || [],
        categories: categoriesRes || [],
        fnb: fnbRes || [],
        members: membersRes || [],
        report30Days: reportRes || { rows: [], rental: 0, fnb: 0, total: 0, count: 0 },
      };

      const csvLines = [
        'UUID,Unit,Menit,Rental,FnB,MetodeBayar,WaktuSelesai,Sumber',
        ...(reportRes?.rows || []).map((r) =>
          [
            csvCell(r.uuid),
            csvCell(r.unit),
            csvCell(r.total_minutes),
            csvCell(r.rental_cost),
            csvCell(r.fnb_cost),
            csvCell(r.pay_method),
            csvCell(new Date(r.closed_ts).toISOString()),
            csvCell(r.origin),
          ].join(',')
        ),
      ].join('\n');

      const unitCount = Array.isArray(unitsRes?.units) ? unitsRes.units.length : 0;
      const memberCount = Array.isArray(membersRes) ? membersRes.length : 0;
      const fnbCount = Array.isArray(fnbRes) ? fnbRes.length : 0;
      const trxCount = reportRes?.count || 0;

      setPendingMutation({
        kind: 'backup_store',
        folderName: storeFolderName,
        backupFileName,
        csvFileName,
        payloadJson: JSON.stringify(backupDoc, null, 2),
        payloadCsv: csvLines,
        summaryText: `${unitCount} unit, ${fnbCount} menu FnB, ${memberCount} member, ${trxCount} transaksi (30 hari terakhir)`,
      });
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menyiapkan data backup toko');
    } finally {
      setPreparingBackup(false);
    }
  }

  async function handleDownloadFile(file: DriveFileItem) {
    if (file.mimeType === FOLDER_MIME) return;
    try {
      const isGoogleDoc = file.mimeType.startsWith('application/vnd.google-apps.');
      const url = isGoogleDoc
        ? `${DRIVE_API}/files/${encodeURIComponent(file.id)}/export?mimeType=application/pdf`
        : `${DRIVE_API}/files/${encodeURIComponent(file.id)}?alt=media`;
      const res = await driveFetch(url);
      if (!res.ok) {
        throw new Error(`Gagal mengunduh file (HTTP ${res.status})`);
      }
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objUrl;
      anchor.download = isGoogleDoc ? `${file.name}.pdf` : file.name;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(objUrl);
      onToast(`Mengunduh ${file.name}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mengunduh file');
    }
  }

  async function executePendingMutation() {
    if (!pendingMutation) return;
    const tok = getAccessToken();
    if (!tok) {
      handleUnauthorizedDrive();
      setPendingMutation(null);
      return;
    }

    setMutating(true);
    try {
      if (pendingMutation.kind === 'upload_file') {
        const targetFolderId = pendingMutation.folderId || (await ensureStoreFolder(tok));
        await uploadMultipartToDrive(
          tok,
          pendingMutation.file.name,
          pendingMutation.file.type || 'application/octet-stream',
          pendingMutation.file,
          targetFolderId
        );
        onToast(`File "${pendingMutation.file.name}" berhasil diunggah ke Google Drive`);
        await loadFiles(tok);
      } else if (pendingMutation.kind === 'backup_store') {
        const folderId = await ensureStoreFolder(tok);
        await uploadMultipartToDrive(
          tok,
          pendingMutation.backupFileName,
          'application/json',
          pendingMutation.payloadJson,
          folderId
        );
        await uploadMultipartToDrive(
          tok,
          pendingMutation.csvFileName,
          'text/csv',
          pendingMutation.payloadCsv,
          folderId
        );
        onToast(`Backup toko & CSV laporan berhasil disimpan ke folder "${pendingMutation.folderName}"`);
        await loadFiles(tok);
      } else if (pendingMutation.kind === 'rename_file') {
        const res = await driveFetch(
          `${DRIVE_API}/files/${encodeURIComponent(pendingMutation.file.id)}?fields=id,name`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: pendingMutation.newName }),
          },
          tok
        );
        if (!res.ok) {
          const errJson = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
          throw new Error(errJson.error?.message || 'Gagal mengganti nama file di Google Drive');
        }
        setRenameTarget(null);
        setRenameInput('');
        onToast(`File diubah namanya menjadi "${pendingMutation.newName}"`);
        await loadFiles(tok);
      } else if (pendingMutation.kind === 'trash_file') {
        const res = await driveFetch(
          `${DRIVE_API}/files/${encodeURIComponent(pendingMutation.file.id)}`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ trashed: true }),
          },
          tok
        );
        if (!res.ok) {
          const errJson = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
          throw new Error(errJson.error?.message || 'Gagal memindahkan file ke Sampah Drive');
        }
        onToast(`"${pendingMutation.file.name}" dipindahkan ke Sampah Google Drive`);
        await loadFiles(tok);
      } else if (pendingMutation.kind === 'import_media') {
        const dlRes = await driveFetch(
          `${DRIVE_API}/files/${encodeURIComponent(pendingMutation.file.id)}?alt=media`,
          {},
          tok
        );
        if (!dlRes.ok) {
          throw new Error('Gagal mengambil gambar dari Google Drive');
        }
        const blob = await dlRes.blob();
        if (pendingMutation.slot === 'logo' && blob.size > 10 * 1024 * 1024) {
          throw new Error('Ukuran gambar melebihi batas 10 MB untuk Logo Toko');
        }
        const ext = sanitizeUploadExt(blob.type || pendingMutation.file.mimeType, pendingMutation.file.name);
        const safeName = `${pendingMutation.slot}-drive${ext}`;
        const uploadRes = await apiFetch<{ ok: boolean; file: string; logoUrl?: string }>(
          `/stores/${store.uuid}/media/${pendingMutation.slot}`,
          token,
          {
            method: 'POST',
            rawBody: blob,
            headers: { 'x-filename': encodeURIComponent(safeName) },
          }
        );
        if (pendingMutation.slot === 'logo' && uploadRes.logoUrl) {
          onStoreUpdated({ logoUrl: uploadRes.logoUrl });
        }
        onToast(
          pendingMutation.slot === 'logo'
            ? 'Logo Rental PS berhasil diimpor dari Google Drive dengan efek kilau otomatis!'
            : 'Wallpaper Layar Kunci Klien berhasil diimpor dari Google Drive!'
        );
      }
      setPendingMutation(null);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Operasi Google Drive gagal');
    } finally {
      setMutating(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header & Connection Status */}
      <div className="rc-surface-card border rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-xl rc-btn-primary flex items-center justify-center shrink-0">
            <HardDrive className="w-5 h-5 text-white" />
          </div>
          <div>
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              Integrasi Google Drive
              {accessToken && (
                <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  Terhubung
                </span>
              )}
            </h2>
            <p className="text-xs text-slate-400 mt-1 max-w-2xl">
              Simpan backup laporan omzet & data unit RC Game Zone ke Google Drive, kelola file cloud, dan impor logo atau wallpaper layar kunci langsung dari Drive Anda.
            </p>
          </div>
        </div>

        {accessToken && googleUser && (
          <div className="flex items-center gap-3 rc-surface-inset border rounded-xl px-3.5 py-2.5 shrink-0">
            {isSafeHttpsUrl(googleUser.photoURL) ? (
              <img
                src={googleUser.photoURL}
                alt={googleUser.displayName || 'Google User'}
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded-full border border-slate-700 object-cover"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-sky-500/20 text-sky-300 flex items-center justify-center text-xs font-bold">
                {(googleUser.displayName || googleUser.email || 'G')[0].toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white truncate max-w-[180px]">
                {googleUser.displayName || 'Akun Google'}
              </div>
              <div className="text-[11px] text-slate-400 truncate max-w-[180px]">
                {googleUser.email || ''}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleGoogleSignOut()}
              className="ml-2 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 cursor-pointer"
              title="Putuskan Koneksi Google Drive"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Keluar Google</span>
            </button>
          </div>
        )}
      </div>

      {/* Sign In with Google Card when not authenticated */}
      {!accessToken ? (
        <div className="rc-surface-card border rounded-xl p-8 flex flex-col items-center text-center space-y-5">
          <div className="w-16 h-16 rounded-2xl bg-sky-500/10 border border-sky-500/30 flex items-center justify-center">
            <Cloud className="w-8 h-8 text-sky-400" />
          </div>
          <div className="space-y-1.5 max-w-md">
            <h3 className="text-lg font-bold text-white">Hubungkan Akun Google Drive</h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              Masuk dengan akun Google Anda untuk mengakses file Drive, membuat folder backup otomatis{' '}
              <span className="text-slate-200 font-semibold">{storeFolderName}</span>, dan mengimpor gambar media untuk unit PC/TV.
            </p>
          </div>

          {authError && (
            <div className="max-w-md w-full rounded-lg bg-rose-500/10 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-300">
              {authError}
            </div>
          )}

          {/* Official Google Sign-In Material Button */}
          <button
            type="button"
            disabled={signingIn}
            onClick={() => void handleGoogleSignIn()}
            className="gsi-material-button"
          >
            <div className="gsi-material-button-state" />
            <div className="gsi-material-button-content-wrapper">
              <div className="gsi-material-button-icon">
                <svg
                  version="1.1"
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 48 48"
                  style={{ display: 'block' }}
                >
                  <path
                    fill="#EA4335"
                    d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                  />
                  <path
                    fill="#4285F4"
                    d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                  />
                  <path
                    fill="#34A853"
                    d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                  />
                  <path fill="none" d="M0 0h48v48H0z" />
                </svg>
              </div>
              <span className="gsi-material-button-contents">
                {signingIn ? 'Menghubungkan...' : 'Sign in with Google'}
              </span>
              <span style={{ display: 'none' }}>Sign in with Google</span>
            </div>
          </button>

          <p className="text-[11px] text-slate-500 max-w-md">
            Token akses Google Drive hanya disimpan di memori sesi browser aktif (tidak disimpan di penyimpanan permanen browser) dan setiap perubahan file memerlukan konfirmasi Anda.
          </p>
        </div>
      ) : (
        <>
          {/* Quick Actions & Toolbar */}
          <div className="rc-surface-card border rounded-xl p-4 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={preparingBackup}
                  onClick={() => void prepareStoreBackupModal()}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg rc-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  <DatabaseBackup className="w-4 h-4" />
                  {preparingBackup ? 'Menyiapkan Backup...' : 'Backup Laporan & Data Toko'}
                </button>

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-100 border border-slate-700 cursor-pointer"
                >
                  <Upload className="w-4 h-4 text-sky-400" />
                  Upload File ke Drive
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  className="hidden"
                  onChange={(e) => {
                    const selected = e.target.files?.[0];
                    e.target.value = '';
                    if (!selected) return;
                    setPendingMutation({
                      kind: 'upload_file',
                      file: selected,
                      folderId: storeFolderId,
                      folderName: storeFolderName,
                    });
                  }}
                />

                <button
                  type="button"
                  disabled={loadingFiles}
                  onClick={() => void loadFiles()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-xs font-medium text-slate-200 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingFiles ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>

              <button
                type="button"
                onClick={() => setScopeFolderOnly((v) => !v)}
                className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                  scopeFolderOnly
                    ? 'rc-nav-active'
                    : 'rc-surface-inset text-slate-300 hover:text-white'
                }`}
              >
                <FolderOpen className="w-3.5 h-3.5 text-amber-300" />
                <span>
                  {scopeFolderOnly ? `Folder: ${storeFolderName}` : 'Tampilkan Semua Drive'}
                </span>
              </button>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void loadFiles();
                }}
                className="relative flex-1"
              >
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="Cari nama file di Google Drive lalu tekan Enter..."
                  className="w-full pl-9 pr-3 py-2 rounded-lg rc-surface-inset border text-xs text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                />
              </form>

              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    ['all', 'Semua'],
                    ['images', 'Gambar'],
                    ['backups', 'Backup JSON/CSV'],
                    ['folders', 'Folder'],
                  ] as Array<[FilterMode, string]>
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setFilterMode(mode)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                      filterMode === mode
                        ? 'rc-nav-active'
                        : 'rc-surface-inset text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {driveError && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-xs text-rose-300">
              {driveError}
            </div>
          )}

          {/* File Browser */}
          <div className="rc-surface-card border rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-800/80 flex items-center justify-between text-xs text-slate-400">
              <span>
                Menampilkan <strong className="text-slate-200">{files.length}</strong> item
                {storeFolderId && scopeFolderOnly ? ` di folder ${storeFolderName}` : ' di Google Drive'}
              </span>
              <span className="font-mono-tabular">Store: {store.code}</span>
            </div>

            {loadingFiles && files.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                Memuat file dari Google Drive...
              </div>
            ) : files.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400 space-y-2">
                <div>Belum ada file yang cocok di tampilan ini.</div>
                <div className="text-slate-500">
                  Klik &quot;Backup Laporan & Data Toko&quot; atau &quot;Upload File ke Drive&quot; untuk mulai menyimpan data.
                </div>
              </div>
            ) : (
              <div className="divide-y divide-slate-800/70">
                {files.map((file) => {
                  const isFolder = file.mimeType === FOLDER_MIME;
                  const isImage = !isFolder && isImageMime(file.mimeType, file.name);
                  const isBackup =
                    !isFolder &&
                    (file.mimeType === 'application/json' ||
                      file.mimeType === 'text/csv' ||
                      /\.(json|csv)$/i.test(file.name));

                  return (
                    <div
                      key={file.id}
                      className="px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-slate-800/25 transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-lg rc-surface-inset border flex items-center justify-center shrink-0">
                          {isFolder ? (
                            <Folder className="w-4 h-4 text-amber-400" />
                          ) : isImage ? (
                            <FileImage className="w-4 h-4 text-sky-400" />
                          ) : isBackup ? (
                            <FileCode2 className="w-4 h-4 text-emerald-400" />
                          ) : (
                            <FileText className="w-4 h-4 text-slate-400" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-white truncate">
                            {file.name}
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono-tabular flex flex-wrap items-center gap-2 mt-0.5">
                            <span>{isFolder ? 'Folder' : formatBytes(file.size)}</span>
                            <span>·</span>
                            <span>{formatDateTime(file.modifiedTime)}</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {isImage && canImportLogo && (
                          <button
                            type="button"
                            onClick={() =>
                              setPendingMutation({ kind: 'import_media', file, slot: 'logo' })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 text-[11px] font-medium cursor-pointer"
                            title="Gunakan gambar ini sebagai Logo Rental PS berkilau"
                          >
                            <Sparkles className="w-3 h-3" />
                            Jadikan Logo
                          </button>
                        )}

                        {isImage && canImportLock && (
                          <button
                            type="button"
                            onClick={() =>
                              setPendingMutation({ kind: 'import_media', file, slot: 'lock' })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/30 text-[11px] font-medium cursor-pointer"
                            title="Pasang sebagai wallpaper Layar Kunci PC/TV"
                          >
                            <FileImage className="w-3 h-3" />
                            Wallpaper Kunci
                          </button>
                        )}

                        {!isFolder && (
                          <button
                            type="button"
                            onClick={() => void handleDownloadFile(file)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium cursor-pointer"
                            title="Unduh file"
                          >
                            <Download className="w-3 h-3" />
                            Unduh
                          </button>
                        )}

                        {isSafeHttpsUrl(file.webViewLink) && (
                          <a
                            href={file.webViewLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium"
                            title="Buka di Google Drive"
                          >
                            <ExternalLink className="w-3 h-3" />
                            Buka
                          </a>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            setRenameTarget(file);
                            setRenameInput(file.name);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium cursor-pointer"
                          title="Ubah nama file"
                        >
                          <Pencil className="w-3 h-3" />
                          Rename
                        </button>

                        <button
                          type="button"
                          onClick={() => setPendingMutation({ kind: 'trash_file', file })}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/25 text-[11px] font-medium cursor-pointer"
                          title="Pindahkan ke Sampah Google Drive"
                        >
                          <Trash2 className="w-3 h-3" />
                          Hapus
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}

      {/* Rename Input Modal */}
      {renameTarget && !pendingMutation && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rc-surface-card border rounded-2xl p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Ubah Nama File Google Drive</h3>
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs text-slate-400">Nama baru untuk "{renameTarget.name}"</label>
              <input
                type="text"
                value={renameInput}
                onChange={(e) => setRenameInput(e.target.value)}
                className="w-full px-3 py-2 rounded-lg rc-surface-inset border text-xs text-white focus:outline-none focus:border-sky-500"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={!renameInput.trim() || renameInput.trim() === renameTarget.name}
                onClick={() =>
                  setPendingMutation({
                    kind: 'rename_file',
                    file: renameTarget,
                    newName: renameInput.trim(),
                  })
                }
                className="px-3.5 py-2 rounded-lg rc-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                Lanjutkan Konfirmasi
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mandatory Confirmation Modal before any Drive mutation/deletion or store overwrite */}
      {pendingMutation && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg rc-surface-card border rounded-2xl p-5 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  pendingMutation.kind === 'trash_file'
                    ? 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                    : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                }`}
              >
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-bold text-white">
                  {pendingMutation.kind === 'upload_file' && 'Konfirmasi Upload File ke Google Drive'}
                  {pendingMutation.kind === 'backup_store' && 'Konfirmasi Simpan Backup Toko ke Drive'}
                  {pendingMutation.kind === 'rename_file' && 'Konfirmasi Ubah Nama File di Drive'}
                  {pendingMutation.kind === 'trash_file' && 'Konfirmasi Hapus File di Google Drive'}
                  {pendingMutation.kind === 'import_media' && 'Konfirmasi Impor Media ke Toko'}
                </h3>
                <p className="text-xs text-slate-300 mt-1.5 leading-relaxed">
                  {pendingMutation.kind === 'upload_file' && (
                    <>
                      File <strong className="text-white">{pendingMutation.file.name}</strong> (
                      {formatBytes(String(pendingMutation.file.size))}) akan diunggah ke folder{' '}
                      <strong className="text-sky-300">{pendingMutation.folderName}</strong> di Google Drive Anda.
                    </>
                  )}
                  {pendingMutation.kind === 'backup_store' && (
                    <>
                      Dua file backup (<strong className="text-white">{pendingMutation.backupFileName}</strong> dan{' '}
                      <strong className="text-white">{pendingMutation.csvFileName}</strong>) berisi{' '}
                      <span className="text-emerald-300">{pendingMutation.summaryText}</span> akan dibuat di folder{' '}
                      <strong className="text-sky-300">{pendingMutation.folderName}</strong> pada Google Drive Anda.
                    </>
                  )}
                  {pendingMutation.kind === 'rename_file' && (
                    <>
                      File <strong className="text-white">{pendingMutation.file.name}</strong> di Google Drive akan diubah namanya menjadi{' '}
                      <strong className="text-sky-300">{pendingMutation.newName}</strong>.
                    </>
                  )}
                  {pendingMutation.kind === 'trash_file' && (
                    <>
                      File <strong className="text-rose-300">{pendingMutation.file.name}</strong> akan dipindahkan ke{' '}
                      <strong className="text-white">Sampah Google Drive</strong> Anda.
                    </>
                  )}
                  {pendingMutation.kind === 'import_media' && (
                    <>
                      Gambar <strong className="text-white">{pendingMutation.file.name}</strong> akan diunduh dari Google Drive dan menggantikan{' '}
                      <strong className="text-amber-300">
                        {pendingMutation.slot === 'logo'
                          ? 'Logo Rental PS (efek kilau otomatis)'
                          : 'Wallpaper Layar Kunci Klien PC/TV'}
                      </strong>{' '}
                      untuk toko {store.name}.
                    </>
                  )}
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-800/80">
              <button
                type="button"
                disabled={mutating}
                onClick={() => setPendingMutation(null)}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 cursor-pointer disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={mutating}
                onClick={() => void executePendingMutation()}
                className={`px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-50 ${
                  pendingMutation.kind === 'trash_file'
                    ? 'bg-rose-600 hover:bg-rose-500 text-white'
                    : 'rc-btn-primary'
                }`}
              >
                {mutating
                  ? 'Memproses...'
                  : pendingMutation.kind === 'trash_file'
                    ? 'Ya, Pindahkan ke Sampah'
                    : 'Ya, Jalankan Sekarang'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

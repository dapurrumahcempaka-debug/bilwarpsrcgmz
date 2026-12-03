import crypto from 'node:crypto';
import zlib from 'node:zlib';

function zipEntry(buf: Buffer, wanted: string): Buffer | null {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Bukan file APK/ZIP yang valid');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('ZIP rusak');
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28);
    const xlen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const lho = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    if (name === wanted) {
      const ln = buf.readUInt16LE(lho + 26);
      const lx = buf.readUInt16LE(lho + 28);
      const data = buf.subarray(lho + 30 + ln + lx, lho + 30 + ln + lx + csize);
      if (method === 0) return Buffer.from(data);
      if (method === 8) return zlib.inflateRawSync(data);
      throw new Error('Metode kompresi ZIP tidak didukung');
    }
    p += 46 + nlen + xlen + clen;
  }
  return null;
}

const RES_STRING_POOL = 0x0001;
const RES_XML_RESOURCE_MAP = 0x0180;
const RES_XML_START_ELEMENT = 0x0102;
const ATTR_VERSION_CODE = 0x0101021b;
const ATTR_VERSION_NAME = 0x0101021c;
const TYPE_STRING = 0x03;
const TYPE_INT_DEC = 0x10;
const TYPE_INT_HEX = 0x11;

function readStringPool(b: Buffer, off: number): string[] {
  const count = b.readUInt32LE(off + 8);
  const flags = b.readUInt32LE(off + 16);
  const strStart = b.readUInt32LE(off + 20);
  const utf8 = (flags & 0x100) !== 0;
  const headerSize = b.readUInt16LE(off + 2);
  const strings: string[] = [];
  for (let i = 0; i < count; i++) {
    let p = off + strStart + b.readUInt32LE(off + headerSize + i * 4);
    if (utf8) {
      let l = b[p++];
      if (l & 0x80) l = ((l & 0x7f) << 8) | b[p++];
      let bl = b[p++];
      if (bl & 0x80) bl = ((bl & 0x7f) << 8) | b[p++];
      void l;
      strings.push(b.toString('utf8', p, p + bl));
    } else {
      let l = b.readUInt16LE(p);
      p += 2;
      if (l & 0x8000) {
        l = ((l & 0x7fff) << 16) | b.readUInt16LE(p);
        p += 2;
      }
      strings.push(b.toString('utf16le', p, p + l * 2));
    }
  }
  return strings;
}

function parseManifest(b: Buffer): { package?: string; versionCode?: number; versionName?: string } {
  if (b.readUInt16LE(0) !== 0x0003) throw new Error('AndroidManifest bukan format biner Android');
  let off = b.readUInt16LE(2);
  let strings: string[] = [];
  const resMap: number[] = [];
  while (off + 8 <= b.length) {
    const type = b.readUInt16LE(off);
    const size = b.readUInt32LE(off + 4);
    if (size < 8) break;
    if (type === RES_STRING_POOL) {
      strings = readStringPool(b, off);
    } else if (type === RES_XML_RESOURCE_MAP) {
      for (let q = off + b.readUInt16LE(off + 2); q + 4 <= off + size; q += 4) {
        resMap.push(b.readUInt32LE(q));
      }
    } else if (type === RES_XML_START_ELEMENT) {
      const hs = b.readUInt16LE(off + 2);
      const nameIdx = b.readUInt32LE(off + hs + 4);
      if (strings[nameIdx] === 'manifest') {
        const attrStart = b.readUInt16LE(off + hs + 8);
        const attrSize = b.readUInt16LE(off + hs + 10);
        const attrCount = b.readUInt16LE(off + hs + 12);
        const out: { package?: string; versionCode?: number; versionName?: string } = {};
        for (let i = 0; i < attrCount; i++) {
          const a = off + hs + attrStart + i * attrSize;
          const an = b.readUInt32LE(a + 4);
          const raw = b.readUInt32LE(a + 8);
          const dtype = b[a + 15];
          const data = b.readUInt32LE(a + 16);
          const resId = resMap[an];
          const name = strings[an];
          const val =
            dtype === TYPE_STRING
              ? raw !== 0xffffffff
                ? strings[raw]
                : strings[data]
              : dtype === TYPE_INT_DEC || dtype === TYPE_INT_HEX
                ? data
                : undefined;
          if (name === 'package' && typeof val === 'string') out.package = val;
          else if ((resId === ATTR_VERSION_CODE || name === 'versionCode') && typeof val === 'number') {
            out.versionCode = val;
          } else if ((resId === ATTR_VERSION_NAME || name === 'versionName') && val !== undefined) {
            out.versionName = String(val);
          }
        }
        return out;
      }
    }
    off += size;
  }
  throw new Error('Elemen <manifest> tidak ditemukan');
}

export interface ApkInfo {
  package: string;
  versionCode: number;
  versionName: string;
  size: number;
  sha256: string;
}

export function inspectApk(buf: Buffer): ApkInfo {
  const m = zipEntry(buf, 'AndroidManifest.xml');
  if (!m) throw new Error('File ini bukan APK (tidak ada AndroidManifest.xml)');
  const info = parseManifest(m);
  if (!info.package || !(typeof info.versionCode === 'number' && info.versionCode >= 0)) {
    throw new Error('Tidak bisa membaca versi APK');
  }
  return {
    package: info.package,
    versionCode: Number(info.versionCode),
    versionName: info.versionName || String(info.versionCode),
    size: buf.length,
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
  };
}

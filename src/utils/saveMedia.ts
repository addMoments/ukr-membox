import { saveUrl } from './download';

// Ne: Misafirin "bu fotografi telefonuma kaydet" niyetine platforma gore en kisa yol (AM-16).
//   iPhone / iPad (iOS'taki her tarayici WebKit): Web Share ile paylasim menusu acilir;
//     "Save Image" / "Save Video" dosyayi dogrudan Fotograflar'a yazar.
//   Android ve masaustu: dogrudan indirme. Android'de indirilen fotograf galerinin
//     Download albumunde gorunur; masaustunde beklenen de zaten indirmedir.
// Neden: iOS'ta indirme dosyayi Fotograflar'a degil Dosyalar > Indirilenler'e koyuyordu; musteri
//        "indir -> indirilenler -> ac -> paylas -> kaydet" zincirini sikayet etti.
// Kisit: iOS paylasim menusunu ancak dokunustan hemen sonra acar. Dosya once indirilmis olmali:
//        goruntuleyicide acilan fotograf onceden alinir (prefetchForSave); dosya dokunus aninda
//        hazir degilse ve izin bu arada dustuyse 'needs_tap' doner, ikinci dokunus menuyu hemen acar.

// Bu boyutun ustu paylasim icin bellege alinmaz (iOS Safari'yi cokertebilir); indirmeye duser.
const SHARE_MAX_BYTES = 100 * 1024 * 1024;
// Goruntuleyicide gezinirken bellekte en fazla bu kadar dosya tutulur.
const CACHE_LIMIT = 3;

export type SaveOutcome = 'shared' | 'cancelled' | 'downloaded' | 'needs_tap';

export const isAndroid = () => /Android/i.test(navigator.userAgent);

export const isAppleMobile = () =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

let shareFilesSupported: boolean | null = null;
const canShareFiles = () => {
  if (shareFilesSupported === null) {
    try {
      const probe = new File([new Blob(['x'], { type: 'image/jpeg' })], 'probe.jpg', { type: 'image/jpeg' });
      shareFilesSupported = typeof navigator.share === 'function'
        && typeof navigator.canShare === 'function'
        && navigator.canShare({ files: [probe] });
    } catch {
      shareFilesSupported = false;
    }
  }
  return shareFilesSupported;
};

// true: kaydetme paylasim menusuyle Fotograflar'a gider (dugme metni ve simgesi buna gore).
// 1 Aralik 2026 kapatilmisti (Fatih, video): Fotograflar fotografi EXIF cekim tarihine koyuyor, misafirin
// kendi fotograflarinin arasina (30 Eylul'e) karisiyordu. 4 Aralik 2026 yeniden acildi, Fatih'in istegi
// "Fotograflar'a, en ustte": paylasimdan once fotografin icindeki tarih kaydetme anina cekiliyor
// (refreshPhotoDate). Videolarin tarihi degistirilmiyor, onlar iPhone'da da Dosyalar'a iner.
const SAVE_TO_PHOTOS_ON_APPLE_MOBILE = true;
export const savesToPhotos = () => SAVE_TO_PHOTOS_ON_APPLE_MOBILE && isAppleMobile() && canShareFiles();

// Fotograflar'a paylasilabilecek (tarihi yenilenebilen ya da tarihsiz) fotograf turleri.
const PHOTO_EXT = /\.(jpe?g|heic|heif|png|webp|gif)$/i;
export const isPhotoFile = (filename: string) => PHOTO_EXT.test(filename);

// --- Fotografin tarihini "simdi" yapma, konumu silme ---
// Ne: EXIF'teki DateTime / DateTimeOriginal / DateTimeDigitized degerlerini kaydetme anina, OffsetTime*
//     degerlerini cihazin saat dilimine ceker; GPS bolumunu siler.
// Nasil: Dosyadaki "Exif\0\0" + TIFF basligi bulunur (JPEG'de APP1, HEIC'te Exif ogesi), IFD'ler okunur
//        ve degerler AYNI uzunlukta yerinde yazilir; dosyanin yapisi, gorunti verisi ve kalitesi degismez.
// Neden: iOS Fotograflar kaydedilen fotografi cekim tarihine diziyor; misafir az once kaydettigi fotografi
//        aylar oncesinde ariyordu (Fatih, 1 Aralik videosu). GPS: misafirin fotografin cekildigi yeri
//        (cogu zaman ev adresi) baskasinin telefonuna tasimamak icin.
// Hata: Okunamayan / beklenmeyen bir yapida dosya oldugu gibi birakilir, kaydetme yine calisir.
const pad2 = (n: number) => String(n).padStart(2, '0');

const exifNow = (d: Date) =>
  `${d.getFullYear()}:${pad2(d.getMonth() + 1)}:${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;

const exifOffset = (d: Date) => {
  const m = -d.getTimezoneOffset();
  const a = Math.abs(m);
  return `${m < 0 ? '-' : '+'}${pad2(Math.floor(a / 60))}:${pad2(a % 60)}`;
};

const DATE_TAGS = new Set([0x0132, 0x9003, 0x9004]);
const OFFSET_TAGS = new Set([0x9010, 0x9011, 0x9012]);
const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };

const rewriteTiff = (buf: Uint8Array, tiff: number, now: Date): boolean => {
  const le = buf[tiff] === 0x49;
  const end = buf.length;
  const u16 = (o: number) => (le ? buf[o] | (buf[o + 1] << 8) : (buf[o] << 8) | buf[o + 1]);
  const u32 = (o: number) => (le
    ? (buf[o] | (buf[o + 1] << 8) | (buf[o + 2] << 16) | (buf[o + 3] << 24)) >>> 0
    : ((buf[o] << 24) | (buf[o + 1] << 16) | (buf[o + 2] << 8) | buf[o + 3]) >>> 0);
  const writeAscii = (o: number, text: string, count: number) => {
    // count NUL dahil; metin tam sigmiyorsa dokunma.
    if (text.length + 1 > count || o + count > end) return false;
    for (let i = 0; i < text.length; i++) buf[o + i] = text.charCodeAt(i);
    buf[o + text.length] = 0;
    return true;
  };
  const date = exifNow(now);
  const offset = exifOffset(now);
  let changed = false;
  const seen = new Set<number>();

  const walk = (ifdRel: number, depth: number) => {
    const ifd = tiff + ifdRel;
    if (depth > 3 || seen.has(ifd) || ifd + 2 > end) return;
    seen.add(ifd);
    const count = u16(ifd);
    if (ifd + 2 + count * 12 > end) return;
    for (let i = 0; i < count; i++) {
      const e = ifd + 2 + i * 12;
      const tag = u16(e);
      const type = u16(e + 2);
      const n = u32(e + 4);
      const size = (TYPE_SIZE[type] || 1) * n;
      const valueAt = size <= 4 ? e + 8 : tiff + u32(e + 8);
      if (type === 2 && DATE_TAGS.has(tag)) {
        changed = writeAscii(valueAt, date, n) || changed;
      } else if (type === 2 && OFFSET_TAGS.has(tag)) {
        changed = writeAscii(valueAt, offset, n) || changed;
      } else if (tag === 0x8769 && (type === 4 || type === 13)) {
        walk(u32(e + 8), depth + 1);
      } else if (tag === 0x8825 && (type === 4 || type === 13)) {
        // GPS IFD: once degerleri sifirla, sonra girisleri; en son giris sayisini 0 yap.
        const gps = tiff + u32(e + 8);
        if (gps + 2 > end) continue;
        const gCount = u16(gps);
        if (gps + 2 + gCount * 12 > end) continue;
        for (let j = 0; j < gCount; j++) {
          const g = gps + 2 + j * 12;
          const gSize = (TYPE_SIZE[u16(g + 2)] || 1) * u32(g + 4);
          if (gSize > 4) {
            const at = tiff + u32(g + 8);
            if (at + gSize <= end) buf.fill(0, at, at + gSize);
          }
          buf.fill(0, g, g + 12);
        }
        buf[gps] = 0;
        buf[gps + 1] = 0;
        changed = true;
      }
    }
  };

  if (u16(tiff + 2) !== 42) return false;
  walk(u32(tiff + 4), 0);
  return changed;
};

// Dosyadaki her EXIF blogunu (JPEG'de bazen ikinci bir APP1 de olur) duzenler.
export const rewritePhotoExif = (buf: Uint8Array, now = new Date()): boolean => {
  let changed = false;
  for (let i = 0; i + 14 < buf.length; i++) {
    if (buf[i] !== 0x45 || buf[i + 1] !== 0x78 || buf[i + 2] !== 0x69 || buf[i + 3] !== 0x66 || buf[i + 4] !== 0 || buf[i + 5] !== 0) continue;
    const t = i + 6;
    const ii = buf[t] === 0x49 && buf[t + 1] === 0x49 && buf[t + 2] === 0x2a && buf[t + 3] === 0;
    const mm = buf[t] === 0x4d && buf[t + 1] === 0x4d && buf[t + 2] === 0 && buf[t + 3] === 0x2a;
    if (!ii && !mm) continue;
    try {
      changed = rewriteTiff(buf, t, now) || changed;
    } catch {
      // Bozuk EXIF: bu blogu atla.
    }
  }
  return changed;
};

export const refreshPhotoDate = async (blob: Blob, filename: string): Promise<Blob> => {
  if (!isPhotoFile(filename)) return blob;
  try {
    const buf = new Uint8Array(await blob.arrayBuffer());
    return rewritePhotoExif(buf) ? new Blob([buf], { type: blob.type }) : blob;
  } catch {
    return blob;
  }
};

const pending = new Map<string, Promise<File>>();
const ready = new Map<string, File>();

const remember = (url: string, file: File) => {
  ready.delete(url);
  ready.set(url, file);
  while (ready.size > CACHE_LIMIT) {
    const oldest = ready.keys().next().value as string;
    ready.delete(oldest);
    pending.delete(oldest);
  }
};

// Ne: Dosyayi paylasima hazir File olarak alir; ayni adres icin tek istek.
// Not: Projenin fetch'i Authorization basligi ekliyor, S3 onu istemez; dogrudan window.fetch.
// Neden no-store: fotograf ekranda <img> ile (CORS'suz) zaten yuklu; S3 o yanita CORS basligi
//        koymuyor ve tarayici onbellekteki o yaniti CORS istegine veriyor. Chromium istegi hemen
//        dusuruyor, iOS Safari'de istek takiliyordu ("Готуємо файл…"da kaliyordu, canli, 2 Ekim).
// Zaman asimi: istek baska bir nedenle takilirsa kaydetme indirmeye duser.
const FETCH_TIMEOUT_MS = 60000;

export const prefetchForSave = (url: string, filename: string): Promise<File> => {
  const known = pending.get(url);
  if (known) return known;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  const request = window.fetch(url, { mode: 'cors', credentials: 'omit', cache: 'no-store', signal: controller.signal })
    .then((res) => {
      if (!res.ok) throw new Error(`fetch failed: ${res.status}`);
      return res.blob();
    })
    .then((blob) => refreshPhotoDate(blob, filename))
    .then((blob) => {
      const file = new File([blob], filename, { type: blob.type || 'application/octet-stream' });
      remember(url, file);
      return file;
    })
    .finally(() => clearTimeout(timer));
  request.catch(() => pending.delete(url));
  pending.set(url, request);
  return request;
};

export const isReadyToSave = (url: string) => ready.has(url);

// size: bilinmiyorsa null; buyuk videolar paylasim yerine indirilir.
export const saveMedia = async (url: string, filename: string, size?: number | null): Promise<SaveOutcome> => {
  // Videonun tarihi yenilenmiyor: Fotograflar'da yine cekim gunune dusmesin diye iPhone'da da indirilir.
  if (!savesToPhotos() || !isPhotoFile(filename) || (size && size > SHARE_MAX_BYTES)) {
    await saveUrl(url, filename);
    return 'downloaded';
  }

  // Hazir dosyada araya await girmez: paylasim dokunusla ayni gorevde cagrilir.
  const readyFile = ready.get(url);
  const file = readyFile || await prefetchForSave(url, filename);
  try {
    await navigator.share({ files: [file] });
    return 'shared';
  } catch (err) {
    const name = err instanceof DOMException ? err.name : '';
    if (name === 'AbortError') return 'cancelled';
    if (name === 'NotAllowedError' && !readyFile) return 'needs_tap';
    throw err;
  }
};

// --- AM-12: birden cok dosya ---

// Toplu paylasimda bellege alinacak en fazla toplam boyut; ustu zip'e (Dosyalar) duser.
export const SHARE_BATCH_MAX_BYTES = 300 * 1024 * 1024;

// Ne: Secilen dosyalari paylasim icin File olarak alir; ayni anda en fazla 3 istek.
// Not: prefetchForSave'deki gibi onbellek kullanilmaz (ekrandaki <img> CORS'suz yanit birakiyor).
export const fetchFilesForShare = async (
  items: { url: string; filename: string }[],
  onProgress?: (done: number, total: number) => void,
): Promise<File[]> => {
  const files: File[] = new Array(items.length);
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      const { url, filename } = items[index];
      const res = await window.fetch(url, { mode: 'cors', credentials: 'omit', cache: 'no-store' });
      if (!res.ok) throw new Error(`fetch failed: ${res.status}`);
      const blob = await refreshPhotoDate(await res.blob(), filename);
      files[index] = new File([blob], filename, { type: blob.type || 'application/octet-stream' });
      done += 1;
      onProgress?.(done, items.length);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return files;
};

// iOS'un paylasim menusu bu listeyi kabul ediyor mu (sayi / boyut).
export const canShareFileList = (files: File[]) => {
  try {
    return typeof navigator.canShare === 'function' && navigator.canShare({ files });
  } catch {
    return false;
  }
};

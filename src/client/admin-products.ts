import { SERV_ROOT } from '../consts';
import { FetchHttpError, fetch as authFetch } from './core';
import {
  AddonUploadUrlRequest,
  AddonUploadUrlResponse,
  AdminProduct,
  AdminProductOptions,
  CreateCustomPackagePayload,
  CustomPackageLink,
  UpdateAdminProductPayload,
} from '../types/admin-products';

type UnknownRecord = Record<string, unknown>;

const asRecord = (value: unknown): UnknownRecord => {
  return value && typeof value === 'object' ? (value as UnknownRecord) : {};
};

const parseNumber = (value: unknown): number | undefined => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
};

const parseBoolean = (value: unknown): boolean | undefined => {
  if (typeof value === 'boolean') return value;
  return undefined;
};

const parseJsonOrThrow = async (res: Response, endpointLabel: string): Promise<unknown> => {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    const snippet = text.slice(0, 120).replace(/\s+/g, ' ');
    throw new Error(`${endpointLabel} JSON donmedi. Gelen cevap: ${snippet}`);
  }
};

const UPGRADE_KINDS = ['package', 'storage', 'time', 'upload'] as const;
const optionalString = (value: unknown) => (typeof value === 'string' && value ? value : undefined);

const normalizeOptions = (value: unknown): AdminProductOptions => {
  const raw = asRecord(value);
  return {
    guest_count: parseNumber(raw.guest_count),
    media_count: parseNumber(raw.media_count),
    // 2.17 limitleri: eskiden burada okunmuyordu, paket kartindaki uc alan hep bos gorunuyordu.
    storage_gb: parseNumber(raw.storage_gb),
    guest_media_count: parseNumber(raw.guest_media_count),
    guest_storage_gb: parseNumber(raw.guest_storage_gb),
    activation_days: parseNumber(raw.activation_days),
    storage_days: parseNumber(raw.storage_days),
    voice_included: parseBoolean(raw.voice_included),
    advertorial_included: parseBoolean(raw.advertorial_included),
    sponsored_included: parseBoolean(raw.sponsored_included),
    image: typeof raw.image === 'string' ? raw.image : undefined,
    mobile_image: typeof raw.mobile_image === 'string' ? raw.mobile_image : undefined,
    special_image: optionalString(raw.special_image),
    special_mobile_image: optionalString(raw.special_mobile_image),
    upgrade_kind: UPGRADE_KINDS.find((kind) => kind === raw.upgrade_kind),
    upgrade_from: optionalString(raw.upgrade_from),
    upgrade_to: optionalString(raw.upgrade_to),
    upgrade_for: optionalString(raw.upgrade_for),
    extra_storage_gb: parseNumber(raw.extra_storage_gb),
    extra_storage_months: parseNumber(raw.extra_storage_months),
    extra_upload_months: parseNumber(raw.extra_upload_months),
    special_package: parseBoolean(raw.special_package),
    custom_package: parseBoolean(raw.custom_package),
    storage_from_activation: parseBoolean(raw.storage_from_activation),
    addmoments_ads_set: optionalString(raw.addmoments_ads_set),
    album_count: parseNumber(raw.album_count),
    collaborator_count: parseNumber(raw.collaborator_count),
    more_bullets_en: optionalString(raw.more_bullets_en),
    more_bullets_uk: optionalString(raw.more_bullets_uk),
  };
};

const normalizeAdminProduct = (value: unknown): AdminProduct => {
  const raw = asRecord(value);
  const options = normalizeOptions(raw.options);
  return {
    uid: typeof raw.uid === 'string' ? raw.uid : '',
    id: typeof raw.id === 'string' ? raw.id : '',
    price: parseNumber(raw.price) ?? 0,
    display_name_en: typeof raw.display_name_en === 'string' ? raw.display_name_en : undefined,
    display_name_uk: typeof raw.display_name_uk === 'string' ? raw.display_name_uk : undefined,
    display_description_en: typeof raw.display_description_en === 'string' ? raw.display_description_en : undefined,
    display_description_uk: typeof raw.display_description_uk === 'string' ? raw.display_description_uk : undefined,
    display_bullets_en: typeof raw.display_bullets_en === 'string' ? raw.display_bullets_en : undefined,
    display_bullets_uk: typeof raw.display_bullets_uk === 'string' ? raw.display_bullets_uk : undefined,
    options,
    priority: parseNumber(raw.priority) ?? 0,
    fullfillment_type: typeof raw.fullfillment_type === 'string' ? raw.fullfillment_type : 'digital',
    granted_features: Array.isArray(raw.granted_features)
      ? raw.granted_features.filter((x): x is number => typeof x === 'number')
      : [],
    voice_included: parseBoolean(raw.voice_included) ?? options.voice_included,
    advertorial_included: parseBoolean(raw.advertorial_included) ?? options.advertorial_included,
    sponsored_included: parseBoolean(raw.sponsored_included) ?? options.sponsored_included,
    is_add_on: Boolean(raw.is_add_on),
    is_enabled: Boolean(raw.is_enabled),
  };
};

const mapAdminFetchError = (err: unknown): never => {
  if (err instanceof FetchHttpError && [401, 403, 303, 307].includes(err.status)) {
    throw new Error('Access denied. Please sign in with a super-admin account.');
  }
  throw err;
};

// Ne: Admin urun listesini backend'den cekip ekranda kullanilabilir tek tipte dondurur.
// Nasil: Redirect'i manuel yakalar, JSON parse eder ve gelen karmasik alanlari (price/options) normalize eder.
// Neden: Admin/products ekrani backend formatina bagimli kalmadan stabil calissin ve yetkisiz durumda anlamli hata gostersin.
export async function getAdminProducts(): Promise<AdminProduct[]> {
  try {
    const res = await authFetch(`${SERV_ROOT}/api/admin/products`, {
      headers: { Accept: 'application/json' },
      redirect: 'manual',
    });
    const data = await parseJsonOrThrow(res, 'GET /api/admin/products');
    if (!Array.isArray(data)) return [];
    return data.map(normalizeAdminProduct);
  } catch (err) {
    return mapAdminFetchError(err);
  }
}

// Ne: Tek bir urunu admin ekranindan gunceller.
// Nasil: PATCH endpoint'ine display_* ve fiyat/limit alanlarini gonderir, donen cevabi normalize edip geri verir.
// Neden: product_id degismeden yalnizca gorunen metin ve paket kurallari admin override ile degisebilsin.
export async function updateAdminProduct(productUID: string, payload: UpdateAdminProductPayload): Promise<AdminProduct> {
  try {
    const res = await authFetch(`${SERV_ROOT}/api/admin/products/${productUID}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
      redirect: 'manual',
    });
    const data = await parseJsonOrThrow(res, `PATCH /api/admin/products/${productUID}`);
    return normalizeAdminProduct(data);
  } catch (err) {
    return mapAdminFetchError(err);
  }
}

// Ne: Add-on icin S3 presigned upload bilgilerini backend'den alir.
// Nasil: POST /api/admin/products/upload-url cagirir, content_type / size_bytes ile super-admin endpointine istek atar.
// Neden: Frontend dosyayi direkt S3'e PUT edebilsin; backend public_url'i daha sonra PATCH ile dogrulayacak.
export async function getAddonUploadUrl(payload: AddonUploadUrlRequest): Promise<AddonUploadUrlResponse> {
  try {
    const res = await authFetch(`${SERV_ROOT}/api/admin/products/upload-url`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
      redirect: 'manual',
    });
    const data = await parseJsonOrThrow(res, 'POST /api/admin/products/upload-url');
    return data as AddonUploadUrlResponse;
  } catch (err) {
    return mapAdminFetchError(err);
  }
}

// Ne: Presigned URL'e dosyayi raw binary olarak PUT eder.
// Nasil: Native fetch kullanilir; Authorization header'i kasten eklenmez, sadece backend'in dondugu required_headers gonderilir.
// Neden: S3 presigned PUT Authorization header'i kabul etmez; aksi halde imza dogrulamasi kirilir.
export async function uploadFileToS3(uploadUrl: string, file: File, requiredHeaders: Record<string, string>): Promise<void> {
  const res = await window.fetch(uploadUrl, {
    method: 'PUT',
    headers: { ...requiredHeaders },
    body: file,
  });
  if (!res.ok) {
    throw new Error(`S3 upload failed (status ${res.status}).`);
  }
}

// Ek urun gorsel alanlari: Services & Prices (image, mobile_image) ve ozel paketler sayfasi
// (special_image, special_mobile_image; musteri 29 Ekim). Mobil bossa masaustune duser.
export type AddonImageField = 'image' | 'mobile_image' | 'special_image' | 'special_mobile_image';

// Ne: Add-on urununun bir gorsel alanini yeni public_url ile gunceller; bos string alani kaldirir.
// Nasil: PATCH /api/admin/products/:uid icine yalnizca options.<alan> koyar; backend S3 nesnesini dogrular.
// Neden: S3 upload zinciri tamamlaninca gorsel referansi tek alandan yonetilsin; dort alan ayni kontrati kullanir.
export async function setAddonImageField(productUID: string, field: AddonImageField, publicUrl: string): Promise<AdminProduct> {
  return updateAdminProduct(productUID, { options: { [field]: publicUrl } });
}

// Ne: Add-on urununun is_enabled bayragini gunceller.
// Nasil: PATCH /api/admin/products/:uid'a yalnizca { is_enabled } gonderir; backend core paketlerde 422 dondurur.
// Neden: Admin add-on satirini hizlica aktif/pasif yapsin; public /api/products zaten is_enabled=true filtreli oldugu icin pasif olan add-on otomatik gizlensin.
export async function setAddonEnabled(productUID: string, isEnabled: boolean): Promise<AdminProduct> {
  return updateAdminProduct(productUID, { is_enabled: isEnabled });
}

const ADDON_IMAGE_ALLOWED_MIME: Record<string, string[]> = {
  'image/jpeg': ['jpg', 'jpeg'],
  'image/png': ['png'],
  'image/webp': ['webp'],
};

const ADDON_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

// Ne: Admin panelden secilen add-on gorsel dosyasini backend kurallarina gore dogrular.
// Nasil: MIME tipi whitelist, 5MB ust limiti ve uzanti-MIME uyumu kontrol edilir; hata varsa kullaniciya net mesaj donulur.
// Neden: Gereksiz upload-url + S3 PUT cagrilarinin onune gecip kullaniciya hatayi en erken adimda gostermek.
export function validateAddonImageFile(file: File): string | null {
  const allowedExts = ADDON_IMAGE_ALLOWED_MIME[file.type];
  if (!allowedExts) {
    return 'Only JPG, PNG or WebP images are allowed.';
  }

  if (file.size > ADDON_IMAGE_MAX_BYTES) {
    return 'Image must be 5MB or smaller.';
  }

  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (!ext || !allowedExts.includes(ext)) {
    return 'File extension does not match the image type.';
  }

  return null;
}

// Musteriye ozel paketler (Fatih 7 Aralik 2026). Urun satirlari getAdminProducts'ta (options.custom_package);
// linkler ayri listede, urun uid'ine gore gruplu, en yenisi once.
export async function getCustomPackageLinks(): Promise<Record<string, CustomPackageLink[]>> {
  try {
    const res = await authFetch(`${SERV_ROOT}/api/admin/custom-packages`, {
      headers: { Accept: 'application/json' },
      redirect: 'manual',
    });
    const data = await parseJsonOrThrow(res, 'GET /api/admin/custom-packages');
    return (data && typeof data === 'object' ? data : {}) as Record<string, CustomPackageLink[]>;
  } catch (err) {
    return mapAdminFetchError(err);
  }
}

export async function createCustomPackage(payload: CreateCustomPackagePayload): Promise<{ product_uid: string; product_id: string; link: CustomPackageLink }> {
  try {
    const res = await authFetch(`${SERV_ROOT}/api/admin/custom-packages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
      redirect: 'manual',
    });
    return (await parseJsonOrThrow(res, 'POST /api/admin/custom-packages')) as { product_uid: string; product_id: string; link: CustomPackageLink };
  } catch (err) {
    return mapAdminFetchError(err);
  }
}

export async function createCustomPackageLink(productUID: string, clientNote: string): Promise<CustomPackageLink> {
  try {
    const res = await authFetch(`${SERV_ROOT}/api/admin/custom-packages/${productUID}/links`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ client_note: clientNote }),
      redirect: 'manual',
    });
    return (await parseJsonOrThrow(res, 'POST /api/admin/custom-packages/links')) as CustomPackageLink;
  } catch (err) {
    return mapAdminFetchError(err);
  }
}

export async function revokeCustomPackageLink(linkUID: string): Promise<void> {
  try {
    await authFetch(`${SERV_ROOT}/api/admin/custom-packages/links/${linkUID}/revoke`, {
      method: 'POST',
      headers: { Accept: 'application/json' },
      redirect: 'manual',
    });
  } catch (err) {
    mapAdminFetchError(err);
  }
}

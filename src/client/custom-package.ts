import { SERV_ROOT } from '../consts';
import { fetch } from './core';

// Musteriye ozel paket linki (Fatih 7 Aralik 2026; backend routes/custom_package.go).
// Linki ilk acan kisi paketi alir; alinca sunucu 201 "goto:/event/<uid>" doner ve core fetch etkinlige yonlendirir.

export interface CustomPackageLimits {
  storage_gb?: number | null;
  guest_count?: number | null;
  media_count?: number | null;
  guest_media_count?: number | null;
  guest_storage_gb?: number | null;
  album_count?: number | null;
  collaborator_count?: number | null;
  activation_days?: number | null;
  storage_days?: number | null;
  storage_from_activation?: boolean;
}

export interface CustomPackageSummary {
  state: 'open' | 'claimed' | 'revoked';
  display_name_en: string;
  display_name_uk: string;
  display_description_en: string;
  display_description_uk: string;
  limits: CustomPackageLimits;
}

export async function getCustomPackage(token: string): Promise<CustomPackageSummary> {
  const res = await fetch(`${SERV_ROOT}/api/custom-package/${encodeURIComponent(token)}`, {
    headers: { Accept: 'application/json' },
  });
  return res.json();
}

// Giris yapmis kullanici icin. Hata kodlari: ALREADY_USED (409), LINK_CANCELLED (410), NOT_FOUND (404).
export async function claimCustomPackage(token: string): Promise<Response> {
  return fetch(`${SERV_ROOT}/api/custom-package/${encodeURIComponent(token)}/claim`, { method: 'POST' });
}

export interface CustomPackageSignupRequest {
  email: string;
  name: string;
  password: string;
  confirm_password: string;
  agreed: boolean;
}

// Hesap + paket tek adimda. Adreste "signup" gecer: core fetch donen token'i hesap anahtarina ("tkn") yazar.
// Hata kodlari: ACCOUNT_EXISTS, ALREADY_USED, LINK_CANCELLED, TOO_MANY_ATTEMPTS, INVALID_INPUT.
export async function signUpAndClaimCustomPackage(token: string, request: CustomPackageSignupRequest): Promise<Response> {
  return fetch(`${SERV_ROOT}/auth/custom-package/${encodeURIComponent(token)}/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
}

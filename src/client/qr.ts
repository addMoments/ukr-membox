import { SERV_ROOT } from '../consts';
import { fetch } from './core';

// Ne: QR'in son uretildigi ayar (events.qr_settings, backend routes/qr.go).
// Neden: Eskiden ayar yalnizca tarayicida tutuluyordu, logo hic tutulmuyordu; QR sayfasina donen host
//        basili QR'daki logoyu siliyordu (Fatih, 8 Aralik 2026 videosu).
export interface SavedQrSettings {
  fgColor?: string;
  bgColor?: string;
  shape?: string;
  logo?: string;
  noLogo?: boolean;
}

// Anahtar: "event" (ana QR) ya da albumun uid'i.
export async function getQrSettings(packedEventUid: string): Promise<Record<string, SavedQrSettings>> {
  const res = await fetch(`${SERV_ROOT}/api/qr/${packedEventUid}/settings`, {
    headers: { Accept: 'application/json' },
  });
  const data = await res.json().catch(() => null);
  return data && typeof data === 'object' ? data : {};
}

export interface AdminProductOptions {
  guest_count?: number;
  media_count?: number;
  // Yukleme limitleri (Excel 2.17). -1 = sinirsiz.
  storage_gb?: number;
  guest_media_count?: number;
  guest_storage_gb?: number;
  // Album ve collaborator siniri (Fatih 1 Aralik 2026, 30-package-limits.sql). -1 ya da yok = sinirsiz.
  album_count?: number;
  collaborator_count?: number;
  // "What else is included?" satirlari (Fatih 1 Aralik 2026), satir basina bir madde.
  more_bullets_en?: string;
  more_bullets_uk?: string;
  activation_days?: number;
  storage_days?: number;
  voice_included?: boolean;
  advertorial_included?: boolean;
  sponsored_included?: boolean;
  image?: string;
  mobile_image?: string;
  // Ozel paketler sayfasindaki ek urun gorselleri (musteri 29 Ekim); bossa image / mobile_image kullanilir.
  special_image?: string;
  special_mobile_image?: string;
  // Yukseltme urunleri (Excel 2.18, 17-event-upgrades.sql). upgrade_kind yoksa normal urun.
  upgrade_kind?: 'package' | 'storage' | 'time' | 'upload';
  upgrade_from?: string;
  upgrade_to?: string;
  upgrade_for?: string;
  extra_storage_gb?: number;
  extra_storage_months?: number;
  extra_upload_months?: number;
  // Ozel paketler (Excel madde 6, 18-special-packages.sql): ayri bolumde, acilip kapatilabilir;
  // saklama suresi aktivasyondan itibaren toplam.
  special_package?: boolean;
  // Musteriye ozel paket (Fatih 7 Aralik 2026, 33-custom-packages.sql): satista yok, tek kullanimlik linkle alinir.
  custom_package?: boolean;
  storage_from_activation?: boolean;
  // AddMoments reklam grubu (20-special-upgrades-and-ad-sets.sql): school, hero, mini. Ayni gruptaki
  // paketler ayni reklami gosterir.
  addmoments_ads_set?: string;
}

export interface AdminProduct {
  uid: string;
  id: string;
  price: number;
  display_name_en?: string;
  display_name_uk?: string;
  display_description_en?: string;
  display_description_uk?: string;
  display_bullets_en?: string;
  display_bullets_uk?: string;
  options: AdminProductOptions;
  priority: number;
  fullfillment_type: string;
  granted_features: number[];
  voice_included?: boolean;
  advertorial_included?: boolean;
  sponsored_included?: boolean;
  is_add_on: boolean;
  is_enabled: boolean;
}

export interface UpdateAdminProductPayload {
  display_name_en?: string;
  display_name_uk?: string;
  display_description_en?: string;
  display_description_uk?: string;
  display_bullets_en?: string;
  display_bullets_uk?: string;
  price?: number;
  priority?: number;
  guest_count?: number;
  media_count?: number;
  storage_gb?: number;
  guest_media_count?: number;
  guest_storage_gb?: number;
  album_count?: number;
  collaborator_count?: number;
  // Bos metin listeyi kaldirir.
  more_bullets_en?: string;
  more_bullets_uk?: string;
  activation_period_days?: number;
  storage_period_days?: number;
  voice_included?: boolean;
  sponsored_included?: boolean;
  is_enabled?: boolean;
  extra_storage_gb?: number;
  extra_storage_months?: number;
  extra_upload_months?: number;
  options?: {
    image?: string;
    mobile_image?: string;
    special_image?: string;
    special_mobile_image?: string;
  };
}

export interface AddonUploadUrlRequest {
  product_uid: string;
  file_name: string;
  content_type: string;
  size_bytes: number;
}

export interface AddonUploadUrlResponse {
  upload_url: string;
  public_url: string;
  key: string;
  expires_in_sec: number;
  required_headers: Record<string, string>;
}

// Musteriye ozel paketin linki (GET /api/admin/custom-packages). Linki ilk acan kisi paketi alir.
export interface CustomPackageLink {
  uid: string;
  url: string;
  client_note: string;
  state: 'open' | 'claimed' | 'revoked';
  created_at: string;
  claimed_at?: string;
  claimed_by_email?: string;
  claimed_by_name?: string;
  event_packed_uid?: string;
  revoked_at?: string;
}

export interface CreateCustomPackagePayload {
  base_product_uid: string;
  name: string;
  client_note?: string;
}

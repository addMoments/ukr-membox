import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  createCustomPackage,
  createCustomPackageLink,
  getAddonUploadUrl,
  getAdminProducts,
  getCustomPackageLinks,
  revokeCustomPackageLink,
  setAddonEnabled,
  setAddonImageField,
  updateAdminProduct,
  uploadFileToS3,
  validateAddonImageFile,
} from '../../client/admin-products';
import { AdminProduct, CustomPackageLink, UpdateAdminProductPayload } from '../../types/admin-products';
import type { AddonImageField } from '../../client/admin-products';
import {
  getAdminAddmomentsAds,
  getAdminAddmomentsAdsUploadUrl,
  saveAdminAddmomentsAds,
} from '../../client/advertorial';
import AdvertorialSettings, { AdvertorialApi } from '../../v2-components/AdvertorialSettings';
import '../../v2-styles/Settings.css';
import { t } from '../../packages/i18n';
import { FEATURE_ADDMOMENTS_ADS, FEATURE_VOICE } from '../../utils/features';
import { adminText } from '../../utils/admin_i18n';
import AdminPageHeader from '../../v2-components/AdminPageHeader';
import V2Header from '../../v2-components/V2Header';
import '../../v2-styles/AdminPageHeader.css';
import '../../v2-styles/AdminProducts.css';

const PREMIUM_PACKAGE_ID = 'premium';
// Reklam alani add-on'u ozel paketlerle alinamaz, o sayfada gorunmez: ozel sayfa gorseli yok.
const SPONSORED_ADDON_ID = 'advertorial';
const at = adminText;

const isMobileField = (field: AddonImageField) => field === 'mobile_image' || field === 'special_mobile_image';

// Yukseltme urunleri (Excel 2.18): host etkinlik sayfasindan alir, Services & Prices'ta gorunmez.
const isUpgrade = (product: AdminProduct) => Boolean(product.options.upgrade_kind);

// Ozel paketler (Excel madde 6): Mini/Classic/Premium'dan ayri bolum; admin acip kapatir, saklama toplam sure.
const isSpecialPackage = (product: AdminProduct) => product.options.special_package === true;

// Musteriye ozel paket (Fatih 7 Aralik 2026): bir paketin kopyasi, satista yok; tek kullanimlik linki ilk acan alir.
const isCustomPackage = (product: AdminProduct) => product.options.custom_package === true;

// AddMoments reklami paket grubuna gore (musteri 28 Ekim: "Ads for School / Hero / Mini"); grup urunun
// options.addmoments_ads_set'inde. Form etkinlik reklam formuyla ayni. Grup basina tek nesne: form api
// degisince yeniden yukler.
const ADS_SET_ORDER = ['school', 'hero', 'mini'];
const addmomentsAdsApis: Record<string, AdvertorialApi> = {};
const addmomentsAdsApi = (set: string): AdvertorialApi => {
  if (!addmomentsAdsApis[set]) {
    addmomentsAdsApis[set] = {
      load: () => getAdminAddmomentsAds(set),
      save: (payload) => saveAdminAddmomentsAds(set, payload),
      uploadUrl: (payload) => getAdminAddmomentsAdsUploadUrl(set, payload),
    };
  }
  return addmomentsAdsApis[set];
};

const isVoiceIncluded = (product: AdminProduct) => {
  return product.voice_included === true
    || (product.voice_included === undefined && Array.isArray(product.granted_features) && product.granted_features.includes(FEATURE_VOICE));
};

function AdminProducts() {
  const [products, setProducts] = useState<AdminProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [denied, setDenied] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [savingByUid, setSavingByUid] = useState<Record<string, boolean>>({});
  const [resultByUid, setResultByUid] = useState<Record<string, { ok: boolean; message: string }>>({});
  const [imageUploadingByUid, setImageUploadingByUid] = useState<Record<string, boolean>>({});
  const [imageResultByUid, setImageResultByUid] = useState<Record<string, { ok: boolean; message: string }>>({});
  const [enabledTogglingByUid, setEnabledTogglingByUid] = useState<Record<string, boolean>>({});
  const [enabledResultByUid, setEnabledResultByUid] = useState<Record<string, { ok: boolean; message: string }>>({});
  const [adsSet, setAdsSet] = useState('');
  const [customLinks, setCustomLinks] = useState<Record<string, CustomPackageLink[]>>({});
  const [customBase, setCustomBase] = useState('');
  const [customName, setCustomName] = useState('');
  const [customNote, setCustomNote] = useState('');
  const [customCreating, setCustomCreating] = useState(false);
  const [customCreateResult, setCustomCreateResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [newCustomUid, setNewCustomUid] = useState('');
  const [linkBusyByUid, setLinkBusyByUid] = useState<Record<string, boolean>>({});
  const [linkResultByUid, setLinkResultByUid] = useState<Record<string, { ok: boolean; message: string }>>({});
  const [linkNoteByUid, setLinkNoteByUid] = useState<Record<string, string>>({});
  const [copiedLinkUid, setCopiedLinkUid] = useState('');
  const currentLang = String(t('lang_code') || 'en');

  useEffect(() => {
    getAdminProducts()
      .then((data) => {
        setProducts(data || []);
        getCustomPackageLinks().then(setCustomLinks).catch(() => {});
      })
      .catch((err: Error) => {
        const msg = err?.message || '';
        if (msg.includes('Access denied') || msg.includes('403') || msg.toLowerCase().includes('forbidden')) {
          setDenied(true);
          return;
        }
        setErrorMessage(msg || at('admin.products.errors.load', 'Failed to load products.', 'Не вдалося завантажити продукти.'));
      })
      .finally(() => setLoading(false));
  }, []);

  const packageProducts = products.filter((p) => !p.is_add_on && !isSpecialPackage(p) && !isCustomPackage(p));
  // Musteriye ozel paketler: ilk linki en yeni olan once (linkler en yenisi once geliyor, sonuncusu ilk link).
  const firstLinkAt = (p: AdminProduct) => {
    const links = customLinks[p.uid] || [];
    return links.length ? links[links.length - 1].created_at : '';
  };
  const customProducts = products.filter((p) => !p.is_add_on && isCustomPackage(p))
    .sort((a, b) => firstLinkAt(b).localeCompare(firstLinkAt(a)));
  const specialProducts = products.filter((p) => !p.is_add_on && isSpecialPackage(p))
    .sort((a, b) => b.priority - a.priority || a.price - b.price);
  const addOnProducts = products.filter((p) => p.is_add_on && !isUpgrade(p));
  // Once Mini/Classic/Premium'un, sonra ozel paketlerin yukseltmeleri. Her grupta once paket yukseltmeleri,
  // sonra ek galeri suresi, ek yukleme suresi ve ek alan; her turde ucuzdan pahaliya.
  const UPGRADE_KIND_ORDER = ['package', 'time', 'upload', 'storage'];
  const isSpecialUpgrade = (product: AdminProduct) => {
    const sourceId = product.options.upgrade_from || product.options.upgrade_for;
    return specialProducts.some((p) => p.id === sourceId);
  };
  const upgradeProducts = products.filter(isUpgrade).sort((a, b) =>
    Number(isSpecialUpgrade(a)) - Number(isSpecialUpgrade(b))
    || UPGRADE_KIND_ORDER.indexOf(a.options.upgrade_kind || '') - UPGRADE_KIND_ORDER.indexOf(b.options.upgrade_kind || '')
    || a.price - b.price
    || a.id.localeCompare(b.id));

  // Reklam gruplari ve onlari kullanan paketler (ozel paketler admin sirasiyla, Mini ana paketlerden).
  const adsSetProducts: Record<string, AdminProduct[]> = {};
  [...specialProducts, ...packageProducts].forEach((p) => {
    const set = p.options.addmoments_ads_set;
    if (set) adsSetProducts[set] = [...(adsSetProducts[set] || []), p];
  });
  const adsSets = Object.keys(adsSetProducts).sort((a, b) => {
    const ai = ADS_SET_ORDER.indexOf(a);
    const bi = ADS_SET_ORDER.indexOf(b);
    return (ai === -1 ? ADS_SET_ORDER.length : ai) - (bi === -1 ? ADS_SET_ORDER.length : bi) || a.localeCompare(b);
  });
  const activeAdsSet = adsSets.includes(adsSet) ? adsSet : adsSets[0] || '';

  // Ne: Form alanindaki sayiyi okur; bos alan icin null doner.
  // Neden: Number('') === 0 oldugu icin bos birakilan bir limit alani sessizce "0 limit"
  //        olarak kaydediliyordu. 0 backend'de gercek bir limittir (Check_upload_limits),
  //        yani plus/premium paketlerde tum misafir yuklemeleri kapaniyordu (2026-09-09).
  //        Bos alan artik payload'a hic girmez; backend alani gormezse mevcut degeri korur.
  const readNumber = (value: FormDataEntryValue | null): number | null => {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (trimmed === '') return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  };

  // Ne: Admin kartinda aktif dile gore gorunen isim/aciklama degerini secer.
  // Nasil: Dil kodu 'uk' ise once UK alanini, diger durumlarda EN alanini dener; bos ise karsi dil fallback'ine gecer.
  // Neden: Admin, guncelledigi display_* alanlarini kendi aktif dilinde dogrudan dogrulayabilsin.
  const resolveLocalizedField = (enValue?: string, ukValue?: string) => {
    if (currentLang === 'uk') {
      return ukValue || enValue || '';
    }
    return enValue || ukValue || '';
  };

  const renderName = (product: AdminProduct) => {
    return resolveLocalizedField(product.display_name_en, product.display_name_uk) || product.id;
  };

  const renderDescription = (product: AdminProduct) => {
    return resolveLocalizedField(product.display_description_en, product.display_description_uk);
  };

  // Ne: Formdan gelen degerleri backend kontratina uygun payload'a donusturup dogrular.
  // Nasil: Uncontrolled inputlardan FormData ile okur; paketlerde display_description ve display_bullets alanlarini da payload'a ekler.
  // Neden: product_id degismeden admin/products ekraninda isim/aciklama/bullet ve limit alanlari guvenli sekilde guncellensin.
  const buildPayload = (formData: FormData, product: AdminProduct): { payload?: UpdateAdminProductPayload; errors: string[] } => {
    const errors: string[] = [];
    const price = readNumber(formData.get('price'));
    const displayNameEn = (formData.get('display_name_en') || '').toString().trim();
    const displayNameUk = (formData.get('display_name_uk') || '').toString().trim();
    const displayDescriptionEn = (formData.get('display_description_en') || '').toString().trim();
    const displayDescriptionUk = (formData.get('display_description_uk') || '').toString().trim();

    if (price === null || price < 0) {
      errors.push(at('admin.products.errors.priceMin', 'Price must be greater than or equal to 0.', 'Ціна має бути більшою або дорівнювати 0.'));
    }

    const basePayload: UpdateAdminProductPayload = {
      ...(displayNameEn ? { display_name_en: displayNameEn } : {}),
      ...(displayNameUk ? { display_name_uk: displayNameUk } : {}),
      ...(displayDescriptionEn ? { display_description_en: displayDescriptionEn } : {}),
      ...(displayDescriptionUk ? { display_description_uk: displayDescriptionUk } : {}),
      price: price ?? undefined,
    };

    // Yukseltmede sira alani yok (magazada gorunmez); turune gore ek GB, ek galeri ayi ya da ek yukleme ayi duzenlenir.
    if (isUpgrade(product)) {
      const kind = product.options.upgrade_kind;
      const field = kind === 'storage' ? 'extra_storage_gb'
        : kind === 'time' ? 'extra_storage_months'
          : kind === 'upload' ? 'extra_upload_months' : null;
      if (field) {
        const amount = readNumber(formData.get(field));
        if (amount === null || amount <= 0 || !Number.isInteger(amount)) {
          errors.push(kind === 'storage'
            ? at('admin.products.errors.extraGbPositive', 'Extra storage must be a whole number of GB greater than 0.', 'Додаткове місце має бути цілим числом ГБ, більшим за 0.')
            : at('admin.products.errors.extraMonthsPositive', 'Extra time must be a whole number of months greater than 0.', 'Додатковий час має бути цілим числом місяців, більшим за 0.'));
        } else {
          basePayload[field] = amount;
        }
      }
      return { payload: errors.length ? undefined : basePayload, errors };
    }

    // Not: priority yalnizca siralama icindir. Backend 1'in altini reddediyor cunku public urun
    // sorgusu `priority > 0` filtreliyor -- 0 yazmak urunu siteden sessizce kaldirirdi.
    const priority = readNumber(formData.get('priority'));
    if (priority === null || priority < 1) {
      errors.push(at('admin.products.errors.priorityMin', 'Order must be 1 or greater.', 'Порядок має бути 1 або більше.'));
    }
    basePayload.priority = priority ?? undefined;

    if (product.is_add_on) {
      return { payload: errors.length ? undefined : basePayload, errors };
    }

    const displayBulletsEn = (formData.get('display_bullets_en') || '').toString().trim();
    const displayBulletsUk = (formData.get('display_bullets_uk') || '').toString().trim();
    const guestCount = readNumber(formData.get('guest_count'));
    const mediaCount = readNumber(formData.get('media_count'));
    const storageGb = readNumber(formData.get('storage_gb'));
    const guestMediaCount = readNumber(formData.get('guest_media_count'));
    const guestStorageGb = readNumber(formData.get('guest_storage_gb'));
    // Album ve collaborator siniri (Fatih 1 Aralik 2026): bos alan sinirsiz (-1) demek.
    const albumCount = readNumber(formData.get('album_count')) ?? -1;
    const collaboratorCount = readNumber(formData.get('collaborator_count')) ?? -1;
    const moreBulletsEn = (formData.get('more_bullets_en') || '').toString().trim();
    const moreBulletsUk = (formData.get('more_bullets_uk') || '').toString().trim();
    const activationPeriod = readNumber(formData.get('activation_period_days'));
    const storagePeriod = readNumber(formData.get('storage_period_days'));
    const voiceIncluded = formData.get('voice_included') === 'on';
    const sponsoredIncluded = formData.get('sponsored_included') === 'on';

    if (guestCount === null || guestCount < -1) errors.push(at('admin.products.errors.guestMin', 'Guest count must be greater than or equal to -1.', 'Кількість гостей має бути більшою або дорівнювати -1.'));
    if (mediaCount === null || mediaCount < -1) errors.push(at('admin.products.errors.mediaMin', 'Media count must be greater than or equal to -1.', 'Кількість фото/відео має бути більшою або дорівнювати -1.'));
    if (albumCount < -1 || !Number.isInteger(albumCount)) errors.push(at('admin.products.errors.albumMin', 'Albums must be a whole number, -1 or greater.', 'Кількість альбомів має бути цілим числом, не меншим за -1.'));
    if (collaboratorCount < -1 || !Number.isInteger(collaboratorCount)) errors.push(at('admin.products.errors.collaboratorMin', 'Collaborators must be a whole number, -1 or greater.', 'Кількість співорганізаторів має бути цілим числом, не меншим за -1.'));
    if (activationPeriod === null || activationPeriod <= 0) errors.push(at('admin.products.errors.activationPositive', 'Activation period must be greater than 0.', 'Період активації має бути більше 0.'));
    if (storagePeriod === null || storagePeriod <= 0) errors.push(at('admin.products.errors.storagePositive', 'Storage period must be greater than 0.', 'Період зберігання має бути більше 0.'));
    // Ozel paketlerde saklama aktivasyondan itibaren toplam: yukleme suresinden kisa olamaz (backend de reddeder).
    if (product.options.storage_from_activation && activationPeriod !== null && storagePeriod !== null && storagePeriod < activationPeriod) {
      errors.push(at('admin.products.errors.storageTotalMin', 'For this package the storage period is the total from activation, so it must be at least the activation period.', 'Для цього пакета період зберігання рахується від активації, тому він має бути не меншим за період активації.'));
    }

    return {
      payload: errors.length
        ? undefined
        : {
            ...basePayload,
            ...(displayDescriptionEn ? { display_description_en: displayDescriptionEn } : {}),
            ...(displayDescriptionUk ? { display_description_uk: displayDescriptionUk } : {}),
            ...(displayBulletsEn ? { display_bullets_en: displayBulletsEn } : {}),
            ...(displayBulletsUk ? { display_bullets_uk: displayBulletsUk } : {}),
            guest_count: guestCount ?? undefined,
            media_count: mediaCount ?? undefined,
            storage_gb: storageGb ?? undefined,
            guest_media_count: guestMediaCount ?? undefined,
            guest_storage_gb: guestStorageGb ?? undefined,
            album_count: albumCount,
            collaborator_count: collaboratorCount,
            more_bullets_en: moreBulletsEn,
            more_bullets_uk: moreBulletsUk,
            activation_period_days: activationPeriod ?? undefined,
            storage_period_days: storagePeriod ?? undefined,
            voice_included: voiceIncluded,
            ...(product.id === PREMIUM_PACKAGE_ID ? { sponsored_included: sponsoredIncluded } : {}),
          },
      errors,
    };
  };

  // Ne: Tek urun formunu kaydeder ve kart bazli sonuc mesaji gosterir.
  // Nasil: Payload olusturup PATCH atar, basariyla donerse sadece ilgili urunu local state'te gunceller.
  // Neden: Admin ayni ekranda birden cok urunu bagimsiz duzenleyebilsin ve geribildirim net olsun.
  const onSubmitProduct = async (event: React.FormEvent<HTMLFormElement>, product: AdminProduct) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const { payload, errors } = buildPayload(formData, product);

    if (errors.length || !payload) {
      setResultByUid((prev) => ({ ...prev, [product.uid]: { ok: false, message: errors[0] || at('admin.products.errors.validation', 'Validation failed.', 'Перевірка не пройдена.') } }));
      return;
    }

    setSavingByUid((prev) => ({ ...prev, [product.uid]: true }));
    setResultByUid((prev) => ({ ...prev, [product.uid]: { ok: true, message: at('admin.common.saving', 'Saving...', 'Збереження...') } }));
    try {
      const updated = await updateAdminProduct(product.uid, payload);
      setProducts((prev) => prev.map((x) => (x.uid === product.uid ? updated : x)));
      setResultByUid((prev) => ({ ...prev, [product.uid]: { ok: true, message: at('admin.products.saved', 'Saved successfully.', 'Успішно збережено.') } }));
    } catch (err) {
      const message = err instanceof Error ? err.message : at('admin.products.errors.save', 'Failed to save product.', 'Не вдалося зберегти продукт.');
      setResultByUid((prev) => ({ ...prev, [product.uid]: { ok: false, message } }));
    } finally {
      setSavingByUid((prev) => ({ ...prev, [product.uid]: false }));
    }
  };

  const renderResult = (uid: string) => {
    const res = resultByUid[uid];
    if (!res) return null;
    return <span className={res.ok ? 'admin-product-save-ok' : 'admin-product-save-error'}>{res.message}</span>;
  };

  // Ne: Add-on icin secilen gorseli S3'e yukleyip ilgili options alanini gunceller.
  // Nasil: Once dosyayi validate eder; sonra upload-url alir, S3'e PUT eder ve alana (image, mobile_image,
  //        special_image, special_mobile_image) PATCH atar.
  // Neden: Desktop, mobil ve ozel paketler sayfasi gorselleri ayni upload zincirini kullanabilsin.
  const onAddonImageSelect = async (product: AdminProduct, file: File | undefined | null, field: AddonImageField = 'image') => {
    if (!file) return;
    setImageResultByUid((prev) => ({ ...prev, [product.uid]: { ok: true, message: '' } }));

    const validationError = validateAddonImageFile(file);
    if (validationError) {
      setImageResultByUid((prev) => ({ ...prev, [product.uid]: { ok: false, message: validationError } }));
      return;
    }

    setImageUploadingByUid((prev) => ({ ...prev, [product.uid]: true }));
    setImageResultByUid((prev) => ({ ...prev, [product.uid]: { ok: true, message: at('admin.products.uploading', 'Uploading...', 'Завантаження...') } }));
    try {
      const presign = await getAddonUploadUrl({
        product_uid: product.uid,
        file_name: file.name,
        content_type: file.type,
        size_bytes: file.size,
      });
      await uploadFileToS3(presign.upload_url, file, presign.required_headers || { 'Content-Type': file.type });
      const updated = await setAddonImageField(product.uid, field, presign.public_url);
      setProducts((prev) => prev.map((x) => (x.uid === product.uid ? updated : x)));
      setImageResultByUid((prev) => ({ ...prev, [product.uid]: { ok: true, message: isMobileField(field) ? at('admin.products.mobileImageUpdated', 'Mobile image updated.', 'Мобільне зображення оновлено.') : at('admin.products.imageUpdated', 'Image updated.', 'Зображення оновлено.') } }));
    } catch (err) {
      const message = err instanceof Error ? err.message : at('admin.products.errors.imageUpload', 'Image upload failed.', 'Не вдалося завантажити зображення.');
      setImageResultByUid((prev) => ({ ...prev, [product.uid]: { ok: false, message } }));
    } finally {
      setImageUploadingByUid((prev) => ({ ...prev, [product.uid]: false }));
    }
  };

  // Ne: Add-on urununun bir gorsel alanini kaldirir.
  // Nasil: Alana bos string PATCH eder; backend alani siler.
  // Neden: Mobil gorsel temizlenince masaustune, ozel sayfa gorseli temizlenince Services & Prices gorseline dusulsun.
  const onAddonImageRemove = async (product: AdminProduct, field: AddonImageField = 'image') => {
    setImageUploadingByUid((prev) => ({ ...prev, [product.uid]: true }));
    setImageResultByUid((prev) => ({ ...prev, [product.uid]: { ok: true, message: isMobileField(field) ? at('admin.products.removingMobileImage', 'Removing mobile image...', 'Видалення мобільного зображення...') : at('admin.common.remove', 'Remove', 'Прибрати') + '...' } }));
    try {
      const updated = await setAddonImageField(product.uid, field, '');
      setProducts((prev) => prev.map((x) => (x.uid === product.uid ? updated : x)));
      setImageResultByUid((prev) => ({ ...prev, [product.uid]: { ok: true, message: isMobileField(field) ? at('admin.products.mobileImageRemoved', 'Mobile image removed.', 'Мобільне зображення видалено.') : at('admin.products.imageRemoved', 'Image removed.', 'Зображення видалено.') } }));
    } catch (err) {
      const message = err instanceof Error ? err.message : at('admin.products.errors.removeImage', 'Failed to remove image.', 'Не вдалося видалити зображення.');
      setImageResultByUid((prev) => ({ ...prev, [product.uid]: { ok: false, message } }));
    } finally {
      setImageUploadingByUid((prev) => ({ ...prev, [product.uid]: false }));
    }
  };

  // Ne: Add-on urununun is_enabled bayragini optimistic UI ile guncelleyip backend cevabina gore dogrular.
  // Nasil: Once lokal state'i nextEnabled ile flipler; PATCH /api/admin/products/:uid'a sadece { is_enabled } gonderir; response is_enabled tasimazsa nextEnabled'i koruyup backend onayini bekler, fail olursa eski degere geri alir.
  // Neden: Admin tek tikta gorsel donus alsin; backend response'unda alani tasimasa bile kullanici takipte kalmasin, hata olursa state guvenle restore edilsin.
  const onToggleAddonEnabled = async (product: AdminProduct, nextEnabled: boolean) => {
    if (enabledTogglingByUid[product.uid]) return;
    const previousEnabled = product.is_enabled;

    setProducts((prev) => prev.map((x) => (x.uid === product.uid ? { ...x, is_enabled: nextEnabled } : x)));
    setEnabledTogglingByUid((prev) => ({ ...prev, [product.uid]: true }));
    setEnabledResultByUid((prev) => ({ ...prev, [product.uid]: { ok: true, message: nextEnabled ? at('admin.products.enabling', 'Enabling...', 'Активація...') : at('admin.products.disabling', 'Disabling...', 'Деактивація...') } }));

    try {
      const updated = await setAddonEnabled(product.uid, nextEnabled);
      setProducts((prev) => prev.map((x) => {
        if (x.uid !== product.uid) return x;
        const backendEnabled = typeof updated.is_enabled === 'boolean' ? updated.is_enabled : nextEnabled;
        return { ...updated, is_enabled: backendEnabled };
      }));
      setEnabledResultByUid((prev) => ({ ...prev, [product.uid]: { ok: true, message: nextEnabled ? at('admin.products.enabled', 'Enabled.', 'Активовано.') : at('admin.products.disabled', 'Disabled.', 'Деактивовано.') } }));
    } catch (err) {
      setProducts((prev) => prev.map((x) => (x.uid === product.uid ? { ...x, is_enabled: previousEnabled } : x)));
      const message = err instanceof Error ? err.message : at('admin.products.errors.status', 'Failed to update status.', 'Не вдалося оновити статус.');
      setEnabledResultByUid((prev) => ({ ...prev, [product.uid]: { ok: false, message } }));
    } finally {
      setEnabledTogglingByUid((prev) => ({ ...prev, [product.uid]: false }));
    }
  };

  // Ne: Add-on kartinin ust kismina aktif/pasif toggle anahtari render eder.
  // Nasil: Native checkbox uzerine custom CSS slider sarar; tiklamada onToggleAddonEnabled cagirilir, durum etiketi yanindaki rozet ile senkron tutulur.
  // Neden: Admin tek tikla add-on'u acip kapatabilsin; toggle yalnizca add-on satirlarinda gorunsun cunku core paket icin backend 422 doner.
  const renderAddonEnabledToggle = (product: AdminProduct, hint?: string) => {
    const toggling = Boolean(enabledTogglingByUid[product.uid]);
    const result = enabledResultByUid[product.uid];
    return (
      <div className="admin-addon-enabled-block">
        <div className="admin-addon-enabled-row">
          <span className={`admin-addon-status-pill${product.is_enabled ? ' admin-addon-status-pill-on' : ' admin-addon-status-pill-off'}`}>
            {product.is_enabled ? at('admin.common.active', 'Active', 'Активний') : at('admin.products.disabledShort', 'Disabled', 'Вимкнено')}
          </span>
          <label className={`admin-addon-toggle${toggling ? ' admin-addon-toggle-disabled' : ''}`}>
            <input
              type="checkbox"
              checked={product.is_enabled}
              disabled={toggling}
              onChange={(e) => onToggleAddonEnabled(product, e.target.checked)}
            />
            <span className="admin-addon-toggle-slider" />
          </label>
        </div>
        {result?.message && (
          <span className={result.ok ? 'admin-product-save-ok' : 'admin-product-save-error'}>
            {result.message}
          </span>
        )}
        <p className="admin-product-field-hint">
          {hint || at('admin.products.disabledHint', 'When disabled, the add-on is hidden from public Services and Prices and Checkout.', 'Коли вимкнено, додаток приховано з публічних Послуг і цін та Checkout.')}
        </p>
      </div>
    );
  };

  // Ne: Add-on kartinin ust kismina desktop ve mobil gorsel onizleme/upload alanlarini render eder.
  // Nasil: options.image ve options.mobile_image alanlarini ayri preview/action bloklari olarak gosterir.
  // Neden: Admin ayni add-on icin web ve mobil fiyat karti gorsellerini bagimsiz yonetebilsin.
  const renderAddonImageBlock = (product: AdminProduct) => {
    const uploading = Boolean(imageUploadingByUid[product.uid]);
    const result = imageResultByUid[product.uid];
    const renderImageSlot = (field: AddonImageField, label: string) => {
      const currentImage = product.options[field];
      return (
        <div className="admin-addon-image-slot">
          <span className="admin-product-field-label">{label}</span>
          <div className="admin-addon-image-row">
            {currentImage ? (
              <img src={currentImage} alt={`${product.id} ${field}`} className="admin-addon-image-preview" />
            ) : (
              <div className="admin-addon-image-empty">{isMobileField(field) ? at('admin.products.noMobileImage', 'No mobile image', 'Немає мобільного зображення') : at('admin.products.noImage', 'No image', 'Немає зображення')}</div>
            )}
            <div className="admin-addon-image-actions">
              <label className={`admin-addon-image-btn${uploading ? ' admin-addon-image-btn-disabled' : ''}`}>
                {uploading ? at('admin.products.uploading', 'Uploading...', 'Завантаження...') : currentImage ? at('admin.products.replaceImage', 'Replace image', 'Замінити зображення') : at('admin.products.chooseImage', 'Choose image', 'Обрати зображення')}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  disabled={uploading}
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    onAddonImageSelect(product, file, field);
                  }}
                />
              </label>
              {currentImage && (
                <button
                  type="button"
                  className="admin-addon-image-remove-btn"
                  disabled={uploading}
                  onClick={() => onAddonImageRemove(product, field)}
                >
                  {at('admin.common.remove', 'Remove', 'Прибрати')}
                </button>
              )}
            </div>
          </div>
        </div>
      );
    };

    return (
      <div className="admin-addon-image-block">
        {renderImageSlot('image', at('admin.products.addonImage', 'Add-On Image', 'Зображення додатка'))}
        {renderImageSlot('mobile_image', at('admin.products.mobileImage', 'Mobile Image', 'Мобільне зображення'))}
        {/* Ozel paketler sayfasinin gorselleri (musteri 29 Ekim). Reklam alani add-on'u o sayfada yok. */}
        {product.id !== SPONSORED_ADDON_ID && (
          <>
            <p className="admin-addon-image-subhead">
              {at('admin.products.specialPageImages', 'Special Packages page', 'Сторінка «Спеціальні пакети»')}
            </p>
            {renderImageSlot('special_image', at('admin.products.specialAddonImage', 'Add-On Image (Special Packages)', 'Зображення додатка (Спеціальні пакети)'))}
            {renderImageSlot('special_mobile_image', at('admin.products.specialMobileImage', 'Mobile Image (Special Packages)', 'Мобільне зображення (Спеціальні пакети)'))}
            <p className="admin-product-field-hint">
              {at('admin.products.specialImagesHint', 'Shown on the Special Packages page and at checkout when a special package is in the cart. When empty, the images above are used.', 'Показується на сторінці «Спеціальні пакети» та під час оформлення, якщо в кошику спеціальний пакет. Якщо порожньо, використовуються зображення вище.')}
            </p>
          </>
        )}
        {result?.message && (
          <span className={result.ok ? 'admin-product-save-ok' : 'admin-product-save-error'}>
            {result.message}
          </span>
        )}
        <p className="admin-product-field-hint">
          {at('admin.products.imageHint', 'JPG, PNG or WebP. Max 5MB. Mobile image falls back to Add-On Image when empty. Saved automatically when uploaded.', 'JPG, PNG або WebP. Максимум 5MB. Якщо мобільне зображення порожнє, використовується зображення додатка. Зберігається автоматично після завантаження.')}
        </p>
      </div>
    );
  };

  const adsSetLabel = (set: string) => {
    const labels: Record<string, [string, string]> = {
      school: ['School', 'Школа'],
      hero: ['Hero', 'Герой'],
      mini: ['Mini', 'Міні'],
    };
    const label = labels[set];
    return label ? at(`admin.products.adsSet.${set}`, label[0], label[1]) : set;
  };

  // Ozellik 5'li paketlerde (ozel paketler) alan her zaman AddMoments'in; digerlerinde (Mini) reklam yalniz
  // kuruluysa ve etkinlik kendi reklam alanini almadiysa gosterilir (backend eventAddmomentsAds).
  const adsSetDescription = (set: string) => {
    const setProducts = adsSetProducts[set] || [];
    const names = setProducts.map(renderName).join(', ');
    const owned = setProducts.every((p) => (p.granted_features || []).includes(FEATURE_ADDMOMENTS_ADS));
    return owned
      ? `${at('admin.products.adsSetOwned', 'Shown on the guest page of every event with these packages', 'Показується на сторінці гостей кожної події з цими пакетами')}: ${names}.`
      : `${at('admin.products.adsSetOptional', 'Shown on the guest page of events with these packages that did not buy their own ad zone; with "No advertising" nothing is shown', 'Показується на сторінці гостей подій із цими пакетами, які не купили власний рекламний блок; з «Без реклами» нічого не показується')}: ${names}.`;
  };

  // Musteriye ozel paket (Fatih 7 Aralik 2026): secilen paketin kopyasini ve ilk linkini olusturur. Yeni paket
  // listenin basina gelir; limitleri asagidaki paket formuyla duzenlenir.
  const onCreateCustomPackage = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!customBase || !customName.trim()) {
      setCustomCreateResult({ ok: false, message: at('admin.products.custom.required', 'Choose a base package and enter a package name.', 'Оберіть базовий пакет і введіть назву пакета.') });
      return;
    }
    setCustomCreating(true);
    setCustomCreateResult(null);
    try {
      const created = await createCustomPackage({ base_product_uid: customBase, name: customName.trim(), client_note: customNote.trim() });
      const [list, links] = await Promise.all([getAdminProducts(), getCustomPackageLinks()]);
      setProducts(list || []);
      setCustomLinks(links || {});
      setNewCustomUid(created.product_uid);
      setCustomName('');
      setCustomNote('');
      setCustomCreateResult({ ok: true, message: at('admin.products.custom.created', 'Package created. Set its limits below, then send the link to the client.', 'Пакет створено. Налаштуйте ліміти нижче, потім надішліть посилання клієнту.') });
    } catch (err) {
      setCustomCreateResult({ ok: false, message: err instanceof Error ? err.message : at('admin.products.custom.createFailed', 'Could not create the package.', 'Не вдалося створити пакет.') });
    } finally {
      setCustomCreating(false);
    }
  };

  const runLinkAction = async (key: string, action: () => Promise<unknown>, okMessage: string) => {
    setLinkBusyByUid((prev) => ({ ...prev, [key]: true }));
    setLinkResultByUid((prev) => ({ ...prev, [key]: { ok: true, message: '' } }));
    try {
      await action();
      setCustomLinks(await getCustomPackageLinks());
      setLinkResultByUid((prev) => ({ ...prev, [key]: { ok: true, message: okMessage } }));
    } catch (err) {
      setLinkResultByUid((prev) => ({ ...prev, [key]: { ok: false, message: err instanceof Error ? err.message : at('admin.products.custom.linkFailed', 'Something went wrong. Please try again.', 'Щось пішло не так. Спробуйте ще раз.') } }));
    } finally {
      setLinkBusyByUid((prev) => ({ ...prev, [key]: false }));
    }
  };

  const copyCustomLink = async (link: CustomPackageLink) => {
    try {
      await navigator.clipboard.writeText(link.url);
      setCopiedLinkUid(link.uid);
      window.setTimeout(() => setCopiedLinkUid((uid) => (uid === link.uid ? '' : uid)), 2000);
    } catch {
      window.prompt(at('admin.products.custom.copyPrompt', 'Copy the link:', 'Скопіюйте посилання:'), link.url);
    }
  };

  const formatAdminDate = (iso?: string) => (iso
    ? new Date(iso).toLocaleString(currentLang === 'uk' ? 'uk-UA' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : '');

  const renderCustomLinks = (product: AdminProduct) => {
    const links = customLinks[product.uid] || [];
    const hasOpen = links.some((l) => l.state === 'open');
    const busyNew = Boolean(linkBusyByUid[product.uid]);
    const newResult = linkResultByUid[product.uid];
    return (
      <div className="admin-custom-links">
        <p className="admin-custom-links-title">{at('admin.products.custom.links', 'Client link', 'Посилання для клієнта')}</p>
        {links.length === 0 && (
          <p className="admin-product-field-hint">{at('admin.products.custom.noLinks', 'No link yet.', 'Посилання ще немає.')}</p>
        )}
        {links.map((link) => {
          const result = linkResultByUid[link.uid];
          return (
            <div key={link.uid} className={`admin-custom-link is-${link.state}`}>
              <div className="admin-custom-link-head">
                <span className={`admin-custom-link-pill admin-custom-link-pill-${link.state}`}>
                  {link.state === 'open'
                    ? at('admin.products.custom.stateOpen', 'Waiting for the client', 'Очікує на клієнта')
                    : link.state === 'claimed'
                      ? at('admin.products.custom.stateClaimed', 'Activated', 'Активовано')
                      : at('admin.products.custom.stateRevoked', 'Cancelled', 'Скасовано')}
                </span>
                <span className="admin-custom-link-date">{formatAdminDate(link.created_at)}</span>
              </div>
              {link.client_note && <p className="admin-custom-link-note">{link.client_note}</p>}
              {link.state === 'open' && (
                <div className="admin-custom-link-row">
                  <input className="admin-product-input admin-custom-link-url" value={link.url} readOnly onFocus={(e) => e.currentTarget.select()} />
                  <button type="button" className="admin-product-save-btn" onClick={() => copyCustomLink(link)}>
                    {copiedLinkUid === link.uid ? at('admin.products.custom.copied', 'Copied', 'Скопійовано') : at('admin.products.custom.copy', 'Copy', 'Копіювати')}
                  </button>
                  <button
                    type="button"
                    className="admin-custom-link-cancel"
                    disabled={Boolean(linkBusyByUid[link.uid])}
                    onClick={() => runLinkAction(link.uid, () => revokeCustomPackageLink(link.uid), at('admin.products.custom.revoked', 'Link cancelled.', 'Посилання скасовано.'))}
                  >
                    {at('admin.products.custom.cancelLink', 'Cancel link', 'Скасувати посилання')}
                  </button>
                </div>
              )}
              {link.state === 'claimed' && (
                <p className="admin-custom-link-claimed">
                  {at('admin.products.custom.claimedBy', 'Activated by', 'Активував')}{' '}
                  <strong>{link.claimed_by_name || link.claimed_by_email}</strong>
                  {link.claimed_by_name && link.claimed_by_email ? ` (${link.claimed_by_email})` : ''}
                  {' · '}{formatAdminDate(link.claimed_at)}
                </p>
              )}
              {result?.message && <span className={result.ok ? 'admin-product-save-ok' : 'admin-product-save-error'}>{result.message}</span>}
            </div>
          );
        })}
        {!hasOpen && (
          <div className="admin-custom-link-new">
            <input
              className="admin-product-input"
              placeholder={at('admin.products.custom.notePlaceholder', 'Note for this link (client, contact), optional', 'Примітка до посилання (клієнт, контакт), необовʼязково')}
              value={linkNoteByUid[product.uid] || ''}
              onChange={(e) => setLinkNoteByUid((prev) => ({ ...prev, [product.uid]: e.target.value }))}
            />
            <button
              type="button"
              className="admin-product-save-btn"
              disabled={busyNew}
              onClick={() => runLinkAction(product.uid, async () => {
                await createCustomPackageLink(product.uid, (linkNoteByUid[product.uid] || '').trim());
                setLinkNoteByUid((prev) => ({ ...prev, [product.uid]: '' }));
              }, at('admin.products.custom.linkCreated', 'New link created.', 'Нове посилання створено.'))}
            >
              {at('admin.products.custom.newLink', 'Create a new link', 'Створити нове посилання')}
            </button>
            {newResult?.message && <span className={newResult.ok ? 'admin-product-save-ok' : 'admin-product-save-error'}>{newResult.message}</span>}
            <p className="admin-product-field-hint">
              {at('admin.products.custom.newLinkHint', 'A new link opens one more event with this package, for example for another client with the same terms.', 'Нове посилання відкриває ще одну подію з цим пакетом, наприклад для іншого клієнта з тими самими умовами.')}
            </p>
          </div>
        )}
      </div>
    );
  };

  const packageForm = (product: AdminProduct) => (
    <form className="admin-product-form" onSubmit={(e) => onSubmitProduct(e, product)}>
      <div className="admin-product-card-top">
        <div>
          <span className="admin-product-kind-badge">
            {isCustomPackage(product)
              ? at('admin.products.customPackage', 'Client package', 'Пакет для клієнта')
              : isSpecialPackage(product)
              ? at('admin.products.specialPackage', 'Special package', 'Спеціальний пакет')
              : at('admin.products.corePackage', 'Core package', 'Основний пакет')}
          </span>
          <p className="admin-product-name">{renderName(product)}</p>
          {!!renderDescription(product) && <p className="admin-product-desc">{renderDescription(product)}</p>}
          <p className="admin-product-tech-id">ID: {product.id}</p>
        </div>
        <p className="admin-product-price">₴{product.price.toFixed(2)}</p>
      </div>

      {isCustomPackage(product) && renderCustomLinks(product)}

      {isSpecialPackage(product) && renderAddonEnabledToggle(
        product,
        at('admin.products.specialDisabledHint', 'When disabled, the package is hidden from the Special Packages page and cannot be bought.', 'Коли вимкнено, пакет приховано зі сторінки «Спеціальні пакети», і його не можна купити.'),
      )}

      <div className="admin-product-fields">
        <label className="admin-product-field">
          <span className="admin-product-field-label">{at('admin.products.packageNameEn', 'Package Name (EN)', 'Назва пакета (EN)')}</span>
          <input name="display_name_en" className="admin-product-input" defaultValue={product.display_name_en || ''} />
        </label>
        <label className="admin-product-field">
          <span className="admin-product-field-label">{at('admin.products.packageNameUk', 'Package Name (UK)', 'Назва пакета (UK)')}</span>
          <input name="display_name_uk" className="admin-product-input" defaultValue={product.display_name_uk || ''} />
        </label>
        <label className="admin-product-field">
          <span className="admin-product-field-label">{at('admin.products.packageDescriptionEn', 'Package Description (EN)', 'Опис пакета (EN)')}</span>
          <textarea name="display_description_en" className="admin-product-input admin-product-textarea" defaultValue={product.display_description_en || ''} />
        </label>
        <label className="admin-product-field">
          <span className="admin-product-field-label">{at('admin.products.packageDescriptionUk', 'Package Description (UK)', 'Опис пакета (UK)')}</span>
          <textarea name="display_description_uk" className="admin-product-input admin-product-textarea" defaultValue={product.display_description_uk || ''} />
        </label>
        {isCustomPackage(product) ? (
          // Musteri paketi Services & Prices kartinda gorunmez: madde alanlari yok. Link sayfasi ad, aciklama ve
          // asagidaki limitlerden yazilir.
          <p className="admin-product-field-hint">
            {at('admin.products.custom.clientSees', 'On the link page the client sees the package name, the description and the limits below (storage, photos, guests, albums, collaborators, periods). The price is not shown to the client.', 'На сторінці посилання клієнт бачить назву пакета, опис і ліміти нижче (місце, фото, гості, альбоми, співорганізатори, періоди). Ціна клієнту не показується.')}
          </p>
        ) : (<>
        <label className="admin-product-field">
          <span className="admin-product-field-label">{at('admin.products.packageBulletsEn', 'Package Bullets (EN, one line per item)', 'Пункти пакета (EN, один пункт на рядок)')}</span>
          <textarea name="display_bullets_en" className="admin-product-input admin-product-textarea" defaultValue={product.display_bullets_en || ''} />
        </label>
        <label className="admin-product-field">
          <span className="admin-product-field-label">{at('admin.products.packageBulletsUk', 'Package Bullets (UK, one line per item)', 'Пункти пакета (UK, один пункт на рядок)')}</span>
          <textarea name="display_bullets_uk" className="admin-product-input admin-product-textarea" defaultValue={product.display_bullets_uk || ''} />
        </label>
        <p className="admin-product-field-hint">
          {at('admin.products.bulletsHint', 'Enter one bullet item per line. These lines are shown with green check marks on Services and Prices.', 'Вводьте один пункт на рядок. Ці рядки показуються із зеленими позначками в Послугах і цінах.')}
        </p>
        <label className="admin-product-field">
          <span className="admin-product-field-label">{at('admin.products.moreBulletsEn', '"What else is included?" (EN, one line per item)', '«Що ще у пропозиції?» (EN, один пункт на рядок)')}</span>
          <textarea name="more_bullets_en" className="admin-product-input admin-product-textarea" defaultValue={product.options.more_bullets_en || ''} />
        </label>
        <label className="admin-product-field">
          <span className="admin-product-field-label">{at('admin.products.moreBulletsUk', '"What else is included?" (UK, one line per item)', '«Що ще у пропозиції?» (UK, один пункт на рядок)')}</span>
          <textarea name="more_bullets_uk" className="admin-product-input admin-product-textarea" defaultValue={product.options.more_bullets_uk || ''} />
        </label>
        <p className="admin-product-field-hint">
          {at('admin.products.moreBulletsHint', 'Shown under the bullets when the visitor clicks "What else is included?". Leave empty to hide the link.', 'Показується під пунктами, коли відвідувач натискає «Що ще у пропозиції?». Залиште порожнім, щоб приховати посилання.')}
        </p>
        </>)}
        <label className="admin-product-field">
          <span className="admin-product-field-label">
            {isCustomPackage(product)
              ? at('admin.products.custom.price', 'Agreed price (for the order record)', 'Узгоджена ціна (для запису замовлення)')
              : at('admin.products.packagePrice', 'Package Price', 'Ціна пакета')}
          </span>
          <input name="price" type="number" min={0} step="0.01" className="admin-product-input" defaultValue={product.price} />
        </label>
        {isCustomPackage(product) ? (
          // Musteri paketi hicbir listede gorunmez; sira alani anlamsiz ama payload onu bekliyor.
          <input type="hidden" name="priority" value={product.priority || 1} />
        ) : (<>
        <label className="admin-product-field">
          <span className="admin-product-field-label">{at('admin.products.priority', 'Display order', 'Порядок відображення')}</span>
          <input name="priority" type="number" min={1} step="1" className="admin-product-input" defaultValue={product.priority} />
        </label>
        <p className="admin-product-field-hint">
          {at(
            'admin.products.priorityHint',
            'Higher numbers come first on the Services & Prices page. Use the on/off switch to hide a product, not this field.',
            'Більші числа показуються першими на сторінці «Послуги та ціни». Щоб приховати продукт, використовуйте перемикач, а не це поле.',
          )}
        </p>
        </>)}
        <label className="admin-product-field">
          <span className="admin-product-field-label">{at('admin.products.numberOfGuests', 'Number of Guests', 'Кількість гостей')}</span>
          <input name="guest_count" type="number" min={-1} step="1" className="admin-product-input" defaultValue={product.options.guest_count} />
        </label>
        <label className="admin-product-field">
          <span className="admin-product-field-label">{at('admin.products.numberOfMedia', 'Number of Pictures / Videos', 'Кількість фото / відео')}</span>
          <input name="media_count" type="number" min={-1} step="1" className="admin-product-input" defaultValue={product.options.media_count} />
        </label>
        <label className="admin-product-field">
          <span className="admin-product-field-label">{at('admin.products.storageGb', 'Storage for the event (GB)', 'Місце для події (ГБ)')}</span>
          <input name="storage_gb" type="number" min={-1} step="1" className="admin-product-input" defaultValue={product.options.storage_gb} />
        </label>
        <label className="admin-product-field">
          <span className="admin-product-field-label">{at('admin.products.guestMediaCount', 'Files per guest', 'Файлів на гостя')}</span>
          <input name="guest_media_count" type="number" min={-1} step="1" className="admin-product-input" defaultValue={product.options.guest_media_count} />
        </label>
        <label className="admin-product-field">
          <span className="admin-product-field-label">{at('admin.products.guestStorageGb', 'Storage per guest (GB)', 'Місце на гостя (ГБ)')}</span>
          <input name="guest_storage_gb" type="number" min={-1} step="any" className="admin-product-input" defaultValue={product.options.guest_storage_gb} />
        </label>
        <label className="admin-product-field">
          <span className="admin-product-field-label">{at('admin.products.albumCount', 'Albums (including the main album)', 'Альбоми (разом з основним)')}</span>
          <input name="album_count" type="number" min={-1} step="1" className="admin-product-input" defaultValue={product.options.album_count} />
        </label>
        <label className="admin-product-field">
          <span className="admin-product-field-label">{at('admin.products.collaboratorCount', 'Collaborators (besides the owner)', 'Співорганізатори (крім власника)')}</span>
          <input name="collaborator_count" type="number" min={-1} step="1" className="admin-product-input" defaultValue={product.options.collaborator_count} />
        </label>
        <p className="admin-product-field-hint">
          {at(
            'admin.products.limitsHint',
            'Enter -1 for no limit (an empty albums or collaborators field also means no limit). The upload fields cap the whole event and each single guest; a guest who reaches a limit is told which one. The albums and collaborators fields stop the host from adding more; existing ones stay.',
            'Введіть -1, щоб зняти обмеження (порожнє поле альбомів чи співорганізаторів теж означає без обмежень). Поля завантаження обмежують усю подію та кожного окремого гостя; гість, який досягне ліміту, побачить, якого саме. Поля альбомів і співорганізаторів не дають організатору додати більше; наявні залишаються.',
          )}
        </p>
        <label className="admin-product-field">
          <span className="admin-product-field-label">{at('admin.products.activationPeriod', 'Activation Period', 'Період активації')}</span>
          <input name="activation_period_days" type="number" min={1} step="1" className="admin-product-input" defaultValue={product.options.activation_days} />
        </label>
        <label className="admin-product-field">
          <span className="admin-product-field-label">
            {product.options.storage_from_activation
              ? at('admin.products.storagePeriodTotal', 'Storage Period (total, from activation)', 'Період зберігання (усього, від активації)')
              : at('admin.products.storagePeriod', 'Storage Period', 'Період зберігання')}
          </span>
          <input name="storage_period_days" type="number" min={1} step="1" className="admin-product-input" defaultValue={product.options.storage_days} />
        </label>
        <p className="admin-product-field-hint">
          {product.options.storage_from_activation
            ? at('admin.products.periodsTotalHint', 'Both periods are in days and start on the activation date. The gallery closes when the storage period ends, e.g. 365 + 365 keeps it open for 12 months in total.', 'Обидва періоди в днях і починаються з дати активації. Галерея закривається, коли закінчується період зберігання: наприклад, 365 + 365 — це 12 місяців загалом.')
            : at('admin.products.periodsHint', 'Both periods are in days. Storage starts when the activation (upload) period ends.', 'Обидва періоди в днях. Зберігання починається, коли закінчується період активації (завантаження).')}
        </p>
      </div>

      {/* Ne: Voice feature durumunu backend boolean'indan, yoksa eski granted_features fallback'inden gosterir.
          Nasil: voice_included varsa onu kullanir; response eski formatta gelirse FEATURE_VOICE id'sine bakar.
          Neden: Save sonrasi backend response formati farkli gelse bile checkbox son durumu dogru yansitsin. */}
      <label className="admin-product-checkbox-label">
        <input
          name="voice_included"
          type="checkbox"
          defaultChecked={isVoiceIncluded(product)}
        />
        <span>{at('admin.products.voiceIncluded', 'Voice message included', 'Голосове повідомлення включено')}</span>
      </label>

      {product.id === PREMIUM_PACKAGE_ID && (
        <label className="admin-product-checkbox-label">
          <input
            name="sponsored_included"
            type="checkbox"
            defaultChecked={product.sponsored_included === true}
          />
          <span>{at('admin.products.sponsoredIncluded', 'Sponsored included', 'Sponsored включено')}</span>
        </label>
      )}

      <div className="admin-product-form-footer">
        <button type="submit" className="admin-product-save-btn" disabled={Boolean(savingByUid[product.uid])}>
          {savingByUid[product.uid] ? at('admin.common.saving', 'Saving...', 'Збереження...') : at('admin.common.save', 'Save', 'Зберегти')}
        </button>
        {renderResult(product.uid)}
      </div>
    </form>
  );

  const addOnForm = (product: AdminProduct) => (
    <form className="admin-product-form" onSubmit={(e) => onSubmitProduct(e, product)}>
      <div className="admin-product-card-top">
        <div>
          <span className="admin-product-kind-badge admin-product-kind-badge-addon">{at('admin.products.addon', 'Add-on', 'Додаток')}</span>
          <p className="admin-product-name">{renderName(product)}</p>
          {!!renderDescription(product) && <p className="admin-product-desc">{renderDescription(product)}</p>}
          <p className="admin-product-tech-id">ID: {product.id}</p>
        </div>
        <p className="admin-product-price">₴{product.price.toFixed(2)}</p>
      </div>

      {renderAddonEnabledToggle(product)}

      {renderAddonImageBlock(product)}

      <div className="admin-product-fields">
        <label className="admin-product-field">
          <span className="admin-product-field-label">{at('admin.products.addonNameEn', 'Add-On Package Name (EN)', 'Назва додатка (EN)')}</span>
          <input name="display_name_en" className="admin-product-input" defaultValue={product.display_name_en || ''} />
        </label>
        <label className="admin-product-field">
          <span className="admin-product-field-label">{at('admin.products.addonNameUk', 'Add-On Package Name (UK)', 'Назва додатка (UK)')}</span>
          <input name="display_name_uk" className="admin-product-input" defaultValue={product.display_name_uk || ''} />
        </label>
        <label className="admin-product-field">
          <span className="admin-product-field-label">{at('admin.products.addonDescriptionEn', 'Add-On Description (EN)', 'Опис додатка (EN)')}</span>
          <textarea name="display_description_en" className="admin-product-input admin-product-textarea" defaultValue={product.display_description_en || ''} />
        </label>
        <label className="admin-product-field">
          <span className="admin-product-field-label">{at('admin.products.addonDescriptionUk', 'Add-On Description (UK)', 'Опис додатка (UK)')}</span>
          <textarea name="display_description_uk" className="admin-product-input admin-product-textarea" defaultValue={product.display_description_uk || ''} />
        </label>
        <label className="admin-product-field">
          <span className="admin-product-field-label">{at('admin.products.addonPrice', 'Add-On Package Price', 'Ціна додатка')}</span>
          <input name="price" type="number" min={0} step="0.01" className="admin-product-input" defaultValue={product.price} />
        </label>
        <p className="admin-product-field-hint">
          {at(
            'admin.products.addonPriceHint',
            'This is the unit price. Checkout quantity steps by 4; the line total is price × quantity (4, 8, 12…).',
            'Це ціна за одиницю. Кількість на оформленні змінюється по 4; сума рядка = ціна × кількість (4, 8, 12…).',
          )}
        </p>
        <label className="admin-product-field">
          <span className="admin-product-field-label">{at('admin.products.priority', 'Display order', 'Порядок відображення')}</span>
          <input name="priority" type="number" min={1} step="1" className="admin-product-input" defaultValue={product.priority} />
        </label>
        <p className="admin-product-field-hint">
          {at(
            'admin.products.priorityHint',
            'Higher numbers come first on the Services & Prices page. Use the on/off switch to hide a product, not this field.',
            'Більші числа показуються першими на сторінці «Послуги та ціни». Щоб приховати продукт, використовуйте перемикач, а не це поле.',
          )}
        </p>
      </div>

      <div className="admin-product-form-footer">
        <button type="submit" className="admin-product-save-btn" disabled={Boolean(savingByUid[product.uid])}>
          {savingByUid[product.uid] ? at('admin.common.saving', 'Saving...', 'Збереження...') : at('admin.common.save', 'Save', 'Зберегти')}
        </button>
        {renderResult(product.uid)}
      </div>
    </form>
  );

  const packageName = (id?: string) => {
    const pkg = [...packageProducts, ...specialProducts].find((x) => x.id === id);
    return pkg ? renderName(pkg) : id || '';
  };

  // Ne: Yukseltme urunu karti (Excel 2.18): ad, aciklama, fiyat, acik/kapali ve turune gore
  //     ek GB ya da ek ay. Paket yukseltmesinde kaynak ve hedef paket yalnizca gosterilir.
  // Neden: Musteri fiyati ve "GB / ay" miktarini urun listesinden degistirmek istedi.
  const upgradeForm = (product: AdminProduct) => {
    const { upgrade_kind: kind, upgrade_from: from, upgrade_to: to, upgrade_for: target } = product.options;
    return (
      <form className="admin-product-form" onSubmit={(e) => onSubmitProduct(e, product)}>
        <div className="admin-product-card-top">
          <div>
            <span className="admin-product-kind-badge admin-product-kind-badge-addon">{at('admin.products.upgrade', 'Upgrade', 'Покращення')}</span>
            <p className="admin-product-name">{renderName(product)}</p>
            <p className="admin-product-desc">
              {kind === 'package'
                ? `${packageName(from)} → ${packageName(to)}`
                : `${at('admin.products.upgradeFor', 'For', 'Для')} ${packageName(target)}`}
            </p>
            <p className="admin-product-tech-id">ID: {product.id}</p>
          </div>
          <p className="admin-product-price">₴{product.price.toFixed(2)}</p>
        </div>

        {renderAddonEnabledToggle(product, at('admin.products.upgradeDisabledHint', 'When disabled, hosts are not offered this upgrade on their event page.', 'Коли вимкнено, організатори не бачать це покращення на сторінці події.'))}

        <div className="admin-product-fields">
          <label className="admin-product-field">
            <span className="admin-product-field-label">{at('admin.products.upgradeNameEn', 'Upgrade Name (EN)', 'Назва покращення (EN)')}</span>
            <input name="display_name_en" className="admin-product-input" defaultValue={product.display_name_en || ''} />
          </label>
          <label className="admin-product-field">
            <span className="admin-product-field-label">{at('admin.products.upgradeNameUk', 'Upgrade Name (UK)', 'Назва покращення (UK)')}</span>
            <input name="display_name_uk" className="admin-product-input" defaultValue={product.display_name_uk || ''} />
          </label>
          <label className="admin-product-field">
            <span className="admin-product-field-label">{at('admin.products.upgradeDescriptionEn', 'Upgrade Description (EN)', 'Опис покращення (EN)')}</span>
            <textarea name="display_description_en" className="admin-product-input admin-product-textarea" defaultValue={product.display_description_en || ''} />
          </label>
          <label className="admin-product-field">
            <span className="admin-product-field-label">{at('admin.products.upgradeDescriptionUk', 'Upgrade Description (UK)', 'Опис покращення (UK)')}</span>
            <textarea name="display_description_uk" className="admin-product-input admin-product-textarea" defaultValue={product.display_description_uk || ''} />
          </label>
          <label className="admin-product-field">
            <span className="admin-product-field-label">{at('admin.products.upgradePrice', 'Upgrade Price', 'Ціна покращення')}</span>
            <input name="price" type="number" min={0} step="0.01" className="admin-product-input" defaultValue={product.price} />
          </label>
          {kind === 'storage' && (
            <label className="admin-product-field">
              <span className="admin-product-field-label">{at('admin.products.extraStorageGb', 'Extra storage (GB)', 'Додаткове місце (ГБ)')}</span>
              <input name="extra_storage_gb" type="number" min={1} step="1" className="admin-product-input" defaultValue={product.options.extra_storage_gb} />
            </label>
          )}
          {kind === 'time' && (
            <label className="admin-product-field">
              <span className="admin-product-field-label">{at('admin.products.extraStorageMonths', 'Extra gallery storage (months)', 'Додаткове зберігання галереї (місяців)')}</span>
              <input name="extra_storage_months" type="number" min={1} step="1" className="admin-product-input" defaultValue={product.options.extra_storage_months} />
            </label>
          )}
          {kind === 'upload' && (
            <label className="admin-product-field">
              <span className="admin-product-field-label">{at('admin.products.extraUploadMonths', 'Extra upload period (months)', 'Додатковий період завантаження (місяців)')}</span>
              <input name="extra_upload_months" type="number" min={1} step="1" className="admin-product-input" defaultValue={product.options.extra_upload_months} />
            </label>
          )}
          <p className="admin-product-field-hint">
            {at(
              'admin.products.upgradeHint',
              'A change applies to upgrades bought from now on; upgrades already bought keep what was paid for.',
              'Зміна діє для покращень, придбаних відтепер; уже придбані покращення зберігають те, за що заплатили.',
            )}
          </p>
        </div>

        <div className="admin-product-form-footer">
          <button type="submit" className="admin-product-save-btn" disabled={Boolean(savingByUid[product.uid])}>
            {savingByUid[product.uid] ? at('admin.common.saving', 'Saving...', 'Збереження...') : at('admin.common.save', 'Save', 'Зберегти')}
          </button>
          {renderResult(product.uid)}
        </div>
      </form>
    );
  };

  return (
    <div className="admin-layout">
      <V2Header />
      <div className="admin-container">
        <AdminPageHeader
          breadcrumbs={[{ label: at('admin.nav.admin', 'Admin', 'Адмін') }, { label: at('admin.nav.products', 'Products', 'Продукти') }]}
          title={at('admin.nav.products', 'Products', 'Продукти')}
          actions={
            <>
              <Link to="/admin/orders" className="admin-page-header-link">
                <i className="fa-solid fa-receipt" />
                {at('admin.nav.viewOrders', 'View Orders', 'Переглянути замовлення')}
              </Link>
              <Link to="/admin/panel-admins" className="admin-page-header-link">
                <i className="fa-solid fa-user-shield" />
                {at('admin.nav.panelAdmins', 'Panel Admins', 'Адміністратори панелі')}
              </Link>
              <Link to="/admin/promos" className="admin-page-header-link">
                <i className="fa-solid fa-ticket" />
                {at('admin.nav.promos', 'Promos', 'Промокоди')}
              </Link>
              <Link to="/admin/partnerships" className="admin-page-header-link">
                <i className="fa-solid fa-handshake" />
                {at('admin.nav.partnerships', 'Partnerships', 'Партнерства')}
              </Link>
            </>
          }
        />

        {loading && <div className="admin-empty">{at('admin.products.loading', 'Loading products...', 'Завантаження продуктів...')}</div>}
        {!loading && denied && <div className="admin-empty">{at('admin.orders.accessDenied', 'Access denied. You are not a super-admin.', 'Доступ заборонено. Ви не супер-адміністратор.')}</div>}
        {!loading && !denied && !!errorMessage && <div className="admin-empty">{errorMessage}</div>}

        {!loading && !denied && !errorMessage && (
          <div className="admin-products-grid">
            <section className="admin-products-panel">
              <div className="admin-products-panel-head">
                <div>
                  <h2>{at('admin.products.corePackages', 'Core Packages', 'Основні пакети')}</h2>
                  <p>{at('admin.products.corePackagesDesc', 'Main plans with limits, periods and voice option.', 'Основні плани з лімітами, періодами та опцією голосу.')}</p>
                </div>
                <span className="admin-products-panel-count">{packageProducts.length}</span>
              </div>
              {packageProducts.map((product) => (
                <article key={product.uid} className="admin-product-card">
                  {packageForm(product)}
                </article>
              ))}
            </section>

            {specialProducts.length > 0 && (
              <section className="admin-products-panel">
                <div className="admin-products-panel-head">
                  <div>
                    <h2>{at('admin.products.specialPackages', 'Special Packages', 'Спеціальні пакети')}</h2>
                    <p>
                      {at('admin.products.specialPackagesDesc', 'Packages for special clients, sold on the Special Packages page', 'Пакети для спеціальних клієнтів, продаються на сторінці «Спеціальні пакети»')}
                      {' '}(<a href="/special-packages/" target="_blank" rel="noreferrer">/special-packages/</a>).
                      {' '}{at('admin.products.specialPackagesAdsDesc', 'Their guest page shows the AddMoments ads of their group below; the host cannot change the advertising area.', 'На сторінці гостей показується реклама AddMoments їхньої групи нижче; організатор не може змінити рекламний блок.')}
                    </p>
                  </div>
                  <span className="admin-products-panel-count">{specialProducts.length}</span>
                </div>
                {specialProducts.map((product) => (
                  <article
                    key={product.uid}
                    className={`admin-product-card${product.is_enabled ? '' : ' admin-product-card-disabled'}`}
                  >
                    {packageForm(product)}
                  </article>
                ))}
              </section>
            )}

            <section className="admin-products-panel">
              <div className="admin-products-panel-head">
                <div>
                  <h2>{at('admin.products.customPackages', 'Packages for clients', 'Пакети для клієнтів')}</h2>
                  <p>
                    {at(
                      'admin.products.customPackagesDesc',
                      'A personal package for a big client (stadium, festival, company). It is not sold on the website: you send the client a link, and the first person who opens it gets the package with their account. The event is active right away; the payment is taken outside the website (e.g. a LiqPay link). Changing a package later also changes it for the event that was already activated.',
                      'Персональний пакет для великого клієнта (стадіон, фестиваль, компанія). Він не продається на сайті: ви надсилаєте клієнту посилання, і перша людина, яка його відкриє, отримує пакет у своєму акаунті. Подія активна одразу; оплата відбувається поза сайтом (наприклад, посилання LiqPay). Якщо пізніше змінити пакет, зміни діють і для вже активованої події.',
                    )}
                  </p>
                </div>
                <span className="admin-products-panel-count">{customProducts.length}</span>
              </div>
              <form className="admin-product-card admin-custom-create" onSubmit={onCreateCustomPackage}>
                <p className="admin-custom-links-title">{at('admin.products.custom.createTitle', 'New package for a client', 'Новий пакет для клієнта')}</p>
                <div className="admin-product-fields">
                  <label className="admin-product-field">
                    <span className="admin-product-field-label">{at('admin.products.custom.base', 'Start from package', 'На основі пакета')}</span>
                    <select className="admin-product-input" value={customBase} onChange={(e) => setCustomBase(e.target.value)}>
                      <option value="">{at('admin.products.custom.chooseBase', 'Choose…', 'Оберіть…')}</option>
                      {[...packageProducts, ...specialProducts].map((p) => (
                        <option key={p.uid} value={p.uid}>{renderName(p)} (₴{p.price.toFixed(0)})</option>
                      ))}
                    </select>
                  </label>
                  <label className="admin-product-field">
                    <span className="admin-product-field-label">{at('admin.products.custom.name', 'Package name (the client sees it)', 'Назва пакета (бачить клієнт)')}</span>
                    <input className="admin-product-input" value={customName} maxLength={200} onChange={(e) => setCustomName(e.target.value)} placeholder="Arena Lviv – Final 2027" />
                  </label>
                  <label className="admin-product-field">
                    <span className="admin-product-field-label">{at('admin.products.custom.note', 'Note (only admins see it)', 'Примітка (бачать лише адміни)')}</span>
                    <input className="admin-product-input" value={customNote} maxLength={2000} onChange={(e) => setCustomNote(e.target.value)} placeholder={at('admin.products.custom.notePlaceholder', 'Note for this link (client, contact), optional', 'Примітка до посилання (клієнт, контакт), необовʼязково')} />
                  </label>
                  <p className="admin-product-field-hint">
                    {at('admin.products.custom.createHint', 'The new package copies the limits, periods, features and texts of the chosen package. You can change all of them after creating it.', 'Новий пакет копіює ліміти, періоди, функції та тексти обраного пакета. Після створення все можна змінити.')}
                  </p>
                </div>
                <div className="admin-product-form-footer">
                  <button type="submit" className="admin-product-save-btn" disabled={customCreating}>
                    {customCreating ? at('admin.common.saving', 'Saving...', 'Збереження...') : at('admin.products.custom.create', 'Create package and link', 'Створити пакет і посилання')}
                  </button>
                  {customCreateResult && <span className={customCreateResult.ok ? 'admin-product-save-ok' : 'admin-product-save-error'}>{customCreateResult.message}</span>}
                </div>
              </form>
              {customProducts.map((product) => (
                <article key={product.uid} className={`admin-product-card${product.uid === newCustomUid ? ' admin-product-card-new' : ''}`}>
                  {packageForm(product)}
                </article>
              ))}
            </section>

            {activeAdsSet && (
              <section className="admin-products-panel">
                <div className="admin-products-panel-head">
                  <div>
                    <h2>{at('admin.products.addmomentsAds', 'Ads by AddMoments', 'Реклама від AddMoments')}</h2>
                    <p>{at('admin.products.addmomentsAdsGroupsDesc', 'Each group of packages has its own ads. Choose a group, then a layout, upload images and optionally add links.', 'Кожна група пакетів має власну рекламу. Оберіть групу, потім макет, завантажте зображення та за потреби додайте посилання.')}</p>
                  </div>
                  <span className="admin-products-panel-count">{adsSets.length}</span>
                </div>
                <div className="admin-ads-set-tabs" role="tablist">
                  {adsSets.map((set) => (
                    <button
                      key={set}
                      type="button"
                      role="tab"
                      aria-selected={set === activeAdsSet}
                      className={`admin-ads-set-tab${set === activeAdsSet ? ' is-active' : ''}`}
                      onClick={() => setAdsSet(set)}
                    >
                      {adsSetLabel(set)}
                    </button>
                  ))}
                </div>
                <article className="admin-product-card admin-addmoments-ads-card">
                  <AdvertorialSettings
                    key={activeAdsSet}
                    api={addmomentsAdsApi(activeAdsSet)}
                    title={`${at('admin.products.addmomentsAds', 'Ads by AddMoments', 'Реклама від AddMoments')}: ${adsSetLabel(activeAdsSet)}`}
                    description={adsSetDescription(activeAdsSet)}
                  />
                </article>
              </section>
            )}

            <section className="admin-products-panel">
              <div className="admin-products-panel-head">
                <div> 
                  <h2>{at('admin.products.addons', 'Add-ons', 'Додатки')}</h2> 
                  <p>{at('admin.products.addonsDesc', 'Optional products shown after core package selection.', 'Додаткові продукти, що показуються після вибору основного пакета.')}</p>
                </div>
                <span className="admin-products-panel-count">{addOnProducts.length}</span>
              </div>
              {addOnProducts.map((product) => (
                <article
                  key={product.uid}
                  className={`admin-product-card admin-product-card-addon${product.is_enabled ? '' : ' admin-product-card-disabled'}`}
                >
                  {addOnForm(product)}
                </article>
              ))}
            </section>

            {upgradeProducts.length > 0 && (
              <section className="admin-products-panel">
                <div className="admin-products-panel-head">
                  <div>
                    <h2>{at('admin.products.upgrades', 'Upgrades', 'Покращення')}</h2>
                    <p>{at('admin.products.upgradesDesc', 'Bought by hosts from their event page. Not shown on Services & Prices.', 'Організатори купують їх на сторінці події. Не показуються в «Послугах і цінах».')}</p>
                  </div>
                  <span className="admin-products-panel-count">{upgradeProducts.length}</span>
                </div>
                {upgradeProducts.map((product) => (
                  <article
                    key={product.uid}
                    className={`admin-product-card admin-product-card-addon${product.is_enabled ? '' : ' admin-product-card-disabled'}`}
                  >
                    {upgradeForm(product)}
                  </article>
                ))}
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default AdminProducts;

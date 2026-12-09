import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { t } from '../packages/i18n';
import { textOr } from '../utils/admin_i18n';
import '../v2-styles/V2ExtendStorageModal.css';

interface V2ExtendStorageModalProps {
  open: boolean;
  packedUid: string;
  onClose: () => void;
  // Free paket (musteri 19 Kasim): kalan gun + yukseltme son tarihi, dugme yok, 9 sn'de kapanir.
  isFree?: boolean;
  // Ucretli etkinlikte satilabilen yukseltme (paket ya da ek galeri suresi) var mi. Ozel musteri paketlerinde yok.
  canUpgrade?: boolean;
  storageUntil?: string | null;
}

// Free bildirimi kendiliginden kapanmadan once ekranda kalma suresi (musteri: 5 sn, 19 Kasim 21:06'dan beri 9 sn).
const FREE_NOTICE_MS = 9000;

// Silme storage_until anindadir (gece yarisi, UTC); kullaniciya son tam gun yazilir.
const lastDayText = (storageUntil?: string | null): string => {
  if (!storageUntil) return '';
  const isUk = t('lang_code') === 'uk';
  return new Date(new Date(storageUntil).getTime() - 1000)
    .toLocaleDateString(isUk ? 'uk' : 'en-US', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    // Musteri tasarimi (19 Kasim 17:09): "25 листопада 2026 року" ("р." kisaltmasi yerine).
    .replace(/\s*р\.$/, ' року');
};

// Ne: Saklama suresi bitmek uzereyken (son 14 gun) etkinlik sayfasinda acilan bildirim.
// Ucretsiz "1 ay uzat" dugmesi Fatih 8 Aralik 2026 ile kalkti ("we should not have this in general"); ucretli
// etkinlikte yerine yukseltme sayfasina giden dugme var (yukseltme yoksa yalniz bilgi), free'de eski bildirim.
function V2ExtendStorageModal({
  open,
  packedUid,
  onClose,
  isFree = false,
  canUpgrade = false,
  storageUntil,
}: V2ExtendStorageModalProps) {

  // Free bildirimi 9 sn sonra kendiliginden kapanir; X ve arka plana tiklama yine calisir.
  useEffect(() => {
    if (!open || !isFree) return undefined;
    const timer = window.setTimeout(onClose, FREE_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [open, isFree, onClose]);

  useEffect(() => {
    if (!open) return undefined;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  if (!open) return null;

  if (isFree) {
    // Silme storage_until anindadir (gece yarisi, UTC); kullaniciya son tam gun yazilir: 19 Kasim'da baslayan
    // 7 gunluk free 26 Kasim 00:00'da silinir, son gun 25 Kasim (musteri ornegi: 1 Kasim -> 7 Kasim).
    const date = lastDayText(storageUntil);
    const message = textOr(
      'extendStorage.free.message',
      '{{link}} {{date}} to keep your memories longer.',
      '{{link}} {{date}}, щоб зберігати спогади довше.',
      // {{link}} yerinde kalsin diye kendisiyle doldurulur; sonra metin oradan bolunup Link konur.
      { date, link: '{{link}}' },
    );
    const [before, after = ''] = message.split('{{link}}');
    // Musteri tasarimi (19 Kasim 17:05): ikon ve sure cubugu yok; baslik, paket satiri, lime "Upgrade by" + tarih,
    // ayirici cizgi, gri hesap notu. 9 sn'de kapanir.
    return (
      <div className="extend-modal-overlay" onClick={onClose}>
        <div
          className="extend-modal extend-modal-free"
          role="dialog"
          aria-modal="true"
          aria-labelledby="extend-modal-title"
          aria-describedby="extend-modal-message"
          onClick={(e) => e.stopPropagation()}
        >
          <button type="button" className="extend-modal-close" onClick={onClose} aria-label="Close">
            <i className="fa-solid fa-xmark" />
          </button>
          <h2 id="extend-modal-title" className="extend-modal-title">
            {textOr('extendStorage.free.title', 'Try Out Your Free Event', 'Спробуйте безкоштовну подію')}
          </h2>
          <p className="extend-modal-free-plan">
            {textOr(
              'extendStorage.free.plan',
              'Enjoy 30 photos, 7 days of upload & storage.',
              '30 фото, 7 днів на завантаження та зберігання.',
            )}
          </p>
          <p id="extend-modal-message" className="extend-modal-message">
            {before}
            <Link to={`/event/${packedUid}/upgrade`} className="extend-modal-link" onClick={onClose}>
              {textOr('extendStorage.free.link', 'Upgrade by', 'Оновіть тариф до')}
            </Link>
            {after}
          </p>
          <p className="extend-modal-free-note">
            {textOr(
              'extendStorage.free.note',
              'Your account will always be here, so you can come back anytime and create more events.',
              'Ваш акаунт завжди доступний, тож Ви можете будь-коли повернутись та створити нові події.',
            )}
          </p>
        </div>
      </div>
    );
  }

  const date = lastDayText(storageUntil);
  const message = canUpgrade
    ? textOr(
      'extendStorage.notice.upgrade',
      'Your event and all of its photos and videos will be removed after {{date}}. To keep it longer, upgrade your package before then.',
      'Вашу подію та всі її фото й відео буде видалено після {{date}}. Щоб зберігати її довше, покращте пакет до цієї дати.',
      { date },
    )
    : textOr(
      'extendStorage.notice.download',
      'Your event and all of its photos and videos will be removed after {{date}}. Please download what you want to keep before then.',
      'Вашу подію та всі її фото й відео буде видалено після {{date}}. Завантажте все, що хочете зберегти, до цієї дати.',
      { date },
    );

  return (
    <div className="extend-modal-overlay" onClick={onClose}>
      <div
        className="extend-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="extend-modal-title"
        aria-describedby="extend-modal-message"
        onClick={(e) => e.stopPropagation()}
      >
        <button type="button" className="extend-modal-close" onClick={onClose} aria-label="Close">
          <i className="fa-solid fa-xmark" />
        </button>

        <div className="extend-modal-icon">
          <i className="fa-regular fa-clock" />
        </div>

        <h2 id="extend-modal-title" className="extend-modal-title">
          {textOr('extendStorage.notice.title', 'Your event will be deleted soon', 'Вашу подію скоро буде видалено')}
        </h2>

        <p id="extend-modal-message" className="extend-modal-message">{message}</p>

        <div className="extend-modal-actions">
          <button type="button" className="extend-modal-btn extend-modal-btn-secondary" onClick={onClose}>
            {textOr('extendStorage.notice.close', 'Close', 'Закрити')}
          </button>
          {canUpgrade && (
            <Link
              to={`/event/${packedUid}/upgrade`}
              className="extend-modal-btn extend-modal-btn-primary"
              onClick={onClose}
            >
              {textOr('extendStorage.notice.upgradeButton', 'See upgrade options', 'Варіанти покращення')}
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

export default V2ExtendStorageModal;

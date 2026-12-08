import { ReactNode, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import V2Header from '../v2-components/V2Header';
import V2Footer from '../v2-components/V2Footer';
import V2SignUpForm from '../v2-partials/V2SignUpForm';
import { whoAmI, signUpErrorCode } from '../client/auth';
import {
  CustomPackageLimits,
  CustomPackageSummary,
  claimCustomPackage,
  getCustomPackage,
  signUpAndClaimCustomPackage,
} from '../client/custom-package';
import { FetchHttpError } from '../client/core';
import { FormState } from '../utils/form_event_parse';
import { textOr } from '../utils/admin_i18n';
import { t } from '../packages/i18n';
import { S3_ROOT } from '../consts';
import { ensureMetaTag } from '../utils/seo';
import '../v2-styles/AuthForm.css';
import '../v2-styles/CustomPackageClaim.css';

// Musteriye ozel paket linki (Fatih 7 Aralik 2026): /special-packages/claim/<token>. Linki ilk acan kisi
// paketi kendi hesabiyla alir: hesabi yoksa bu sayfada hesap acar (paket ayni adimda alinir), varsa giris
// yapip bu sayfaya doner ve "Activate" der. Alininca etkinligine gider. Odeme sitenin disinda.

const isUk = () => t('lang_code') === 'uk';

const ukPlural = (n: number, one: string, few: string, many: string) => {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
};

// Gun sayisini okunur sureye cevirir: 365'in kati yil, 30'un kati ay, digerleri gun.
const formatPeriod = (days: number) => {
  if (days % 365 === 0) {
    const n = days / 365;
    const months = n * 12;
    return isUk() ? `${months} ${ukPlural(months, 'місяць', 'місяці', 'місяців')}` : `${months} month${months === 1 ? '' : 's'}`;
  }
  if (days % 30 === 0) {
    const n = days / 30;
    return isUk() ? `${n} ${ukPlural(n, 'місяць', 'місяці', 'місяців')}` : `${n} month${n === 1 ? '' : 's'}`;
  }
  return isUk() ? `${days} ${ukPlural(days, 'день', 'дні', 'днів')}` : `${days} day${days === 1 ? '' : 's'}`;
};

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const limitLines = (l: CustomPackageLimits): string[] => {
  const lines: string[] = [];
  if (isNum(l.storage_gb)) {
    lines.push(l.storage_gb < 0
      ? textOr('customClaim.storageUnlimited', 'Unlimited storage for photos and videos', 'Необмежене місце для фото та відео')
      : textOr('customClaim.storage', '{{n}} GB for photos and videos', '{{n}} ГБ для фото та відео', { n: l.storage_gb }));
  }
  if (isNum(l.media_count)) {
    lines.push(l.media_count < 0
      ? textOr('customClaim.mediaUnlimited', 'Unlimited number of photos and videos', 'Необмежена кількість фото та відео')
      : textOr('customClaim.media', 'Up to {{n}} photos and videos', 'До {{n}} фото та відео', { n: l.media_count }));
  }
  if (isNum(l.guest_count)) {
    lines.push(l.guest_count < 0
      ? textOr('customClaim.guestsUnlimited', 'Unlimited guests', 'Необмежена кількість гостей')
      : textOr('customClaim.guests', 'Up to {{n}} guests', 'До {{n}} гостей', { n: l.guest_count }));
  }
  if (isNum(l.guest_media_count) && l.guest_media_count >= 0) {
    lines.push(textOr('customClaim.guestFiles', 'Up to {{n}} files per guest', 'До {{n}} файлів на гостя', { n: l.guest_media_count }));
  }
  if (isNum(l.guest_storage_gb) && l.guest_storage_gb >= 0) {
    lines.push(textOr('customClaim.guestStorage', 'Up to {{n}} GB per guest', 'До {{n}} ГБ на гостя', { n: l.guest_storage_gb }));
  }
  if (!isNum(l.album_count) || l.album_count < 0) {
    lines.push(textOr('customClaim.albumsUnlimited', 'Unlimited albums', 'Необмежена кількість альбомів'));
  } else if (l.album_count <= 1) {
    lines.push(textOr('customClaim.albumMain', 'The main album', 'Основний альбом'));
  } else {
    lines.push(textOr('customClaim.albums', 'Up to {{n}} albums', 'До {{n}} альбомів', { n: l.album_count }));
  }
  if (!isNum(l.collaborator_count) || l.collaborator_count < 0) {
    lines.push(textOr('customClaim.collabUnlimited', 'Unlimited collaborators', 'Необмежена кількість співорганізаторів'));
  } else if (l.collaborator_count > 0) {
    lines.push(textOr('customClaim.collab', 'Up to {{n}} collaborators', 'До {{n}} співорганізаторів', { n: l.collaborator_count }));
  }
  if (isNum(l.activation_days) && l.activation_days > 0) {
    lines.push(textOr('customClaim.upload', 'Guests can upload for {{period}}', 'Гості можуть завантажувати {{period}}', { period: formatPeriod(l.activation_days) }));
    if (isNum(l.storage_days) && l.storage_days > 0) {
      const total = l.storage_from_activation ? l.storage_days : l.activation_days + l.storage_days;
      lines.push(textOr('customClaim.gallery', 'Gallery available for {{period}} in total', 'Галерея доступна {{period}} загалом', { period: formatPeriod(total) }));
    }
  }
  return lines;
};

type View = 'loading' | 'notfound' | 'revoked' | 'taken' | 'open-guest' | 'open-account' | 'error';

function CustomPackageClaim() {
  const { token = '' } = useParams<{ token: string }>();
  const [summary, setSummary] = useState<CustomPackageSummary | null>(null);
  const [view, setView] = useState<View>('loading');
  const [notice, setNotice] = useState<ReactNode>(null);
  const [busy, setBusy] = useState(false);
  const claimPath = `/special-packages/claim/${token}`;
  const signInTo = `/signin?next=${encodeURIComponent(claimPath)}`;

  useEffect(() => {
    document.title = textOr('customClaim.pageTitle', 'Activate your package - AddMoments', 'Активуйте свій пакет - AddMoments');
    // Kisiye ozel link: arama motoruna girmesin.
    ensureMetaTag('name', 'robots').setAttribute('content', 'noindex, nofollow');
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      let data: CustomPackageSummary;
      try {
        data = await getCustomPackage(token);
      } catch (err) {
        if (alive) setView(err instanceof FetchHttpError && err.status === 404 ? 'notfound' : 'error');
        return;
      }
      if (!alive) return;
      setSummary(data);
      if (data.state === 'revoked') {
        setView('revoked');
        return;
      }
      const loggedIn = await whoAmI().then(() => true).catch(() => false);
      if (!alive) return;
      if (data.state === 'claimed') {
        // Paketi alan kisi linki tekrar acarsa etkinligine gider; baskasiysa "alinmis" gorur.
        if (loggedIn) {
          try {
            await claimCustomPackage(token);
            return;
          } catch {
            // asagida "alinmis"
          }
        }
        if (alive) setView('taken');
        return;
      }
      setView(loggedIn ? 'open-account' : 'open-guest');
    })();
    return () => { alive = false; };
  }, [token]);

  const errorNotice = (code: string | null, fallback: string): ReactNode => {
    switch (code) {
      case 'ACCOUNT_EXISTS':
        return (
          <>
            {textOr('customClaim.accountExists', 'You already have an account with this email.', 'У вас уже є обліковий запис з цією електронною поштою.')}{' '}
            <Link to={signInTo}>{textOr('customClaim.signInToActivate', 'Sign in to activate the package', 'Увійдіть, щоб активувати пакет')}</Link>
          </>
        );
      case 'ALREADY_USED':
        setView('taken');
        return null;
      case 'LINK_CANCELLED':
        setView('revoked');
        return null;
      case 'TOO_MANY_ATTEMPTS':
        return textOr('auth.freeSignup.tooMany', 'Too many sign ups from your network. Please try again in an hour.', 'Забагато реєстрацій з вашої мережі. Спробуйте ще раз за годину.');
      default:
        return fallback;
    }
  };

  const handleSignUp = async (formData: FormState) => {
    setBusy(true);
    setNotice(null);
    try {
      // Basarida core fetch "goto:/event/<uid>" ile etkinlige yonlendirir.
      await signUpAndClaimCustomPackage(token, {
        email: String(formData.email || '').trim(),
        name: String(formData.name || '').trim(),
        password: formData.password,
        confirm_password: formData.confirmPassword,
        agreed: !!formData.agreed,
      });
    } catch (error) {
      const fallback = error instanceof Error && error.message ? error.message : t('auth.signUpFailed');
      setNotice(errorNotice(signUpErrorCode(error), fallback));
      setBusy(false);
    }
  };

  const handleActivate = async () => {
    setBusy(true);
    setNotice(null);
    try {
      await claimCustomPackage(token);
    } catch (error) {
      const fallback = error instanceof Error && error.message ? error.message : textOr('customClaim.failed', 'Could not activate the package. Please try again.', 'Не вдалося активувати пакет. Спробуйте ще раз.');
      setNotice(errorNotice(signUpErrorCode(error), fallback));
      setBusy(false);
    }
  };

  const name = summary ? ((isUk() ? summary.display_name_uk : summary.display_name_en) || summary.display_name_en || summary.display_name_uk) : '';
  const description = summary ? ((isUk() ? summary.display_description_uk : summary.display_description_en) || '') : '';

  const packageCard = summary && (
    <div className="custom-claim-package">
      <span className="custom-claim-badge">{textOr('customClaim.badge', 'Your personal package', 'Ваш персональний пакет')}</span>
      <p className="custom-claim-name">{name}</p>
      {description && <p className="custom-claim-desc">{description}</p>}
      <ul className="custom-claim-list">
        {limitLines(summary.limits).map((line) => (
          <li key={line}><i className="fa-solid fa-check" aria-hidden="true" /> {line}</li>
        ))}
      </ul>
    </div>
  );

  if (view === 'open-guest') {
    return (
      <>
        <V2Header />
        <V2SignUpForm
          onSubmit={handleSignUp}
          hideGoogleButton
          notice={notice}
          busy={busy}
          title={textOr('customClaim.title', 'Activate your package', 'Активуйте свій пакет')}
          subtitle={textOr('customClaim.subtitleGuest', 'Create an account to activate it. Already have an account? Sign in below and you will come back here.', 'Створіть обліковий запис, щоб активувати його. Вже маєте обліковий запис? Увійдіть нижче, і ви повернетеся сюди.')}
          intro={packageCard}
          signInTo={signInTo}
        />
        <V2Footer />
      </>
    );
  }

  let body: ReactNode = null;
  if (view === 'loading') {
    body = <p className="v2-auth-subtitle">{textOr('customClaim.loading', 'Loading…', 'Завантаження…')}</p>;
  } else if (view === 'open-account') {
    body = (
      <>
        <h2 className="v2-auth-title">{textOr('customClaim.title', 'Activate your package', 'Активуйте свій пакет')}</h2>
        <p className="v2-auth-subtitle">{textOr('customClaim.subtitleAccount', 'The package will be added to your account as a new event.', 'Пакет буде додано до вашого облікового запису як нову подію.')}</p>
        {notice && <div className="v2-auth-notice" role="alert">{notice}</div>}
        {packageCard}
        <button type="button" className="v2-auth-submit custom-claim-activate" disabled={busy} onClick={handleActivate}>
          {busy ? textOr('customClaim.activating', 'Activating…', 'Активація…') : textOr('customClaim.activate', 'Activate package', 'Активувати пакет')}
        </button>
      </>
    );
  } else {
    const messages: Record<string, [string, string, string]> = {
      taken: ['customClaim.taken', 'This package has already been activated. If you activated it, sign in with that account to open your event.', 'Цей пакет уже активовано. Якщо це зробили ви, увійдіть у той обліковий запис, щоб відкрити свою подію.'],
      revoked: ['customClaim.revoked', 'This link is no longer active. Please contact AddMoments for a new link.', 'Це посилання більше не активне. Зверніться до AddMoments за новим посиланням.'],
      notfound: ['customClaim.notFound', 'This link is not valid. Please check the link or contact AddMoments.', 'Це посилання недійсне. Перевірте посилання або зверніться до AddMoments.'],
      error: ['customClaim.error', 'Something went wrong. Please try again later.', 'Щось пішло не так. Спробуйте пізніше.'],
    };
    const [key, en, uk] = messages[view] || messages.error;
    body = (
      <>
        <h2 className="v2-auth-title">{textOr('customClaim.title', 'Activate your package', 'Активуйте свій пакет')}</h2>
        <div className="v2-auth-notice" role="alert">{textOr(key, en, uk)}</div>
        <div className="v2-auth-link-section">
          {view === 'taken'
            ? <Link to={signInTo} className="v2-auth-link">{t('auth.signIn')}</Link>
            // Iletisim sayfasi WordPress'te (SPA rotasi degil); UK'de ayri adres (V2EventNew ile ayni).
            : <a href={isUk() ? '/uk/contact-addmoments/' : '/contact-us/'} className="v2-auth-link">{textOr('customClaim.contact', 'Contact us', 'Звʼязатися з нами')}</a>}
        </div>
      </>
    );
  }

  return (
    <>
      <V2Header />
      <div className="v2-auth-page">
        <div className="v2-auth-bg-blur-1" />
        <div className="v2-auth-bg-blur-2" />
        <main className="v2-auth-main">
          <div className="v2-auth-card">
            <div className="v2-auth-hero">
              <img src={S3_ROOT + '/ui/assets/concert.webp'} alt="" />
              <div className="v2-auth-hero-gradient" />
            </div>
            <div className="v2-auth-body">{body}</div>
          </div>
        </main>
      </div>
      <V2Footer />
    </>
  );
}

export default CustomPackageClaim;

import { useEffect, useState } from 'react';
import '../v2-styles/EventNew.css';
import { t } from '../packages/i18n';
import { textOr } from '../utils/admin_i18n';
import { Link } from 'react-router-dom';
import { cartState, findProduct, getCartQty, getQtyRule, getQtyRuleHint, initCartState, setCartQty } from '../client/cart';
import { useSnapshot } from 'valtio';
import ProductIcon from '../v2-components/ProductIcon';
import { localizedMoreBullets, localizedTagText } from '../utils/product_i18n';
import V2SignInForm from './V2SignInForm';
import { signInEmail } from '../client/auth';
import { resolvePostSignInRedirect } from '../client/admin';
import { FormState } from '../utils/form_event_parse';
import { formatUah, formatUahAmount } from '../utils/money';
import BusinessTailoredSection from '../v2-components/BusinessTailoredSection';
import { addonImages } from '../utils/addon_images';
import { demoGuestUrl } from '../utils/demo';

interface V2EventNewProps {
  showSignInSection?: boolean;
  onLoadingComplete?: () => void;
  // 'special': /special-packages sayfasi (musteri 28 Ekim). Paket kartlari yalniz ozel paketler; giris blogu,
  // reklam alani add-on'u ve alttaki hero yok (Services & Prices'in hero'su bu sayfaya baglanacak).
  variant?: 'standard' | 'special';
}

const PREMIUM_PACKAGE_ID = 'premium';
const FREE_PACKAGE_ID = 'free';
const SPONSORED_ADDON_ID = 'advertorial';

const isSponsoredIncludedInPremium = (product?: { sponsored_included?: boolean; advertorial_included?: boolean }) => {
  return product?.sponsored_included === true || product?.advertorial_included === true;
};

// Ozel paketler (Excel madde 6): admin acinca /special-packages sayfasinda. Reklam alanlari AddMoments'in,
// reklam add-on'u alinamaz.
const isSpecialPackage = (product: { options?: Record<string, any> }) => product.options?.special_package === true;

function V2EventNew({ showSignInSection = false, onLoadingComplete, variant = 'standard' }: V2EventNewProps) {
  const cart = useSnapshot(cartState);
  const isSpecialPage = variant === 'special';
  const currentLang = String(t('lang_code') || 'en');

  const handleSignIn = async (formData: FormState) => {
    try {
      // Services/prices icinden login olan eski panel admin eventsizse no-access ekranina alinmali.
      const result = await signInEmail(
        { email: formData.email, password: formData.password },
        { blockRedirects: true }
      );
      window.location.href = await resolvePostSignInRedirect(result);
    } catch (error) {
      console.error('Sign in error:', error);
      alert(error instanceof Error ? error.message : t('auth.signInFailed'));
    }
  };

  useEffect(() => {
    const initialize = async () => {
      await initCartState();
      onLoadingComplete?.();
    };
    initialize();
  }, [onLoadingComplete]);

  useEffect(() => {
    if (!cart.init) return;
    const premiumProduct = cart.products.find(p => p.id === PREMIUM_PACKAGE_ID);
    const specialInCart = cart.products.some(p => isSpecialPackage(p) && getCartQty(p.id) > 0);
    if (
      ((isSponsoredIncludedInPremium(premiumProduct) && getCartQty(PREMIUM_PACKAGE_ID) > 0) || specialInCart)
      && getCartQty(SPONSORED_ADDON_ID) > 0
    ) {
      setCartQty(SPONSORED_ADDON_ID, 0);
    }
  }, [cart.cartItems, cart.init, cart.products]);

  const packageOrder = ['standard', 'plus', 'premium'];
  // Free paket (18 Kasim) header'daki "Get started free" ile /signup'tan alinir. Bu sayfadaki yeri
  // (Option A: ilk kart) musteriye soruldu; cevap gelene kadar kart listesinde yok.
  const corePackages = cart.products
    .filter(p => !p.is_add_on && p.is_enabled && !isSpecialPackage(p) && p.id !== FREE_PACKAGE_ID)
    .sort((a, b) => {
      const aIdx = packageOrder.indexOf(a.id);
      const bIdx = packageOrder.indexOf(b.id);

      if (aIdx === -1 && bIdx === -1) {
        return a.priority - b.priority;
      }
      if (aIdx === -1) {
        return 1;
      }
      if (bIdx === -1) {
        return -1;
      }
      return aIdx - bIdx;
    });
  // Ne: Reklam alanini diger add-on'lardan ayirir.
  // Nasil: Grid yalnizca kalan add-on'lari basar; reklam blogu kendi basligi
  //        altinda, grid'in altinda tam genislikte render edilir.
  // Neden: Yeri API'nin dondurdugu siraya birakilmisti; ayri tutmak bolumun
  //        listenin sonunda kalmasini garanti ediyor.
  const allAddOns = cart.products.filter(p => p.is_add_on && p.is_enabled);
  const addOns = allAddOns.filter(p => p.id !== SPONSORED_ADDON_ID);
  const sponsoredAddOn = allAddOns.find(p => p.id === SPONSORED_ADDON_ID);

  // Admin'in sirasi (buyuk priority once); paket secimi ana paketlerle ortak, sepette tek paket kalir.
  const specialPackages = cart.products
    .filter(p => !p.is_add_on && p.is_enabled && isSpecialPackage(p))
    .sort((a, b) => b.priority - a.priority);
  const allPackages = [...corePackages, ...specialPackages];
  const shownPackages = isSpecialPage ? specialPackages : corePackages;
  // Iletisim sayfasi WordPress'te; UK'de ayri adres (hfSetup.js UK_WORDPRESS_LINKS ile ayni).
  const contactHref = currentLang === 'uk' ? '/uk/contact-addmoments/' : '/contact-us/';
  const IntroTitle = isSpecialPage ? 'h1' : 'h2';

  // Ozel sayfada paketler options.special_section'a gore bolumlere ayrilir (musteri 29 Ekim: School ile Hero
  // arasinda ince cizgi, ardindan kalin baslik + normal alt baslik). Ilk bolum "Choose Your Package" altinda.
  type PackageItem = (typeof specialPackages)[number];
  const packageSections: { key: string; packages: PackageItem[] }[] = [];
  shownPackages.forEach((pkg) => {
    const key = isSpecialPage ? String(pkg.options?.special_section || '') : '';
    const section = packageSections.find((x) => x.key === key);
    if (section) section.packages.push(pkg);
    else packageSections.push({ key, packages: [pkg] });
  });
  const sectionHeader = (key: string) => (key === 'hero'
    ? {
      // Metinler Solomiia'nin (2 Kasim), birebir.
      title: textOr('paywall.specialPage.heroTitle', 'Honoring Those We Remember', "На честь тих, кого пам'ятаємо"),
      subtitle: textOr(
        'paywall.specialPage.heroSubtitle',
        'A special space to share photos, stories, and memories of our Heroes.',
        'Особливий простір для спільних фотографій, історій та спогадів про наших Героїв.',
      ),
    }
    : null);

  const { total, itemCount } = cart;

  const hasCoreSelected = allPackages.some(p => getCartQty(p.id) > 0);
  const premiumProduct = corePackages.find(p => p.id === PREMIUM_PACKAGE_ID);
  const isPremiumSelected = getCartQty(PREMIUM_PACKAGE_ID) > 0;
  const isPremiumSponsoredIncluded = isSponsoredIncludedInPremium(premiumProduct);
  const isSpecialSelected = specialPackages.some(p => getCartQty(p.id) > 0);

  const coreClick = (id: string) => {
    const val = getCartQty(id) > 0 ? 0 : 1;
    if (val) {
      allPackages.forEach(corePackage => {
        if (id !== corePackage.id) setCartQty(corePackage.id, 0);
      });
      if (id === PREMIUM_PACKAGE_ID && isPremiumSponsoredIncluded) setCartQty(SPONSORED_ADDON_ID, 0);
      if (specialPackages.some(p => p.id === id)) setCartQty(SPONSORED_ADDON_ID, 0);
    }
    setCartQty(id, val);
  };

  const addonClick = (id: string) => {
    if (id === SPONSORED_ADDON_ID && ((isPremiumSelected && isPremiumSponsoredIncluded) || isSpecialSelected)) return;
    // Not: Add-on sepete 1 adet degil, urunun min_qty degeriyle giriyor. QR Card'da
    // ilk secim 4 oluyor, Welcome Board dahil digerlerinde 1.
    setCartQty(id, getCartQty(id) > 0 ? 0 : getQtyRule(findProduct(id)).min);
  };

  // Ne: Backend'in display_* alanlarindan gosterilecek isim/aciklama cikarir.
  // Nasil: Aktif dile gore once display_name/display_description alanlarini dener, yoksa diger dil fallback'ine gecer.
  // Neden: product.id teknik anahtar oldugu icin, kullaniciya gorunen metni id'den degil backend'in editable alanlarindan gostermek gerekir.
  const resolveDisplayTexts = (product: ProductDisplayFields) => {
    const isUk = currentLang === 'uk';
    const name = isUk
      ? (product.display_name_uk || product.display_name_en)
      : (product.display_name_en || product.display_name_uk);
    const description = isUk
      ? (product.display_description_uk || product.display_description_en)
      : (product.display_description_en || product.display_description_uk);
    return { name, description };
  };

  // Ne: Backend'den gelen display_bullets metnini kartta kullanilacak madde listesine cevirir.
  // Nasil: Aktif dile gore display_bullets_en/uk secilir, newline (\n) ile bolunur ve bos satirlar temizlenir.
  // Neden: Paket maddeleri artik backend tarafindan manuel yonetiliyor; alan bos ise frontend fallback uretmemeli.
  const resolveDisplayBullets = (product: ProductDisplayFields): string[] => {
    const isUk = currentLang === 'uk';
    const rawBullets = isUk
      ? (product.display_bullets_uk || product.display_bullets_en || '')
      : (product.display_bullets_en || product.display_bullets_uk || '');

    if (!rawBullets.trim()) return [];
    return rawBullets
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
  };

  // Ne: Giris bloğundaki uc adim — kullanicinin bu sayfada ne yapmasi gerektigini anlatir (2.4).
  // Neden: Musteri sayfanin ne ise yaradigini ve hangi adimlarin atilacagini anlatan bir
  //        baslik/aciklama istedi. Metinler i18n anahtarindan geliyor, JSON gecikirse
  //        textOr EN/UK karsiligina duser.
  const introSteps = [
    {
      title: textOr('paywall.intro.step1Title', 'Choose a package', 'Оберіть пакет'),
      text: textOr('paywall.intro.step1Text', 'Pick the one that fits the size of your event.', 'Той, що відповідає масштабу вашої події.'),
    },
    {
      title: textOr('paywall.intro.step2Title', 'Add extras (optional)', 'Додайте додатки (за бажанням)'),
      text: textOr('paywall.intro.step2Text', 'QR cards, welcome board, audio guestbook and more.', 'QR-картки, вітальний банер, аудіо гостьова книга та інше.'),
    },
    {
      title: textOr('paywall.intro.step3Title', 'Complete your order', 'Оформіть замовлення'),
      text: textOr('paywall.intro.step3Text', 'Pay once and your event is ready to share with guests.', 'Один платіж — і ваша подія готова до поширення серед гостей.'),
    },
  ];

  const renderPackageGrid = (packages: PackageItem[]) => (
    <div className="event-new-packages-grid">
      {packages.map((pkg) => {
        const cartQty = cart.cartItems.find(item => item.product_uid === pkg.id)?.quantity ?? 0;
        return (
          <PackageCard
            key={pkg.id}
            id={pkg.id}
            displayName={resolveDisplayTexts(pkg).name}
            displayDescription={resolveDisplayTexts(pkg).description}
            displayBullets={resolveDisplayBullets(pkg)}
            moreBullets={localizedMoreBullets(pkg.options)}
            price={pkg.price}
            tagText={localizedTagText(pkg.options)}
            isSelected={cartQty > 0}
            onSelect={() => coreClick(pkg.id)}
          />
        );
      })}
    </div>
  );

  return (
    <>
      {showSignInSection && <V2SignInForm onSubmit={handleSignIn} compact />}
      <div className="event-new-page">
      {/* Hero Section */}
      <main className="event-new-main">
        {/* Ne: Sayfanin ne oldugunu ve kullanicinin ne yapmasi gerektigini anlatan giris bloğu (2.4).
            Nasil: Tek seferlik odeme rozeti + baslik + aciklama + uc adimlik sira.
            Neden: Musteri sayfada aciklama olmadigini bildirdi. Hero bloğu DOM'da bu sayfanin
                   *altinda* durdugu icin kullanici sayfayi dogrudan fiyat kartlariyla aciyordu;
                   baslik h1 degil h2, cunku belgenin h1'i alttaki isletmeler bolumunun basligi. Ozel paketler
                   sayfasinda da var (musteri 29 Ekim: "Can we add this section"); orada alt bolum yok, h1 bu. */}
        <section className="event-new-intro">
          <span className="event-new-intro-badge">
            {textOr('paywall.intro.badge', 'One-time payment · No subscriptions', 'Одноразовий платіж · Без підписок')}
          </span>
          <IntroTitle className="event-new-intro-title">
            {textOr('paywall.intro.title', 'Your Day. Your Guests. Every Moment.', 'Ваш день. Ваші гості. Кожна мить.')}
          </IntroTitle>
          <p className="event-new-intro-text">
            {textOr(
              'paywall.intro.description',
              'Choose the perfect package for your celebration and keep all those unforgettable moments together.',
              'Оберіть ідеальний пакет для вашого свята та збережіть усі незабутні миті в одному місці.',
            )}
          </p>
          <span className="event-new-intro-badge">
            {textOr('paywall.intro.badgeAfter', 'Purchase now, use anytime', 'Купуйте зараз, користуйтесь будь-коли')}
          </span>
          <ol className="event-new-intro-steps">
            {introSteps.map((step, index) => (
              <li key={step.title} className="event-new-intro-step">
                <span className="event-new-intro-step-num">{index + 1}</span>
                <div>
                  <p className="event-new-intro-step-title">{step.title}</p>
                  <p className="event-new-intro-step-text">{step.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        {/* Canli demo bandi (musteri 17 Kasim, Services & Prices taslagi): paket secmeden once misafir
            deneyimini gormek icin. Metin musterinin; demo yeni sekmede acilir, fiyat sayfasi kaybolmaz.
            Ozel paketler sayfasinda yok. */}
        {!isSpecialPage && (
          <section className="event-new-demo">
            <span className="event-new-demo-icon" aria-hidden="true">
              <svg viewBox="0 0 16 16" width="14" height="14"><path d="M5 3.2v9.6L12.6 8z" fill="currentColor" /></svg>
            </span>
            <div className="event-new-demo-text">
              <p className="event-new-demo-title">
                {textOr('paywall.demo.title', 'See how it feels for your guests!', 'Відчуйте, як це для ваших гостей!')}
              </p>
              <p className="event-new-demo-sub">
                {textOr(
                  'paywall.demo.text',
                  'Go through the same steps as your guests: scan, upload, share. No registration.',
                  'Пройдіть ті самі кроки, що й ваші гості: скануйте, завантажуйте, діліться. Без реєстрації.',
                )}
              </p>
            </div>
            <a className="event-new-demo-btn" href={demoGuestUrl(currentLang)} target="_blank" rel="noopener">
              {textOr('paywall.demo.button', 'Try the live demo', 'Спробувати демо')}
              <span aria-hidden="true">→</span>
            </a>
          </section>
        )}

        {/* Core Packages Section (ozel sayfada ozel paketler). id: alttaki "Compare standard packages" buraya kaydirir. */}
        <section className="event-new-section event-new-packages-section" id="packages">
          <div className="event-new-section-header">
            <div>
              <h2 className="event-new-section-title">{t('paywall.corePackages')}</h2>
              <p className="event-new-section-subtitle">
                {isSpecialPage
                  ? textOr(
                    'paywall.specialPage.subtitle',
                    'One-time payment. Unlimited guests and co-hosts, QR templates and voice messages in every package.',
                    'Одноразовий платіж. Необмежена кількість гостей і співорганізаторів, QR-шаблони та голосові повідомлення в кожному пакеті.',
                  )
                  : t('paywall.corePackagesSubtitle')}
              </p>
            </div>
          </div>

          {isSpecialPage && cart.init && shownPackages.length === 0 && (
            <p className="event-new-section-subtitle">
              {textOr('paywall.specialPage.empty', 'Special packages are not available right now.', 'Спеціальні пакети зараз недоступні.')}
            </p>
          )}

          {packageSections.length > 0 && renderPackageGrid(packageSections[0].packages)}
        </section>

        {packageSections.slice(1).map((section) => {
          const header = sectionHeader(section.key);
          return (
            <section key={section.key} className="event-new-section event-new-section-border">
              {header && (
                <div className="event-new-section-header">
                  <div>
                    <h2 className="event-new-section-title">{header.title}</h2>
                    <p className="event-new-section-subtitle">{header.subtitle}</p>
                  </div>
                </div>
              )}
              {renderPackageGrid(section.packages)}
            </section>
          );
        })}

        {/* Add-ons Section */}
        {addOns.length > 0 && (
          <section className="event-new-section event-new-section-border">
            <div className="event-new-section-header">
              <div>
                <h2 className="event-new-section-title">{t('paywall.addOns')}</h2>
                <p className="event-new-section-subtitle">{t('paywall.addOnsSubtitle')}</p>
              </div>
            </div>

            <div className="event-new-addons-grid">
              {addOns.map((addOn) => (
                <AddOnCard
                  key={addOn.id}
                  id={addOn.id}
                  displayName={resolveDisplayTexts(addOn).name}
                  displayDescription={resolveDisplayTexts(addOn).description}
                  price={addOn.price}
                  quantity={getCartQty(addOn.id)}
                  icon={addOn.options?.icon}
                  image={addonImages(addOn.options, isSpecialPage).image}
                  mobileImage={addonImages(addOn.options, isSpecialPage).mobileImage}
                  qtyRuleHint={getQtyRuleHint(addOn)}
                  isSelected={getCartQty(addOn.id) > 0}
                  onToggle={() => addonClick(addOn.id)}
                />
              ))}
            </div>
          </section>
        )}

        {sponsoredAddOn && !isSpecialPage && (
          <section className="event-new-section event-new-section-border event-new-section-pro">
            {/* 2.4: musteri "daha iyi bir baslik tasarimi" istedi. Diger bolumler gibi baslik + alt
                baslik, ustte giris blogundaki rozetle ayni dilde bir "isletmeler icin" etiketi. */}
            <div className="event-new-section-header">
              <div>
                <span className="event-new-intro-badge event-new-pro-badge">
                  <i className="fa-solid fa-briefcase" aria-hidden="true" />
                  {textOr('paywall.sponsoredBadge', 'For business', 'Для бізнесу')}
                </span>
                <h2 className="event-new-section-title event-new-pro-title">
                  {textOr(
                    'paywall.sponsoredHeading',
                    'For Professionals and Event Organizers',
                    'Для професіоналів та організаторів подій',
                  )}
                </h2>
                <p className="event-new-section-subtitle">
                  {textOr(
                    'paywall.sponsoredSubtitle',
                    'Show your brand to every guest of the event, right on the page where they share their photos.',
                    'Покажіть свій бренд кожному гостю події — просто на сторінці, де вони діляться фото.',
                  )}
                </p>
              </div>
            </div>
            <SponsoredAddOnBand
              displayName={resolveDisplayTexts(sponsoredAddOn).name}
              displayDescription={resolveDisplayTexts(sponsoredAddOn).description}
              displayBullets={resolveDisplayBullets(sponsoredAddOn)}
              price={sponsoredAddOn.price}
              icon={sponsoredAddOn.options?.icon}
              image={sponsoredAddOn.options?.image}
              mobileImage={sponsoredAddOn.options?.mobile_image}
              isSelected={getCartQty(SPONSORED_ADDON_ID) > 0}
              isDisabled={(isPremiumSelected && isPremiumSponsoredIncluded) || isSpecialSelected}
              onToggle={() => addonClick(SPONSORED_ADDON_ID)}
            />
          </section>
        )}
      </main>

      {!isSpecialPage && (
        <BusinessTailoredSection
          quoteHref={specialPackages.length > 0 ? '/special-packages/' : contactHref}
          contactHref={contactHref}
          onComparePackages={() => document.getElementById('packages')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
        />
      )}

      {/* Fixed Checkout Bar */}
      <div className="event-new-checkout-bar">
        <div className="event-new-checkout-bar-inner">
          <div className="event-new-checkout-info">
            <div className="event-new-checkout-total">
              <span className="event-new-checkout-total-label">{t('paywall.selectedTotal')}</span>
              <span className="event-new-checkout-total-amount">{formatUah(total)}</span>
            </div>
            <div className="event-new-checkout-divider"></div>
            <span className="event-new-checkout-items">{t('paywall.itemsSelected', { count: itemCount })}</span>
          </div>
          <Link
            style={{ textDecoration: 'none', pointerEvents: hasCoreSelected ? undefined : 'none' }}
            to={hasCoreSelected ? "/checkout" : "#"}
            className={`event-new-checkout-btn${hasCoreSelected ? '' : ' disabled'}`}
          >
            {t('paywall.proceedToCheckout')}
          </Link>
        </div>
      </div>

      </div>
    </>
  );
}

interface ProductDisplayFields {
  display_name_en?: string;
  display_name_uk?: string;
  display_description_en?: string;
  display_description_uk?: string;
  display_bullets_en?: string;
  display_bullets_uk?: string;
}

interface PackageCardProps {
  id: string;
  displayName?: string;
  displayDescription?: string;
  displayBullets?: string[];
  // "What else is included?" (Fatih 1 Aralik 2026): kartta kapali baslayan ikinci liste.
  moreBullets?: string[];
  price: number;
  tagText?: string;
  isSelected: boolean;
  onSelect: () => void;
}

// Free paketten yukseltme sayfasi (pages/event-detail/upgrade.tsx, musteri 18 Kasim) ayni karti kullanir.
export function PackageCard({ id, displayName, displayDescription, displayBullets, moreBullets = [], price, tagText, isSelected, onSelect }: PackageCardProps) {
  const [moreOpen, setMoreOpen] = useState(false);
  const cardClass = `event-new-package-card ${tagText ? 'recommended' : ''} ${isSelected ? 'selected' : ''}`;
  const resolvedName = displayName || id;
  const resolvedDescription = displayDescription || '';
  const resolvedFeatures = Array.isArray(displayBullets) ? displayBullets : [];
  const moreId = `package-more-${id}`;

  return (
    <div className={cardClass} onClick={onSelect}>
      {tagText && (
        <div className="event-new-package-badge">{tagText}</div>
      )}
      {/* Fiyatin altindaki soluk etiket yerine kartin sag ust kosesinde serit:
          musteri tek seferlik odemenin daha goz onunde olmasini istedi. */}
      <span className="event-new-package-fee">
        {textOr('paywall.oneTimeFee', 'One time fee', 'Разовий платіж')}
      </span>
      <div className="event-new-package-header">
        <h3 className="event-new-package-name">{resolvedName}</h3>
        <div className="event-new-package-price-block">
          <div className="event-new-package-price">
            {/* Yaninda "UAH" yaziyor; ₴ ikinci kez para birimi oluyordu (musteri 2 Kasim, 2.4). */}
            <span className="event-new-package-price-amount">{formatUahAmount(price)}</span>
            <span className="event-new-package-price-unit">{"UAH"}</span>
          </div>
        </div>
        <p className="event-new-package-description">{resolvedDescription}</p>
      </div>
      {/* Govde kalan yuksekligi doldurur, alt cizgi ve secim satiri kartin dibinde kalir. Liste kapaliyken
          yalniz link gorunur; tiklama karti secmez. */}
      <div className="event-new-package-body">
        {resolvedFeatures.length > 0 && (
          <ul className="event-new-package-features">
            {resolvedFeatures.map((feature, index) => (
              <li key={index} className="event-new-package-feature">
                <i className="fa-solid fa-check event-new-package-feature-icon"></i>
                {feature}
              </li>
            ))}
          </ul>
        )}
        {moreBullets.length > 0 && (
          <div className="event-new-package-more">
            <button
              type="button"
              className="event-new-package-more-toggle"
              aria-expanded={moreOpen}
              aria-controls={moreId}
              onClick={(e) => {
                e.stopPropagation();
                setMoreOpen((open) => !open);
              }}
            >
              <i className={`fa-solid ${moreOpen ? 'fa-minus' : 'fa-angles-down'}`} aria-hidden="true" />
              {textOr('paywall.moreIncluded', 'What else is included?', 'Що ще у пропозиції?')}
            </button>
            {moreOpen && (
              <ul id={moreId} className="event-new-package-more-list">
                {moreBullets.map((item, index) => (
                  <li key={index}>
                    <i className="fa-solid fa-check" aria-hidden="true" />
                    {item}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
      <div className="event-new-package-footer">
        <span className="event-new-package-select-label">{t('paywall.selectPackage')}</span>
        <input
          type="checkbox"
          className="event-new-checkbox"
          checked={isSelected}
          onChange={onSelect}
          style={{ pointerEvents: 'none' }}
        />
      </div>
    </div>
  );
}

interface SponsoredAddOnBandProps {
  displayName?: string;
  displayDescription?: string;
  displayBullets?: string[];
  price: number;
  icon?: string;
  image?: string;
  mobileImage?: string;
  isSelected: boolean;
  isDisabled?: boolean;
  onToggle: () => void;
}

// Ne: Reklam alani add-on'unu tam genislikte bir seritte gosterir; urun kaydinda fotograf varsa
//     solda (telefonda ustte) fotografla, diger ek hizmet kartlari gibi.
// Nasil: Baslik, aciklama ve maddeler urun kaydindaki display_* alanlarindan; fotograf
//        options.image / options.mobile_image'dan (admin > Urunler'den degistirilebilir).
// Neden: Blok eskiden metni gomulu tek bir PNG'ydi (2.23'te kaldirildi). Musteri 14 Ekim'de
//        diger kartlardaki gibi bir fotograf istedi; metin yine gercek metin olarak kaliyor.
function SponsoredAddOnBand({ displayName, displayDescription, displayBullets = [], price, icon, image, mobileImage, isSelected, isDisabled = false, onToggle }: SponsoredAddOnBandProps) {
  const bandClass = [
    'event-new-sponsored-band',
    image ? 'has-photo' : '',
    isSelected ? 'selected' : '',
    isDisabled ? 'disabled' : '',
  ].filter(Boolean).join(' ');

  return (
    <div className={bandClass} onClick={isDisabled ? undefined : onToggle}>
      {image ? (
        <div className="event-new-sponsored-photo">
          <picture>
            {mobileImage && <source media="(max-width: 767px)" srcSet={mobileImage} />}
            <img src={image} alt={displayName || ''} loading="lazy" />
          </picture>
        </div>
      ) : (
        <div className="event-new-sponsored-mark" aria-hidden="true">
          {icon ? <ProductIcon icon={icon} /> : <i className="fa-solid fa-bullhorn" />}
        </div>
      )}

      <div className="event-new-sponsored-body">
        <h3 className="event-new-sponsored-name">{displayName}</h3>
        {displayDescription && (
          <p className="event-new-sponsored-description">{displayDescription}</p>
        )}
        {displayBullets.length > 0 && (
          <ul className="event-new-sponsored-bullets">
            {displayBullets.map((bullet, index) => (
              <li key={index}>
                <span className="event-new-sponsored-tick" aria-hidden="true">✓</span>
                {bullet}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="event-new-sponsored-side">
        <span className="event-new-sponsored-price">{formatUah(price)}</span>
        <span className="event-new-sponsored-action">
          <span className="event-new-sponsored-action-label">
            {isSelected
              ? textOr('paywall.sponsoredAdded', 'Added', 'Додано')
              : textOr('paywall.sponsoredAdd', 'Add to order', 'Додати до замовлення')}
          </span>
          <input
            type="checkbox"
            className="event-new-checkbox"
            checked={isSelected}
            onChange={isDisabled ? undefined : onToggle}
            disabled={isDisabled}
            style={{ pointerEvents: 'none' }}
          />
        </span>
      </div>
    </div>
  );
}

interface AddOnCardProps {
  id: string;
  displayName?: string;
  displayDescription?: string;
  price: number;
  quantity?: number;
  icon?: string;
  image?: string;
  mobileImage?: string;
  qtyRuleHint?: string;
  isSelected: boolean;
  isDisabled?: boolean;
  onToggle: () => void;
}

function AddOnCard({ id, displayName, displayDescription, price, quantity = 0, icon, image, mobileImage, qtyRuleHint = '', isSelected, isDisabled = false, onToggle }: AddOnCardProps) {
  const cardClass = [
    'event-new-addon-card',
    image ? 'event-new-addon-card-image' : '',
    isSelected ? 'selected' : '',
    isDisabled ? 'disabled' : '',
  ].filter(Boolean).join(' ');
  const resolvedName = displayName || id;
  const resolvedDescription = displayDescription || '';
  const hasMobileImage = Boolean(mobileImage);

  const inner = (
    <>
      {icon && !image && <ProductIcon icon={icon} />}
      <h3 className="event-new-addon-name">{resolvedName}</h3>
      <p className="event-new-addon-description">{resolvedDescription}</p>
      <div className="event-new-addon-footer">
        {/* Not: Adet kurali olan add-on'da kutuyu isaretlemek sepete 1 degil min_qty kadar
            ekliyor; kart fiyati da adet * birim fiyat gosterir. */}
        <div className="event-new-addon-price-block">
          <span className="event-new-addon-price">{formatUah(price * Math.max(quantity, 1))}</span>
          {qtyRuleHint && <span className="event-new-addon-qty-rule">{qtyRuleHint}</span>}
        </div>
        <input
          type="checkbox"
          className="event-new-checkbox"
          checked={isSelected}
          onChange={isDisabled ? undefined : onToggle}
          disabled={isDisabled}
          style={{ pointerEvents: 'none' }}
        />
      </div>
    </>
  );

  return (
    <div className={cardClass} onClick={isDisabled ? undefined : onToggle}>
      {image ? (
        <>
          <div className="event-new-addon-image-wrap">
            <picture>
              {hasMobileImage && <source media="(max-width: 767px)" srcSet={mobileImage} />}
              <img src={image} alt={resolvedName} />
            </picture>
          </div>
          <div className="event-new-addon-content">{inner}</div>
        </>
      ) : inner}
    </div>
  );
}

export default V2EventNew;

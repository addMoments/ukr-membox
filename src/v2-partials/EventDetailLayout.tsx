import { useCallback, useEffect, useState, ReactNode } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import V2Header from '../v2-components/V2Header';
import Footer from '../v2-components/Footer';
import EventNavigator from './EventNavigator';
import V2ExtendStorageModal from './V2ExtendStorageModal';
import { Event } from '../types/events';
import { pgREST } from '../client/postgrest';
import { getEventFeatures } from '../client/features';
import { fetchUpgradeOptions } from '../client/upgrades';
import { FREE_PACKAGE_ID } from '../v2-components/UpgradeCard';
import { unpackUUID } from '../packages/uuid';
import { t } from '../packages/i18n';
import '../v2-styles/EventDetailLayout.css';
import { S3_ROOT } from '../consts';

interface EventDetailLayoutProps {
  children: (event: Event, features: number[]) => ReactNode;
}

function EventDetailLayout({ children }: EventDetailLayoutProps) {
  const { uid: packedUid } = useParams<{ uid: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [event, setEvent] = useState<Event>({} as Event);
  const [allEvents, setAllEvents] = useState<Event[]>([]);
  const [features, setFeatures] = useState<number[]>([]);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [extendModalOpen, setExtendModalOpen] = useState(false);
  // Free pakette ayni modal uzatmasiz bilgi bildirimi olarak acilir (musteri 19 Kasim).
  const [isFreeEvent, setIsFreeEvent] = useState(false);
  const [canUpgrade, setCanUpgrade] = useState(false);
  const closeExtendModal = useCallback(() => setExtendModalOpen(false), []);

  // Ne: Host event detayi ve sidebar event listesini PostgREST'ten ceker.
  // Nasil: Mevcut event'i uid ile, event listesini deleted_at=is.null ve created_at.desc siralamasiyla alir; silinmis event acilmissa /events'e yonlendirir.
  // Neden: Soft delete edilen event direkt URL veya eski redirect ile acilmasin, kullanici aktif event secimine geri donsun.
  const fetchData = useCallback(async () => {
    if (!packedUid) return;
    const uid = unpackUUID(packedUid);
    const [eventData, featData, allEventsData] = await Promise.all([
      pgREST(`/events?uid=eq.${uid}&select=*,should_show_extend_prompt`),
      getEventFeatures(packedUid),
      pgREST(`/events?deleted_at=is.null&select=*,should_show_extend_prompt&order=created_at.desc`),
    ]);
    const currentEvent = (eventData && eventData[0]) || ({} as Event);
    const visibleEvents = (allEventsData || []).filter((evt: Event) => !evt.deleted_at);

    if (!currentEvent.uid || currentEvent.deleted_at) {
      navigate('/events');
      return;
    }

    setEvent(currentEvent);
    setFeatures(featData || []);
    setAllEvents(visibleEvents);
  }, [navigate, packedUid]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Ne: Saklama suresinin son 14 gununde (should_show_extend_prompt) ya da eski mail linkindeki ?prompt=extend ile
  //     silme bildirimini acar; once etkinligin paketine ve satilabilen yukseltmelerine bakar.
  // Nasil: Yukseltme secenekleri ucundan (current_package, options, window_open) okunur. Free ise free bildirimi,
  //        degilse yukseltme varsa "See upgrade options" dugmeli, yoksa (ozel musteri paketi) yalniz bilgi.
  //        Ucretli bildirim ayni sekmede etkinlik basina bir kez acilir (artik uzatma ile kapanmiyor).
  // Neden: Ucretsiz "1 ay uzat" kalkti (Fatih 8 Aralik 2026); sure yalniz ucretli yukseltmeyle uzar.
  const wantsExtendPrompt = !!event.uid
    && (!!event.should_show_extend_prompt || searchParams.get('prompt') === 'extend');
  useEffect(() => {
    if (!wantsExtendPrompt || !packedUid) return undefined;
    let cancelled = false;
    const seenKey = `am_expiry_notice_${packedUid}`;
    fetchUpgradeOptions(packedUid)
      .then((res) => {
        if (cancelled) return;
        const free = res?.current_package?.id === FREE_PACKAGE_ID;
        setIsFreeEvent(free);
        setCanUpgrade(!!res?.window_open && (res?.options || []).length > 0);
        if (!free) {
          if (sessionStorage.getItem(seenKey)) return;
          sessionStorage.setItem(seenKey, '1');
        }
        setExtendModalOpen(true);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [wantsExtendPrompt, packedUid]);

  useEffect(() => {
    if (!mobileNavOpen) {
      document.body.classList.remove('event-mobile-nav-open');
      return undefined;
    }
    document.body.classList.add('event-mobile-nav-open');
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
      document.body.classList.remove('event-mobile-nav-open');
    };
  }, [mobileNavOpen]);

  useEffect(() => {
    const handleClose = () => setMobileNavOpen(false);
    window.addEventListener('event-nav-close', handleClose);
    return () => window.removeEventListener('event-nav-close', handleClose);
  }, []);

  const formatDate = (dateStr: string) => {
    if (!dateStr) return '';
    const date = new Date(dateStr);
    return date.toLocaleDateString(t('lang_code'), { month: 'long', day: 'numeric', year: 'numeric' });
  };

  return (
    <div className="App">
      <V2Header />

      <div className="event-detail-layout">
        {!mobileNavOpen && (
          <button
            type="button"
            className="event-detail-mobile-nav-toggle"
            aria-label={t('sidebar.menu') || 'Open menu'}
            onClick={() => setMobileNavOpen(true)}
          >
            <i className="fa-solid fa-bars" />
          </button>
        )}

        {mobileNavOpen && (
          <button
            type="button"
            className="event-detail-mobile-nav-backdrop"
            aria-label="Close menu"
            onClick={() => setMobileNavOpen(false)}
          />
        )}

        <EventNavigator
          eventUid={event.uid}
          eventTitle={event.name || t('sidebar.untitled')}
          eventDate={formatDate(event.settings?.event_date || event.activation_date) || t('eventHome.heroCard.dateNotSet')}
          eventImageUrl={event.image ? `${S3_ROOT}${event.image}` : ''}
          packedUid={packedUid || ''}
          features={features}
          allEvents={allEvents}
        />
        <main className="event-detail-main">
          {event.uid && children(event, features)}
        </main>
      </div>

      <V2ExtendStorageModal
        open={extendModalOpen}
        packedUid={packedUid || ''}
        onClose={closeExtendModal}
        isFree={isFreeEvent}
        canUpgrade={canUpgrade}
        storageUntil={event.storage_until}
      />

      <Footer />
    </div>
  );
}

export default EventDetailLayout;

import { Link, useParams } from 'react-router-dom';
import { useCallback, useEffect, useRef, useState } from 'react';
import { subscribe } from 'valtio';
import V2Header from '../../v2-components/V2Header';
import V2Footer from '../../v2-components/V2Footer';
import FileInput from '../../components/FileInput';
import MediaCard from '../../v2-components/MediaCard';
import PhotoViewerModal, { photoViewerState } from '../../partials/PhotoViewerModal';
import V2GuestGate from '../../v2-partials/V2GuestGate';
import GuestAccessErrorScreen from '../../v2-partials/GuestAccessErrorScreen';
import GuestUploadModal, { GuestUploadModalHandle, MAX_FILES_PER_UPLOAD } from '../../v2-partials/GuestUploadModal';
import { unpackUUID } from '../../packages/uuid';
import { pgREST } from '../../client/postgrest';
import { whoAmI } from '../../client/auth';
import { Event } from '../../types/events';
import { UploadEntry } from '../../types/uploads';
import { GuestAlbum, albumCoverUrl } from '../../types/albums';
import { getGuestAlbumErrorCode, guestDownloadAlbumZip, guestGetAlbum, guestOpenAlbum } from '../../client/albums';
import { S3_ROOT } from '../../consts';
import { defaultGuestTheme } from '../../types/guestTheme';
import { fonts } from '../../types/fonts';
import { applyGuestFont } from '../../utils/applyGuestFont';
import { saveUrl } from '../../utils/download';
import { canShareFileList, fetchFilesForShare, isAndroid, isAppleMobile, isPhotoFile, isReadyToSave, prefetchForSave, saveMedia, savesToPhotos, SHARE_BATCH_MAX_BYTES } from '../../utils/saveMedia';
import { t } from '../../packages/i18n';
import { textOr } from '../../utils/admin_i18n';
import { isEventClosedError, isPackageLimitExceededError } from '../../utils/guestInitError';
import '../../v2-styles/GuestUploads.css';
import '../../v2-styles/GuestAlbum.css';

// Ne: Misafir album sayfasi: /guest/<event>/album/<album>.
// Nasil: Once membox-serv "open" ucu (kapali / passcode / tamam), sonra PostgREST'ten
//        album + event + (iki galeri anahtari aciksa) medya. Yukleme ayni modalla, album kilitli.
// Neden: Album linki/QR'i buraya iner; etkinlik UID'i URL'in ikinci segmentinde kalir ki
//        client/core.ts X-Event basligini oradan alsin.

type FilterType = 'all' | 'photo' | 'video';
type SortType = 'newest' | 'oldest' | 'type';
type PageStatus = 'loading' | 'ready' | 'closed' | 'passcode' | 'failed';
type AlbumUpload = UploadEntry & { participants?: { name?: string } | { name?: string }[] };

const PAGE_SIZE = 24;

// AM-12: tek seferde secilebilecek en fazla dosya (iPhone'da hepsi bellege alinip paylasiliyor).
const MAX_SELECT = 30;

// Toplu kaydetmenin durumu. working: hazirlaniyor (prepare), tek tek indiriliyor (download) ya da zip;
// ready: iPhone'da dosyalar hazir, ikinci dokunus paylasim menusunu acar.
type BatchState =
  | { phase: 'working'; kind: 'prepare' | 'download' | 'zip'; done: number; total: number }
  | { phase: 'ready'; files: File[] }
  | null;

const orderFor = (sort: SortType) => {
  if (sort === 'oldest') return 'order=created_at.asc,uid.asc';
  if (sort === 'type') return 'order=upload_type.asc,created_at.desc,uid.desc';
  return 'order=created_at.desc,uid.desc';
};

const typeFor = (filter: FilterType) => {
  if (filter === 'photo') return 'eq.photo';
  if (filter === 'video') return 'eq.video';
  return 'in.(photo,video)';
};

function ParticipantAlbum() {
  const { uid: packedUid, albumUid: packedAlbumUid } = useParams<{ uid: string; albumUid: string }>();
  const eventUid = unpackUUID(packedUid || 'a');
  const albumUid = unpackUUID(packedAlbumUid || 'a');

  const [status, setStatus] = useState<PageStatus>('loading');
  const [event, setEvent] = useState<Event>({} as Event);
  const [album, setAlbum] = useState<GuestAlbum | null>(null);
  const [galleryVisible, setGalleryVisible] = useState(false);
  const [uploads, setUploads] = useState<AlbumUpload[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [filter, setFilter] = useState<FilterType>('all');
  const [sort, setSort] = useState<SortType>('newest');
  const [participantUid, setParticipantUid] = useState('');
  const [participantName, setParticipantName] = useState('');
  const [passcodeError, setPasscodeError] = useState('');
  const [passcodeBusy, setPasscodeBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState('');
  const [showPackageLimitError, setShowPackageLimitError] = useState(false);
  const [eventClosedMessage, setEventClosedMessage] = useState('');
  // Uzun aciklama 3 satirda kesilir; tasiyorsa "Більше" ile acilir (AM-00).
  const [descExpanded, setDescExpanded] = useState(false);
  const [descOverflows, setDescOverflows] = useState(false);
  const descRef = useRef<HTMLParagraphElement>(null);
  const uploadModalRef = useRef<GuestUploadModalHandle>(null);
  // AM-16: kaydetme sirasinda kisa bilgi (hazirlaniyor / tekrar dokun / Dosyalar'a gitti).
  const [saveNote, setSaveNote] = useState<string | null>(null);
  const saveNoteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // AM-12: coklu secim. uid -> kayit; filtre degisse de, "daha fazla" yuklense de secim kalir.
  const [selectMode, setSelectMode] = useState(false);
  const [selection, setSelection] = useState<Map<string, AlbumUpload>>(() => new Map());
  const [batch, setBatch] = useState<BatchState>(null);
  const passcodeRef = useRef<HTMLInputElement>(null);
  const requestIdRef = useRef(0);

  const theme = event.settings?.colors || defaultGuestTheme;
  const langCode = t('lang_code');

  const fetchPage = useCallback(async (f: FilterType, s: SortType, offset: number): Promise<AlbumUpload[]> => {
    return pgREST(
      `/uploads?album_uid=eq.${albumUid}&trashed_at=is.null&upload_type=${typeFor(f)}&${orderFor(s)}&limit=${PAGE_SIZE}&offset=${offset}&select=*,participants(name)`
    );
  }, [albumUid]);

  const bootstrap = useCallback(async (passcode?: string) => {
    if (!packedUid || !packedAlbumUid) return;
    try {
      const user = await whoAmI();
      setParticipantUid(user.ui);

      try {
        await guestOpenAlbum(albumUid, passcode);
      } catch (err) {
        const code = getGuestAlbumErrorCode(err);
        if (code === 'PASSCODE_REQUIRED') {
          setStatus('passcode');
          return;
        }
        if (code === 'PASSCODE_INVALID') {
          setStatus('passcode');
          setPasscodeError(textOr('guest.album.passcodeWrong', 'That passcode is not correct.', 'Пароль неправильний.'));
          return;
        }
        if (code === 'ALBUM_CLOSED' || code === 'ALBUM_NOT_OPENED') {
          setStatus('closed');
          return;
        }
        throw err;
      }

      const [eventData, albumData, participantData] = await Promise.all([
        pgREST(`/events_public?uid=eq.${eventUid}`),
        guestGetAlbum(albumUid),
        pgREST(`/participants?uid=eq.${user.ui}&select=name`),
      ]);

      if (!eventData || !eventData[0] || !albumData) {
        setStatus('closed');
        return;
      }

      const ev: Event = eventData[0];
      setEvent(ev);
      applyGuestFont(ev.settings?.font);
      setAlbum(albumData);
      const currentName = participantData?.[0]?.name || '';
      if (currentName && !currentName.startsWith('guest-')) {
        setParticipantName(currentName);
      }

      // Galeriye yalnizca albumun guest_view'i karar verir; etkinlik duzeyi anahtar
      // (settings.guest_gallery) 2026-10-22'de kalkti (15-album-decides-gallery.sql).
      const visible = !!albumData.guest_view;
      setGalleryVisible(visible);
      if (visible) {
        const requestId = ++requestIdRef.current;
        const first = await fetchPage('all', 'newest', 0);
        if (requestId === requestIdRef.current) {
          setUploads(first);
          setHasMore(first.length === PAGE_SIZE);
        }
      }
      setStatus('ready');
    } catch (err) {
      if (isPackageLimitExceededError(err)) {
        setShowPackageLimitError(true);
        return;
      }
      if (isEventClosedError(err)) {
        // Album ucu bu mesaji dile bakmadan Ingilizce donuyor; metni sunucudan almiyoruz (AM-09).
        setEventClosedMessage(textOr('guestAccessError.eventClosedDefaultMessage', 'This event is closed.', 'Цю подію закрито.'));
        return;
      }
      console.error('[guest-album] bootstrap failed', err);
      setStatus('failed');
    }
  }, [albumUid, eventUid, fetchPage, packedAlbumUid, packedUid]);

  useEffect(() => {
    bootstrap();
  }, [bootstrap]);

  // Kesilmis aciklama gercekten tasiyor mu? Yalnizca kapaliyken olculur; acikken
  // scrollHeight == clientHeight olur ve "Згорнути" butonu kaybolurdu.
  useEffect(() => {
    if (descExpanded) return;
    const measure = () => {
      const el = descRef.current;
      setDescOverflows(!!el && el.scrollHeight > el.clientHeight + 1);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [album?.description, descExpanded, status]);

  // AM-16: iPhone'da goruntuleyicide acilan fotograf arka planda alinir; "Зберегти у Фото"ya ilk
  // dokunusta paylasim menusu hemen acilsin (iOS menuyu ancak dokunustan hemen sonra acar).
  useEffect(() => {
    if (!savesToPhotos()) return undefined;
    return subscribe(photoViewerState, () => {
      if (!photoViewerState.open) return;
      const item = photoViewerState.items[photoViewerState.currentIndex];
      if (!item || item.isVideo) return;
      prefetchForSave(item.src, item.src.split('/').pop() || 'photo').catch(() => undefined);
    });
  }, []);

  // Filtre / siralama degisince ilk sayfayi yeniden cek.
  const reload = useCallback(async (f: FilterType, s: SortType) => {
    if (!galleryVisible) return;
    const requestId = ++requestIdRef.current;
    const first = await fetchPage(f, s, 0);
    if (requestId !== requestIdRef.current) return;
    setUploads(first);
    setHasMore(first.length === PAGE_SIZE);
  }, [fetchPage, galleryVisible]);

  const changeFilter = (f: FilterType) => { setFilter(f); reload(f, sort); };
  const changeSort = (s: SortType) => { setSort(s); reload(filter, s); };

  const loadMore = async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const more = await fetchPage(filter, sort, uploads.length);
      setUploads(prev => {
        const seen = new Set(prev.map(u => u.uid));
        return [...prev, ...more.filter(u => !seen.has(u.uid))];
      });
      setHasMore(more.length === PAGE_SIZE);
    } finally {
      setLoadingMore(false);
    }
  };

  const handleUploadComplete = () => {
    reload(filter, sort);
  };

  const handlePasscodeSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const value = passcodeRef.current?.value?.trim() || '';
    if (!value) return;
    setPasscodeError('');
    setPasscodeBusy(true);
    try {
      await bootstrap(value);
    } finally {
      setPasscodeBusy(false);
    }
  };

  const uploaderName = (upload: AlbumUpload) => {
    const p = Array.isArray(upload.participants) ? upload.participants[0] : upload.participants;
    return p?.name?.trim() || 'guest-';
  };

  const showSaveNote = (text: string | null, ms = 6000) => {
    if (saveNoteTimer.current) clearTimeout(saveNoteTimer.current);
    setSaveNote(text);
    if (text) saveNoteTimer.current = setTimeout(() => setSaveNote(null), ms);
  };

  // AM-16: platforma gore en kisa kaydetme yolu; iPhone'da paylasim menusu -> Fotograflar.
  const saveOne = async (upload: AlbumUpload) => {
    const url = S3_ROOT + upload.value;
    const filename = upload.value.split('/').pop() || 'download';
    if (savesToPhotos() && isPhotoFile(filename) && !isReadyToSave(url)) {
      showSaveNote(textOr('guest.save.preparing', 'Preparing the file…', 'Готуємо файл…'), 30000);
    }
    try {
      const outcome = await saveMedia(url, filename, upload.size_bytes);
      if (outcome === 'needs_tap') {
        showSaveNote(textOr('guest.save.tapAgain', 'Ready. Tap “Save to Photos” again.', 'Готово. Натисніть «Зберегти у Фото» ще раз.'), 8000);
      } else if (outcome === 'downloaded' && isAppleMobile()) {
        showSaveNote(textOr('guest.save.filesApp', 'Saved to the Files app, in Downloads.', 'Збережено в застосунку «Файли», у папці «Завантаження».'), 7000);
      } else {
        showSaveNote(null);
      }
    } catch {
      showSaveNote(null);
      // Paylasim yolu olmadiysa indirmeye, indirme de olmadiysa dosyayi yeni sekmede acmaya dus.
      if (savesToPhotos() && isPhotoFile(filename)) saveUrl(url, filename).catch(() => window.open(url, '_blank'));
      else window.open(url, '_blank');
    }
  };

  // --- AM-12: coklu secim ve toplu kaydetme ---
  const selectLimitText = () => textOr('guest.select.limit', 'You can select up to {{max}} files at a time.', 'За один раз можна вибрати до {{max}} файлів.', { max: MAX_SELECT });

  const toggleSelect = (upload: AlbumUpload) => {
    setBatch(null);
    const next = new Map(selection);
    if (next.has(upload.uid)) {
      next.delete(upload.uid);
    } else if (next.size >= MAX_SELECT) {
      showSaveNote(selectLimitText(), 4000);
      return;
    } else {
      next.set(upload.uid, upload);
    }
    setSelection(next);
  };

  const exitSelect = () => {
    setSelectMode(false);
    setSelection(new Map());
    setBatch(null);
  };

  const allShownSelected = uploads.length > 0 && uploads.every(u => selection.has(u.uid));

  const toggleAllShown = () => {
    setBatch(null);
    const next = new Map(selection);
    if (allShownSelected) {
      uploads.forEach(u => next.delete(u.uid));
    } else {
      for (const u of uploads) {
        if (next.size >= MAX_SELECT) break;
        next.set(u.uid, u);
      }
      if (uploads.some(u => !next.has(u.uid))) showSaveNote(selectLimitText(), 4000);
    }
    setSelection(next);
  };

  const zipSelection = async (items: AlbumUpload[], toFilesApp: boolean) => {
    if (!album) return;
    setBatch({ phase: 'working', kind: 'zip', done: 0, total: items.length });
    try {
      await guestDownloadAlbumZip(album.uid, `${album.name || 'album'}-selection.zip`, items.map(u => u.uid));
      exitSelect();
      if (toFilesApp) showSaveNote(textOr('guest.select.zipIos', 'The ZIP was saved to the Files app.', 'ZIP-архів збережено в застосунку «Файли».'), 6000);
    } catch {
      setBatch(null);
      showSaveNote(textOr('guest.select.zipFailed', "Couldn't prepare the ZIP. Please try again.", 'Не вдалося підготувати ZIP. Спробуйте ще раз.'), 6000);
    }
  };

  // Ne: Secilenleri platforma gore kaydeder (AM-12).
  //   iPhone/iPad: once hazirlanir, sonra tek paylasim menusu -> "Save N Images" (Fotograflar)
  //   Android: tek tek indirilir; her dosya Indirilenler'e iner ve galeride gorunur
  //   masaustu: tek zip
  const saveSelection = async () => {
    const items = Array.from(selection.values());
    if (!items.length || batch?.phase === 'working') return;

    if (batch?.phase === 'ready') {
      try {
        await navigator.share({ files: batch.files });
        exitSelect();
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setBatch(null);
        showSaveNote(textOr('guest.select.shareFailed', "Couldn't open the share menu. Please try again.", 'Не вдалося відкрити меню «Поширити». Спробуйте ще раз.'), 6000);
      }
      return;
    }

    const list = items.map(u => ({ url: S3_ROOT + u.value, filename: u.value.split('/').pop() || 'file' }));
    const totalBytes = items.reduce((sum, u) => sum + (u.size_bytes || 0), 0);

    // Secimde video varsa (tarihi yenilenmiyor) hepsi zip olarak Dosyalar'a iner.
    if (selectionToPhotos() && totalBytes <= SHARE_BATCH_MAX_BYTES) {
      // iOS paylasim menusunu ancak dokunustan hemen sonra acar: once hazirla, sonra ikinci dokunus.
      setBatch({ phase: 'working', kind: 'prepare', done: 0, total: list.length });
      try {
        const files = await fetchFilesForShare(list, (done, total) => setBatch({ phase: 'working', kind: 'prepare', done, total }));
        if (!canShareFileList(files)) throw new Error('share not possible');
        setBatch({ phase: 'ready', files });
        showSaveNote(textOr('guest.select.readyHint', 'Ready. Tap “Save {{count}} to Photos”.', 'Готово. Натисніть «Зберегти {{count}} у Фото».', { count: files.length }), 6000);
      } catch {
        await zipSelection(items, true);
      }
      return;
    }
    if (isAppleMobile()) {
      await zipSelection(items, true);
      return;
    }
    if (isAndroid()) {
      setBatch({ phase: 'working', kind: 'download', done: 0, total: list.length });
      let failed = 0;
      for (let i = 0; i < list.length; i++) {
        try {
          await saveUrl(list[i].url, list[i].filename);
        } catch {
          failed += 1;
        }
        setBatch({ phase: 'working', kind: 'download', done: i + 1, total: list.length });
        // Tarayici art arda inen dosyalari tek tek kaydetsin.
        await new Promise(resolve => setTimeout(resolve, 700));
      }
      exitSelect();
      showSaveNote(failed > 0
        ? textOr('guest.select.androidFailed', 'Saved: {{count}}. Not saved: {{failed}}.', 'Збережено: {{count}}. Не збережено: {{failed}}.', { count: list.length - failed, failed })
        : textOr('guest.select.androidDone', 'Saved: {{count}}. You will find them in Downloads or your gallery.', 'Збережено: {{count}}. Шукайте їх у «Завантаженнях» або в галереї.', { count: list.length }), 7000);
      return;
    }
    await zipSelection(items, false);
  };

  const selectionToPhotos = () =>
    savesToPhotos() && Array.from(selection.values()).every(u => isPhotoFile(u.value));

  const selectionButtonText = () => {
    if (batch?.phase === 'working') {
      if (batch.kind === 'zip') return textOr('guest.select.preparingZip', 'Preparing ZIP…', 'Готуємо ZIP…');
      if (batch.kind === 'download') return textOr('guest.select.saving', 'Saving {{done}} of {{total}}…', 'Зберігаємо {{done}} з {{total}}…', { done: batch.done, total: batch.total });
      return textOr('guest.select.preparing', 'Preparing {{done}} of {{total}}…', 'Готуємо {{done}} з {{total}}…', { done: batch.done, total: batch.total });
    }
    if (batch?.phase === 'ready') return textOr('guest.select.readyToPhotos', 'Save {{count}} to Photos', 'Зберегти {{count}} у Фото', { count: batch.files.length });
    if (selectionToPhotos()) return textOr('guest.save.toPhotos', 'Save to Photos', 'Зберегти у Фото');
    if (isAppleMobile()) return textOr('guest.select.saveZip', 'Save as ZIP', 'Зберегти ZIP');
    if (isAndroid()) return textOr('guest.select.saveDevice', 'Save to device', 'Зберегти на пристрій');
    return textOr('guest.select.saveZip', 'Save as ZIP', 'Зберегти ZIP');
  };

  const formatDate = (dateStr: string) => {
    const d = new Date(dateStr);
    return d.toLocaleDateString(langCode, { day: 'numeric', month: 'short', year: 'numeric' });
  };

  const formatAlbumDate = (dateStr: string | null) => {
    if (!dateStr) return '';
    const d = new Date(dateStr.length <= 10 ? dateStr + 'T00:00:00' : dateStr);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleDateString(langCode, { year: 'numeric', month: 'long', day: 'numeric' });
  };

  const openPhotoViewer = (uploadUid: string) => {
    const index = uploads.findIndex(u => u.uid === uploadUid);
    photoViewerState.items = uploads.map(upload => {
      const name = uploaderName(upload);
      const type = upload.upload_type === 'video' ? t('common.video') : t('common.photo');
      return {
        src: S3_ROOT + upload.value,
        title: name.startsWith('guest-') ? t('common.unknown') : name,
        tagline: `${type} · ${formatDate(upload.created_at)}`,
        id: upload.uid,
        isVideo: upload.upload_type === 'video',
      };
    });
    const toPhotos = savesToPhotos();
    photoViewerState.actions = [
      {
        icon: toPhotos ? 'fa-solid fa-arrow-up-from-bracket' : 'fa-solid fa-download',
        label: toPhotos
          ? textOr('guest.save.toPhotos', 'Save to Photos', 'Зберегти у Фото')
          : textOr('guest.save.save', 'Save', 'Зберегти'),
        // iPhone'da video Fotograflar'a degil Dosyalar'a iner (tarihi yenilenmiyor).
        videoIcon: toPhotos ? 'fa-solid fa-download' : undefined,
        videoLabel: toPhotos ? textOr('guest.save.save', 'Save', 'Зберегти') : undefined,
        onClick: (id) => { const u = uploads.find(x => x.uid === id); if (u) saveOne(u); },
      },
    ];
    photoViewerState.currentIndex = index >= 0 ? index : 0;
    photoViewerState.open = true;
  };

  const handleDownloadAll = async () => {
    if (!album || downloading) return;
    setDownloading(true);
    setDownloadError('');
    try {
      await guestDownloadAlbumZip(album.uid, `${album.name || 'album'}.zip`);
    } catch (err) {
      console.error('[guest-album] zip failed', err);
      setDownloadError(textOr('guest.album.downloadFailed', 'Download failed. Please try again.', 'Не вдалося зберегти. Спробуйте ще раз.'));
    } finally {
      setDownloading(false);
    }
  };

  // --- Etkinlik kapisi (participant/index.tsx ile ayni kurallar)
  if (event.uid && (!event.activation_date || !event.active_until)) {
    return <V2GuestGate state="not-started" event={event} theme={theme} />;
  }
  if (event.uid && event.activation_date && event.active_until) {
    const now = Date.now();
    const start = new Date(event.activation_date + (event.activation_date.includes('Z') || event.activation_date.includes('+') ? '' : 'Z')).getTime();
    const end = new Date(event.active_until + (event.active_until.includes('Z') || event.active_until.includes('+') ? '' : 'Z')).getTime();
    if (now < start) return <V2GuestGate state="not-started" event={event} theme={theme} />;
    if (now >= end) return <V2GuestGate state="ended" event={event} theme={theme} />;
  }

  if (showPackageLimitError) {
    return (
      <GuestAccessErrorScreen
        title={textOr('guest.limitReachedTitle', 'Participant limit reached', 'Ліміт учасників вичерпано')}
        message={textOr('guest.limitReachedDescription', 'This event has reached the new participant limit.', 'Для цієї події вичерпано ліміт нових учасників.')}
        actionText={textOr('guest.contactSupport', 'Contact help center', 'Звʼязатися з підтримкою')}
        actionHref="/contact"
        theme={theme}
      />
    );
  }

  if (eventClosedMessage) {
    return (
      <GuestAccessErrorScreen
        title={textOr('guestAccessError.eventClosedTitle', 'This event is closed', 'Цю подію закрито')}
        message={eventClosedMessage}
        actionText={textOr('guestAccessError.eventClosedAction', 'Go to home', 'На головну')}
        actionHref="/"
        theme={theme}
      />
    );
  }

  if (status === 'closed') {
    return (
      <GuestAccessErrorScreen
        title={textOr('guest.album.closedTitle', 'This album is not available', 'Цей альбом недоступний')}
        message={textOr('guest.album.closedMessage', 'The host has closed this album.', 'Організатор закрив цей альбом.')}
        actionText={textOr('guest.album.backToEvent', 'Back to event', 'Назад до події')}
        actionHref={`/guest/${packedUid}`}
        theme={theme}
      />
    );
  }

  if (status === 'failed') {
    return (
      <GuestAccessErrorScreen
        title={textOr('guestAccessError.loadFailedTitle', 'Could not load the event', 'Не вдалося завантажити подію')}
        message={textOr('guestAccessError.loadFailedMessage', 'Something went wrong while loading this page. Please check your connection and try again.', 'Під час завантаження сторінки сталася помилка. Перевірте зʼєднання та спробуйте ще раз.')}
        actionText={textOr('guestAccessError.loadFailedAction', 'Try again', 'Спробувати ще раз')}
        onActionClick={() => { setStatus('loading'); bootstrap(); }}
        theme={theme}
      />
    );
  }

  if (status === 'passcode') {
    return (
      <div className="guest-album-lock" style={theme}>
        <V2Header />
        <main className="guest-album-lock-main">
          <form className="guest-album-lock-card" onSubmit={handlePasscodeSubmit}>
            <div className="guest-album-lock-icon"><i className="fa-solid fa-lock" /></div>
            <h1 className="guest-album-lock-title">{textOr('guest.album.passcodeTitle', 'Enter passcode', 'Введіть пароль')}</h1>
            <p className="guest-album-lock-text">{textOr('guest.album.passcodeMessage', 'This album is protected. Ask the host for the passcode.', 'Цей альбом захищено. Запитайте пароль у організатора.')}</p>
            <input
              ref={passcodeRef}
              type="text"
              className="guest-album-lock-input"
              placeholder={textOr('guest.album.passcodePlaceholder', 'Passcode', 'Пароль')}
              autoComplete="off"
              autoFocus
              maxLength={32}
              disabled={passcodeBusy}
            />
            {passcodeError && <p className="guest-album-lock-error">{passcodeError}</p>}
            <button type="submit" className="guest-album-btn primary" disabled={passcodeBusy} style={{ justifyContent: 'center' }}>
              <i className="fa-solid fa-unlock" />
              {textOr('guest.album.passcodeSubmit', 'Open album', 'Відкрити альбом')}
            </button>
            <Link to={`/guest/${packedUid}`} className="guest-album-back" style={{ margin: '0 auto' }}>
              <i className="fa-solid fa-arrow-left" />
              {textOr('guest.album.backToEvent', 'Back to event', 'Назад до події')}
            </Link>
          </form>
        </main>
        <V2Footer />
      </div>
    );
  }

  if (status === 'loading' || !album) {
    return <div className="guest-uploads" style={defaultGuestTheme}><V2Header /></div>;
  }

  const cover = albumCoverUrl(album);
  const albumDate = formatAlbumDate(album.album_date);
  const canDownloadAll = galleryVisible && album.guest_download_all;

  return (
    <div className="guest-uploads" style={{ ...theme, fontFamily: fonts.find(f => f.id === event.settings?.font)?.fontFamily }}>
      <PhotoViewerModal />
      {saveNote && (
        <div className={`guest-album-toast${selectMode ? ' raised' : ''}`} role="status">
          <i className="fa-solid fa-circle-info" />
          <span>{saveNote}</span>
        </div>
      )}
      {/* AM-12: secim cubugu; sayfa kaydirilirken de altta kalir. */}
      {selectMode && (
        <div className="guest-album-selectbar" role="region" aria-label={textOr('guest.select.select', 'Select', 'Вибрати')}>
          <div className="guest-album-selectbar-info">
            <strong>{textOr('guest.select.count', '{{count}} selected', 'Вибрано: {{count}}', { count: selection.size })}</strong>
            <button type="button" className="guest-album-selectbar-link" onClick={toggleAllShown} disabled={batch?.phase === 'working'}>
              {allShownSelected
                ? textOr('guest.select.none', 'Deselect all', 'Зняти вибір')
                : textOr('guest.select.allShown', 'Select all shown', 'Вибрати всі показані')}
            </button>
          </div>
          <div className="guest-album-selectbar-actions">
            <button type="button" className="guest-album-btn secondary" onClick={exitSelect} disabled={batch?.phase === 'working'}>
              {textOr('guest.select.cancel', 'Cancel', 'Скасувати')}
            </button>
            <button type="button" className={`guest-album-btn primary${batch?.phase === 'ready' ? ' is-ready' : ''}`} onClick={saveSelection} disabled={selection.size === 0 || batch?.phase === 'working'}>
              <i className={`fa-solid ${batch?.phase === 'working' ? 'fa-spinner fa-spin' : selectionToPhotos() ? 'fa-arrow-up-from-bracket' : 'fa-download'}`} />
              {selectionButtonText()}
            </button>
          </div>
        </div>
      )}
      <GuestUploadModal
        ref={uploadModalRef}
        packedUid={packedUid || ''}
        albums={[album]}
        initialAlbumUid={album.uid}
        lockAlbum
        participantUid={participantUid}
        initialUploaderName={participantName}
        onUploaderNameUpdate={setParticipantName}
        onUploadComplete={handleUploadComplete}
      />
      <V2Header />

      <header className="guest-album-header">
        <div className="guest-album-header-container">
          <Link to={`/guest/${packedUid}`} className="guest-album-back">
            <i className="fa-solid fa-arrow-left" />
            {event.name || textOr('guest.album.backToEvent', 'Back to event', 'Назад до події')}
          </Link>

          <div className="guest-album-hero">
            <div className={`guest-album-cover${cover ? '' : ' empty'}`}>
              {cover
                ? <img src={cover} alt={album.name} />
                : <div className="guest-album-cover-placeholder"><i className="fa-regular fa-images" /></div>}
            </div>
            <div className="guest-album-info">
              <h1 className="guest-album-title">{album.name}</h1>
              {(albumDate || album.location) && (
                <div className="guest-album-meta">
                  {albumDate && <span><i className="fa-regular fa-calendar" />{albumDate}</span>}
                  {album.location && <span><i className="fa-solid fa-location-dot" />{album.location}</span>}
                </div>
              )}
              <div className="guest-album-actions">
                {album.guest_upload ? (
                  <FileInput onFile={(file) => uploadModalRef.current?.addFiles([file])} multiple accept="image/*,video/*">
                    <button type="button" className="guest-album-btn primary">
                      <i className="fa-solid fa-camera-retro" />
                      {textOr('guest.album.uploadHere', 'Upload to this album', 'Додати фото в альбом')}
                    </button>
                  </FileInput>
                ) : (
                  // v2: yuklemesi kapali album gizlenmiyor, yalnizca yukleme kapaniyor.
                  <span className="guest-album-btn secondary guest-album-btn-static">
                    <i className="fa-solid fa-lock" />
                    {textOr('guest.album.uploadsClosed', 'Uploads are closed for this album', 'Завантаження в цей альбом закрито')}
                  </span>
                )}
                {canDownloadAll && (
                  <button type="button" className="guest-album-btn secondary" onClick={handleDownloadAll} disabled={downloading}>
                    <i className={`fa-solid ${downloading ? 'fa-spinner fa-spin' : 'fa-file-zipper'}`} />
                    {downloading
                      ? textOr('guest.album.downloading', 'Preparing your download…', 'Готуємо файли…')
                      : textOr('guest.album.downloadAll', 'Download all', 'Зберегти на пристрій')}
                  </button>
                )}
              </div>
              {/* AM-06: sinir yuklemeye baslamadan gorunsun. */}
              {album.guest_upload && (
                <p className="guest-album-upload-limit">{textOr('guest.upload.maxPerUpload', 'You can upload up to {{max}} files at a time.', 'За один раз ви можете завантажити до {{max}} файлів.', { max: MAX_FILES_PER_UPLOAD })}</p>
              )}
              {/* AM-16 / Fatih 4 Aralik: iPhone'da fotograf Fotograflar'a (tarihi yenilenmis, en ustte), video ve ZIP Dosyalar > Indirilenler'e. */}
              {canDownloadAll && isAppleMobile() && (
                <p className="guest-album-zip-note">{textOr('guest.save.zipIos', 'On iPhone, photos are saved to Photos and appear at the top. Videos and ZIP files go to the Files app, in Downloads.', 'На iPhone фото зберігаються у «Фото» і з’являються першими. Відео та ZIP-архіви потрапляють у застосунок «Файли», у папку «Завантаження».')}</p>
              )}
              {downloadError && <p className="guest-album-lock-error">{downloadError}</p>}
              {!galleryVisible && (
                <p className="guest-album-note">
                  <i className="fa-solid fa-eye-slash" />
                  {textOr('guest.album.viewOnlyHost', 'Photos in this album are visible only to the host.', 'Фото в цьому альбомі бачить лише організатор.')}
                </p>
              )}
              {/* AM-00: aciklama butonlarin altinda; uzunsa mobilde butonu ekran disina itiyordu. */}
              {album.description && (
                <div className="guest-album-desc-wrap">
                  <p ref={descRef} className={`guest-album-desc${descExpanded ? '' : ' clamped'}`}>{album.description}</p>
                  {(descOverflows || descExpanded) && (
                    <button type="button" className="guest-album-desc-toggle" onClick={() => setDescExpanded(v => !v)}>
                      {descExpanded
                        ? textOr('guest.album.readLess', 'Show less', 'Згорнути')
                        : textOr('guest.album.readMore', 'Show more', 'Більше')}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {galleryVisible && (
        <main className="guest-uploads-main">
          <div className="guest-uploads-main-container">
            <div className="guest-uploads-filter-bar">
              <div className="guest-uploads-filter-tabs">
                <button className={`guest-uploads-filter-tab ${filter === 'all' ? 'active' : ''}`} onClick={() => changeFilter('all')}>
                  {t('guestUploads.allMedia')}
                </button>
                <button className={`guest-uploads-filter-tab ${filter === 'photo' ? 'active' : ''}`} onClick={() => changeFilter('photo')}>
                  {t('guestUploads.photos')}
                </button>
                <button className={`guest-uploads-filter-tab ${filter === 'video' ? 'active' : ''}`} onClick={() => changeFilter('video')}>
                  {t('guestUploads.videos')}
                </button>
              </div>
              <div className="guest-album-sort">
                <button type="button" className={sort === 'newest' ? 'active' : ''} onClick={() => changeSort('newest')}>
                  {textOr('guest.album.sortNewest', 'Newest', 'Спочатку нові')}
                </button>
                <button type="button" className={sort === 'oldest' ? 'active' : ''} onClick={() => changeSort('oldest')}>
                  {textOr('guest.album.sortOldest', 'Oldest', 'Спочатку старі')}
                </button>
                <button type="button" className={sort === 'type' ? 'active' : ''} onClick={() => changeSort('type')}>
                  {textOr('guest.album.sortByType', 'Photos first', 'Спочатку фото')}
                </button>
                {uploads.length > 0 && (
                  <button
                    type="button"
                    className={`guest-album-select-toggle${selectMode ? ' active' : ''}`}
                    onClick={() => (selectMode ? exitSelect() : setSelectMode(true))}
                  >
                    <i className={`fa-solid ${selectMode ? 'fa-xmark' : 'fa-check-double'}`} />
                    {selectMode ? textOr('guest.select.cancel', 'Cancel', 'Скасувати') : textOr('guest.select.select', 'Select', 'Вибрати')}
                  </button>
                )}
              </div>
            </div>

            <div className="guest-uploads-grid" style={uploads.length === 0 ? { columnCount: 1 } : {}}>
              {uploads.length === 0 ? (
                <div className="guest-uploads-empty">
                  <div className="guest-uploads-empty-icon"><i className="fa-solid fa-images" /></div>
                  <h3 className="guest-uploads-empty-title">{textOr('guest.album.empty', 'No photos yet. Be the first to share!', 'Ще немає фото. Будьте першим!')}</h3>
                </div>
              ) : (
                uploads.map((upload) => (
                  <MediaCard
                    key={upload.uid}
                    uploaderName={uploaderName(upload)}
                    uploadEntry={upload}
                    onFullscreen={() => openPhotoViewer(upload.uid)}
                    selectable={selectMode}
                    selected={selection.has(upload.uid)}
                    onSelectToggle={() => toggleSelect(upload)}
                    actions={[
                      { variant: 'icontext', text: '', icon: savesToPhotos() && isPhotoFile(upload.value) ? 'fa-solid fa-arrow-up-from-bracket' : 'fa-solid fa-download', title: savesToPhotos() && isPhotoFile(upload.value) ? textOr('guest.save.toPhotos', 'Save to Photos', 'Зберегти у Фото') : textOr('guest.album.download', 'Download', 'Зберегти'), onClick: () => saveOne(upload) },
                    ]}
                  />
                ))
              )}
            </div>

            {hasMore && (
              <div className="guest-uploads-load-more">
                <button className="guest-uploads-load-more-btn" onClick={loadMore} disabled={loadingMore}>
                  <i className={`fa-solid ${loadingMore ? 'fa-spinner fa-spin' : 'fa-arrows-rotate'}`} />
                  {t('guestUploads.loadMoreMemories')}
                </button>
              </div>
            )}
            {selectMode && <div className="guest-album-selectbar-spacer" aria-hidden="true" />}
          </div>
        </main>
      )}

      <V2Footer />
    </div>
  );
}

export default ParticipantAlbum;

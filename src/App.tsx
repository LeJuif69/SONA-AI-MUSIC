import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Compass,
  Cpu,
  Dices,
  Download,
  Heart,
  Home,
  Library,
  Loader2,
  LogIn,
  LogOut,
  Menu,
  Music,
  Pause,
  Play,
  Plus,
  Search,
  SkipBack,
  SkipForward,
  Sliders,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { audioEngine, type StemMuteState } from './audio/audioEngine';
import { AudioVisualizer } from './components/AudioVisualizer';
import { createDefaultStudioProject, trackToStudioProject } from './lib/studioProject';

const CreateView = lazy(() => import('./components/CreateView').then((mod) => ({ default: mod.CreateView })));
const EnginesView = lazy(() => import('./components/EnginesView').then((mod) => ({ default: mod.EnginesView })));
const StudioView = lazy(() => import('./components/StudioView').then((mod) => ({ default: mod.StudioView })));
const TrackDetailDrawer = lazy(() => import('./components/TrackDetailDrawer').then((mod) => ({ default: mod.TrackDetailDrawer })));
import { COVER_ASSETS, SHOWCASE_TRACKS } from './data/showcaseTracks';
import {
  auth,
  deleteUserTrack,
  fetchLikedTrackIds,
  fetchPublicTracks,
  fetchUserStudioProjects,
  fetchUserTracks,
  saveStudioProjectToFirestore,
  saveTrackToFirestore,
  setGeneratedAudioVisibility,
  signInWithGoogle,
  signOutUser,
  testFirestoreConnection,
  toggleTrackLike,
  upsertUserProfile,
} from './lib/firebase';
import { listVoiceProfiles } from './lib/voiceVault';
import type { AppLanguage, AppView, StudioProject, TrackRecord, VoiceIdentityProfile } from './types/music';

const QUICK_PROMPTS_FR = [
  'Synthwave nocturne analogique avec basse profonde et arpèges chaleureux à 118 BPM',
  'Afrobeats ensoleillé avec guitare électrique douce, percussions légères et nappes chaudes',
  'Neo-Soul lo-fi feutré avec piano électrique Rhodes et batterie swing lente',
  'Electro Pop dynamique avec refrain lumineux et clap stéréo à 124 BPM',
];

const QUICK_PROMPTS_EN = [
  'Midnight analog synthwave with deep sub bass and warm arpeggios at 118 BPM',
  'Sunlit Afrobeats with soft electric guitar, crisp shakers and warm pads',
  'Intimate Neo-Soul lo-fi with vintage Rhodes chords and relaxed swing drums',
  'Dynamic Electro Pop with bright chorus synths and crisp stereo claps at 124 BPM',
];

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem.toString().padStart(2, '0')}`;
}

function JameurLogo({ className = '' }: { className?: string }) {
  return (
    <span
      className={`jameur-logo-lockup ${className}`}
      role="img"
      aria-label="JAMEUR — AI Music Production Studio — La musique prend vie."
    >
      <img className="jameur-logo-image" src="/jameur-logo.png?v=2" alt="" />
      <svg className="jameur-logo-wave" viewBox="0 0 1536 1024" preserveAspectRatio="none" aria-hidden="true">
        <rect className="jameur-wave-bar jameur-wave-bar-1" x="578" y="298" width="17" height="31" rx="8.5" />
        <rect className="jameur-wave-bar jameur-wave-bar-2" x="610" y="278" width="17" height="64" rx="8.5" />
        <rect className="jameur-wave-bar jameur-wave-bar-3" x="643" y="263" width="18" height="92" rx="9" />
        <rect className="jameur-wave-bar jameur-wave-bar-4" x="675" y="220" width="18" height="160" rx="9" />
        <rect className="jameur-wave-bar jameur-wave-bar-5" x="708" y="263" width="18" height="88" rx="9" />
        <rect className="jameur-wave-bar jameur-wave-bar-6" x="741" y="290" width="17" height="39" rx="8.5" />
      </svg>
    </span>
  );
}

export default function App() {
  const [language, setLanguage] = useState<AppLanguage>('fr');
  const [view, setView] = useState<AppView>('home');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Auth & Cloud State
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  // Tracks & Projects State
  const [userTracks, setUserTracks] = useState<TrackRecord[]>(() => {
    try {
      const raw = localStorage.getItem('sona_guest_tracks');
      return raw ? (JSON.parse(raw) as TrackRecord[]) : [];
    } catch {
      return [];
    }
  });
  const [publicTracks, setPublicTracks] = useState<TrackRecord[]>([]);
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set());
  const [studioProjects, setStudioProjects] = useState<StudioProject[]>([]);
  const [activeProject, setActiveProject] = useState<StudioProject>(() => {
    try {
      const raw = localStorage.getItem('sona_guest_project');
      return raw ? (JSON.parse(raw) as StudioProject) : createDefaultStudioProject('guest');
    } catch {
      return createDefaultStudioProject('guest');
    }
  });

  // Search & Filter
  const [searchQuery, setSearchQuery] = useState('');
  const [genreFilter, setGenreFilter] = useState<string>('all');

  // Quick Home Creator
  const [quickPrompt, setQuickPrompt] = useState('');
  const [quickGenerating, setQuickGenerating] = useState(false);
  const [createInitialPrompt, setCreateInitialPrompt] = useState('');
  const [globalNotice, setGlobalNotice] = useState('');

  // Playback & Transport
  const [activeTrack, setActiveTrack] = useState<TrackRecord | null>(SHOWCASE_TRACKS[0]);
  const [playback, setPlayback] = useState({ isPlaying: false, currentTime: 0, duration: 32, currentStep: 0 });
  const [volume, setVolume] = useState(0.85);
  const [stemMutes, setStemMutes] = useState<StemMuteState>({
    drums: false,
    bass: false,
    chords: false,
    melody: false,
    vocals: false,
  });
  const [inspectedTrack, setInspectedTrack] = useState<TrackRecord | null>(null);
  const [selectedVoiceProfile, setSelectedVoiceProfile] = useState<VoiceIdentityProfile | null>(null);

  const isFr = language === 'fr';

  // Boot Firestore connection check, local voice vault & auth listener
  useEffect(() => {
    void testFirestoreConnection();
    void listVoiceProfiles().then((list) => {
      if (list.length > 0) setSelectedVoiceProfile(list[0]);
    });

    const unsubAuth = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        try {
          await upsertUserProfile(nextUser, language);
          const [mine, projects] = await Promise.all([
            fetchUserTracks(nextUser.uid),
            fetchUserStudioProjects(nextUser.uid),
          ]);
          setUserTracks(mine);
          setStudioProjects(projects);
          if (projects.length > 0 && activeProject.ownerId === 'guest') {
            setActiveProject(projects[0]);
          }
        } catch (err) {
          console.error('Error loading user workspace:', err);
        }
      }
    });

    return unsubAuth;
  }, []);

  // Load public Explore feed
  useEffect(() => {
    fetchPublicTracks()
      .then((tracks) => setPublicTracks(tracks))
      .catch(() => {
        // Fallback silently to curated showcase tracks when offline/empty
      });
  }, []);

  // Sync likes for signed-in user
  useEffect(() => {
    if (!authReady || !user) {
      setLikedIds(new Set());
      return;
    }
    const firestoreTrackIds = publicTracks.map((t) => t.id);
    if (firestoreTrackIds.length === 0) return;
    fetchLikedTrackIds(user.uid, firestoreTrackIds)
      .then((set) => setLikedIds(set))
      .catch(() => {});
  }, [authReady, user, publicTracks]);

  // Subscribe to Web Audio transport updates
  useEffect(() => {
    return audioEngine.subscribe((st) => setPlayback(st));
  }, []);

  useEffect(() => {
    audioEngine.setVolume(volume);
  }, [volume]);

  useEffect(() => {
    audioEngine.setStemMutes(stemMutes);
  }, [stemMutes]);

  // Debounced local auto-save for Studio project drafts (never loses work on refresh)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const lightweight: StudioProject = {
          ...activeProject,
          tracks: activeProject.tracks.map((ch) => ({ ...ch, audioDataUrl: undefined })),
        };
        localStorage.setItem('sona_guest_project', JSON.stringify(lightweight));
      } catch {
        // ignore quota errors
      }
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [activeProject]);

  const allExploreTracks = useMemo(() => {
    const map = new Map<string, TrackRecord>();
    [...publicTracks, ...SHOWCASE_TRACKS].forEach((t) => map.set(t.id, t));
    const list = Array.from(map.values());

    return list.filter((t) => {
      const matchesGenre = genreFilter === 'all' || t.genre.toLowerCase().includes(genreFilter.toLowerCase());
      const q = searchQuery.trim().toLowerCase();
      const matchesSearch =
        !q ||
        t.title.toLowerCase().includes(q) ||
        t.genre.toLowerCase().includes(q) ||
        t.authorName.toLowerCase().includes(q) ||
        t.prompt.toLowerCase().includes(q);
      return matchesGenre && matchesSearch;
    });
  }, [publicTracks, genreFilter, searchQuery]);

  const filteredUserTracks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return userTracks;
    return userTracks.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.genre.toLowerCase().includes(q) ||
        t.prompt.toLowerCase().includes(q)
    );
  }, [userTracks, searchQuery]);

  const handlePlayTrack = (track: TrackRecord) => {
    if (activeTrack?.id === track.id && playback.isPlaying) {
      audioEngine.pause();
      return;
    }
    setActiveTrack(track);
    void audioEngine.playTrack(track, 0);
  };

  const handleTrackCreated = async (track: TrackRecord) => {
    setUserTracks((prev) => [track, ...prev]);
    if (user?.emailVerified) {
      await saveTrackToFirestore(track);
    } else {
      try {
        const next = [track, ...userTracks].slice(0, 20);
        localStorage.setItem('sona_guest_tracks', JSON.stringify(next));
      } catch {
        // ignore storage quota
      }
    }
  };

  const handleQuickHomeCreate = async () => {
    if (!quickPrompt.trim()) {
      setView('create');
      return;
    }
    setQuickGenerating(true);
    setGlobalNotice('');
    try {
      const res = await fetch('/api/music/compose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: quickPrompt.trim(),
          language,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erreur de génération.');
      const comp = data.composition;
      const now = Date.now();
      const newTrack: TrackRecord = {
        id: `trk_${now}_${Math.random().toString(36).slice(2, 6)}`,
        ownerId: user?.uid || 'local_guest',
        authorName: user?.displayName || 'Créateur',
        title: comp.title,
        prompt: quickPrompt.trim(),
        genre: comp.genre,
        mood: comp.mood,
        bpm: comp.bpm,
        musicalKey: comp.musicalKey,
        durationSec: comp.durationSec,
        lyrics: comp.lyrics || '',
        coverUrl: COVER_ASSETS.midnightSynth,
        isPublic: false,
        likesCount: 0,
        playsCount: 0,
        arrangement: {
          sections: comp.sections,
          synthPreset: comp.synthPreset,
          arrangementNotes: comp.arrangementNotes,
        },
        createdAtMs: now,
        updatedAtMs: now,
      };
      await handleTrackCreated(newTrack);
      setActiveTrack(newTrack);
      void audioEngine.playTrack(newTrack, 0);
      setInspectedTrack(newTrack);
      setQuickPrompt('');
    } catch (err) {
      setGlobalNotice(err instanceof Error ? err.message : 'Erreur lors de la création.');
    } finally {
      setQuickGenerating(false);
    }
  };

  const handleOpenInStudio = (track: TrackRecord) => {
    audioEngine.stop();
    const proj = trackToStudioProject(track, user?.uid || 'guest');
    setActiveProject(proj);
    setInspectedTrack(null);
    setView('studio');
  };

  const handleExportWav = async (track: TrackRecord) => {
    const blob = await audioEngine.exportTrackToWav(track);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${track.title.replace(/[^a-zA-Z0-9_-]/g, '_')}.wav`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleToggleLike = async (track: TrackRecord) => {
    const isShowcase = track.id.startsWith('showcase_');
    const currentlyLiked = likedIds.has(track.id);
    if (isShowcase) {
      setLikedIds((prev) => {
        const next = new Set(prev);
        if (currentlyLiked) next.delete(track.id);
        else next.add(track.id);
        return next;
      });
      return;
    }
    if (!user) {
      setGlobalNotice(isFr ? 'Connectez-vous avec Google pour enregistrer vos likes.' : 'Sign in to like tracks.');
      return;
    }
    await toggleTrackLike(track.id, currentlyLiked);
    setLikedIds((prev) => {
      const next = new Set(prev);
      if (currentlyLiked) next.delete(track.id);
      else next.add(track.id);
      return next;
    });
    setPublicTracks((prev) =>
      prev.map((t) =>
        t.id === track.id ? { ...t, likesCount: Math.max(0, t.likesCount + (currentlyLiked ? -1 : 1)) } : t
      )
    );
  };

  const handleTogglePublish = async (track: TrackRecord) => {
    if (!user?.emailVerified) {
      setGlobalNotice(isFr ? 'Connectez-vous avec un compte vérifié pour publier dans Explorer.' : 'Sign in with a verified account to publish.');
      return;
    }
    const updated: TrackRecord = { ...track, isPublic: !track.isPublic, updatedAtMs: Date.now() };
    await setGeneratedAudioVisibility(updated, updated.isPublic);
    await saveTrackToFirestore(updated);
    setUserTracks((prev) => prev.map((t) => (t.id === track.id ? updated : t)));
    setInspectedTrack(updated);
    const refreshed = await fetchPublicTracks();
    setPublicTracks(refreshed);
  };

  const handleDeleteTrack = async (track: TrackRecord) => {
    setUserTracks((prev) => prev.filter((t) => t.id !== track.id));
    if (user) {
      await deleteUserTrack(track.id);
    } else {
      localStorage.setItem(
        'sona_guest_tracks',
        JSON.stringify(userTracks.filter((t) => t.id !== track.id))
      );
    }
    if (inspectedTrack?.id === track.id) setInspectedTrack(null);
  };

  const handleSaveStudioProject = async (project: StudioProject) => {
    setStudioProjects((prev) => {
      const others = prev.filter((p) => p.id !== project.id);
      return [project, ...others];
    });
    if (user) {
      await saveStudioProjectToFirestore(project);
    } else {
      localStorage.setItem('sona_guest_project', JSON.stringify(project));
    }
  };

  const handleAuthAction = async () => {
    setAuthBusy(true);
    setGlobalNotice('');
    try {
      if (user) {
        await signOutUser();
        setUserTracks([]);
        setStudioProjects([]);
      } else {
        await signInWithGoogle();
      }
    } catch (err) {
      setGlobalNotice(err instanceof Error ? err.message : 'Erreur d’authentification.');
    } finally {
      setAuthBusy(false);
    }
  };

  const navItems: { id: AppView; label: string; icon: typeof Home }[] = [
    { id: 'home', label: isFr ? 'Accueil' : 'Home', icon: Home },
    { id: 'explore', label: isFr ? 'Explorer' : 'Explore', icon: Compass },
    { id: 'create', label: isFr ? 'Créer' : 'Create', icon: Music },
    { id: 'studio', label: 'Studio', icon: Sliders },
    { id: 'engines', label: isFr ? 'Moteurs IA' : 'AI Engines', icon: Cpu },
    { id: 'library', label: isFr ? 'Bibliothèque' : 'Library', icon: Library },
  ];

  const handlePrevNextTrack = (dir: -1 | 1) => {
    const pool = allExploreTracks.length > 0 ? allExploreTracks : SHOWCASE_TRACKS;
    if (pool.length === 0) return;
    const idx = pool.findIndex((t) => t.id === activeTrack?.id);
    const nextIdx = idx === -1 ? 0 : (idx + dir + pool.length) % pool.length;
    const target = pool[nextIdx];
    setActiveTrack(target);
    void audioEngine.playTrack(target, 0);
  };

  return (
    <div className="jameur-theme min-h-screen bg-[#111827] text-[#F5F5F2] flex flex-col">
      <div className="flex flex-1 min-h-0">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex w-60 shrink-0 flex-col justify-between bg-[#0f0f13] border-r border-white/[0.07] p-4 sticky top-0 h-screen">
          <div className="space-y-6">
            <div className="flex items-center justify-between px-2 pt-1">
              <button
                type="button"
                onClick={() => setView('home')}
                className="jameur-brand whitespace-nowrap shrink-0 cursor-pointer"
                aria-label="JAMEUR — AI Music Production Studio"
              >
                <JameurLogo />
              </button>
              <button
                type="button"
                onClick={() => setLanguage(language === 'fr' ? 'en' : 'fr')}
                className="text-xs font-mono text-zinc-400 hover:text-white px-2 py-1 rounded bg-white/[0.04] border border-white/[0.06] cursor-pointer"
              >
                {language.toUpperCase()}
              </button>
            </div>

            <nav className="space-y-1" aria-label="Navigation principale">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = view === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setView(item.id)}
                    className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-white/[0.11] text-white'
                        : 'text-zinc-400 hover:text-white hover:bg-white/[0.04]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Account Footer in Sidebar */}
          <div className="space-y-3 pt-4 border-t border-white/[0.07]">
            {user ? (
              <div className="flex items-center justify-between gap-2 px-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  {user.photoURL ? (
                    <img
                      src={user.photoURL}
                      alt={user.displayName || 'Profil'}
                      referrerPolicy="no-referrer"
                      className="w-7 h-7 rounded-full object-cover shrink-0"
                    />
                  ) : (
                    <div className="w-7 h-7 rounded-full bg-orange-500/20 text-orange-300 flex items-center justify-center text-xs font-semibold shrink-0">
                      {(user.displayName || user.email || 'U')[0].toUpperCase()}
                    </div>
                  )}
                  <span className="text-xs font-medium text-zinc-200 truncate">
                    {user.displayName || user.email?.split('@')[0]}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleAuthAction}
                  disabled={authBusy}
                  title={isFr ? 'Déconnexion' : 'Sign out'}
                  className="text-zinc-400 hover:text-white p-1.5 rounded-lg hover:bg-white/[0.06] cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleAuthAction}
                disabled={authBusy}
                className="w-full flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.08] text-xs font-medium text-white transition-colors cursor-pointer"
              >
                {authBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <LogIn className="w-3.5 h-3.5" />}
                {isFr ? 'Connexion Google' : 'Sign in with Google'}
              </button>
            )}
          </div>
        </aside>

        {/* Mobile Drawer Nav */}
        {mobileNavOpen && (
          <div className="fixed inset-0 z-50 lg:hidden bg-black/70 flex" onClick={() => setMobileNavOpen(false)}>
            <aside
              className="w-64 bg-[#0f0f13] h-full p-5 flex flex-col justify-between border-r border-white/10"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="space-y-6">
                <div className="flex items-center justify-between">
                  <JameurLogo className="jameur-logo-lockup-drawer" />
                  <button
                    type="button"
                    onClick={() => setMobileNavOpen(false)}
                    className="p-1.5 text-zinc-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <nav className="space-y-1">
                  {navItems.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setView(item.id);
                          setMobileNavOpen(false);
                        }}
                        className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium cursor-pointer ${
                          view === item.id ? 'bg-white/[0.11] text-white' : 'text-zinc-400'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </nav>
              </div>
              <button
                type="button"
                onClick={handleAuthAction}
                className="w-full py-2.5 px-3 rounded-xl bg-white/[0.08] text-xs font-medium text-white cursor-pointer"
              >
                {user ? (isFr ? 'Déconnexion' : 'Sign out') : isFr ? 'Connexion Google' : 'Google Sign in'}
              </button>
            </aside>
          </div>
        )}

        {/* Main Viewport */}
        <div className="flex-1 flex flex-col min-w-0 pb-24">
          {/* Top Bar */}
          <header className="flex items-center justify-between gap-4 px-6 py-4 border-b border-white/[0.06] bg-[#0b0b0d]/90 backdrop-blur-md sticky top-0 z-30">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                className="lg:hidden p-2 rounded-lg bg-white/[0.06] text-zinc-200 cursor-pointer"
                aria-label="Menu"
              >
                <Menu className="w-4 h-4" />
              </button>
              <JameurLogo className="jameur-logo-lockup-mobile lg:hidden" />
            </div>

            <div className="flex items-center gap-3 flex-1 max-w-md ml-auto">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    if (view === 'home' && e.target.value.trim()) setView('explore');
                  }}
                  placeholder={isFr ? 'Rechercher un titre, genre...' : 'Search tracks, genres...'}
                  className="w-full bg-[#15151a] border border-white/[0.08] rounded-full pl-9 pr-4 py-1.5 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/25"
                />
              </div>

              <button
                type="button"
                onClick={() => setView('create')}
                className="px-4 py-2 rounded-lg bg-white text-black text-xs font-semibold hover:bg-zinc-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isFr ? 'Créer' : 'Create'}
              </button>
            </div>
          </header>

          {globalNotice && (
            <div className="mx-6 mt-4 px-4 py-2.5 bg-amber-500/10 border border-amber-500/30 rounded-xl text-xs text-amber-200 flex items-center justify-between gap-4">
              <span>{globalNotice}</span>
              <button type="button" onClick={() => setGlobalNotice('')} className="text-amber-300 hover:text-white cursor-pointer">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* View Switcher */}
          <main className="flex-1">
            {view === 'home' && (
              <div className="max-w-6xl mx-auto px-6 py-10 space-y-14">
                {/* JAMEUR focal creation prompt */}
                <section className="relative pt-4 pb-2">
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute left-1/2 top-0 -translate-x-1/2 w-[560px] h-[260px] rounded-full bg-orange-600/15 blur-[96px]"
                  />

                  <div className="relative max-w-2xl mx-auto text-center space-y-6">
                    <h1 className="font-display text-4xl sm:text-5xl font-semibold tracking-tight text-white [text-wrap:balance]">
                      {isFr ? 'Créez toute la musique que vous imaginez' : 'Make any song you can imagine'}
                    </h1>
                    <p className="jameur-tagline">{isFr ? 'La musique prend vie.' : 'Where Music Comes Alive.'}</p>

                    <div className="bg-[#18181d]/90 border border-white/[0.1] rounded-2xl p-3 space-y-3 text-left">
                      <textarea
                        rows={2}
                        value={quickPrompt}
                        onChange={(e) => setQuickPrompt(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            void handleQuickHomeCreate();
                          }
                        }}
                        placeholder={
                          isFr
                            ? 'Décrivez le morceau que vous voulez composer...'
                            : 'Describe the song you want to make...'
                        }
                        className="w-full bg-transparent px-2 pt-1 text-sm text-white placeholder:text-zinc-500 focus:outline-none resize-none"
                      />

                      <div className="flex items-center justify-between gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setCreateInitialPrompt(quickPrompt);
                            setView('create');
                          }}
                          title={isFr ? 'Options avancées' : 'Advanced options'}
                          className="w-9 h-9 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 flex items-center justify-center transition-colors cursor-pointer"
                        >
                          <Plus className="w-4 h-4" />
                        </button>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              const pool = isFr ? QUICK_PROMPTS_FR : QUICK_PROMPTS_EN;
                              setQuickPrompt(pool[Math.floor(Math.random() * pool.length)]);
                            }}
                            title={isFr ? 'Idée aléatoire' : 'Random prompt'}
                            className="w-9 h-9 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300 flex items-center justify-center transition-colors cursor-pointer"
                          >
                            <Dices className="w-4 h-4" />
                          </button>

                          <button
                            type="button"
                            disabled={quickGenerating}
                            onClick={handleQuickHomeCreate}
                            className="inline-flex items-center gap-2 px-5 py-2 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            {quickGenerating ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Music className="w-3.5 h-3.5" />
                            )}
                            {quickGenerating ? (isFr ? 'Composition...' : 'Creating...') : isFr ? 'Créer' : 'Create'}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </section>

                {/* Two Spotlight Cards (Suno reference bottom grid) */}
                <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="relative h-64 rounded-2xl overflow-hidden border border-white/[0.08] bg-[#141418] group">
                    <img
                      src={COVER_ASSETS.spotlightRemix}
                      alt="Remix studio"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/45 to-transparent" />
                    <div className="absolute inset-x-0 bottom-0 p-6 flex flex-col justify-end space-y-2.5">
                      <span className="text-xs font-medium text-orange-300">
                        {isFr ? 'Nouvelle fonctionnalité · Remix Multipiste' : 'New Feature · Multi-Track Remix'}
                      </span>
                      <div>
                        <h2 className="font-display text-xl font-semibold text-white">
                          {isFr ? 'Réinventez vos classiques.' : 'Remix your favorite styles.'}
                        </h2>
                        <p className="text-xs text-zinc-300 mt-0.5">
                          {isFr
                            ? 'Chargez un arrangement et modifiez chaque piste dans le Studio.'
                            : 'Load an arrangement and reshape every stem inside the Studio.'}
                        </p>
                      </div>
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={() => handleOpenInStudio(SHOWCASE_TRACKS[2])}
                          className="px-4 py-2 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200 transition-colors cursor-pointer"
                        >
                          {isFr ? 'Remixer maintenant' : 'Remix now'}
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="relative h-64 rounded-2xl overflow-hidden border border-white/[0.08] bg-[#141418] group">
                    <img
                      src={COVER_ASSETS.spotlightArtist}
                      alt="Devan Ibiza Spotlight"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/45 to-transparent" />
                    <div className="absolute inset-x-0 bottom-0 p-6 flex flex-col justify-end space-y-2.5">
                      <span className="text-xs font-medium text-amber-300">
                        {isFr ? 'Artiste à l’affiche · Devan Ibiza' : 'Artist Spotlight · Devan Ibiza'}
                      </span>
                      <div>
                        <h2 className="font-display text-xl font-semibold text-white">
                          Bless This Horizon
                        </h2>
                        <p className="text-xs text-zinc-300 mt-0.5">
                          {isFr ? 'Extrait de l’EP « Before They Knew »' : 'From the EP "Before They Knew"'}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => handleOpenInStudio(SHOWCASE_TRACKS[0])}
                          className="px-4 py-2 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200 transition-colors cursor-pointer"
                        >
                          {isFr ? 'Remixer' : 'Remix'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePlayTrack(SHOWCASE_TRACKS[0])}
                          className="px-4 py-2 rounded-full bg-black/60 text-white border border-white/20 text-xs font-medium hover:bg-black/80 transition-colors cursor-pointer"
                        >
                          {isFr ? 'Écouter' : 'Listen'}
                        </button>
                      </div>
                    </div>
                  </div>
                </section>

                {/* BandLab-inspired Editorial Showcase Split */}
                <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center border-y border-white/[0.07] py-10">
                  <div className="lg:col-span-6 space-y-5">
                    <h2 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-white [text-wrap:balance]">
                      {isFr ? "L'avenir de la musique. Ici aujourd'hui." : 'The future of music. Right here today.'}
                    </h2>
                    <p className="text-sm text-zinc-400 leading-relaxed max-w-lg">
                      {isFr
                        ? 'Composez avec l’intelligence artificielle, enregistrez votre voix, éditez vos lignes MIDI dans le Piano Roll et exportez un master WAV professionnel en un clic.'
                        : 'Compose with AI, record your vocals, shape MIDI in the Piano Roll, and export a studio-grade WAV master in one click.'}
                    </p>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setView('studio')}
                        className="px-6 py-2.5 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200 transition-colors cursor-pointer"
                      >
                        {isFr ? 'Commencer dans le Studio' : 'Open Studio DAW'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setView('create')}
                        className="px-5 py-2.5 rounded-full bg-white/[0.06] text-white border border-white/[0.1] text-xs font-medium hover:bg-white/[0.12] transition-colors cursor-pointer"
                      >
                        {isFr ? 'Atelier IA' : 'AI Composer'}
                      </button>
                    </div>
                  </div>

                  <div className="lg:col-span-6 flex justify-center lg:justify-end">
                    <div
                      className="w-full max-w-md aspect-[4/3] overflow-hidden"
                      style={{ clipPath: 'polygon(14% 0%, 100% 10%, 88% 100%, 0% 88%)' }}
                    >
                      <img
                        src={COVER_ASSETS.heroArtist}
                        alt={isFr ? 'Producteur écoutant sa session studio' : 'Music producer reviewing track'}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </div>
                  </div>
                </section>

                {/* Featured Playable Tracks */}
                <section className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-lg font-semibold text-white">
                      {isFr ? 'Sélections éditables' : 'Playable Highlights'}
                    </h2>
                    <button
                      type="button"
                      onClick={() => setView('explore')}
                      className="text-xs text-zinc-400 hover:text-white transition-colors cursor-pointer"
                    >
                      {isFr ? 'Tout explorer' : 'Explore all'}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                    {SHOWCASE_TRACKS.map((track) => {
                      const isThisPlaying = activeTrack?.id === track.id && playback.isPlaying;
                      return (
                        <div
                          key={track.id}
                          className="bg-[#131317] border border-white/[0.07] rounded-2xl overflow-hidden flex flex-col hover:border-white/[0.18] transition-colors"
                        >
                          <div className="relative aspect-square overflow-hidden bg-[#0e0e11]">
                            <img
                              src={track.coverUrl}
                              alt={track.title}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                            <button
                              type="button"
                              onClick={() => handlePlayTrack(track)}
                              aria-label={isThisPlaying ? 'Pause' : 'Play'}
                              className="absolute bottom-3 right-3 w-10 h-10 rounded-full bg-white text-black flex items-center justify-center shadow-lg hover:scale-105 transition-transform cursor-pointer"
                            >
                              {isThisPlaying ? (
                                <Pause className="w-4 h-4 fill-current" />
                              ) : (
                                <Play className="w-4 h-4 fill-current ml-0.5" />
                              )}
                            </button>
                          </div>
                          <div
                            className="p-4 space-y-1 cursor-pointer flex-1"
                            onClick={() => setInspectedTrack(track)}
                          >
                            <h3 className="text-sm font-semibold text-white truncate">{track.title}</h3>
                            <p className="text-xs text-zinc-400 truncate">{track.authorName}</p>
                            <p className="text-xs text-zinc-500 font-mono tabular-nums truncate pt-1">
                              {track.genre} · {track.bpm} BPM · {track.musicalKey}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              </div>
            )}

            {view === 'explore' && (
              <div className="max-w-6xl mx-auto px-6 py-8 space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-5">
                  <div>
                    <h1 className="font-display text-2xl font-semibold text-white">
                      {isFr ? 'Explorer les créations' : 'Explore Creations'}
                    </h1>
                    <p className="text-xs text-zinc-400 mt-1">
                      {isFr
                        ? 'Écoutez, isolez les stems ou ouvrez chaque morceau directement dans le Studio.'
                        : 'Listen, isolate stems, or open any composition directly inside the Studio.'}
                    </p>
                  </div>

                  <div className="flex items-center gap-1 p-1 bg-[#141418] border border-white/[0.08] rounded-lg overflow-x-auto">
                    {['all', 'Synthwave', 'Neo-Soul', 'Electro', 'Techno', 'Afrobeats'].map((g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => setGenreFilter(g)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          genreFilter === g ? 'bg-white text-black' : 'text-zinc-400 hover:text-white'
                        }`}
                      >
                        {g === 'all' ? (isFr ? 'Tous' : 'All') : g}
                      </button>
                    ))}
                  </div>
                </div>

                {allExploreTracks.length === 0 ? (
                  <div className="py-16 text-center text-sm text-zinc-500">
                    {isFr ? 'Aucun morceau ne correspond à votre recherche.' : 'No tracks match your search.'}
                  </div>
                ) : (
                  <div className="divide-y divide-white/[0.06] border border-white/[0.08] rounded-2xl bg-[#131317] overflow-hidden">
                    {allExploreTracks.map((track) => {
                      const isThisPlaying = activeTrack?.id === track.id && playback.isPlaying;
                      const isLiked = likedIds.has(track.id);
                      return (
                        <div
                          key={track.id}
                          className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-4 px-5 py-3.5 hover:bg-white/[0.02] transition-colors"
                        >
                          <div className="flex items-center gap-4 min-w-0 flex-1">
                            <button
                              type="button"
                              onClick={() => handlePlayTrack(track)}
                              className="w-10 h-10 rounded-full bg-white text-black flex items-center justify-center shrink-0 hover:scale-105 transition-transform cursor-pointer"
                            >
                              {isThisPlaying ? (
                                <Pause className="w-4 h-4 fill-current" />
                              ) : (
                                <Play className="w-4 h-4 fill-current ml-0.5" />
                              )}
                            </button>
                            <img
                              src={track.coverUrl}
                              alt={track.title}
                              referrerPolicy="no-referrer"
                              className="w-11 h-11 rounded-lg object-cover shrink-0 border border-white/10"
                            />
                            <div
                              className="min-w-0 cursor-pointer"
                              onClick={() => setInspectedTrack(track)}
                            >
                              <h3 className="text-sm font-semibold text-white truncate hover:underline">
                                {track.title}
                              </h3>
                              <p className="text-xs text-zinc-400 truncate">
                                {track.authorName} · {track.genre} · {track.bpm} BPM · {track.musicalKey}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleToggleLike(track)}
                              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs border cursor-pointer ${
                                isLiked
                                  ? 'bg-orange-500/20 border-orange-500/50 text-orange-300'
                                  : 'bg-[#1a1a20] border-white/[0.08] text-zinc-300 hover:text-white'
                              }`}
                            >
                              <Heart className={`w-3.5 h-3.5 ${isLiked ? 'fill-current' : ''}`} />
                              <span className="font-mono tabular-nums">{track.likesCount}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenInStudio(track)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1a1a20] border border-white/[0.08] text-xs text-zinc-200 hover:text-white cursor-pointer"
                            >
                              <Sliders className="w-3.5 h-3.5" />
                              Studio
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleExportWav(track)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1a1a20] border border-white/[0.08] text-xs text-zinc-200 hover:text-white cursor-pointer"
                              title="Exporter WAV"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {view === 'create' && (
              <Suspense fallback={<div className="py-20 text-center text-sm text-zinc-500">{isFr ? 'Chargement du studio…' : 'Loading studio…'}</div>}>
              <CreateView
                language={language}
                initialPrompt={createInitialPrompt}
                userDisplayName={user?.displayName || 'Créateur'}
                userUid={user?.uid || null}
                onTrackCreated={handleTrackCreated}
                onPlayTrack={handlePlayTrack}
                onOpenInStudio={handleOpenInStudio}
                onExportWav={handleExportWav}
              />
              </Suspense>
            )}

            {view === 'studio' && (
              <Suspense fallback={<div className="py-20 text-center text-sm text-zinc-500">{isFr ? 'Chargement du Studio…' : 'Loading Studio…'}</div>}>
              <StudioView
                language={language}
                project={activeProject}
                onUpdateProject={setActiveProject}
                onSaveProject={handleSaveStudioProject}
                savedProjects={studioProjects}
                onLoadProject={(proj) => {
                  audioEngine.stop();
                  setActiveProject(proj);
                }}
                selectedVoiceProfile={selectedVoiceProfile}
              />
              </Suspense>
            )}

            {view === 'engines' && (
              <Suspense fallback={<div className="py-20 text-center text-sm text-zinc-500">{isFr ? 'Chargement des moteurs…' : 'Loading engines…'}</div>}>
              <EnginesView
                language={language}
                selectedVoiceId={selectedVoiceProfile?.id || null}
                onSelectVoiceProfile={(p) => setSelectedVoiceProfile(p)}
              />
              </Suspense>
            )}

            {view === 'library' && (
              <div className="max-w-6xl mx-auto px-6 py-8 space-y-8">
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-5">
                  <div>
                    <h1 className="font-display text-2xl font-semibold text-white">
                      {isFr ? 'Votre Bibliothèque' : 'Your Library'}
                    </h1>
                    <p className="text-xs text-zinc-400 mt-1">
                      {user
                        ? isFr
                          ? `Synchronisée sur le cloud pour ${user.displayName || user.email}`
                          : `Cloud synced for ${user.displayName || user.email}`
                        : isFr
                          ? 'Mode session locale — connectez-vous avec Google pour sauvegarder dans le cloud.'
                          : 'Local session mode — sign in with Google to sync to the cloud.'}
                    </p>
                  </div>
                  {!user && (
                    <button
                      type="button"
                      onClick={handleAuthAction}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white text-black text-xs font-semibold hover:bg-zinc-200 cursor-pointer"
                    >
                      <LogIn className="w-3.5 h-3.5" />
                      {isFr ? 'Connexion Google' : 'Sign in with Google'}
                    </button>
                  )}
                </div>

                {filteredUserTracks.length === 0 ? (
                  <div className="bg-[#131317] border border-white/[0.08] rounded-2xl p-12 text-center space-y-4">
                    <h2 className="font-display text-lg font-medium text-white">
                      {isFr ? 'Aucun morceau enregistré pour le moment' : 'No saved tracks yet'}
                    </h2>
                    <p className="text-xs text-zinc-400 max-w-md mx-auto">
                      {isFr
                        ? 'Composez votre premier morceau dans l’atelier IA pour le retrouver ici avec ses pistes MIDI et ses paroles.'
                        : 'Compose your first track in the AI Composer to store it here with editable MIDI and lyrics.'}
                    </p>
                    <button
                      type="button"
                      onClick={() => setView('create')}
                      className="px-5 py-2.5 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200 cursor-pointer"
                    >
                      {isFr ? 'Créer un premier morceau' : 'Create first track'}
                    </button>
                  </div>
                ) : (
                  <div className="divide-y divide-white/[0.06] border border-white/[0.08] rounded-2xl bg-[#131317] overflow-hidden">
                    {filteredUserTracks.map((track) => {
                      const isThisPlaying = activeTrack?.id === track.id && playback.isPlaying;
                      return (
                        <div
                          key={track.id}
                          className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-4 px-5 py-3.5 hover:bg-white/[0.02]"
                        >
                          <div className="flex items-center gap-4 min-w-0 flex-1">
                            <button
                              type="button"
                              onClick={() => handlePlayTrack(track)}
                              className="w-9 h-9 rounded-full bg-white text-black flex items-center justify-center shrink-0 cursor-pointer"
                            >
                              {isThisPlaying ? (
                                <Pause className="w-4 h-4 fill-current" />
                              ) : (
                                <Play className="w-4 h-4 fill-current ml-0.5" />
                              )}
                            </button>
                            <img
                              src={track.coverUrl}
                              alt={track.title}
                              referrerPolicy="no-referrer"
                              className="w-11 h-11 rounded-lg object-cover shrink-0 border border-white/10"
                            />
                            <div
                              className="min-w-0 cursor-pointer"
                              onClick={() => setInspectedTrack(track)}
                            >
                              <h3 className="text-sm font-semibold text-white truncate hover:underline">
                                {track.title}
                              </h3>
                              <p className="text-xs text-zinc-400 truncate">
                                {track.genre} · {track.bpm} BPM · {track.musicalKey} ·{' '}
                                {track.isPublic ? (isFr ? 'Public' : 'Public') : isFr ? 'Privé' : 'Private'}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleOpenInStudio(track)}
                              className="px-3 py-1.5 rounded-lg bg-[#1a1a20] border border-white/[0.08] text-xs text-zinc-200 hover:text-white cursor-pointer"
                            >
                              Studio
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleExportWav(track)}
                              className="p-2 rounded-lg bg-[#1a1a20] border border-white/[0.08] text-zinc-300 hover:text-white cursor-pointer"
                              title="WAV"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteTrack(track)}
                              className="p-2 rounded-lg bg-[#1a1a20] border border-white/[0.08] text-zinc-400 hover:text-red-400 cursor-pointer"
                              title={isFr ? 'Supprimer' : 'Delete'}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </main>
        </div>
      </div>

      {/* Persistent Global Audio Transport Bar */}
      <footer className="fixed bottom-0 inset-x-0 z-40 h-[72px] bg-[#101014]/95 backdrop-blur-md border-t border-white/[0.08] px-4 sm:px-6 flex items-center justify-between gap-4">
        {/* Track Info */}
        <div
          className="flex items-center gap-3 min-w-0 w-48 sm:w-64 cursor-pointer"
          onClick={() => activeTrack && setInspectedTrack(activeTrack)}
        >
          {activeTrack ? (
            <>
              <img
                src={activeTrack.coverUrl}
                alt={activeTrack.title}
                referrerPolicy="no-referrer"
                className="w-11 h-11 rounded-lg object-cover border border-white/10 shrink-0"
              />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-white truncate">{activeTrack.title}</p>
                <p className="text-[11px] text-zinc-400 truncate">
                  {activeTrack.authorName} · {activeTrack.bpm} BPM
                </p>
              </div>
            </>
          ) : (
            <span className="text-xs text-zinc-500">{isFr ? 'Aucune piste active' : 'No active track'}</span>
          )}
        </div>

        {/* Center Controls & Scrubber */}
        <div className="flex flex-col items-center gap-1.5 flex-1 max-w-lg">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => handlePrevNextTrack(-1)}
              className="text-zinc-400 hover:text-white transition-colors cursor-pointer"
              aria-label="Précédent"
            >
              <SkipBack className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => activeTrack && handlePlayTrack(activeTrack)}
              className="w-8 h-8 rounded-full bg-white text-black flex items-center justify-center hover:scale-105 transition-transform cursor-pointer"
              aria-label={playback.isPlaying ? 'Pause' : 'Play'}
            >
              {playback.isPlaying ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current ml-0.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => handlePrevNextTrack(1)}
              className="text-zinc-400 hover:text-white transition-colors cursor-pointer"
              aria-label="Suivant"
            >
              <SkipForward className="w-4 h-4" />
            </button>
          </div>

          <div className="w-full flex items-center gap-2.5">
            <span className="font-mono text-[10px] text-zinc-400 tabular-nums w-8 text-right">
              {formatTime(playback.currentTime)}
            </span>
            <div
              role="slider"
              aria-label={isFr ? 'Position de lecture' : 'Playback position'}
              aria-valuemin={0}
              aria-valuemax={Math.round(playback.duration)}
              aria-valuenow={Math.round(playback.currentTime)}
              tabIndex={0}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const ratio = (e.clientX - rect.left) / Math.max(1, rect.width);
                audioEngine.seekToProgress(ratio);
              }}
              className="flex-1 h-2 flex items-center cursor-pointer group"
            >
              <div className="w-full h-1 bg-white/[0.12] rounded-full overflow-hidden group-hover:h-1.5 transition-all">
                <div
                  className="h-full bg-white transition-all duration-150"
                  style={{
                    width: `${
                      playback.duration > 0 ? Math.min(100, (playback.currentTime / playback.duration) * 100) : 0
                    }%`,
                  }}
                />
              </div>
            </div>
            <span className="font-mono text-[10px] text-zinc-400 tabular-nums w-8">
              {formatTime(playback.duration)}
            </span>
          </div>
        </div>

        {/* Right Visualizer + Volume */}
        <div className="hidden md:flex items-center gap-4 w-64 justify-end">
          <div className="w-28 h-8">
            <AudioVisualizer isPlaying={playback.isPlaying} height={32} barCount={22} />
          </div>
          <div className="flex items-center gap-2">
            <Volume2 className="w-4 h-4 text-zinc-400 shrink-0" />
            <input
              type="range"
              min={0}
              max={1.1}
              step={0.02}
              value={volume}
              onChange={(e) => setVolume(Number(e.target.value))}
              aria-label="Volume"
              className="studio-slider w-20"
            />
          </div>
        </div>
      </footer>

      {/* Track Detail & Stem Isolation Drawer */}
      {inspectedTrack && (
        <Suspense fallback={null}>
      <TrackDetailDrawer
        track={inspectedTrack}
        language={language}
        stemMutes={stemMutes}
        isLiked={inspectedTrack ? likedIds.has(inspectedTrack.id) : false}
        isOwner={Boolean(inspectedTrack && user && inspectedTrack.ownerId === user.uid)}
        onClose={() => setInspectedTrack(null)}
        onPlay={handlePlayTrack}
        onToggleStem={(stem) => setStemMutes((prev) => ({ ...prev, [stem]: !prev[stem] }))}
        onOpenInStudio={handleOpenInStudio}
        onExportWav={handleExportWav}
        onToggleLike={handleToggleLike}
        onTogglePublish={handleTogglePublish}
      />
        </Suspense>
      )}
    </div>
  );
}

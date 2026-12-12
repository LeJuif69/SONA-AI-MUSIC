import { useState } from 'react';
import { Download, Globe, Heart, Loader2, Lock, Play, Sliders, X } from 'lucide-react';
import type { StemMuteState } from '../audio/audioEngine';
import type { AppLanguage, TrackRecord } from '../types/music';

interface TrackDetailDrawerProps {
  track: TrackRecord | null;
  language: AppLanguage;
  stemMutes: StemMuteState;
  isLiked: boolean;
  isOwner: boolean;
  onClose: () => void;
  onPlay: (track: TrackRecord) => void;
  onToggleStem: (stem: keyof StemMuteState) => void;
  onOpenInStudio: (track: TrackRecord) => void;
  onExportWav: (track: TrackRecord) => Promise<void>;
  onToggleLike: (track: TrackRecord) => void;
  onTogglePublish?: (track: TrackRecord) => Promise<void>;
}

export function TrackDetailDrawer({
  track,
  language,
  stemMutes,
  isLiked,
  isOwner,
  onClose,
  onPlay,
  onToggleStem,
  onOpenInStudio,
  onExportWav,
  onToggleLike,
  onTogglePublish,
}: TrackDetailDrawerProps) {
  const isFr = language === 'fr';
  const [exporting, setExporting] = useState(false);
  const [togglingPub, setTogglingPub] = useState(false);

  if (!track) return null;

  const stems: { key: keyof StemMuteState; label: string }[] = [
    { key: 'drums', label: isFr ? 'Batterie' : 'Drums' },
    { key: 'bass', label: isFr ? 'Basse' : 'Bass' },
    { key: 'chords', label: isFr ? 'Accords' : 'Chords' },
    { key: 'melody', label: isFr ? 'Mélodie' : 'Melody' },
    { key: 'vocals', label: isFr ? 'Voix' : 'Vocals' },
  ];

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm" onClick={onClose}>
      <aside
        className="w-full max-w-md bg-[#111115] border-l border-white/[0.08] h-full overflow-y-auto p-6 space-y-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <span className="text-xs text-zinc-400">
            {track.genre} · {track.bpm} BPM · {track.musicalKey}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label={isFr ? 'Fermer' : 'Close'}
            className="w-8 h-8 rounded-lg bg-white/[0.06] text-zinc-300 hover:text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-start gap-4">
          <img
            src={track.coverUrl}
            alt={track.title}
            referrerPolicy="no-referrer"
            className="w-24 h-24 rounded-xl object-cover border border-white/10 shrink-0"
          />
          <div className="space-y-1.5 min-w-0">
            <h2 className="font-display text-xl font-semibold text-white">{track.title}</h2>
            <p className="text-xs text-zinc-400">
              {track.authorName} · {track.mood}
            </p>
            <p className="text-xs text-zinc-500 font-mono tabular-nums">
              {track.likesCount} likes · {track.playsCount} {isFr ? 'écoutes' : 'plays'}
            </p>
          </div>
        </div>
        <p className={`text-xs ${track.fullSongAudioUrl ? 'text-emerald-300' : 'text-amber-300'}`}>
          {track.productionEngine || (isFr ? 'Aperçu synthétisé — moteur réel indisponible' : 'Synthesized preview — real engine unavailable')}
        </p>
        {track.fullSongAudioUrl && (
          <audio className="w-full h-10" controls preload="metadata" src={track.fullSongAudioUrl}>
            {isFr ? 'Lecture audio' : 'Audio playback'}
          </audio>
        )}

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onPlay(track)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white text-black text-xs font-semibold hover:bg-zinc-200 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            {isFr ? 'Écouter' : 'Play'}
          </button>
          <button
            type="button"
            onClick={() => onOpenInStudio(track)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1c1c23] text-white text-xs font-medium border border-white/10 hover:bg-[#25252f] cursor-pointer"
          >
            <Sliders className="w-3.5 h-3.5" />
            Studio
          </button>
          <button
            type="button"
            onClick={() => onToggleLike(track)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium border cursor-pointer ${
              isLiked
                ? 'bg-orange-500/20 border-orange-500/50 text-orange-300'
                : 'bg-[#1c1c23] border-white/10 text-zinc-300 hover:text-white'
            }`}
          >
            <Heart className={`w-3.5 h-3.5 ${isLiked ? 'fill-current' : ''}`} />
            {track.likesCount}
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={async () => {
              setExporting(true);
              try {
                await onExportWav(track);
              } finally {
                setExporting(false);
              }
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1c1c23] text-white text-xs font-medium border border-white/10 hover:bg-[#25252f] cursor-pointer"
          >
            {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
            WAV
          </button>
        </div>

        {isOwner && onTogglePublish && (
          <button
            type="button"
            disabled={togglingPub}
            onClick={async () => {
              setTogglingPub(true);
              try {
                await onTogglePublish(track);
              } finally {
                setTogglingPub(false);
              }
            }}
            className="w-full py-2.5 px-4 rounded-xl bg-[#18181f] border border-white/10 text-xs font-medium text-zinc-200 hover:bg-[#22222b] flex items-center justify-center gap-2 cursor-pointer"
          >
            {track.isPublic ? <Globe className="w-3.5 h-3.5 text-emerald-400" /> : <Lock className="w-3.5 h-3.5 text-zinc-400" />}
            {track.isPublic
              ? isFr
                ? 'Public dans Explorer (Cliquer pour passer en privé)'
                : 'Public in Explore (Click to make private)'
              : isFr
                ? 'Privé (Cliquer pour publier dans Explorer)'
                : 'Private (Click to publish to Explore)'}
          </button>
        )}

        {track.fullSongAudioUrl ? (
          <div className="space-y-2 border-t border-white/[0.08] pt-5">
            <h3 className="text-xs font-medium text-zinc-400">{isFr ? 'Pistes audio réelles' : 'Real audio tracks'}</h3>
            <p className="text-xs text-zinc-500">
              {track.audioStems && track.audioStems.length > 1
                ? isFr ? `${track.audioStems.length} stems natifs disponibles dans le Studio multipiste.` : `${track.audioStems.length} native stems are available in the multitrack Studio.`
                : isFr ? 'Mix audio complet; ouvrez le Studio pour ajouter des couches synthé.' : 'Full audio mix; open Studio to add synth layers.'}
            </p>
          </div>
        ) : (
          <div className="space-y-3 border-t border-white/[0.08] pt-5">
            <h3 className="text-xs font-medium text-zinc-400">
              {isFr ? 'Contrôles des couches synthétisées' : 'Synth layer controls'}
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {stems.map((s) => {
                const active = !stemMutes[s.key];
                return (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => onToggleStem(s.key)}
                    className={`py-2 px-3 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                      active ? 'bg-white text-black border-white' : 'bg-[#18181e] text-zinc-500 border-white/[0.06] hover:text-zinc-300'
                    }`}
                  >
                    {s.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="space-y-2 border-t border-white/[0.08] pt-5">
          <h3 className="text-xs font-medium text-zinc-400">
            {isFr ? 'Structure & Arrangement' : 'Structure & Arrangement'} ({track.arrangement.sections.length}{' '}
            {isFr ? 'sections' : 'sections'})
          </h3>
          <div className="grid grid-cols-2 gap-1.5">
            {track.arrangement.sections.map((sec, idx) => (
              <div
                key={`${sec.name}_${idx}`}
                className="px-2.5 py-1.5 rounded-lg bg-[#18181e] border border-white/[0.06] flex items-center justify-between text-[11px]"
              >
                <span className="text-zinc-200 truncate">{sec.name}</span>
                <span className="font-mono text-zinc-500 shrink-0">{sec.bars}m</span>
              </div>
            ))}
          </div>
          {track.productionEngine && (
            <p className="text-[11px] text-zinc-500 pt-1">
              {isFr ? 'Moteur :' : 'Engine:'} {track.productionEngine}
            </p>
          )}
        </div>

        <div className="space-y-2 border-t border-white/[0.08] pt-5">
          <h3 className="text-xs font-medium text-zinc-400">{isFr ? 'Prompt original' : 'Original Prompt'}</h3>
          <p className="text-xs text-zinc-300 leading-relaxed">{track.prompt}</p>
        </div>

        {track.lyrics && (
          <div className="space-y-2 border-t border-white/[0.08] pt-5">
            <h3 className="text-xs font-medium text-zinc-400">{isFr ? 'Paroles' : 'Lyrics'}</h3>
            <pre className="whitespace-pre-wrap font-sans text-xs text-zinc-300 leading-relaxed">
              {track.lyrics}
            </pre>
          </div>
        )}
      </aside>
    </div>
  );
}

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, Music, Pause, Play, Search, Square, X } from 'lucide-react';
import { searchMusic, type MusicTrack } from '@/lib/music';

/* ------------------------------------------------------------------------ */
/* HEART DAY MUSIC PLAYER                                                    */
/*                                                                           */
/* Rendered inside the SecretChat sidebar (above the Channels section) on    */
/* the 17th-of-the-month heart theme only.                                   */
/*                                                                           */
/*  - Search: type a song/artist; results come from YouTube (via the        */
/*    Cloudflare Worker, with public Invidious mirrors as a keyless         */
/*    fallback) and are listed in a dropdown portalled to <body> with the   */
/*    highest possible z-index so nothing can cover it.                     */
/*  - Select: clicking a result starts audio through YouTube's IFrame       */
/*    Player API (hidden video, custom play/pause/stop controls). When a    */
/*    track ends the next result plays automatically.                       */
/* ------------------------------------------------------------------------ */

/* Minimal typings for the parts of YouTube's IFrame API we use, so the file
   stays strict-TypeScript without depending on the global `YT` namespace. */
interface YouTubePlayerLike {
  loadVideoById(videoId: string): void;
  playVideo(): void;
  pauseVideo(): void;
  stopVideo(): void;
  getPlayerState(): number;
  destroy(): void;
}

interface YouTubePlayerEvent {
  data: number;
  target: YouTubePlayerLike;
}

interface YouTubePlayerOptions {
  videoId?: string;
  playerVars?: Record<string, number | string>;
  events?: {
    onReady?: () => void;
    onAutoplayBlocked?: () => void;
    onStateChange?: (event: YouTubePlayerEvent) => void;
  };
}

interface YouTubeNamespace {
  Player: new (element: HTMLElement, options: YouTubePlayerOptions) => YouTubePlayerLike;
}

declare global {
  interface Window {
    YT?: YouTubeNamespace;
  }
}

const YT_ENDED = 0;
const YT_PLAYING = 1;
const YT_PAUSED = 2;

/* Highest z-index a browser accepts; the dropdown must clear every overlay
   in the chat (modals, popups, hearts). */
const DROPDOWN_Z_INDEX = 2147483647;

let youTubeApiPromise: Promise<YouTubeNamespace> | null = null;

function loadYouTubeIframeApi(): Promise<YouTubeNamespace> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('YouTube playback needs a browser.'));
  }
  if (window.YT?.Player) return Promise.resolve(window.YT);

  if (!youTubeApiPromise) {
    youTubeApiPromise = new Promise<YouTubeNamespace>((resolve, reject) => {
      if (!document.querySelector('script[data-youtube-iframe-api]')) {
        const script = document.createElement('script');
        script.src = 'https://www.youtube.com/iframe_api';
        script.async = true;
        script.dataset.youtubeIframeApi = 'true';
        document.head.appendChild(script);
      }

      const deadline = Date.now() + 8000;
      const poll = () => {
        if (window.YT?.Player) {
          resolve(window.YT);
          return;
        }
        if (Date.now() > deadline) {
          youTubeApiPromise = null;
          reject(new Error('YouTube player did not load.'));
          return;
        }
        window.setTimeout(poll, 120);
      };
      poll();
    });
  }

  return youTubeApiPromise;
}

interface DropdownPosition {
  top: number;
  left: number;
  width: number;
}

export default function MusicPlayer() {
  const [query, setQuery] = useState('');
  const [panelOpen, setPanelOpen] = useState(false);
  const [results, setResults] = useState<MusicTrack[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState('');

  const [currentTrack, setCurrentTrack] = useState<MusicTrack | null>(null);
  const [playing, setPlaying] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [playbackError, setPlaybackError] = useState('');

  const [dropdownPos, setDropdownPos] = useState<DropdownPosition | null>(null);

  const anchorRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const mountRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YouTubePlayerLike | null>(null);

  const queueRef = useRef<MusicTrack[]>([]);
  const queueIndexRef = useRef(0);
  const debounceRef = useRef<number | null>(null);
  const requestIdRef = useRef(0);
  const playNextRef = useRef<() => void>(() => {});

  /* Advance to the next queued result when a track ends. */
  playNextRef.current = () => {
    const queue = queueRef.current;
    const nextIndex = queueIndexRef.current + 1;
    if (nextIndex < queue.length) {
      queueIndexRef.current = nextIndex;
      setCurrentTrack(queue[nextIndex]);
    } else {
      setPlaying(false);
    }
  };

  const dropdownVisible = panelOpen;

  /* Keep the portalled dropdown pinned under the search box. */
  useEffect(() => {
    if (!dropdownVisible) return;

    const updatePosition = () => {
      const anchor = anchorRef.current;
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const maxWidth = Math.max(240, window.innerWidth - 16);
      const width = Math.min(Math.max(rect.width, 300), maxWidth);
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
      setDropdownPos({ top: rect.bottom + 8, left, width });
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [dropdownVisible]);

  /* Close the dropdown on outside clicks / Escape. */
  useEffect(() => {
    if (!panelOpen) return;

    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (anchorRef.current?.contains(target)) return;
      if (panelRef.current?.contains(target)) return;
      setPanelOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPanelOpen(false);
    };

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [panelOpen]);

  const runSearch = async (rawQuery: string) => {
    const q = rawQuery.trim();
    if (!q) return;

    const requestId = ++requestIdRef.current;
    setLoading(true);
    setError('');

    try {
      const tracks = await searchMusic(q);
      if (requestId !== requestIdRef.current) return;
      setResults(tracks);
      setSearched(true);
      if (tracks.length === 0) setError('No music found. Try a different search.');
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      setResults([]);
      setSearched(true);
      setError(err instanceof Error ? err.message : 'Could not search music right now.');
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  };

  /* Debounced search while typing (only once the dropdown is open). */
  useEffect(() => {
    if (!panelOpen) return;

    const q = query.trim();
    if (!q) {
      setResults([]);
      setError('');
      setSearched(false);
      setLoading(false);
      return;
    }

    if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      void runSearch(q);
    }, 450);

    return () => {
      if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    };
  }, [query, panelOpen]);

  const handleSearchSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const q = query.trim();
    if (!q) return;
    setPanelOpen(true);
    if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    void runSearch(q);
  };

  const selectTrack = (track: MusicTrack, list: MusicTrack[]) => {
    const queue = list.length > 0 ? list : [track];
    queueRef.current = queue;
    queueIndexRef.current = Math.max(
      0,
      queue.findIndex((item) => item.id === track.id)
    );
    setPlaybackError('');
    setAutoplayBlocked(false);
    setPanelOpen(false);

    if (currentTrack?.id === track.id && playerRef.current) {
      playerRef.current.loadVideoById(track.id);
      return;
    }
    setPlaying(false);
    setCurrentTrack(track);
  };

  const clearTrack = () => {
    setCurrentTrack(null);
    setPlaying(false);
    setAutoplayBlocked(false);
    setPlaybackError('');
  };

  const togglePlay = () => {
    const player = playerRef.current;
    if (!player || !currentTrack) return;
    if (playing) {
      player.pauseVideo();
      setPlaying(false);
      return;
    }
    setAutoplayBlocked(false);
    if (player.getPlayerState() === YT_ENDED) {
      player.loadVideoById(currentTrack.id);
    } else {
      player.playVideo();
    }
  };

  /* Create the YouTube player for the selected track and keep it in sync. */
  useEffect(() => {
    if (!currentTrack) {
      if (playerRef.current) {
        playerRef.current.destroy();
        playerRef.current = null;
      }
      setPlaying(false);
      return;
    }

    let cancelled = false;

    (async () => {
      try {
        const YT = await loadYouTubeIframeApi();
        if (cancelled) return;

        let player = playerRef.current;
        if (!player) {
          const mount = mountRef.current;
          if (!mount) return;
          // YT.Player replaces the element it is given, so supply a fresh child.
          const host = document.createElement('div');
          mount.replaceChildren(host);
          player = new YT.Player(host, {
            videoId: currentTrack.id,
            playerVars: { autoplay: 1, controls: 0, playsinline: 1, modestbranding: 1, rel: 0 },
            events: {
              onReady: () => {
                // The player is created from a click on a search result, so
                // playback normally starts right away. If the browser
                // blocks it, onAutoplayBlocked shows a 'tap play' hint.
                playerRef.current?.playVideo();
              },
              onAutoplayBlocked: () => {
                setPlaying(false);
                setAutoplayBlocked(true);
              },
              onStateChange: (event) => {
                if (event.data === YT_PLAYING) {
                  setPlaying(true);
                  setAutoplayBlocked(false);
                  setPlaybackError('');
                } else if (event.data === YT_PAUSED) {
                  setPlaying(false);
                } else if (event.data === YT_ENDED) {
                  setPlaying(false);
                  playNextRef.current();
                }
              },
            },
          });
          playerRef.current = player;
        } else {
          player.loadVideoById(currentTrack.id);
        }
      } catch {
        if (!cancelled) setPlaybackError('Could not start YouTube playback. Check your connection and try again.');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [currentTrack]);

  /* Destroy the player when the chat (or heart day) unmounts. */
  useEffect(
    () => () => {
      playerRef.current?.destroy();
      playerRef.current = null;
    },
    []
  );

  const dropdownBody = (() => {
    if (loading) {
      return (
        <div className="flex items-center justify-center gap-2 px-3 py-6 text-xs text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin" /> Searching YouTube…
        </div>
      );
    }
    if (error) {
      return <p className="px-3 py-6 text-center text-xs text-slate-400">{error}</p>;
    }
    if (results.length === 0) {
      return (
        <p className="px-3 py-6 text-center text-xs text-slate-400">
          {searched ? 'No music found.' : 'Type a song or artist to search YouTube.'}
        </p>
      );
    }
    return (
      <ul className="space-y-0.5" role="listbox" aria-label="Music search results">
        {results.map((track) => {
          const active = currentTrack?.id === track.id;
          return (
            <li key={track.id}>
              <button
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => selectTrack(track, results)}
                className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors ${
                  active ? 'bg-emerald-600/25 text-white' : 'text-slate-200 hover:bg-slate-700'
                }`}
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-emerald-500/15 text-emerald-400">
                  {active && playing ? <Pause className="h-3.5 w-3.5" /> : <Music className="h-3.5 w-3.5" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-semibold">{track.title}</span>
                  <span className="block truncate text-[10px] text-slate-400">
                    {track.channel || 'YouTube'}
                    {track.duration ? ` · ${track.duration}` : ''}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    );
  })();

  return (
    <div className="chat-music-player shrink-0 border-b border-slate-800 bg-[#111b21] px-3 py-2.5">
      <div className="mb-2 flex items-center gap-2">
        <Music className="h-3.5 w-3.5 text-emerald-400" />
        <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-300">Heart day music</span>
      </div>

      <div ref={anchorRef} className="relative">
        <form onSubmit={handleSearchSubmit} className="flex items-center gap-1.5">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setPanelOpen(true);
              }}
              onFocus={() => {
                if (query.trim()) setPanelOpen(true);
              }}
              placeholder="Search music on YouTube"
              aria-label="Search music on YouTube"
              autoComplete="off"
              className="w-full rounded-lg border border-slate-700 bg-[#1f2c34] py-2 pl-8 pr-2 text-xs text-white placeholder-slate-500 outline-none focus:border-emerald-500"
            />
          </div>
          <button
            type="submit"
            aria-label="Search music"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white transition-colors hover:bg-emerald-500"
          >
            <Search className="h-3.5 w-3.5" />
          </button>
        </form>
      </div>

      {currentTrack && (
        <div className="mt-2.5 rounded-xl border border-slate-700 bg-[#1f2c34] p-2">
          {/* Hidden YouTube audio host. YouTube requires an embedded player
              to be at least 200x200 px, so the iframe is kept at that size
              and parked off-screen instead of shrinking or display:none
              (either of which stops playback in some browsers). */}
          <div
            ref={mountRef}
            aria-hidden="true"
            className="pointer-events-none fixed h-[200px] w-[200px] overflow-hidden opacity-0"
            style={{ left: -10000, top: 0 }}
          />
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[11px] font-bold text-white">{currentTrack.title}</p>
              <p className="truncate text-[10px] text-slate-400">
                {currentTrack.channel || 'YouTube'}
                {currentTrack.duration ? ` · ${currentTrack.duration}` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={togglePlay}
              aria-label={playing ? 'Pause music' : 'Play music'}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-500 text-white transition-colors hover:bg-emerald-400"
            >
              {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              onClick={clearTrack}
              aria-label="Stop music"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-slate-700 text-slate-300 transition-colors hover:bg-slate-700 hover:text-white"
            >
              <Square className="h-3 w-3" />
            </button>
          </div>
          {autoplayBlocked && !playbackError && (
            <p className="mt-1.5 text-[10px] text-amber-300">Tap the play button to start the music.</p>
          )}
          {playbackError && <p className="mt-1.5 text-[10px] text-amber-300">{playbackError}</p>}
        </div>
      )}

      {dropdownVisible &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={panelRef}
            className="chat-heart-day fixed"
            style={{
              top: dropdownPos?.top ?? -9999,
              left: dropdownPos?.left ?? -9999,
              width: dropdownPos?.width ?? 300,
              zIndex: DROPDOWN_Z_INDEX,
            }}
          >
            <div className="chat-music-dropdown chat-popup-enter max-h-80 overflow-y-auto rounded-2xl border border-slate-700 bg-[#1f2c34] p-1.5 shadow-2xl">
              <div className="flex items-center justify-between px-2 py-1">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                  YouTube music results
                </span>
                <button
                  type="button"
                  onClick={() => setPanelOpen(false)}
                  aria-label="Close music results"
                  className="rounded-full p-1 text-slate-400 hover:bg-slate-700 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              {dropdownBody}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

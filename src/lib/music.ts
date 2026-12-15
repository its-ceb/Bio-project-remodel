/* ==========================================================================
   YouTube music search for the Heart Day music player.

   Browsers can't call YouTube's own search endpoint directly (CORS), so
   this module has two routes, tried in order:

     1. The project's Cloudflare Worker (`action: "music"`), which searches
        YouTube server-side. Requires VITE_CLOUDFLARE_AI_URL to be set and
        the Worker redeployed with the music action.
     2. Public Invidious / Piped mirrors (no key needed) as a keyless
        fallback, so the player still works when the Worker isn't
        configured/deployed.

   Only the compact track list ever leaves either backend.
   ========================================================================== */

export interface MusicTrack {
  id: string;
  title: string;
  channel: string;
  duration: string;
}

type JsonRecord = Record<string, unknown>;

const WORKER_TIMEOUT_MS = 12_000;
const MIRROR_TIMEOUT_MS = 6_000;
const MAX_QUERY_CHARS = 80;
const MAX_RESULTS = 12;
const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

/* Public mirrors, tried in order until one answers with JSON. These
   occasionally go down or enable bot checks, hence the short lists and
   per-mirror timeout rather than trusting a single instance. */
const INVIDIOUS_MIRRORS = [
  'https://inv.nadeko.net',
  'https://invidious.nerdvpn.de',
  'https://invidious.f5.si',
  'https://yewtu.be',
];

const PIPED_MIRRORS = [
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.adminforge.de',
  'https://api.piped.yt',
];

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : null;
}

function workerUrl(): string {
  return (import.meta.env.VITE_CLOUDFLARE_AI_URL ?? '').trim().replace(/\/$/, '');
}

function formatDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return '';
  const seconds = Math.floor(totalSeconds % 60);
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  const pad = (n: number) => String(n).padStart(2, '0');
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}

function toTrack(value: unknown): MusicTrack | null {
  const item = asRecord(value);
  if (!item || typeof item.id !== 'string' || !VIDEO_ID_PATTERN.test(item.id)) return null;
  const title = typeof item.title === 'string' && item.title.trim() ? item.title.trim() : 'Untitled';
  const channel = typeof item.channel === 'string' ? item.channel.trim() : '';
  const duration = typeof item.duration === 'string' ? item.duration.trim() : '';
  return { id: item.id, title, channel, duration };
}

/** Parses the compact track list returned by the music Worker action. */
export function parseWorkerTracks(payload: unknown): MusicTrack[] {
  const root = asRecord(payload);
  if (!root || !Array.isArray(root.tracks)) return [];
  return root.tracks.map(toTrack).filter((track): track is MusicTrack => Boolean(track));
}

/** Maps an Invidious `/api/v1/search?type=video` response to tracks. */
export function parseInvidiousResults(payload: unknown): MusicTrack[] {
  if (!Array.isArray(payload)) return [];
  const tracks: MusicTrack[] = [];
  const seen = new Set<string>();
  for (const entry of payload) {
    const item = asRecord(entry);
    if (!item || typeof item.videoId !== 'string' || !VIDEO_ID_PATTERN.test(item.videoId)) continue;
    if (seen.has(item.videoId)) continue;
    seen.add(item.videoId);
    const lengthSeconds = typeof item.lengthSeconds === 'number' ? item.lengthSeconds : Number(item.lengthSeconds);
    tracks.push({
      id: item.videoId,
      title: typeof item.title === 'string' && item.title.trim() ? item.title.trim() : 'Untitled',
      channel: typeof item.author === 'string' ? item.author.trim() : '',
      duration: formatDuration(lengthSeconds),
    });
    if (tracks.length >= MAX_RESULTS) break;
  }
  return tracks;
}

/** Maps a Piped `/search?filter=music_songs` response to tracks. */
export function parsePipedResults(payload: unknown): MusicTrack[] {
  const root = asRecord(payload);
  if (!root || !Array.isArray(root.items)) return [];
  const tracks: MusicTrack[] = [];
  const seen = new Set<string>();
  for (const entry of root.items) {
    const item = asRecord(entry);
    if (!item || typeof item.url !== 'string') continue;
    if (item.type !== undefined && item.type !== 'stream') continue;
    const match = item.url.match(/[?&]v=([A-Za-z0-9_-]{11})/);
    const id = match?.[1];
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const durationSeconds = typeof item.duration === 'number' ? item.duration : Number(item.duration);
    tracks.push({
      id,
      title: typeof item.title === 'string' && item.title.trim() ? item.title.trim() : 'Untitled',
      channel: typeof item.uploaderName === 'string' ? item.uploaderName.trim() : '',
      duration: formatDuration(durationSeconds),
    });
    if (tracks.length >= MAX_RESULTS) break;
  }
  return tracks;
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

/** `null` means the Worker could not be used; `[]` means it answered with no matches. */
async function searchViaWorker(query: string): Promise<MusicTrack[] | null> {
  const url = workerUrl();
  if (!url) return null;

  try {
    const response = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'music', query }),
      },
      WORKER_TIMEOUT_MS
    );
    if (!response.ok) return null;
    const payload = (await response.json()) as unknown;
    const root = asRecord(payload);
    if (!root || !Array.isArray(root.tracks)) return null;
    return parseWorkerTracks(payload);
  } catch {
    return null;
  }
}

/** `null` means no mirror answered at all; `[]` means a mirror answered with no matches. */
async function searchViaMirrors(query: string): Promise<MusicTrack[] | null> {
  const params = new URLSearchParams({ q: query, type: 'video' });
  for (const mirror of INVIDIOUS_MIRRORS) {
    try {
      const response = await fetchWithTimeout(
        `${mirror}/api/v1/search?${params.toString()}`,
        { method: 'GET', headers: { accept: 'application/json' } },
        MIRROR_TIMEOUT_MS
      );
      if (!response.ok) continue;
      const payload = (await response.json()) as unknown;
      if (!Array.isArray(payload)) continue; // bot-check HTML or error object
      return parseInvidiousResults(payload);
    } catch {
      // Mirror unreachable, timed out, or blocked — try the next one.
    }
  }

  for (const mirror of PIPED_MIRRORS) {
    try {
      const pipedParams = new URLSearchParams({ q: query, filter: 'music_songs' });
      const response = await fetchWithTimeout(
        `${mirror}/search?${pipedParams.toString()}`,
        { method: 'GET', headers: { accept: 'application/json' } },
        MIRROR_TIMEOUT_MS
      );
      if (!response.ok) continue;
      const payload = (await response.json()) as unknown;
      if (!asRecord(payload)?.items) continue;
      return parsePipedResults(payload);
    } catch {
      // Mirror unreachable — try the next one.
    }
  }

  return null;
}

/**
 * Searches YouTube for music matching `rawQuery`. Resolves to a list of
 * playable tracks (possibly empty when nothing matched) and rejects only
 * when no backend could be reached at all.
 */
export async function searchMusic(rawQuery: string): Promise<MusicTrack[]> {
  const query = rawQuery.trim().slice(0, MAX_QUERY_CHARS);
  if (!query) return [];

  const fromWorker = await searchViaWorker(query);
  if (fromWorker !== null) return fromWorker;

  const fromMirrors = await searchViaMirrors(query);
  if (fromMirrors !== null) return fromMirrors;

  throw new Error('Could not reach YouTube search right now. Please try again.');
}

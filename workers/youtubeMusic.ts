/* ==========================================================================
   YouTube music search for the Heart Day music player.

   The browser cannot call YouTube's search endpoint directly (CORS blocks
   cross-origin reads), so the Worker performs the search server-side and
   returns a compact, safe track list: { id, title, channel, duration }.
   Only the public video id, text and thumbnail-derived metadata leave the
   Worker — the raw YouTube payload (which can be >100 KB) never does.
   ========================================================================== */

export interface MusicTrack {
  id: string;
  title: string;
  channel: string;
  duration: string;
}

const INNERTUBE_SEARCH_URL = 'https://www.youtube.com/youtubei/v1/search?prettyPrint=false';
/* YouTube's public web-client key (embedded in every youtube.com page, not a
   secret). Kept as a fallback path: the endpoint is also tried without it. */
const INNERTUBE_WEB_KEY = 'AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8';
const CLIENT_VERSION = '2.20241126.01.00';
const MAX_RESULTS = 12;
const MAX_QUERY_CHARS = 80;
const MAX_DEPTH = 24;
const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

type JsonObject = Record<string, unknown>;

function asObject(value: unknown): JsonObject | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonObject) : null;
}

function textFromRuns(value: unknown): string {
  const object = asObject(value);
  if (!object) return '';
  if (typeof object.simpleText === 'string') return object.simpleText.trim();
  if (Array.isArray(object.runs)) {
    return object.runs
      .map((run) => {
        const record = asObject(run);
        return record && typeof record.text === 'string' ? record.text : '';
      })
      .join('')
      .trim();
  }
  return '';
}

function textFromContent(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  const object = asObject(value);
  if (!object) return '';
  if (typeof object.content === 'string') return object.content.trim();
  if (typeof object.simpleText === 'string') return object.simpleText.trim();
  return textFromRuns(object);
}

function isVideoId(value: unknown): value is string {
  return typeof value === 'string' && VIDEO_ID_PATTERN.test(value);
}

function trackFromVideoRenderer(value: unknown): MusicTrack | null {
  const video = asObject(value);
  if (!video || !isVideoId(video.videoId)) return null;
  const title = textFromRuns(video.title) || 'Untitled';
  const channel =
    textFromRuns(video.longBylineText) || textFromRuns(video.ownerText) || textFromRuns(video.shortBylineText);
  const duration = textFromRuns(video.lengthText);
  return { id: video.videoId, title, channel, duration };
}

/* Newer YouTube result cards use `lockupViewModel` instead of
   `videoRenderer`. Shape (2024-2026): contentId is the video id, the title
   sits in metadata.lockupMetadataViewModel.title, and channel/duration are
   in metadata rows / thumbnail badges. Everything is optional and parsed
   defensively so layout tweaks by YouTube degrade gracefully. */
function trackFromLockupViewModel(value: unknown): MusicTrack | null {
  const lockup = asObject(value);
  if (!lockup || !isVideoId(lockup.contentId)) return null;

  const metadata = asObject(lockup.metadata);
  const lockupMetadata = asObject(metadata?.lockupMetadataViewModel);
  const title = textFromContent(lockupMetadata?.title) || 'Untitled';

  let channel = '';
  const metaContent = asObject(lockupMetadata?.metadata);
  const contentMeta = asObject(metaContent?.contentMetadataViewModel);
  const rows = Array.isArray(contentMeta?.metadataRows) ? contentMeta?.metadataRows : [];
  for (const row of rows) {
    const record = asObject(row);
    const parts = Array.isArray(record?.metadataParts) ? record?.metadataParts : [];
    for (const part of parts) {
      const partRecord = asObject(part);
      const text = textFromContent(partRecord?.text);
      if (text && !channel) {
        channel = text;
        break;
      }
    }
    if (channel) break;
  }

  let duration = '';
  const contentImage = asObject(lockup.contentImage);
  const thumbnailView = asObject(contentImage?.thumbnailViewModel);
  const overlays = Array.isArray(thumbnailView?.overlays) ? thumbnailView?.overlays : [];
  for (const overlay of overlays) {
    const overlayRecord = asObject(overlay);
    const badgeOverlay = asObject(overlayRecord?.thumbnailOverlayBadgeViewModel);
    const badges = Array.isArray(badgeOverlay?.thumbnailBadges) ? badgeOverlay?.thumbnailBadges : [];
    for (const badge of badges) {
      const badgeRecord = asObject(badge);
      const badgeView = asObject(badgeRecord?.thumbnailBadgeViewModel);
      const text = textFromContent(badgeView?.text);
      if (text) {
        duration = text;
        break;
      }
    }
    if (duration) break;
  }

  return { id: lockup.contentId, title, channel, duration };
}

function collectTracks(
  node: unknown,
  tracks: MusicTrack[],
  seen: Set<string>,
  depth: number
): void {
  if (depth > MAX_DEPTH || tracks.length >= MAX_RESULTS) return;

  if (Array.isArray(node)) {
    for (const item of node) {
      collectTracks(item, tracks, seen, depth + 1);
      if (tracks.length >= MAX_RESULTS) return;
    }
    return;
  }

  const record = asObject(node);
  if (!record) return;

  const candidates = [record.videoRenderer, record.compactVideoRenderer, record.lockupViewModel];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const track = trackFromVideoRenderer(candidate) ?? trackFromLockupViewModel(candidate);
    if (track && !seen.has(track.id)) {
      seen.add(track.id);
      tracks.push(track);
      if (tracks.length >= MAX_RESULTS) return;
    }
  }

  for (const value of Object.values(record)) {
    if (value && typeof value === 'object') {
      collectTracks(value, tracks, seen, depth + 1);
      if (tracks.length >= MAX_RESULTS) return;
    }
  }
}

/** Extracts playable video tracks from a raw YouTube search response. */
export function parseYouTubeSearchResults(payload: unknown): MusicTrack[] {
  const tracks: MusicTrack[] = [];
  collectTracks(payload, tracks, new Set<string>(), 0);
  return tracks;
}

function searchBody(query: string): string {
  return JSON.stringify({
    context: {
      client: {
        clientName: 'WEB',
        clientVersion: CLIENT_VERSION,
        hl: 'en',
        gl: 'IN',
      },
    },
    query,
  });
}

async function requestSearch(url: string, query: string): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'accept-language': 'en-US,en;q=0.9',
      'x-youtube-client-name': '1',
      'x-youtube-client-version': CLIENT_VERSION,
    },
    body: searchBody(query),
  });
}

/** Searches YouTube for videos matching `rawQuery`. Throws on failure. */
export async function searchYouTubeMusic(rawQuery: string): Promise<MusicTrack[]> {
  const query = rawQuery.trim().slice(0, MAX_QUERY_CHARS);
  if (!query) return [];

  let response = await requestSearch(`${INNERTUBE_SEARCH_URL}&key=${INNERTUBE_WEB_KEY}`, query);
  if (!response.ok && (response.status === 400 || response.status === 403)) {
    // The public key may be retired; the endpoint also accepts keyless calls.
    response = await requestSearch(INNERTUBE_SEARCH_URL, query);
  }
  if (!response.ok) {
    throw new Error(`YouTube search returned ${response.status}.`);
  }

  const payload = (await response.json()) as unknown;
  return parseYouTubeSearchResults(payload);
}

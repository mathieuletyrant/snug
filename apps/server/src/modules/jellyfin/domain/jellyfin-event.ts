/**
 * Payloads from the Jellyfin Webhook plugin (Generic destination, default template or "Send All Properties").
 * Values may arrive as booleans or strings ("True"), numbers or numeric strings.
 */
import { t } from "@/shared/i18n";

/** The Episode a call is about, and what Jellyfin knows to find its Series. */
export interface EpisodeEvent {
  seriesName: string;
  season: number;
  number: number;
  jellyfinSeriesId?: string;
  seriesTmdbId?: number;
  tvdbEpisodeId?: string;
  imdbEpisodeId?: string;
}

/** Watched: finished or ticked played. Started: playback began (Playback Start), so the Series shows in Snug right away. */
export type JellyfinEvent =
  | ({ kind: "episode-watched" } & EpisodeEvent)
  | ({ kind: "episode-started" } & EpisodeEvent)
  | { kind: "ignored"; reason: string };

const truthy = (v: unknown) => v === true || (typeof v === "string" && v.toLowerCase() === "true");
/** A whole number from `min` up, as a number or a numeric string ("1.5" and "3abc" are not). */
const int = (v: unknown, min = Number.MIN_SAFE_INTEGER) => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : Number.NaN;
  return Number.isSafeInteger(n) && n >= min ? n : undefined;
};
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

export function parseJellyfinEvent(body: Record<string, unknown>): JellyfinEvent {
  const type = str(body.NotificationType);
  // Finishing playback, or ticking "mark played" in any Jellyfin client.
  const watched =
    (type === "PlaybackStop" && truthy(body.PlayedToCompletion)) ||
    (type === "UserDataSaved" && truthy(body.Played) && (!body.SaveReason || body.SaveReason === "TogglePlayed"));
  const started = type === "PlaybackStart";
  if (!watched && !started) return { kind: "ignored", reason: `${type ?? "Unknown"} event without a completed watch` };
  if (body.ItemType !== "Episode") return { kind: "ignored", reason: `${str(body.ItemType) ?? "Item"} is not an episode` };

  const season = int(body.SeasonNumber, 0);
  const number = int(body.EpisodeNumber, 1);
  const seriesName = str(body.SeriesName);
  if (season === undefined || number === undefined || !seriesName) {
    return { kind: "ignored", reason: t().webhook.incomplete };
  }
  return {
    kind: watched ? "episode-watched" : "episode-started",
    seriesName,
    season,
    number,
    jellyfinSeriesId: str(body.SeriesId),
    // Item-level Provider_tmdb identifies the episode, not the series: only an explicit series id is trusted.
    seriesTmdbId: int(body.SeriesProvider_tmdb ?? body.SeriesTmdbId),
    tvdbEpisodeId: str(body.Provider_tvdb),
    imdbEpisodeId: str(body.Provider_imdb),
  };
}

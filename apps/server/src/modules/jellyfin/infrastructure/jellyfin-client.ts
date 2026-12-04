import type { JellyfinUser, Player } from "@snug/shared";
import { InvalidInputError } from "@/shared/errors";
import { t } from "@/shared/i18n";

interface Item {
  Id: string;
  IndexNumber?: number;
  ParentIndexNumber?: number;
  ProviderIds?: Record<string, string>;
}

interface Session {
  Id: string;
  DeviceName?: string;
  Client?: string;
  SupportsRemoteControl?: boolean;
}

/** The few Jellyfin API calls the Play button needs. Failures become a message naming Jellyfin. */
export class JellyfinClient {
  constructor(private readonly server: { url: string; apiKey: string }) {}

  async check() {
    await this.get("/System/Info");
  }

  async users(): Promise<JellyfinUser[]> {
    const users = await this.get<{ Id: string; Name: string }[]>("/Users");
    return users.map((user) => ({ id: user.Id, name: user.Name }));
  }

  /** Jellyfin can't filter on a TMDB id: lists every series with its provider ids and matches them. */
  async seriesIdOf(tmdbId: number): Promise<string | null> {
    const { Items } = await this.get<{ Items: Item[] }>(
      "/Items?Recursive=true&IncludeItemTypes=Series&Fields=ProviderIds&HasTmdbId=true",
    );
    return Items.find((series) => series.ProviderIds?.Tmdb === String(tmdbId))?.Id ?? null;
  }

  async episodeId(seriesId: string, season: number, number: number): Promise<string | null> {
    const { Items } = await this.get<{ Items: Item[] }>(`/Shows/${seriesId}/Episodes?season=${season}`);
    return Items.find((item) => item.ParentIndexNumber === season && item.IndexNumber === number)?.Id ?? null;
  }

  /**
   * Players of this Jellyfin user that accept remote control, seen in the last 2 minutes: an open app checks in
   * about every minute, so a closed one drops out quickly.
   */
  async players(jellyfinUserId: string): Promise<Player[]> {
    const sessions = await this.get<Session[]>(`/Sessions?ControllableByUserId=${jellyfinUserId}&ActiveWithinSeconds=120`);
    return sessions
      .filter((session) => session.SupportsRemoteControl)
      .map((session) => ({ sessionId: session.Id, name: [session.DeviceName, session.Client].filter(Boolean).join(" · ") || "Jellyfin player" }));
  }

  async play(sessionId: string, itemId: string) {
    await this.request("POST", `/Sessions/${sessionId}/Playing?playCommand=PlayNow&itemIds=${itemId}`);
  }

  private async get<T>(path: string): Promise<T> {
    return (await this.request("GET", path)).json() as Promise<T>;
  }

  private async request(method: string, path: string) {
    let res: Response;
    try {
      res = await fetch(this.server.url.replace(/\/+$/, "") + path, {
        method,
        headers: { Authorization: `MediaBrowser Token="${this.server.apiKey}"` },
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      throw new InvalidInputError(t().playback.noAnswer);
    }
    if (res.status === 401) throw new InvalidInputError(t().playback.keyRefused);
    if (!res.ok) throw new InvalidInputError(t().playback.answered(res.status));
    return res;
  }
}

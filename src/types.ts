export type MediaType = "movie" | "tv";

export interface MemberProfile {
  displayName: string;
  photoUrl: string;
}

export interface Group {
  id: string;
  name: string;
  memberIds: string[];
  ownerId: string;
  memberProfiles: Record<string, MemberProfile>;
}

export interface Recommendation {
  tmdbId: number;
  mediaType: MediaType;
  title: string;
  overview: string;
  posterPath: string;
  addedBy: string;
  netScore: number;
  upvoters: string[];
  downvoters: string[];
  addedAtTimestamp: number;
}

export interface HiddenItem {
  tmdbId: number;
  title: string;
  posterPath: string;
  mediaType: MediaType;
  overview: string;
  hiddenAtTimestamp: number;
}

export interface Invite {
  id: string;
  targetEmail: string;
  groupId: string;
  groupName: string;
  inviterId: string;
}

export interface TmdbSearchResult {
  id: number;
  /**
   * Optional because the lists appended to a details request omit it: TMDB's
   * `similar` returns bare movie/tv objects with no media_type at all (#62). Typing
   * it as required was a lie that TypeScript could not catch — types are erased at
   * runtime, so instead of an error the entries just failed the movie/tv filter and
   * the rail came up silently empty. `similarTitles` fills the blank from the kind
   * of the request that produced them.
   */
  media_type?: MediaType | "person";
  title?: string;
  name?: string;
  overview?: string;
  poster_path?: string;
  first_air_date?: string;
  release_date?: string;
}

export interface TmdbDetails {
  id: number;
  /**
   * "More like this" (#62). TMDB uses two different key names for one UI concept:
   * movies expose `recommendations`, TV exposes `similar`. Only one is ever
   * populated for a given title; `similarTitles` normalizes them.
   */
  recommendations?: { results: TmdbSearchResult[] };
  similar?: { results: TmdbSearchResult[] };
  title?: string;
  name?: string;
  overview?: string;
  poster_path?: string;
  vote_average: number;
  credits?: {
    cast: Array<{
      name: string;
      character?: string;
      profile_path?: string;
    }>;
  };
  "watch/providers"?: TmdbWatchProviders;
}

export interface TmdbWatchProviders {
  results?: Record<string, TmdbRegionProviders>;
}

export interface TmdbRegionProviders {
  link?: string;
  flatrate?: TmdbWatchProvider[];
  free?: TmdbWatchProvider[];
  ads?: TmdbWatchProvider[];
  rent?: TmdbWatchProvider[];
  buy?: TmdbWatchProvider[];
}

export interface TmdbWatchProvider {
  provider_id: number;
  provider_name: string;
  logo_path?: string;
  display_priority?: number;
}

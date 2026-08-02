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
  media_type: MediaType | "person";
  title?: string;
  name?: string;
  overview?: string;
  poster_path?: string;
  first_air_date?: string;
  release_date?: string;
}

export interface TmdbDetails {
  id: number;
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

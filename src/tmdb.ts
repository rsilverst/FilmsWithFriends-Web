import type { MediaType, TmdbDetails, TmdbSearchResult } from "./types";

const API_BASE = "https://api.themoviedb.org/3";

function apiKey() {
  const key = import.meta.env.VITE_TMDB_API_KEY;
  if (!key) throw new Error("TMDB search is not configured yet.");
  return key;
}

async function request<T>(path: string, parameters: Record<string, string> = {}): Promise<T> {
  const url = new URL(`${API_BASE}${path}`);
  url.searchParams.set("api_key", apiKey());
  Object.entries(parameters).forEach(([key, value]) => url.searchParams.set(key, value));

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(response.status === 429 ? "TMDB is busy. Please try again shortly." : "TMDB could not complete that request.");
  }
  return response.json() as Promise<T>;
}

export async function searchTitles(query: string) {
  const response = await request<{ results: TmdbSearchResult[] }>("/search/multi", {
    query,
    language: "en-US",
    include_adult: "false",
  });
  return response.results.filter((result) => result.media_type === "movie" || result.media_type === "tv");
}

/**
 * Trending titles for the week, filling the otherwise-blank idle search screen (#59).
 * Same mixed movie/tv payload shape as searchTitles — entries carry media_type — so
 * TmdbSearchResult covers it with no new types.
 */
export async function trendingTitles() {
  const response = await request<{ results: TmdbSearchResult[] }>("/trending/all/week", {
    language: "en-US",
  });
  return response.results.filter((result) => result.media_type === "movie" || result.media_type === "tv");
}

/**
 * Sub-objects appended to a details request.
 *
 * Movies and TV differ by one key for the same UI concept ("More like this", #62):
 * TMDB exposes `recommendations` on movies and `similar` on TV. Ask for the wrong one
 * and the sub-object is simply absent — the rail vanishes with no error anywhere.
 *
 * Everything appended arrives in the response already being fetched, so adding a key
 * here costs no extra network call.
 */
export function detailsAppendToResponse(mediaType: string) {
  return `credits,watch/providers,${mediaType === "movie" ? "recommendations" : "similar"}`;
}

export function getTitleDetails(id: number, mediaType: string) {
  const endpoint = mediaType === "movie" ? `/movie/${id}` : `/tv/${id}`;
  // Streaming availability is included in this existing details response. TMDB
  // exposes it under the literal response key "watch/providers".
  return request<TmdbDetails>(endpoint, { append_to_response: detailsAppendToResponse(mediaType) });
}

/**
 * Related titles for the "More like this" rail, whichever key TMDB used.
 *
 * `mediaTypeFallback` is the kind of the request that produced the payload — TMDB
 * omits `media_type` on these nested lists, so a blank one is the same kind as its
 * parent. Without filling it in, every entry fails the movie/tv filter below and the
 * rail is silently empty.
 */
export function similarTitles(details: TmdbDetails, mediaTypeFallback: string) {
  const raw = details.recommendations?.results ?? details.similar?.results ?? [];
  return raw
    .map((result) => (result.media_type ? result : { ...result, media_type: mediaTypeFallback as MediaType }))
    .filter((result) => result.media_type === "movie" || result.media_type === "tv");
}

export function tmdbImage(path: string | undefined, size: "small" | "medium" | "profile" | "provider" = "small") {
  if (!path) return undefined;
  const widths = { small: "w185", medium: "w342", profile: "w185", provider: "w92" };
  return `https://image.tmdb.org/t/p/${widths[size]}${path}`;
}

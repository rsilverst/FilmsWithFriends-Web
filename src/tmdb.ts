import type { TmdbDetails, TmdbSearchResult } from "./types";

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

export function getTitleDetails(id: number, mediaType: string) {
  const endpoint = mediaType === "movie" ? `/movie/${id}` : `/tv/${id}`;
  // Streaming availability is included in this existing details response. TMDB
  // exposes it under the literal response key "watch/providers".
  return request<TmdbDetails>(endpoint, { append_to_response: "credits,watch/providers" });
}

export function tmdbImage(path: string | undefined, size: "small" | "medium" | "profile" | "provider" = "small") {
  if (!path) return undefined;
  const widths = { small: "w185", medium: "w342", profile: "w185", provider: "w92" };
  return `https://image.tmdb.org/t/p/${widths[size]}${path}`;
}

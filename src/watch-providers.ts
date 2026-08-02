import type { TmdbWatchProvider, TmdbWatchProviders } from "./types";

export const watchOffers = ["Subscription", "Free", "Free with ads", "Rent", "Buy"] as const;
export type WatchOffer = typeof watchOffers[number];

export interface ProviderAvailability {
  providerId: number;
  name: string;
  logoPath?: string;
  displayPriority: number;
  offers: WatchOffer[];
}

export interface RegionalWatchProviders {
  region: string;
  providers: ProviderAvailability[];
  justWatchLink?: string;
}

const offerBuckets: ReadonlyArray<readonly [WatchOffer, keyof Pick<NonNullable<TmdbWatchProviders["results"]>[string], "flatrate" | "free" | "ads" | "rent" | "buy">]> = [
  ["Subscription", "flatrate"],
  ["Free", "free"],
  ["Free with ads", "ads"],
  ["Rent", "rent"],
  ["Buy", "buy"],
];

function normalizedRegion(region: string) {
  return /^[a-z]{2}$/i.test(region) ? region.toUpperCase() : "US";
}

function asAvailability(provider: TmdbWatchProvider, offer: WatchOffer): ProviderAvailability | null {
  if (!Number.isInteger(provider.provider_id) || !provider.provider_name) return null;
  return {
    providerId: provider.provider_id,
    name: provider.provider_name,
    logoPath: provider.logo_path,
    displayPriority: typeof provider.display_priority === "number" ? provider.display_priority : 0,
    offers: [offer],
  };
}

/**
 * TMDB returns one list for each offer type. Collapse those lists into one row
 * per provider, retaining every offer type in its deliberate display order.
 */
export function providersForRegion(watchProviders: TmdbWatchProviders | undefined, region: string): RegionalWatchProviders {
  const selectedRegion = normalizedRegion(region);
  const entry = watchProviders?.results?.[selectedRegion];
  if (!entry) return { region: selectedRegion, providers: [] };

  const providers = new Map<number, ProviderAvailability>();
  for (const [offer, bucket] of offerBuckets) {
    for (const provider of entry[bucket] ?? []) {
      const next = asAvailability(provider, offer);
      if (!next) continue;
      const existing = providers.get(next.providerId);
      if (!existing) {
        providers.set(next.providerId, next);
        continue;
      }
      providers.set(next.providerId, {
        ...existing,
        displayPriority: Math.min(existing.displayPriority, next.displayPriority),
        offers: existing.offers.includes(offer) ? existing.offers : [...existing.offers, offer],
      });
    }
  }

  return {
    region: selectedRegion,
    providers: [...providers.values()].sort((left, right) => {
      const offerDifference = watchOffers.indexOf(left.offers[0]) - watchOffers.indexOf(right.offers[0]);
      if (offerDifference) return offerDifference;
      const priorityDifference = left.displayPriority - right.displayPriority;
      return priorityDifference || left.name.localeCompare(right.name);
    }),
    justWatchLink: entry.link,
  };
}

export function regionOptions(watchProviders: TmdbWatchProviders | undefined, selectedRegion: string) {
  const regions = new Set(
    Object.keys(watchProviders?.results ?? {})
      .filter((region) => /^[a-z]{2}$/i.test(region))
      .map((region) => region.toUpperCase()),
  );
  regions.add(normalizedRegion(selectedRegion));
  return [...regions].sort((left, right) => regionDisplayName(left).localeCompare(regionDisplayName(right)));
}

export function regionDisplayName(region: string) {
  const normalized = normalizedRegion(region);
  try {
    const locale = typeof navigator === "undefined" ? "en" : navigator.language;
    return new Intl.DisplayNames([locale], { type: "region" }).of(normalized) || normalized;
  } catch {
    return normalized;
  }
}

export function preferredWatchRegion() {
  try {
    const stored = window.localStorage.getItem("watch_region");
    if (stored) return normalizedRegion(stored);
  } catch {
    // Local storage can be unavailable in private browsing; locale remains useful.
  }

  try {
    const locale = typeof navigator === "undefined" ? "en-US" : navigator.language;
    return normalizedRegion(new Intl.Locale(locale).region || "US");
  } catch {
    return "US";
  }
}

export function persistWatchRegion(region: string) {
  const normalized = normalizedRegion(region);
  try {
    window.localStorage.setItem("watch_region", normalized);
  } catch {
    // The selected region still works for this screen if storage is unavailable.
  }
  return normalized;
}

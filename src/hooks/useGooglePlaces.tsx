import { useState, useEffect, useRef, useCallback } from 'react';
import { Capacitor } from '@capacitor/core';
import { supabase } from '@/integrations/supabase/client';
import type { SelectedPlace } from '@/types/place';

// Canonical SelectedPlace now lives in @/types/place. Re-exported here so the
// hook's existing consumers (DestinationSheet, CityAutocomplete, Home, Index,
// SearchResults) keep importing it from this module unchanged.
export type { SelectedPlace };

interface PlaceSuggestion {
  place_id: string;
  description: string;
  structured_formatting: {
    main_text: string;
    secondary_text: string;
  };
}

function newSessionId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }
}

// Module-level singleton — ensures script loads exactly once
let googleScriptPromise: Promise<void> | null = null;

function loadGooglePlacesScript(apiKey: string): Promise<void> {
  if (googleScriptPromise) return googleScriptPromise;

  googleScriptPromise = new Promise<void>((resolve, reject) => {
    // Already loaded (e.g. HMR re-evaluation but script persists in DOM)
    if (window.google?.maps?.places) {
      console.log('[places] google.maps.places already available');
      resolve();
      return;
    }

    // Check if script tag already exists in DOM (HMR edge case)
    const existing = document.querySelector('script[src*="maps.googleapis.com/maps/api/js"]');
    if (existing) {
      console.log('[places] script tag already in DOM, waiting for google.maps.places...');
      const check = () => {
        if (window.google?.maps?.places) {
          resolve();
        } else {
          setTimeout(check, 100);
        }
      };
      check();
      return;
    }

    const script = document.createElement('script');
    script.src = `https://maps.googleapis.com/maps/api/js?key=${apiKey}&libraries=places`;
    script.async = true;
    script.onload = () => {
      const check = () => {
        if (window.google?.maps?.places) {
          resolve();
        } else {
          setTimeout(check, 50);
        }
      };
      check();
    };
    script.onerror = () => {
      googleScriptPromise = null;
      reject(new Error('Failed to load Google Places script'));
    };
    document.head.appendChild(script);
  });

  return googleScriptPromise;
}

export const useGooglePlaces = (
  query: string,
  enabled: boolean = true,
  mode: 'city' | 'destination' = 'destination',
) => {
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [hasApiAccess, setHasApiAccess] = useState(true);
  const [ready, setReady] = useState(false);
  // The last search failed (network, timeout, Google error): show a retry, not "no matches".
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const autocompleteRef = useRef<google.maps.places.AutocompleteService | null>(null);
  const sessionTokenRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const placesServiceRef = useRef<google.maps.places.PlacesService | null>(null);
  const dummyDivRef = useRef<HTMLDivElement | null>(null);

  // Prefer env key; if missing, we use Supabase Edge Functions (they have GOOGLE_PLACES_KEY in secrets).
  //
  // On native (capacitor://localhost) we ALWAYS use the Edge Function, even when a client key is
  // present. The browser key (VITE_GOOGLE_PLACES_KEY) is HTTP-referrer-restricted; from the
  // capacitor:// origin Google rejects the JS SDK request with REQUEST_DENIED — "API keys with
  // referer restrictions cannot be used" — so getPlacePredictions returns nothing and suggestions
  // never populate. The Edge Function runs server-side with GOOGLE_PLACES_KEY (no referrer check).
  const apiKey = import.meta.env.VITE_GOOGLE_PLACES_KEY;
  const useEdgeFunction = Capacitor.isNativePlatform() || !apiKey;

  // Initialise: either load Google SDK (when key in env) or mark ready for Edge Function path
  useEffect(() => {
    const keyPreview = apiKey ? `${apiKey.slice(0, 6)}...` : 'MISSING';
    console.log('[places] init —', { apiKeyPreview: keyPreview, useEdgeFunction, willFetchSuggestions: 'when query.length >= 2 && enabled' });
    if (useEdgeFunction) {
      console.log('[places] using Supabase Edge Function for autocomplete (no client key)');
      setReady(true);
      return;
    }

    let cancelled = false;
    console.log('[places] loading Google Maps script (libraries=places)...');

    loadGooglePlacesScript(apiKey!)
      .then(() => {
        if (cancelled) {
          console.log('[places] script loaded but effect was cancelled (strict mode)');
          return;
        }
        console.log('[places] Google Places SDK ready — AutocompleteService & PlacesService created');
        autocompleteRef.current = new google.maps.places.AutocompleteService();
        sessionTokenRef.current = new google.maps.places.AutocompleteSessionToken();
        if (!dummyDivRef.current) {
          dummyDivRef.current = document.createElement('div');
        }
        placesServiceRef.current = new google.maps.places.PlacesService(dummyDivRef.current);
        setReady(true);
      })
      .catch((err) => {
        console.error('[places] script load failed:', err?.message ?? err);
        if (!cancelled) setHasApiAccess(false);
      });

    return () => { cancelled = true; };
  }, [apiKey, useEdgeFunction]);

  // One Places "session" = the keystrokes of one search + the details call
  // that ends it. Google bills a session as one unit when every request in it
  // carries the same token. SDK path: AutocompleteSessionToken (set at init).
  // Edge path: a UUID passed through to the edge function as `sessiontoken`.
  const edgeSessionRef = useRef<string>(newSessionId());

  // Results are tagged with the query they answer. `seqRef` increases on every
  // query change; a response is applied only if it is still the latest, so an
  // older query ("Cape") can never overwrite a newer one ("Cape To").
  const seqRef = useRef(0);
  const [resultsFor, setResultsFor] = useState('');

  // Fetch predictions: 150ms debounce, cancel in-flight requests on change.
  // Previous suggestions stay visible while the next set loads (isLoading).
  useEffect(() => {
    const seq = ++seqRef.current;
    if (!ready || !query || query.trim().length < 2 || !enabled) {
      setSuggestions([]);
      setResultsFor('');
      setIsLoading(false);
      setFailed(false);
      return;
    }

    setIsLoading(true);
    const abort = new AbortController();
    const isCurrent = () => seq === seqRef.current && !abort.signal.aborted;
    const apply = (list: PlaceSuggestion[], didFail = false) => {
      if (!isCurrent()) return;
      setSuggestions(list);
      setResultsFor(query);
      setIsLoading(false);
      setFailed(didFail);
    };

    const timeoutId = setTimeout(async () => {
      if (useEdgeFunction) {
        try {
          // Plain fetch (not supabase.functions.invoke) so the request can be aborted.
          const { data: auth } = await supabase.auth.getSession();
          const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string;
          const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/google-places-autocomplete`, {
            method: 'POST',
            signal: abort.signal,
            headers: {
              'Content-Type': 'application/json',
              apikey: anon,
              Authorization: `Bearer ${auth.session?.access_token ?? anon}`,
            },
            body: JSON.stringify({ input: query, mode, sessiontoken: edgeSessionRef.current }),
          });
          const data = (await res.json()) as {
            predictions?: Array<{
              place_id: string;
              description: string;
              structured_formatting?: { main_text: string; secondary_text: string };
            }>;
            status?: string;
          };
          if (!res.ok || (data?.status !== 'OK' && data?.status !== 'ZERO_RESULTS')) {
            console.warn('[places] edge autocomplete failed:', res.status, data?.status);
            apply([], true);
            return;
          }
          apply(
            (data.predictions ?? []).map((p) => ({
              place_id: p.place_id,
              description: p.description,
              structured_formatting: {
                main_text: p.structured_formatting?.main_text ?? p.description?.split(',')[0] ?? '',
                secondary_text: p.structured_formatting?.secondary_text ?? '',
              },
            })),
          );
        } catch (err) {
          if ((err as Error)?.name === 'AbortError') return;
          console.error('[places] edge autocomplete exception:', err);
          apply([], true);
        }
        return;
      }

      if (!autocompleteRef.current) {
        if (isCurrent()) setIsLoading(false);
        return;
      }

      const toSuggestion = (p: google.maps.places.AutocompletePrediction) => ({
        place_id: p.place_id,
        description: p.description,
        structured_formatting: {
          main_text: p.structured_formatting.main_text,
          secondary_text: p.structured_formatting.secondary_text,
        },
      });

      // Soft location bias toward the continental US (geographic center, ~2500km
      // radius) — mirrors the edge function's bias so SDK and edge-function paths
      // rank identically. Reorders/ranks results, doesn't exclude anything outside it.
      const US_BIAS_CENTER = new google.maps.LatLng(39.8283, -98.5795);
      const US_BIAS_RADIUS_METERS = 2500000;

      // The SDK can't abort a request; isCurrent() drops stale answers instead.
      // null: the request failed (anything but OK / ZERO_RESULTS).
      const getPredictions = (opts: Partial<google.maps.places.AutocompletionRequest>) =>
        new Promise<google.maps.places.AutocompletePrediction[] | null>((resolve) => {
          autocompleteRef.current!.getPlacePredictions(
            {
              input: query,
              sessionToken: sessionTokenRef.current!,
              location: US_BIAS_CENTER,
              radius: US_BIAS_RADIUS_METERS,
              ...opts,
            },
            (predictions, status) => {
              const S = google.maps.places.PlacesServiceStatus;
              resolve(status === S.OK && predictions ? predictions : status === S.ZERO_RESULTS ? [] : null);
            }
          );
        });

      if (mode === 'city') {
        // (cities) collection already excludes businesses — one call is enough.
        getPredictions({ types: ['(cities)'] }).then((predictions) => apply((predictions ?? []).map(toSuggestion), predictions === null));
        return;
      }

      // Destination search: mirrors the edge function's (regions) + colloquial/
      // natural_feature merge — see google-places-autocomplete/index.ts for why.
      Promise.all([
        getPredictions({ types: ['(regions)'] }),
        getPredictions({}),
      ]).then(([regionsRaw, broadRaw]) => {
        const regionsPredictions = regionsRaw ?? [], broadPredictions = broadRaw ?? [];
        const seenPlaceIds = new Set(regionsPredictions.map((p) => p.place_id));
        const extras = broadPredictions.filter(
          (p) =>
            !seenPlaceIds.has(p.place_id) &&
            p.types?.some((t) => t === 'colloquial_area' || t === 'natural_feature')
        );
        const list = [...regionsPredictions, ...extras];
        // Failed only if nothing came back and a call failed (both, or regions with nothing from the other).
        apply(list.map(toSuggestion), !list.length && (regionsRaw === null || broadRaw === null));
      });
    }, 150);

    return () => {
      clearTimeout(timeoutId);
      abort.abort();
    };
  }, [query, enabled, ready, useEdgeFunction, mode, attempt]);

  /** Run the same search again (after a failure). */
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  /** Start a new billing session (e.g. when the search view is reopened). */
  const resetSession = useCallback(() => {
    edgeSessionRef.current = newSessionId();
    if (!useEdgeFunction && window.google?.maps?.places) {
      sessionTokenRef.current = new google.maps.places.AutocompleteSessionToken();
    }
  }, [useEdgeFunction]);

  const getPlaceDetails = useCallback(
    async (placeId: string): Promise<SelectedPlace | null> => {
      console.log('[places] getPlaceDetails REQUEST —', { placeId, useEdgeFunction });

      if (useEdgeFunction) {
        try {
          const { data, error } = await supabase.functions.invoke<{
            result?: {
              name?: string;
              formatted_address?: string;
              place_id?: string;
              geometry?: { location?: { lat: number; lng: number } };
              address_components?: Array<{ types: string[]; short_name?: string; long_name?: string }>;
            };
            status?: string;
            // Pass place_id via the query string, not a POST body: the deployed
            // google-place-details function reads req.json() for the body and that
            // throws in the edge runtime (returns 400 "Place ID parameter is
            // required"), but it reads url.searchParams.get('place_id') first. The
            // sibling autocomplete fn parses the body via req.text() and works — so
            // this only affects details. Query-param avoids that path entirely.
          }>(`google-place-details?place_id=${encodeURIComponent(placeId)}&sessiontoken=${encodeURIComponent(edgeSessionRef.current)}`);
          // The details call ends the Places session; the next search starts a new one.
          edgeSessionRef.current = newSessionId();

          console.log('[places] edge place-details RESPONSE —', {
            status: data?.status,
            error: error ? { message: error.message } : null,
            hasResult: !!data?.result,
            hasGeometry: !!data?.result?.geometry?.location,
          });

          if (error) {
            console.warn('[places] edge place-details error:', error);
            return null;
          }
          if (data?.status !== 'OK' || !data?.result?.geometry?.location) {
            console.warn('[places] edge place-details missing OK/geometry:', data?.status);
            return null;
          }
          const r = data.result;
          const loc = r.geometry!.location!;
          const countryComponent = r.address_components?.find((c) => c.types.includes('country'));
          const regionComponent = r.address_components?.find((c) =>
            c.types.includes('administrative_area_level_1')
          );
          return {
            name: r.name ?? '',
            formatted_address: r.formatted_address ?? '',
            country_code: countryComponent?.short_name?.toLowerCase(),
            latitude: loc.lat,
            longitude: loc.lng,
            region: regionComponent?.long_name,
            region_code: regionComponent?.short_name,
            country: countryComponent?.long_name,
            place_id: r.place_id ?? placeId,
          };
        } catch (err) {
          console.error('[places] edge place-details EXCEPTION:', err);
          return null;
        }
      }

      if (!placesServiceRef.current) {
        console.warn('[places] getPlaceDetails: placesServiceRef is null');
        return null;
      }

      return new Promise((resolve) => {
        const request = { placeId, fields: ['geometry', 'formatted_address', 'name', 'address_components', 'place_id'], sessionToken: sessionTokenRef.current! };
        console.log('[places] SDK getDetails REQUEST —', request);
        placesServiceRef.current!.getDetails(
          request,
          (place, status) => {
            sessionTokenRef.current = new google.maps.places.AutocompleteSessionToken();
            const statusStr = typeof status === 'string' ? status : (status as unknown as string);
            console.log('[places] SDK getDetails RESPONSE —', { status: statusStr, hasPlace: !!place, hasGeometry: !!place?.geometry?.location });
            if (statusStr !== 'OK') {
              console.warn('[places] SDK getDetails non-OK status:', statusStr);
            }

            if (
              status === google.maps.places.PlacesServiceStatus.OK &&
              place?.geometry?.location
            ) {
              const countryComponent = place.address_components?.find((c) =>
                c.types.includes('country')
              );
              const regionComponent = place.address_components?.find((c) =>
                c.types.includes('administrative_area_level_1')
              );

              resolve({
                name: place.name || '',
                formatted_address: place.formatted_address || '',
                country_code: countryComponent?.short_name?.toLowerCase(),
                latitude: place.geometry.location.lat(),
                longitude: place.geometry.location.lng(),
                region: regionComponent?.long_name,
                region_code: regionComponent?.short_name,
                country: countryComponent?.long_name,
                place_id: place.place_id || placeId,
              });
            } else {
              resolve(null);
            }
          }
        );
      });
    },
    [useEdgeFunction]
  );

  return { suggestions, resultsFor, isLoading, failed, retry, hasApiAccess, getPlaceDetails, resetSession };
};

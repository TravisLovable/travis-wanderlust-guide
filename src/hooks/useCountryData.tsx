import { useState, useEffect } from 'react';
import { countryCodeToCurrency } from '@/utils/currencyMapping';

export interface CountryData {
    code: string;
    name: string;
    flag: string;
    currency?: string;
    currencySymbol?: string;
    timezone?: string;
    region?: string;
    subregion?: string;
}

export interface CountryApiResponse {
    name: {
        common: string;
        official: string;
    };
    cca2: string;
    cca3: string;
    currencies?: Record<string, { name: string; symbol: string }>;
    timezones?: string[];
    region: string;
    subregion?: string;
    flags: {
        png: string;
        svg: string;
    };
}

export const useCountryData = () => {
    const [countries, setCountries] = useState<CountryData[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    // Country list built on-device. REST Countries v3.1 (used before) was shut
    // down and now returns "API version deprecated", which left the profile
    // country picker empty. Names come from the OS's CLDR data (Intl), flags
    // from flagcdn (already used elsewhere), currency from our static table.
    // Retired ISO aliases (DD, YU, ZR…) are skipped.
    const fetchAllCountries = async () => {
        try {
            setIsLoading(true);
            setError(null);
            setCountries(buildCountryList());
        } catch (err) {
            console.error('Error building country list:', err);
            setError(err instanceof Error ? err.message : 'Failed to load countries');
        } finally {
            setIsLoading(false);
        }
    };

    // Get country by code
    const getCountryByCode = async (countryCode: string): Promise<CountryData | null> => {
        const code = countryCode.trim().toUpperCase();
        return buildCountryList().find((c) => c.code === code) ?? null;
    };

    // Search countries by name
    const searchCountries = (query: string): CountryData[] => {
        if (!query.trim()) return countries;

        const lowerQuery = query.toLowerCase();
        return countries.filter(country =>
            country.name.toLowerCase().includes(lowerQuery) ||
            country.code.toLowerCase().includes(lowerQuery)
        );
    };

    // Get countries by region
    const getCountriesByRegion = (region: string): CountryData[] => {
        return countries.filter(country => country.region === region);
    };

    useEffect(() => {
        fetchAllCountries();
    }, []);

    return {
        countries,
        isLoading,
        error,
        refetch: fetchAllCountries,
        getCountryByCode,
        searchCountries,
        getCountriesByRegion
    };
};

let cachedList: CountryData[] | null = null;

function buildCountryList(): CountryData[] {
    if (cachedList) return cachedList;
    const names = new Intl.DisplayNames(['en'], { type: 'region' });
    const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const out: CountryData[] = [];
    for (const a of A) {
        for (const b of A) {
            const code = a + b;
            let name: string | undefined;
            try {
                name = names.of(code);
                if (!name || name === code) continue;
                if (new Intl.Locale('und-' + code).maximize().region !== code) continue;
            } catch {
                continue;
            }
            // Skip non-country groupings CLDR also names (EU, UN, "Outlying Oceania", …).
            if (['EU', 'EZ', 'UN', 'QO', 'XA', 'XB', 'ZZ', 'AQ'].includes(code)) continue;
            const cur = countryCodeToCurrency[code];
            out.push({
                code,
                name,
                flag: `https://flagcdn.com/${code.toLowerCase()}.svg`,
                currency: cur?.code,
                currencySymbol: cur?.symbol,
            });
        }
    }
    cachedList = out.sort((x, y) => x.name.localeCompare(y.name));
    return cachedList;
}

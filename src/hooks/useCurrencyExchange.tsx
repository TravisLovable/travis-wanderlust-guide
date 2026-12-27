
import { useState, useEffect } from 'react';
import { fetchRate } from '@/lib/tripFetch';
import { getCurrencyFromPlace } from '@/utils/currencyMapping';



interface ExchangeRates {
  [key: string]: number;
}

interface CurrencyData {
  rate: number;
  symbol: string;
  name: string;
  lastUpdated: string;
}

interface MultiCurrencyData {
  [currencyCode: string]: {
    rate: number;
    symbol: string;
    name: string;
    lastUpdated: string;
  };
}

export const useCurrencyExchange = (baseCurrency: string = 'USD', placeDetails?: { country_code?: string; formatted_address?: string; name?: string }) => {
  const [currencyData, setCurrencyData] = useState<CurrencyData | null>(null);
  const [multiCurrencyData, setMultiCurrencyData] = useState<MultiCurrencyData>({});
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Determine target currency from place details
  const targetCurrencyInfo = placeDetails ? getCurrencyFromPlace(placeDetails) : { code: 'USD', symbol: '$', name: 'US Dollar' };
  const targetCurrency = targetCurrencyInfo.code;



  useEffect(() => {
    const fetchExchangeRates = async () => {


      try {
        setIsLoading(true);
        setError(null);

        // The rate comes from trip-facts (server-side key and cache).
        const r = baseCurrency === targetCurrency ? { rate: 1, updated: null } : await fetchRate(baseCurrency, targetCurrency);
        if (!r) throw new Error('Exchange rate unavailable');
        const data = { conversion_rate: r.rate, time_last_update_utc: r.updated ?? new Date().toUTCString() };

        // Update single currency data
        const newCurrencyData = {
          rate: data.conversion_rate,
          symbol: targetCurrencyInfo.symbol,
          name: targetCurrencyInfo.name,
          lastUpdated: new Date(data.time_last_update_utc).toLocaleTimeString()
        };
        setCurrencyData(newCurrencyData);

        // Update multi-currency data
        const newMultiCurrencyData = {
          ...multiCurrencyData,
          [targetCurrency]: {
            rate: data.conversion_rate,
            symbol: targetCurrencyInfo.symbol,
            name: targetCurrencyInfo.name,
            lastUpdated: new Date(data.time_last_update_utc).toLocaleTimeString()
          }
        };

        setMultiCurrencyData(newMultiCurrencyData);

      } catch (err) {
        console.error('💥 Error in currency exchange fetch:', err);

        setError(err instanceof Error ? err.message : 'Failed to fetch exchange rates');

        // No fabricated fallback rates — clear data so the UI shows "—" honestly.
        setCurrencyData(null);
      } finally {
        setIsLoading(false);
      }
    };

    fetchExchangeRates();

    // Refresh rates every 5 minutes
    const interval = setInterval(fetchExchangeRates, 5 * 60 * 1000);

    return () => clearInterval(interval);
  }, [baseCurrency, targetCurrency, targetCurrencyInfo.symbol, targetCurrencyInfo.name, placeDetails?.country_code]);

  return {
    currencyData,
    multiCurrencyData,
    targetCurrency,
    isLoading,
    error,
    refetch: () => window.location.reload()
  };
};

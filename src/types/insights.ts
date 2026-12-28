export interface TravisInsights {
  /** One-to-two sentence synthesis, grounded on verified card data. */
  summary: string | null;
  /** Form names in the summary linked to their official sites (approved forms only). */
  summaryLinks?: { text: string; url: string }[] | null;
  greeting: string | null;
  weather: string | null;
  localTime: string | null;
  waterSafety: string | null;
  uvIndex: string | null;
  pharmacyIntel: string | null;
  powerAdapter: string | null;
  currency: string | null;
  visa: string | null;
  healthEntry: string | null;
  transportation: string | null;
  localHolidays: string | null;
  localEvents: string | null;
  culturalInsights: string | null;
  insiderAsides: string[] | null;
}

export interface InsightRequest {
  destination: {
    city: string;
    country: string;
    lat: number;
    lng: number;
  };
  dates: {
    start: string;
    end: string;
  };
  user: {
    firstName: string;
    originCity: string;
    originCountry: string;
  };
  widgetData: Record<string, any>;
}

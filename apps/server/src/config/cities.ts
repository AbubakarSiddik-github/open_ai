export interface CityDefault {
  name: string;
  lat: number;
  lng: number;
  defaultAddress: string;
}

export const CITY_DEFAULTS: Record<string, CityDefault> = {
  bengaluru: {
    name: 'Bengaluru',
    lat: 12.96801,
    lng: 77.5871,
    defaultAddress: 'MG Road, Bengaluru 560001',
  },
  bangalore: {
    name: 'Bengaluru',
    lat: 12.96801,
    lng: 77.5871,
    defaultAddress: 'MG Road, Bengaluru 560001',
  },
  mumbai: {
    name: 'Mumbai',
    lat: 19.05897,
    lng: 72.87822,
    defaultAddress: 'Bandra Kurla Complex, Mumbai 400051',
  },
  delhi: {
    name: 'Delhi',
    lat: 28.62248,
    lng: 77.21457,
    defaultAddress: 'Connaught Place, New Delhi 110001',
  },
  'new delhi': {
    name: 'Delhi',
    lat: 28.62248,
    lng: 77.21457,
    defaultAddress: 'Connaught Place, New Delhi 110001',
  },
  hyderabad: {
    name: 'Hyderabad',
    lat: 17.38923,
    lng: 78.48036,
    defaultAddress: 'Banjara Hills, Hyderabad 500034',
  },
  pune: {
    name: 'Pune',
    lat: 18.51159,
    lng: 73.87447,
    defaultAddress: 'Koregaon Park, Pune 411001',
  },
  chennai: {
    name: 'Chennai',
    lat: 13.06893,
    lng: 80.27467,
    defaultAddress: 'T. Nagar, Chennai 600017',
  },
};

export const SUPPORTED_CITIES = [
  'Bengaluru',
  'Mumbai',
  'Delhi',
  'Hyderabad',
  'Pune',
  'Chennai',
] as const;

export function resolveCity(input: string): CityDefault | null {
  const key = input.trim().toLowerCase();
  return CITY_DEFAULTS[key] ?? null;
}

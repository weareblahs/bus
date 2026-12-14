export type GeocodeMatrix = { src: [number, number]; dest: [number, number] }[];

// originally from publicJsonTypes
// the following types are related to internally-parsed
// data converted from GTFS static data to JSON object arrays

export type Route = {
  routeId: string;
  routeName: string;
  routeShortName: string;
  routeColor: string;
  routeTextColor: string;
  routeStations: string[];
  routeStationsRev: string[];
};

export type Routes = Route[];

export type Station = {
  id: string;
  name: string;
  lat: number;
  lon: number;
};

export type Stations = Station[];

export type RelatedRoutes = {
  [routeId: string]: string[];
};

// StationNav is used for storing previous/current/next station
export type StationNav = {
  prev: Station | null;
  cur: Station;
  next: Station | null;
  dist: number | null;
  dur: number | null;
  geo: any;
};

// Provider-related types for first-time landing screen
// These properties are used to set state related to the URLs and IDs
// via zustand

export type Provider = { name: string; realtimeUrl: string; id: string };

export type Providers = Provider[];

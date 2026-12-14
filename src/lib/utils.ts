import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import type {
  Providers,
  RelatedRoutes,
  Routes,
  Station,
  StationNav,
  Stations,
} from "./types";
import ky, { HTTPError } from "ky";
import haversine from "haversine-distance";
import { ORS, type ORSMatrixParams } from "@routingjs/ors";
import type { GeocodeMatrix } from "./types";
import * as GtfsRealtimeBindings from "gtfs-realtime-bindings";
import { useVars } from "./state";

// ORS is used in multiple functions
const apiKey = import.meta.env.VITE_ORS_API_KEY ?? "";
const orsUrl =
  import.meta.env.VITE_ORS_URL ?? "https://api.heigit.org/openrouteservice";
// custom URL if available in environmental variables, else default openrouteservice API endpoint
const ors = new ORS({
  apiKey: apiKey,
  baseUrl: orsUrl,
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export async function retrieveRelatedRoutes(
  pid: string,
  alt: boolean,
): Promise<RelatedRoutes | null> {
  try {
    const fetch = await ky.get(
      `${window.location.href}/${pid}/relatedRoutes${alt ? "Alt" : ""}.json`,
    );
    const resp = (await fetch.json()) as RelatedRoutes;
    return resp;
  } catch (e) {
    return null;
  }
}

export async function retrieveStationList(
  pid: string,
): Promise<Stations | null> {
  try {
    const fetch = await ky.get(`${window.location.href}/${pid}/stations.json`);
    const resp = (await fetch.json()) as Stations;
    return resp;
  } catch (e) {
    return null;
  }
}

export async function retrieveRoutes(pid: string): Promise<Routes | null> {
  try {
    const fetch = await ky.get(`${window.location.href}/${pid}/routes.json`);
    const resp = (await fetch.json()) as Routes;
    return resp;
  } catch (e) {
    return null;
  }
}

export async function findNearestFromStations(
  lat: number,
  lon: number,
  stnList: Stations,
  availStn: string[],
): Promise<StationNav | null> {
  const stationList = stnList.filter((s) => availStn.includes(s.id)); // station list including lat/lon for comparision
  if (stationList.length !== 0) {
    const avgDistList: number[] = [];
    stationList.forEach((s) => {
      const avgDist = haversine({ lat, lon }, { lat: s.lat, lon: s.lon });
      avgDistList.push(avgDist);
    });
    const sortedDistList = avgDistList.toSorted((a, b) => a - b);

    const prev =
      stationList[avgDistList.indexOf(sortedDistList[0]) - 1] ?? null;
    const cur = stationList[avgDistList.indexOf(sortedDistList[0])]; // since both avgDistList and stationList has the same arrangement this is used
    const next = stationList[avgDistList.indexOf(sortedDistList[0]) + 1];

    try {
      // ORS matrix implemented
      // const osrmDist = await getOSRMDistance(lat, lon, cur.lat, cur.lon);
      const geocodeResponse = await getORSgeocode(lat, lon);

      return {
        prev,
        cur,
        next,
        dist: null,
        dur: null,
        geo:
          geocodeResponse &&
          geocodeResponse.features &&
          geocodeResponse.features.length > 0
            ? geocodeResponse.features[0].properties
            : [],
      };
    } catch (e) {
      console.log("OSRM error: ", e);
      return {
        prev,
        cur,
        next,
        dist: null,
        dur: null,
        geo: [],
      };
    }
  }
  return null;
}

export async function findNearestFromStationsBatch(
  coordinates: [number, number][],
  stnList: Stations,
  availStn: string[],
) {
  const filteredStations = stnList.filter((s: Station) =>
    availStn.includes(s.id),
  );

  const locations: [number, number][] = [
    ...coordinates,
    ...filteredStations.map((fs: Station): [number, number] => [
      parseFloat(`${fs.lat}`) ?? -1,
      parseFloat(`${fs.lon}`) ?? -1,
    ]),
  ];

  const sources = coordinates.map((_, i) => i);
  const destinations = availStn.map((_, i) => i + sources.length);

  try {
    const m = await ors.matrix(locations, "driving-car", {
      metrics: ["duration", "distance"],
      sources,
      destinations,
    } as ORSMatrixParams);

    const distances = m.distances ?? [];

    const nearest = coordinates.map((_, busIndex) => {
      const durations = m.durations[busIndex];

      const ranked = filteredStations
        .map((stop, stopIndex) => ({
          ...stop,
          duration: durations[stopIndex] ?? null,
          distance: distances[busIndex]?.[stopIndex] ?? null,
        }))
        .filter((s) => s.duration !== null)
        .sort((a, b) => (a.distance ?? -1) - (b.distance ?? -1));

      return {
        id: ranked[0].id,
        dur: ranked[0].duration,
        dist: ranked[0].distance,
      };
    });

    const out = await Promise.all(
      nearest.map(async (nr, idx) => {
        const n: string = nr.id;
        const cur = filteredStations.find((fs) => fs.id === n);

        if (!cur) return null;
        const prev =
          filteredStations.find(
            (fs) => fs.id === availStn[availStn.indexOf(n) - 1],
          ) ?? null;
        const next =
          filteredStations.find(
            (fs) => fs.id === availStn[availStn.indexOf(n) + 1],
          ) ?? null;

        try {
          const geocodeResponse = await getORSgeocode(
            coordinates[idx][0],
            coordinates[idx][1],
          );

          return {
            prev,
            cur,
            next,
            dist: nr.dist,
            dur: nr.dur,
            geo:
              geocodeResponse &&
              geocodeResponse.features &&
              geocodeResponse.features.length > 0
                ? geocodeResponse.features[0].properties
                : [],
          };
        } catch (e) {
          return {
            prev,
            cur,
            next,
            dist: nr.dist,
            dur: nr.dur,
            geo: null,
          };
        }
      }),
    );

    return out;
  } catch (e) {
    return null;
  }
}

export async function getOSRMDistance(
  p1lat: number | undefined,
  p1lon: number | undefined,
  p2lat: number | undefined,
  p2lon: number | undefined,
): Promise<{ distance: number; duration: number } | undefined> {
  if (p1lat && p1lon && p2lat && p2lon) {
    const dir = await ors.directions(
      [
        [p1lat, p1lon],
        [p2lat, p2lon],
      ],
      "driving-car",
    );
    return dir.directions[0].feature?.properties;
  } else {
    throw Error("One of the values are not specified");
  }
}

export async function getORSgeocode(
  lat: number | undefined,
  lon: number | undefined,
): Promise<any> {
  try {
    // size and boundary.country are set accordingly to use case of bus?
    // size=1 > return exactly 1 result
    // boundary.country value limits to malaysia only
    const resp = ky.get(
      `https://api.heigit.org/pelias/v1/reverse?&point.lat=${lat}&point.lon=${lon}&size=1&boundary.country=MY`,
      { headers: { Authorization: apiKey } },
    );
    return resp.json();
  } catch (e) {
    throw Error("Geocode Retrieval Failure");
  }
}

export async function getGeocodeMatrix(matrix: GeocodeMatrix) {
  console.log(matrix);
  const locations = matrix.flatMap(({ src, dest }) => [src, dest]);
  const sources = matrix.map((_, i) => i * 2);
  const destinations = matrix.map((_, i) => i * 2 + 1);

  try {
    const m = await ors.matrix(locations, "driving-car", {
      sources,
      destinations,
      metrics: ["duration", "distance"],
    } as ORSMatrixParams);
    const results = matrix.map((_, i) => ({
      dur: m.durations?.[i]?.[i], // seconds
      dist: m.distances?.[i]?.[i], // meters
    }));
    return results;
  } catch (e) {
    throw new Error(`ORS Matrix retrieval error: ${e}`);
  }
}

export type GTFSData = GtfsRealtimeBindings.transit_realtime.FeedMessage;

export async function getGtfsData(): Promise<GTFSData> {
  const gtfsDataUrl = useVars.getState().realtimeUrl; // zustand store
  try {
    const response = await ky.get(gtfsDataUrl);
    const buffer = await response.arrayBuffer();
    const feed = GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(
      new Uint8Array(buffer),
    );
    return feed;
  } catch (e) {
    if (e instanceof HTTPError && e.response.status == 429) {
      // most GTFS data error from data.gov.my are
      // mostly 429 (ratelimit). if blank data is
      // retrieved it will only return a blank GTFS-R
      // protobuf
      //
      // if over 4 requests/minute it will return a ratelimit
      // msg with Retry-After header so it will be parsed through
      // there
      //
      // TODO: fix rate limit retry seconds
      const rateLimitRetrySec = e.response.headers.get("Retry-After");
      throw new Error(
        `data.gov.my Ratelimit reachecd - expect to retry after ${rateLimitRetrySec} seconds`,
      );
    }
    throw e; // throw other error types
  }
}

export async function getTimeLeftData(
  coordinates: [number, number][],
  licensePlate: string[],
  stnList: Stations,
  availStn: string[],
  curStnId: string[],
  targetStnId: string,
) {
  const targetStnIdx = availStn.indexOf(targetStnId);
  const targetStn =
    stnList.find((stn: Station) => stn.id === targetStnId) ?? undefined;
  const targetLatLon: [number, number] = [
    targetStn?.lat ?? -1,
    targetStn?.lon ?? -1,
  ];

  const stnDiff = curStnId.map((s) => targetStnIdx - availStn.indexOf(s));

  const geoMatrix: GeocodeMatrix = coordinates.map((c) => ({
    src: [c[0] ?? -1, c[1] ?? -1],
    dest: targetLatLon,
  }));

  const matrix = await getGeocodeMatrix(geoMatrix);
  console.log(
    matrix.map((mat, idx) => ({
      ...mat,
      lic: licensePlate[idx],
      diff: stnDiff,
    })),
  );
  try {
    return [];
  } catch (e) {
    return null;
  }
}

export async function retrieveAvailableProviders(): Promise<Providers | []> {
  const baseUrl: string = window.location.origin;

  try {
    const availableProviders = await ky.get(`${baseUrl}/providers.json`);
    return availableProviders.json();
  } catch (e) {
    return [];
  }
}

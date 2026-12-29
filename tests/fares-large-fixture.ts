/**
 * A synthetic Fares v2 feed shaped like the MBTA's: four networks, twenty
 * areas, three timeframe groups and four rider categories, with a commuter
 * rail zone-to-zone matrix that blows `fare_leg_rules.txt` up to thousands of
 * rows. Generated rather than checked in, so the repository holds the recipe
 * and not hundreds of kilobytes of CSV. `fixtures/fares-large/build.sh` zips it
 * for the Load dialog.
 */

import type { Csvs } from './feed-io';

const CR_ZONES = 16;
const FERRY_AREAS = ['hingham', 'hull', 'boston', 'charlestown'];
const NETWORKS = ['subway', 'bus', 'commuter_rail', 'ferry'];
const ROUTE_TYPES: Record<string, number> = {
  subway: 1,
  bus: 3,
  commuter_rail: 2,
  ferry: 4,
};
const TIMEFRAME_GROUPS = ['peak', 'off_peak', 'weekend'];
const CATEGORIES = [
  { id: 'adult', name: 'Adult', share: 1, isDefault: '1' },
  { id: 'reduced', name: 'Senior and disability', share: 0.5, isDefault: '0' },
  { id: 'student', name: 'Student', share: 0.5, isDefault: '0' },
  { id: 'youth', name: 'Youth', share: 0, isDefault: '0' },
];
const MEDIA = [
  { id: 'charlie_card', name: 'CharlieCard', type: '2' },
  { id: 'mticket', name: 'mTicket', type: '4' },
];

const pad = (n: number) => String(n).padStart(2, '0');
const crZone = (i: number) => `cr_zone_${pad(i + 1)}`;

function csv(header: string[], rows: (string | number)[][]): string {
  return [header, ...rows].map((r) => r.join(',')).join('\n') + '\n';
}

/** Rows of a product sold to one rider category on every medium. */
function productRows(
  id: string,
  name: string,
  category: (typeof CATEGORIES)[number],
  adultAmount: number
): (string | number)[][] {
  const amount = (adultAmount * category.share).toFixed(2);
  return MEDIA.map((m) => [
    `${id}_${category.id}`,
    `${name} (${category.name})`,
    category.id,
    m.id,
    amount,
    'USD',
  ]);
}

export function faresLargeCsvs(): Csvs {
  const crStops = Array.from({ length: CR_ZONES }, (_, i) => ({
    id: `cr_${pad(i + 1)}`,
    area: crZone(i),
    lat: 42.36 - i * 0.02,
    lon: -71.06 - i * 0.03,
  }));
  const ferryStops = FERRY_AREAS.map((a, i) => ({
    id: `ferry_${a}`,
    area: `ferry_${a}`,
    lat: 42.36 - i * 0.03,
    lon: -70.95 + i * 0.02,
  }));
  const otherStops = [
    { id: 'subway_a', lat: 42.355, lon: -71.06 },
    { id: 'subway_b', lat: 42.365, lon: -71.07 },
    { id: 'bus_a', lat: 42.35, lon: -71.08 },
    { id: 'bus_b', lat: 42.34, lon: -71.09 },
  ];
  const allStops = [...crStops, ...ferryStops, ...otherStops];

  const routes = NETWORKS.map((n) => ({
    id: `r_${n}`,
    network: n,
    type: ROUTE_TYPES[n],
    stops: {
      subway: ['subway_a', 'subway_b'],
      bus: ['bus_a', 'bus_b'],
      commuter_rail: crStops.map((s) => s.id),
      ferry: ferryStops.map((s) => s.id),
    }[n]!,
  }));

  const stopTimes: (string | number)[][] = [];
  const trips: (string | number)[][] = [];
  for (const route of routes) {
    for (const service of ['weekday', 'weekend']) {
      const tripId = `${route.id}_${service}`;
      trips.push([route.id, service, tripId]);
      route.stops.forEach((stop, seq) => {
        const minutes = 8 * 60 + seq * 4;
        const time = `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}:00`;
        stopTimes.push([tripId, time, time, stop, seq + 1]);
      });
    }
  }

  const products: (string | number)[][] = [];
  const legRules: (string | number)[][] = [];
  for (const category of CATEGORIES) {
    products.push(...productRows('subway_fare', 'Subway', category, 2.4));
    products.push(...productRows('bus_fare', 'Bus', category, 1.7));
    products.push(...productRows('ferry_fare', 'Ferry', category, 9.75));
    products.push(...productRows('transfer', 'Transfer', category, 0));
    for (let d = 0; d < CR_ZONES; d++) {
      products.push(
        ...productRows(
          `cr_d${pad(d)}`,
          `Commuter Rail ${d} zones`,
          category,
          2.4 + d * 0.75
        )
      );
    }

    for (const network of ['subway', 'bus']) {
      for (const tf of TIMEFRAME_GROUPS) {
        legRules.push([
          `lg_${network}`,
          network,
          '',
          '',
          tf,
          tf,
          `${network}_fare_${category.id}`,
        ]);
      }
    }
    for (let from = 0; from < CR_ZONES; from++) {
      for (let to = 0; to < CR_ZONES; to++) {
        for (const tf of TIMEFRAME_GROUPS) {
          legRules.push([
            'lg_commuter_rail',
            'commuter_rail',
            crZone(from),
            crZone(to),
            tf,
            tf,
            `cr_d${pad(Math.abs(from - to))}_${category.id}`,
          ]);
        }
      }
    }
    for (const from of FERRY_AREAS) {
      for (const to of FERRY_AREAS) {
        if (from !== to) {
          legRules.push([
            'lg_ferry',
            'ferry',
            `ferry_${from}`,
            `ferry_${to}`,
            '',
            '',
            `ferry_fare_${category.id}`,
          ]);
        }
      }
    }
  }

  const transferRules: (string | number)[][] = [];
  const transferPairs = [
    ['lg_bus', 'lg_bus'],
    ['lg_bus', 'lg_subway'],
    ['lg_subway', 'lg_bus'],
    ['lg_commuter_rail', 'lg_subway'],
    ['lg_commuter_rail', 'lg_bus'],
    ['lg_ferry', 'lg_subway'],
  ];
  for (const [from, to] of transferPairs) {
    for (const category of CATEGORIES) {
      transferRules.push([
        from,
        to,
        from === to ? 1 : '',
        7200,
        1,
        0,
        `transfer_${category.id}`,
      ]);
    }
  }

  const timeframes: (string | number)[][] = [
    ['peak', '06:30:00', '09:30:00', 'weekday'],
    ['peak', '15:30:00', '18:30:00', 'weekday'],
    ['off_peak', '00:00:00', '06:30:00', 'weekday'],
    ['off_peak', '09:30:00', '15:30:00', 'weekday'],
    ['off_peak', '18:30:00', '24:00:00', 'weekday'],
    ['weekend', '00:00:00', '24:00:00', 'weekend'],
  ];

  return {
    agency: csv(
      ['agency_id', 'agency_name', 'agency_url', 'agency_timezone'],
      [
        [
          'mt',
          'Metro Transit (synthetic)',
          'https://example.org',
          'America/New_York',
        ],
      ]
    ),
    feed_info: csv(
      [
        'feed_publisher_name',
        'feed_publisher_url',
        'feed_lang',
        'feed_version',
      ],
      [['gtfs.zone fixtures', 'https://example.org', 'en', 'fares-large']]
    ),
    calendar: csv(
      [
        'service_id',
        'monday',
        'tuesday',
        'wednesday',
        'thursday',
        'friday',
        'saturday',
        'sunday',
        'start_date',
        'end_date',
      ],
      [
        ['weekday', 1, 1, 1, 1, 1, 0, 0, '20260101', '20261231'],
        ['weekend', 0, 0, 0, 0, 0, 1, 1, '20260101', '20261231'],
      ]
    ),
    stops: csv(
      ['stop_id', 'stop_name', 'stop_lat', 'stop_lon'],
      allStops.map((s) => [
        s.id,
        s.id.replace(/_/g, ' '),
        s.lat.toFixed(4),
        s.lon.toFixed(4),
      ])
    ),
    routes: csv(
      ['route_id', 'agency_id', 'route_short_name', 'route_type'],
      routes.map((r) => [r.id, 'mt', r.network, r.type])
    ),
    trips: csv(['route_id', 'service_id', 'trip_id'], trips),
    stop_times: csv(
      ['trip_id', 'arrival_time', 'departure_time', 'stop_id', 'stop_sequence'],
      stopTimes
    ),
    networks: csv(
      ['network_id', 'network_name'],
      NETWORKS.map((n) => [n, n.replace(/_/g, ' ')])
    ),
    route_networks: csv(
      ['network_id', 'route_id'],
      routes.map((r) => [r.network, r.id])
    ),
    areas: csv(
      ['area_id', 'area_name'],
      [...crStops, ...ferryStops].map((s) => [
        s.area,
        s.area.replace(/_/g, ' '),
      ])
    ),
    stop_areas: csv(
      ['area_id', 'stop_id'],
      [...crStops, ...ferryStops].map((s) => [s.area, s.id])
    ),
    timeframes: csv(
      ['timeframe_group_id', 'start_time', 'end_time', 'service_id'],
      timeframes
    ),
    rider_categories: csv(
      ['rider_category_id', 'rider_category_name', 'is_default_fare_category'],
      CATEGORIES.map((c) => [c.id, c.name, c.isDefault])
    ),
    fare_media: csv(
      ['fare_media_id', 'fare_media_name', 'fare_media_type'],
      MEDIA.map((m) => [m.id, m.name, m.type])
    ),
    fare_products: csv(
      [
        'fare_product_id',
        'fare_product_name',
        'rider_category_id',
        'fare_media_id',
        'amount',
        'currency',
      ],
      products
    ),
    fare_leg_rules: csv(
      [
        'leg_group_id',
        'network_id',
        'from_area_id',
        'to_area_id',
        'from_timeframe_group_id',
        'to_timeframe_group_id',
        'fare_product_id',
      ],
      legRules
    ),
    fare_transfer_rules: csv(
      [
        'from_leg_group_id',
        'to_leg_group_id',
        'transfer_count',
        'duration_limit',
        'duration_limit_type',
        'fare_transfer_type',
        'fare_product_id',
      ],
      transferRules
    ),
  };
}

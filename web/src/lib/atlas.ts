// Pure helpers for «أطلس الصبح»: which stories go where, how to frame them, how to group close pins.
import type { EditionDTO, PlaceDTO, StoryDTO } from '../../../shared/edition.ts';
import { onMap, project } from '../../../shared/geo.ts';

export interface StoryRef {
  story: StoryDTO;
  sectionTitle: string;
}

export interface MapPlace {
  place: PlaceDTO;
  /** Map units. */
  at: [number, number];
  stories: StoryRef[];
}

export interface Unplaced extends StoryRef {
  /** Why this story is not on the map, in words for the reader. */
  why: string;
}

export interface Gathered {
  places: MapPlace[];
  unplaced: Unplaced[];
}

/**
 * Splits the edition into places on the map and stories without a confirmed place.
 * Order follows the edition. A story with several places appears under each of them.
 */
export function gather(edition: EditionDTO): Gathered {
  const byId = new Map<string, MapPlace>();
  const unplaced: Unplaced[] = [];
  for (const section of edition.sections) {
    for (const story of section.stories) {
      const ref = { story, sectionTitle: section.title };
      const drawable = (story.places ?? []).filter(p => onMap(p.lat, p.lon));
      if (!drawable.length) {
        const why = story.places?.length ? 'المكان برا حدود الخريطة دي' : 'مفيش مكان مؤكد نقدر نحطه على الخريطة';
        unplaced.push({ ...ref, why });
        continue;
      }
      for (const place of drawable) {
        const entry = byId.get(place.id) ?? { place, at: project(place.lat, place.lon), stories: [] };
        entry.stories.push(ref);
        byId.set(place.id, entry);
      }
    }
  }
  return { places: [...byId.values()], unplaced };
}

/** A map view: centre in map units and map units per screen pixel. */
export interface View {
  cx: number;
  cy: number;
  s: number;
}

export interface Pad {
  t: number;
  b: number;
  l: number;
  r: number;
}

export const MIN_SCALE = 0.012;
export const MAX_SCALE = 3;
export const clampScale = (s: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));

/** The view that shows the box [minX, minY, maxX, maxY] inside a W×H screen, leaving room for the bars. */
export function fit(box: [number, number, number, number], W: number, H: number, pad: Pad): View {
  const [minX, minY, maxX, maxY] = box;
  const aw = Math.max(80, W - pad.l - pad.r);
  const ah = Math.max(80, H - pad.t - pad.b);
  const s = clampScale(Math.max((maxX - minX) / aw, (maxY - minY) / ah));
  return {
    cx: (minX + maxX) / 2 + ((pad.r - pad.l) * s) / 2,
    cy: (minY + maxY) / 2 - ((pad.t - pad.b) * s) / 2,
    s,
  };
}

export function boxOf(points: [number, number][], margin: number): [number, number, number, number] {
  const xs = points.map(p => p[0]);
  const ys = points.map(p => p[1]);
  return [Math.min(...xs) - margin, Math.min(...ys) - margin, Math.max(...xs) + margin, Math.max(...ys) + margin];
}

/** Egypt, the Middle East and Europe: where most of an Egyptian reader's places are. */
const HOME = { lat: [10, 62], lon: [-15, 60] } as const;

/** First view: the home region's places if there are any, else everything. */
export function homePoints(places: MapPlace[]): [number, number][] {
  const home = places.filter(
    p => p.place.lat >= HOME.lat[0] && p.place.lat <= HOME.lat[1] && p.place.lon >= HOME.lon[0] && p.place.lon <= HOME.lon[1],
  );
  return (home.length ? home : places).map(p => p.at);
}

export interface Cluster<T> {
  x: number;
  y: number;
  members: T[];
}

export interface PinPoint {
  x: number;
  y: number;
  weight: number;
  /** Rough width of the pin with its label, in px. */
  width: number;
}

/** Labels sit to the left of the dot, or to the right near the left edge (see `flipsAt`). */
export const FLIP_X = 130;
const PIN_H = 34;

function extent(p: { x: number; width: number }): [number, number] {
  return p.x < FLIP_X ? [p.x - 12, p.x - 12 + p.width] : [p.x + 12 - p.width, p.x + 12];
}

/**
 * Groups pins whose dots or labels would overlap, busiest place first, so every label stays readable
 * and tappable. A group shows as one numbered pin; tapping it zooms in until they separate.
 */
export function cluster<T extends PinPoint>(points: T[], labelWidth: (members: T[]) => number): Cluster<T>[] {
  const out: (Cluster<T> & { width: number })[] = [];
  for (const p of [...points].sort((a, b) => b.weight - a.weight)) {
    const [a0, a1] = extent(p);
    const near = out.find(c => {
      const [b0, b1] = extent(c);
      return Math.abs(c.y - p.y) < PIN_H && a0 < b1 && b0 < a1;
    });
    if (near) {
      near.members.push(p);
      near.width = labelWidth(near.members);
    } else out.push({ x: p.x, y: p.y, members: [p], width: p.width });
  }
  return out.map(({ x, y, members }) => ({ x, y, members }));
}

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { EditionDTO, PlaceDTO } from '../../../shared/edition.ts';
import { MAP_H, MAP_W, formatLatLon, project } from '../../../shared/geo.ts';
import { Correction, ExternalIcon, STATUS_WORD, SettingsIcon, ar } from '../components.tsx';
import { FLIP_X, boxOf, clampScale, cluster, fit, gather, homePoints, type MapPlace, type StoryRef, type View } from '../lib/atlas.ts';
import { useUrlParams } from '../lib/url.ts';

interface Geometry {
  land: string;
  borders: string;
  countries: Record<string, string>;
}

// The map outline is big (≈115 KB compressed), so it loads once, only when the atlas opens.
let geometry: Promise<Geometry | null> | null = null;
function loadGeometry(): Promise<Geometry | null> {
  geometry ??= fetch('/map/world.json')
    .then(r => (r.ok ? r.json() : null))
    .then(g => (g && typeof g.land === 'string' && typeof g.borders === 'string' ? (g as Geometry) : null))
    .catch(() => null);
  return geometry;
}

const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const count = (n: number) => `${ar(n)} ${n === 1 ? 'خبر' : 'أخبار'}`;
/** Rough pin width: dot, gap, label padding and about 8.5 px per Arabic letter at this size. */
const labelWidth = (text: string) => 40 + text.length * 8.5;

function shortDate(date: string, timezone: string) {
  return new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'long', year: 'numeric', timeZone: timezone }).format(new Date(`${date}T12:00:00Z`));
}

type Sheet = { kind: 'place'; place: MapPlace } | { kind: 'story'; ref: StoryRef } | { kind: 'unplaced' };

/**
 * «أطلس الصبح»: stories pinned where they happen. Places come from our own table and must be named in
 * the story; anything without a confirmed place waits under «بلا مكان مؤكد», never guessed onto the map.
 * The open sheet lives in the address (?place=london, ?story=…, ?unplaced=1), so back closes it.
 */
export function Atlas(props: { edition: EditionDTO; minutes: number; note?: string; onSettings: () => void }) {
  const { edition } = props;
  const { params, go, back } = useUrlParams();
  const { places, unplaced } = useMemo(() => gather(edition), [edition]);
  const byPlace = useMemo(() => new Map(places.map(p => [p.place.id, p])), [places]);
  const leadSection = edition.sections[0]!;
  const lead = leadSection.stories.find(s => s.id === leadSection.leadId) ?? leadSection.stories[0]!;
  const leadPlaces = (lead.places ?? []).map(p => byPlace.get(p.id)).filter((p): p is MapPlace => Boolean(p));

  const sheet: Sheet | null = (() => {
    const placeId = params.get('place');
    const storyId = params.get('story');
    if (placeId && byPlace.has(placeId)) return { kind: 'place', place: byPlace.get(placeId)! };
    if (storyId) {
      for (const section of edition.sections) {
        const story = section.stories.find(s => s.id === storyId);
        if (story) return { kind: 'story', ref: { story, sectionTitle: section.title } };
      }
    }
    if (params.get('unplaced') === '1' && unplaced.length) return { kind: 'unplaced' };
    return null;
  })();
  const sheetKey = sheet ? (sheet.kind === 'place' ? `place-${sheet.place.place.id}` : sheet.kind === 'story' ? `story-${sheet.ref.story.id}` : 'unplaced') : '';

  const [geo, setGeo] = useState<Geometry | null>(null);
  useEffect(() => {
    let live = true;
    loadGeometry().then(g => live && setGeo(g));
    return () => {
      live = false;
    };
  }, []);

  const root = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const mapEl = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ W: 0, H: 0, top: 0 });
  const [view, setView] = useState<View | null>(null);
  const viewRef = useRef<View | null>(null);
  viewRef.current = view;

  useLayoutEffect(() => {
    const measure = () => {
      const r = root.current?.getBoundingClientRect();
      if (r) setSize({ W: r.width, H: r.height, top: top.current?.offsetHeight ?? 0 });
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (root.current) ro.observe(root.current);
    if (top.current) ro.observe(top.current);
    return () => ro.disconnect();
  }, []);

  const pad = { t: size.top + 24, b: 90, l: 30, r: 30 };
  const allBox = () => (places.length ? boxOf(places.map(p => p.at), 14) : ([0, 0, MAP_W, MAP_H] as [number, number, number, number]));
  useEffect(() => {
    if (view || !size.W) return;
    const home = homePoints(places);
    setView(fit(home.length ? boxOf(home, 9) : allBox(), size.W, size.H, pad));
    // Only the first measurement frames the map; after that the reader owns the view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.W, size.H]);

  const frame = useRef(0);
  const animateTo = (target: View, done?: () => void) => {
    cancelAnimationFrame(frame.current);
    const from = viewRef.current;
    if (!from || reduceMotion()) {
      setView(target);
      done?.();
      return;
    }
    const t0 = performance.now();
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 420);
      const e = 1 - Math.pow(1 - k, 3);
      setView({
        cx: from.cx + (target.cx - from.cx) * e,
        cy: from.cy + (target.cy - from.cy) * e,
        s: Math.exp(Math.log(from.s) + (Math.log(target.s) - Math.log(from.s)) * e),
      });
      if (k < 1) frame.current = requestAnimationFrame(step);
      else done?.();
    };
    frame.current = requestAnimationFrame(step);
  };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const flyTo = (points: [number, number][], done?: () => void) => {
    const [a, b, c, d] = boxOf(points, 0);
    const half = Math.max(Math.max(c - a, d - b, 6) / 2 + 3, 5);
    const mx = (a + c) / 2;
    const my = (b + d) / 2;
    animateTo(fit([mx - half, my - half, mx + half, my + half], size.W, size.H, pad), done);
  };

  // Drag to move, two fingers or the wheel to zoom.
  const pointers = useRef(new Map<number, [number, number]>());
  const pan = useRef<{ x: number; y: number; v: View; pinch?: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if (!view || (e.target as Element).closest('button')) return;
    pointers.current.set(e.pointerId, [e.clientX, e.clientY]);
    mapEl.current?.setPointerCapture(e.pointerId);
    const pts = [...pointers.current.values()];
    if (pts.length === 1) pan.current = { x: e.clientX, y: e.clientY, v: view };
    if (pts.length === 2) pan.current = { x: 0, y: 0, v: view, pinch: Math.hypot(pts[0]![0] - pts[1]![0], pts[0]![1] - pts[1]![1]) };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const p = pan.current;
    if (!p || !pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, [e.clientX, e.clientY]);
    const pts = [...pointers.current.values()];
    if (p.pinch && pts.length === 2) {
      const d = Math.hypot(pts[0]![0] - pts[1]![0], pts[0]![1] - pts[1]![1]);
      setView({ ...p.v, s: clampScale((p.v.s * p.pinch) / d) });
    } else if (!p.pinch) {
      setView({ s: p.v.s, cx: p.v.cx - (e.clientX - p.x) * p.v.s, cy: p.v.cy - (e.clientY - p.y) * p.v.s });
    }
  };
  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (!pointers.current.size) pan.current = null;
  };
  useEffect(() => {
    const el = mapEl.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = viewRef.current;
      if (v) setView({ ...v, s: clampScale(v.s * (e.deltaY > 0 ? 1.15 : 0.87)) });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // Focus: into the sheet when it opens, back to what opened it when it closes.
  const opener = useRef<string | null>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (sheetKey) {
      const t = setTimeout(() => document.getElementById('a-sh-h')?.focus({ preventScroll: true }), 30);
      document.getElementById('a-sh-body')?.scrollTo({ top: 0 });
      wasOpen.current = true;
      return () => clearTimeout(t);
    }
    if (wasOpen.current) {
      wasOpen.current = false;
      const el = opener.current ? root.current?.querySelector<HTMLElement>(opener.current) : null;
      el?.focus({ preventScroll: true });
    }
  }, [sheetKey]);

  const openPlace = (id: string, from?: string) => {
    opener.current = from ?? `[data-place="${id}"]`;
    go({ place: id }, { replace: Boolean(sheet) });
  };
  const close = () => back({});

  const W = size.W;
  const H = size.H;
  const vb = view ? [view.cx - (W * view.s) / 2, view.cy - (H * view.s) / 2, W * view.s, H * view.s] : [0, 0, MAP_W, MAP_H];
  const toScreen = ([x, y]: [number, number]): [number, number] => (view ? [(x - vb[0]!) / view.s, (y - vb[1]!) / view.s] : [-999, -999]);

  // Pins inside the free part of the screen; the rest become chips in the «برا الخريطة» rail.
  const inside: { p: MapPlace; x: number; y: number; weight: number; width: number }[] = [];
  const outside: { p: MapPlace; x: number; y: number }[] = [];
  for (const p of places) {
    const [x, y] = toScreen(p.at);
    if (x > 14 && x < W - 14 && y > size.top + 10 && y < H - 70) inside.push({ p, x, y, weight: p.stories.length, width: labelWidth(`${p.place.name}${p.stories.length}`) });
    else outside.push({ p, x, y });
  }
  const groups = cluster(inside, members => labelWidth(`${members[0]!.p.place.name} +${members.length - 1}`) + 12);
  const edges: { members: typeof outside; angle: number }[] = [];
  for (const o of outside) {
    const g = edges.find(e => e.members.some(m => Math.hypot(m.p.at[0] - o.p.at[0], m.p.at[1] - o.p.at[1]) < 30));
    if (g) g.members.push(o);
    else edges.push({ members: [o], angle: 0 });
  }
  for (const e of edges) {
    const x = e.members.reduce((a, m) => a + m.x, 0) / e.members.length;
    const y = e.members.reduce((a, m) => a + m.y, 0) / e.members.length;
    e.angle = Math.atan2(y - H / 2, x - W / 2);
  }
  edges.sort((a, b) => Math.cos(b.angle) - Math.cos(a.angle));

  const selected = sheet?.kind === 'place' ? sheet.place.place.id : null;
  const highlighted = geo ? places.filter(p => p.place.kind === 'country' && geo.countries[p.place.id]) : [];
  const arc: [[number, number], [number, number]] | null = leadPlaces.length >= 2 ? [leadPlaces[0]!.at, leadPlaces[1]!.at] : null;

  return (
    <div
      className="atlas"
      ref={root}
      onKeyDown={e => {
        if (e.key === 'Escape' && sheet) close();
      }}
    >
      <div className="map" ref={mapEl} aria-hidden="true" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
        <svg viewBox={vb.join(' ')} preserveAspectRatio="none">
          <defs>
            {geo && <path id="mj-land" d={geo.land} />}
            {geo && <path id="mj-borders" d={geo.borders} vectorEffect="non-scaling-stroke" />}
          </defs>
          {geo && <use href="#mj-land" className="land" />}
          {geo && <use href="#mj-borders" className="borders" />}
          {highlighted.map(p => (
            <path key={p.place.id} className="ctry" d={geo!.countries[p.place.id]} vectorEffect="non-scaling-stroke" />
          ))}
          {arc && (
            <path
              className="arc"
              vectorEffect="non-scaling-stroke"
              d={`M${arc[0][0]} ${arc[0][1]} Q${(arc[0][0] + arc[1][0]) / 2} ${Math.min(arc[0][1], arc[1][1]) - 60} ${arc[1][0]} ${arc[1][1]}`}
            />
          )}
        </svg>
      </div>

      <div className="pins">
        {groups.map(g => {
          if (g.members.length === 1) {
            const { p, x, y } = g.members[0]!;
            const flip = x < FLIP_X;
            const cls = ['pin', p.place.kind !== 'city' ? 'country' : '', leadPlaces.includes(p) ? 'is-lead' : '', selected === p.place.id ? 'sel' : '', flip ? 'flip' : '']
              .filter(Boolean)
              .join(' ');
            return (
              <button
                key={p.place.id}
                type="button"
                className={cls}
                data-place={p.place.id}
                style={flip ? { left: x - 11, top: y } : { right: W - x - 11, top: y }}
                aria-label={`${p.place.name}: ${count(p.stories.length)}`}
                onClick={() => openPlace(p.place.id)}
              >
                <span className="dot" />
                <span className="lbl">
                  {p.place.name}
                  <span className="n">{ar(p.stories.length)}</span>
                </span>
              </button>
            );
          }
          const names = g.members.map(m => m.p.place.name);
          const flip = g.x < FLIP_X;
          return (
            <button
              key={g.members.map(m => m.p.place.id).join(',')}
              type="button"
              className={`pin cluster${flip ? ' flip' : ''}`}
              style={flip ? { left: g.x - 17, top: g.y } : { right: W - g.x - 17, top: g.y }}
              aria-label={`${names.join(' و')}: قرّب عشان تفصلهم`}
              onClick={() => flyTo(g.members.map(m => m.p.at))}
            >
              <span className="dot">{ar(g.members.length)}</span>
              <span className="lbl">
                {names[0]} +{ar(g.members.length - 1)}
              </span>
            </button>
          );
        })}
      </div>

      <div className="top" ref={top}>
        <div className="bar">
          <h1 className="brand" id="brand" tabIndex={-1}>
            أطلس <i>الصبح</i>
          </h1>
          <div className="bar-side">
            <p className="edition">
              {shortDate(edition.date, edition.timezone)}
              {edition.status !== 'complete' && ` · ${STATUS_WORD[edition.status]}`} · نحو {ar(props.minutes)} دقيقة
            </p>
            <button type="button" className="a-settings" onClick={props.onSettings}>
              <SettingsIcon />
              <span className="sr-only">تخصيص</span>
            </button>
          </div>
        </div>
        {props.note && (
          <p className="a-note" role="status">
            {props.note}
          </p>
        )}
        <button
          type="button"
          className="lead"
          id="a-lead"
          onClick={() => {
            opener.current = '#a-lead';
            go({ story: lead.id });
          }}
        >
          <small>الخبر الأول{lead.places?.length ? ` · ${lead.places.map(p => p.name).join(' ← ')}` : ` · ${leadSection.title}`}</small>
          <b dir="auto">{lead.headline}</b>
          <u>اقرا الخبر</u>
        </button>
        {edges.length > 0 && (
          <div className="rail" role="group" aria-label="أماكن برا الخريطة">
            <span className="rail-l">برا الخريطة</span>
            {edges.map(e => (
              <button
                key={e.members.map(m => m.p.place.id).join(',')}
                type="button"
                className="edge"
                data-edge={e.members.map(m => m.p.place.id).join(',')}
                onClick={() =>
                  flyTo(
                    e.members.map(m => m.p.at),
                    e.members.length === 1 ? () => openPlace(e.members[0]!.p.place.id) : undefined,
                  )
                }
              >
                <svg viewBox="0 0 14 14" aria-hidden="true">
                  <path d="M2 7h10M8 3l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.8" transform={`rotate(${((e.angle * 180) / Math.PI).toFixed(0)} 7 7)`} />
                </svg>
                {e.members.map(m => m.p.place.name).join(' و')}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="tools">
        {unplaced.length > 0 ? (
          <button
            type="button"
            className="unplaced"
            id="a-unplaced"
            onClick={() => {
              opener.current = '#a-unplaced';
              go({ unplaced: '1' });
            }}
          >
            بلا مكان مؤكد <span>{count(unplaced.length)}</span>
          </button>
        ) : (
          <span />
        )}
        <div className="zoom">
          <button type="button" aria-label="قرّب" onClick={() => view && animateTo({ ...view, s: clampScale(view.s / 1.6) })}>
            +
          </button>
          <button type="button" aria-label="بعّد" onClick={() => view && animateTo({ ...view, s: clampScale(view.s * 1.6) })}>
            −
          </button>
          <button type="button" className="all" onClick={() => animateTo(fit(allBox(), W, H, pad))}>
            كل
            <br />
            الأماكن
          </button>
        </div>
      </div>

      <section
        className={`sheet${sheet ? '' : ' off'}`}
        role="dialog"
        aria-modal="false"
        aria-labelledby="a-sh-h"
        aria-hidden={!sheet}
        inert={!sheet}
      >
        {sheet && (
          <>
            <div className="sh-head">
              <span className="grip" aria-hidden="true" />
              <h2 id="a-sh-h" tabIndex={-1}>
                {sheet.kind === 'place' ? sheet.place.place.name : sheet.kind === 'story' ? (sheet.ref.story.places ?? []).map(p => p.name).join(' ← ') || sheet.ref.sectionTitle : 'بلا مكان مؤكد'}
              </h2>
              <button type="button" className="close" onClick={close}>
                الخريطة
              </button>
              <p>
                {sheet.kind === 'place'
                  ? `${sheet.place.place.kind === 'city' ? formatLatLon(sheet.place.place.lat, sheet.place.place.lon) : sheet.place.place.kind === 'country' ? 'دولة' : 'إقليم'} · ${count(sheet.place.stories.length)}`
                  : sheet.kind === 'story'
                    ? 'الخبر الأول في العدد'
                    : `${count(unplaced.length)} ملهاش مكان نقدر نحطه على الخريطة`}
              </p>
            </div>
            <div className="sh-body" id="a-sh-body">
              {(sheet.kind === 'place' ? sheet.place.stories : sheet.kind === 'story' ? [sheet.ref] : unplaced).map(ref => (
                <AtlasStory
                  key={ref.story.id}
                  ref_={ref}
                  here={sheet.kind === 'place' ? sheet.place.place.id : null}
                  why={'why' in ref ? (ref as { why: string }).why : undefined}
                  hasMap={Boolean(geo)}
                  mapped={byPlace}
                  onGoto={id => {
                    const target = byPlace.get(id);
                    if (!target) return;
                    flyTo([target.at]);
                    openPlace(id);
                  }}
                />
              ))}
            </div>
          </>
        )}
      </section>
      <p className="sr-only" aria-live="polite">
        {sheet ? '' : `على الخريطة ${count(places.reduce((n, p) => n + p.stories.length, 0))} في ${ar(places.length)} مكان`}
      </p>
    </div>
  );
}

function AtlasStory(props: {
  ref_: StoryRef;
  here: string | null;
  why?: string;
  hasMap: boolean;
  mapped: Map<string, MapPlace>;
  onGoto: (placeId: string) => void;
}) {
  const { story, sectionTitle } = props.ref_;
  const places = story.places ?? [];
  const city: PlaceDTO | undefined = places.find(p => p.id === props.here && p.kind === 'city') ?? places.find(p => p.kind === 'city');
  const first = places[0];
  const also = places.filter(p => p.id !== props.here && props.mapped.has(p.id));

  let media: React.ReactNode;
  if (story.image) {
    media = (
      <figure className="media">
        <img src={story.image.src} alt={story.image.alt} width={story.image.width} height={story.image.height} loading="lazy" decoding="async" />
        {city && <span className="coord">{formatLatLon(city.lat, city.lon)}</span>}
      </figure>
    );
  } else if (first && props.hasMap && !props.why) {
    const [x, y] = project(first.lat, first.lon);
    const r = first.kind === 'city' ? 14 : 40;
    media = (
      <span className="locator" aria-hidden="true">
        <svg viewBox={`${x - r * 2.3} ${y - r} ${r * 4.6} ${r * 2}`} preserveAspectRatio="xMidYMid slice">
          <use href="#mj-land" className="land" />
          <use href="#mj-borders" className="borders" />
          <circle cx={x} cy={y} r={r / 9} fill="var(--accent)" stroke="#fff" strokeWidth={r / 40} />
        </svg>
        {city && <span className="coord">{formatLatLon(city.lat, city.lon)}</span>}
      </span>
    );
  } else if (props.why) {
    media = (
      <p className="nocoord">
        <b>بلا إحداثيات</b>
        {story.place ? `المكان في الخبر: «${story.place}». ` : ''}
        {props.why}.
      </p>
    );
  }

  return (
    <article className="st" aria-labelledby={`ah-${story.id}`}>
      {media}
      <p className="st-sec">
        {sectionTitle}
        {story.place ? ` · ${story.place}` : ''}
      </p>
      <h3 dir="auto" id={`ah-${story.id}`}>{story.headline}</h3>
      <p dir="auto" className="sum">{story.summary}</p>
      <Correction story={story} />
      <div className="st-foot">
        <a className="go" href={story.sourceUrl} target="_blank" rel="noopener noreferrer">
          اقرأ الخبر كامل
          <ExternalIcon />
          <span className="sr-only"> عند {story.publisher} (صفحة جديدة)</span>
        </a>
        <span className="pub">{story.publisher}</span>
      </div>
      {story.image && (
        <p className="credit">
          {story.image.caption && <span>{story.image.caption} </span>}
          الصورة:{' '}
          {story.image.credits.map((c, i) => (
            <span key={c.href}>
              {i > 0 && ' · '}
              <a href={c.href} target="_blank" rel="noopener noreferrer">
                <bdi>{c.text}</bdi>
              </a>
            </span>
          ))}
        </p>
      )}
      {also.length > 0 && (
        <div className="also">
          {also.map(p => (
            <button key={p.id} type="button" onClick={() => props.onGoto(p.id)}>
              كمان في {p.name}
            </button>
          ))}
        </div>
      )}
    </article>
  );
}

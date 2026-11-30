import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { EditionDTO, StoryDTO } from '../../../shared/edition.ts';
import { Correction, ExternalIcon, STATUS_WORD, SettingsIcon, ar } from '../components.tsx';
import { useUrlParams } from '../lib/url.ts';

/** Distance between two stations on the dial, in pixels. */
const GAP = 120;
/** How far the needle may sit from a station and still count as tuned. */
const TUNED_PX = 14;

const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function shortDate(date: string, timezone: string) {
  return new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'long', year: 'numeric', timeZone: timezone }).format(new Date(`${date}T12:00:00Z`));
}

/**
 * «إذاعة الصبح»: every section is a station. Turn the dial (drag, keys, or the knob) to change station;
 * the panel shows the story on air, and the station's program lists the rest.
 * Position lives in the address: ?station=politics&play=politics-2, so back and refresh work.
 */
export function Radio(props: { edition: EditionDTO; minutes: number; note?: string; onSettings: () => void }) {
  const { edition } = props;
  const sections = edition.sections;
  const { params, go } = useUrlParams();
  const si = Math.max(0, sections.findIndex(s => s.id === params.get('station')));
  const section = sections[si]!;

  // The story on air is always in the address, so back undoes exactly one step.
  // We also remember the last story per station, so tuning back to a station resumes it.
  const onAir = useRef(new Map<string, string>());
  const asked = params.get('play');
  const story = section.stories.find(s => s.id === asked) ?? section.stories.find(s => s.id === section.leadId) ?? section.stories[0]!;
  onAir.current.set(section.id, story.id);
  const slot = section.stories.indexOf(story);
  const next = sections[si + 1];

  const dial = useRef<HTMLDivElement>(null);
  const scale = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const [cw, setCw] = useState(0);
  const total = cw + (sections.length - 1) * GAP;
  // Stations run right to left, like the text.
  const posOf = (i: number) => total - cw / 2 - i * GAP;
  const txOf = (i: number) => cw / 2 - posOf(i);
  const [drag, setDrag] = useState<{ tx: number; near: number; tuned: boolean } | null>(null);
  const pointer = useRef<{ x: number; y: number; t0: number; id: number; moved: boolean } | null>(null);
  const animate = useRef(false);

  useLayoutEffect(() => {
    const el = dial.current;
    if (!el) return;
    const measure = () => setCw(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const tune = (i: number) => {
    const target = Math.max(0, Math.min(sections.length - 1, i));
    animate.current = true;
    setDrag(null);
    const to = sections[target]!;
    if (target !== si) go({ station: to.id, play: onAir.current.get(to.id) ?? to.leadId });
  };

  const play = (id: string) => {
    go({ station: section.id, play: id });
    requestAnimationFrame(() => {
      panel.current?.scrollIntoView({ block: 'start', behavior: reduceMotion() ? 'auto' : 'smooth' });
      document.getElementById('r-h')?.focus({ preventScroll: true });
    });
  };

  // On a new station: back/forward restores the scroll; otherwise bring the panel into view if it scrolled away.
  useEffect(() => {
    const saved = typeof history.state?.scrollY === 'number' ? history.state.scrollY : 0;
    if (saved) window.scrollTo({ top: saved, behavior: 'instant' as ScrollBehavior });
    else if (panel.current && panel.current.getBoundingClientRect().top < 0) {
      panel.current.scrollIntoView({ block: 'start', behavior: reduceMotion() ? 'auto' : 'smooth' });
    }
  }, [section.id]);

  const nearestTo = (tx: number) => Math.max(0, Math.min(sections.length - 1, Math.round((total - cw / 2 - (cw / 2 - tx)) / GAP)));

  const onPointerDown = (e: React.PointerEvent) => {
    pointer.current = { x: e.clientX, y: e.clientY, t0: txOf(si), id: e.pointerId, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const p = pointer.current;
    if (!p) return;
    const dx = e.clientX - p.x;
    if (!p.moved && Math.abs(dx) > 6 && Math.abs(dx) > Math.abs(e.clientY - p.y)) {
      p.moved = true;
      dial.current?.setPointerCapture(p.id);
    }
    if (!p.moved) return;
    const a = txOf(sections.length - 1);
    const b = txOf(0);
    const tx = Math.max(Math.min(a, b) - 30, Math.min(Math.max(a, b) + 30, p.t0 + dx));
    const near = nearestTo(tx);
    animate.current = false;
    setDrag({ tx, near, tuned: Math.abs(cw / 2 - tx - posOf(near)) <= TUNED_PX });
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const p = pointer.current;
    pointer.current = null;
    if (!p) return;
    if (p.moved && drag) return tune(drag.near);
    const station = (e.target as Element).closest?.('[data-station]');
    if (station) tune(Number(station.getAttribute('data-station')));
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const map: Record<string, number> = { ArrowLeft: si + 1, ArrowDown: si + 1, ArrowRight: si - 1, ArrowUp: si - 1, Home: 0, End: sections.length - 1 };
    const i = map[e.key];
    if (i === undefined) return;
    e.preventDefault();
    if (i >= 0 && i < sections.length) tune(i);
  };

  const tx = drag ? drag.tx : txOf(si);
  const lit = drag ? (drag.tuned ? drag.near : -1) : si;
  const detuned = drag !== null && (!drag.tuned || drag.near !== si);
  useEffect(() => {
    animate.current = false;
  });

  return (
    <div className="radio">
      <header className="cab-top">
        <h1 className="call" id="brand" tabIndex={-1}>
          <span className="lamp" aria-hidden="true" />
          إذاعة الصبح
        </h1>
        <div className="cab-side">
          <p className="band">
            <b>جورنال الصبح</b>
            {shortDate(edition.date, edition.timezone)}
            {edition.status !== 'complete' && ` · ${STATUS_WORD[edition.status]}`} · نحو {ar(props.minutes)} دقيقة
          </p>
          <button type="button" className="cab-settings" onClick={props.onSettings}>
            <SettingsIcon />
            <span>تخصيص</span>
          </button>
        </div>
      </header>
      {props.note && (
        <p className="cab-note" role="status">
          {props.note}
        </p>
      )}

      <div className="radio-main">
        <section className={`panel${detuned ? ' detuned' : ''}`} ref={panel} aria-labelledby="r-h">
          <div className="panel-bar">
            <span className="onair">على الهوا</span>
            <span className="st-now">{section.title}</span>
            <span className="slot">
              الفقرة {ar(slot + 1)} من {ar(section.stories.length)}
            </span>
          </div>
          <Screen story={story} title={section.title} />
          {story.place && <p className="kick">{story.place}</p>}
          <h2 dir="auto" className="r-head" id="r-h" tabIndex={-1}>
            {story.headline}
          </h2>
          <p dir="auto" className="sum">{story.summary}</p>
          <Correction story={story} />
          <div className="end">
            <a className="full-link" href={story.sourceUrl} target="_blank" rel="noopener noreferrer">
              اقرأ الخبر كامل
              <ExternalIcon />
              <span className="sr-only"> عند {story.publisher} (صفحة جديدة)</span>
            </a>
            <span className="pub">{story.publisher}</span>
          </div>
        </section>

        <section className="program" aria-labelledby="r-prog-h">
          <h2 id="r-prog-h">برنامج محطة {section.title}</h2>
          <ol>
            {section.stories.map((t, i) => (
              <li key={t.id}>
                <button type="button" className="prog" aria-current={t.id === story.id} onClick={() => play(t.id)}>
                  <span className="no">الفقرة {ar(i + 1)}</span>
                  <span>
                    <span className="t" dir="auto">{t.headline}</span>
                    <span className="pl">
                      {t.place ? `${t.place} · ` : ''}
                      {t.publisher}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ol>
          <p className="prog-end">
            {next ? `خلص برنامج ${section.title}. لف المؤشر شمال لمحطة ${next.title}.` : 'دي آخر محطة في العدد. لف المؤشر يمين لو عايز ترجع.'}
          </p>
        </section>
      </div>

      <div className="tuner">
        <div
          className="dial"
          ref={dial}
          role="slider"
          tabIndex={0}
          aria-label="مؤشر الأقسام"
          aria-valuemin={1}
          aria-valuemax={sections.length}
          aria-valuenow={si + 1}
          aria-valuetext={section.title}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => {
            pointer.current = null;
            setDrag(null);
          }}
          onKeyDown={onKeyDown}
        >
          <div
            className="scale"
            ref={scale}
            style={{
              width: total,
              transform: `translateX(${tx}px)`,
              transition: animate.current && !reduceMotion() ? 'transform .35s cubic-bezier(.2,.9,.2,1)' : 'none',
            }}
          >
            {sections.map((s, i) => (
              <span key={s.id} className={`station${i === lit ? ' on' : ''}`} data-station={i} style={{ left: posOf(i) }} aria-hidden="true">
                <b>{s.title}</b>
                <small>{ar(s.stories.length)} أخبار</small>
              </span>
            ))}
          </div>
          <div className="needle" aria-hidden="true" />
        </div>
        <button
          type="button"
          className="knob"
          style={{ transform: `rotate(${-si * 50}deg)` }}
          onClick={() => tune(si + 1 < sections.length ? si + 1 : 0)}
        >
          <span className="sr-only">{next ? `المحطة اللي بعدها: ${next.title}` : `ارجع لأول محطة: ${sections[0]!.title}`}</span>
        </button>
        <p className="hint">اسحب المؤشر بصباعك أو المس اسم القسم</p>
      </div>
      <p className="sr-only" aria-live="polite">
        على الهوا: {section.title}. {story.headline}
      </p>
    </div>
  );
}

function Screen({ story, title }: { story: StoryDTO; title: string }) {
  if (!story.image) {
    return (
      <figure className="screen testcard" aria-hidden="true">
        <span>{title}</span>
      </figure>
    );
  }
  const image = story.image;
  return (
    <>
      <figure className="screen">
        <img src={image.src} alt={image.alt} width={image.width} height={image.height} decoding="async" />
      </figure>
      <p className="cap">
        {image.caption && <span>{image.caption} </span>}
        الصورة:{' '}
        {image.credits.map((c, i) => (
          <span key={c.href}>
            {i > 0 && ' · '}
            <a href={c.href} target="_blank" rel="noopener noreferrer">
              <bdi>{c.text}</bdi>
            </a>
          </span>
        ))}
      </p>
    </>
  );
}

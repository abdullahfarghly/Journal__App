import { useCallback, useEffect, useState } from 'react';
import type { EditionDTO, EditionStatus } from '../../shared/edition.ts';
import { loadLatestEdition, type LoadResult } from './api.ts';

const STATUS_LABEL: Record<EditionStatus, string> = {
  archive: 'عدد أرشيفي للتجربة',
  complete: 'عدد اليوم',
  partial: 'عدد اليوم (ناقص أقسام)',
};

const num = (n: number) => n.toLocaleString('ar-EG');

function formatDate(date: string, timezone: string): string {
  // Noon UTC keeps the calendar day stable in every time zone.
  return new Intl.DateTimeFormat('ar-EG', { dateStyle: 'full', timeZone: timezone }).format(new Date(`${date}T12:00:00Z`));
}

export function App() {
  const [state, setState] = useState<LoadResult | { kind: 'loading' }>({ kind: 'loading' });

  const load = useCallback((signal?: AbortSignal) => {
    setState({ kind: 'loading' });
    loadLatestEdition(signal).then(setState, () => {});
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  return (
    <main className="page">
      <header className="masthead">
        <h1>جورنال الصبح</h1>
        <p className="note">هيكل المرحلة 1: القوالب الخمسة هتيجي في المرحلة 2.</p>
      </header>
      {state.kind === 'loading' && <p role="status">بنحمّل عدد النهارده…</p>}
      {state.kind === 'empty' && <p role="status">لسه مفيش عدد منشور. شغّل <code>npm run db:reset</code> وجرّب تاني.</p>}
      {state.kind === 'error' && (
        <div role="alert" className="problem">
          <p>{state.message}</p>
          <button type="button" onClick={() => load()}>جرّب تاني</button>
        </div>
      )}
      {state.kind === 'ok' && <Edition edition={state.edition} />}
    </main>
  );
}

function Edition({ edition }: { edition: EditionDTO }) {
  const [sectionId, setSectionId] = useState(edition.sections[0]?.id ?? '');
  const section = edition.sections.find(s => s.id === sectionId) ?? edition.sections[0];
  if (!section) return <p role="status">العدد ده فاضي.</p>;
  const lead = section.stories.find(s => s.id === section.leadId) ?? section.stories[0]!;
  const storyCount = edition.sections.reduce((n, s) => n + s.stories.length, 0);

  return (
    <>
      <p className="meta">
        <span className={`badge badge-${edition.status}`}>{STATUS_LABEL[edition.status]}</span>{' '}
        {formatDate(edition.date, edition.timezone)} · {num(edition.sections.length)} أقسام · {num(storyCount)} خبر
      </p>
      <nav aria-label="الأقسام" className="sections">
        {edition.sections.map(s => (
          <button key={s.id} type="button" aria-pressed={s.id === section.id} onClick={() => setSectionId(s.id)}>
            {s.title}
          </button>
        ))}
      </nav>
      <article className="story" aria-labelledby="lead-headline">
        <p className="kicker">{section.title} · الخبر الرئيسي من {num(section.stories.length)}</p>
        <h2 id="lead-headline">{lead.headline}</h2>
        <p className="summary">{lead.summary}</p>
        <p className="source">
          المصدر: {lead.publisher}
          {lead.place ? ` · ${lead.place}` : ''}
        </p>
        <a className="read-more" href={lead.sourceUrl} target="_blank" rel="noopener noreferrer">
          اقرأ الخبر كاملًا
        </a>
      </article>
    </>
  );
}

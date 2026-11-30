import type { EditionDTO, StoryDTO } from '../../../shared/edition.ts';
import { Correction, EndCard, Photo, ReadOn, ar } from '../components.tsx';
import { useUrlParams, useViewEntry } from '../lib/url.ts';

/** «القراءة المتصلة»: one vertical paper, sections one after another, with a clear end. */
export function Stream({ edition, onSettings }: { edition: EditionDTO; onSettings: () => void }) {
  const { params, go } = useUrlParams();
  const topic = params.get('topic');
  const only = edition.sections.find(s => s.id === topic);
  const shown = only ? [only] : edition.sections;
  const count = edition.sections.reduce((n, s) => n + s.stories.length, 0);
  useViewEntry(`stream-${only?.id ?? 'all'}`, only ? `desk-${only.id}` : 'brand');

  return (
    <div className="stream">
      <nav className="index" aria-label="أقسام العدد">
        <button type="button" aria-pressed={!only} onClick={() => go({ topic: null }, { keep: true })}>
          الكل
        </button>
        {edition.sections.map(s => (
          <button key={s.id} type="button" aria-pressed={only?.id === s.id} onClick={() => go({ topic: s.id }, { keep: true })}>
            {s.title}
          </button>
        ))}
      </nav>
      {shown.map(section => (
        <section key={section.id} className="desk" aria-labelledby={`desk-${section.id}`}>
          <header className="desk-head">
            <h2 id={`desk-${section.id}`} tabIndex={-1}>
              {section.title}
            </h2>
            <span className="desk-count">{ar(section.stories.length)} أخبار</span>
          </header>
          {section.stories.map((story, i) => (
            <StreamStory key={story.id} story={story} lead={story.id === section.leadId || (i === 0 && !section.leadId)} />
          ))}
        </section>
      ))}
      {only ? (
        <p className="stream-more">
          <button type="button" className="link-button" onClick={() => go({ topic: null }, { keep: true })}>
            رجوع لكل الأقسام
          </button>
        </p>
      ) : (
        <EndCard count={count} onAgain={() => go({})} onSettings={onSettings} />
      )}
    </div>
  );
}

function StreamStory({ story, lead }: { story: StoryDTO; lead: boolean }) {
  return (
    <article className={`story ${lead ? 'is-lead' : ''}`} aria-labelledby={`h-${story.id}`}>
      {story.image && <Photo image={story.image} />}
      {story.place && <p className="kicker">{story.place}</p>}
      <h3 dir="auto" id={`h-${story.id}`}>{story.headline}</h3>
      <p dir="auto" className="summary">{story.summary}</p>
      <Correction story={story} />
      <ReadOn story={story} />
    </article>
  );
}

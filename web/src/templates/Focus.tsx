import { useRef } from 'react';
import type { EditionDTO, StoryDTO } from '../../../shared/edition.ts';
import { Correction, EndCard, Photo, ar } from '../components.tsx';
import { useUrlParams, useViewEntry } from '../lib/url.ts';

/**
 * «خبر ورا خبر»: one section cover at a time. "كل أخبار القسم" opens its other stories as cards;
 * back returns to the same cover. After the last section there is an explicit end, no wrap-around.
 */
export function Focus({ edition, onSettings }: { edition: EditionDTO; onSettings: () => void }) {
  const { params, go, back } = useUrlParams();
  const sections = edition.sections;
  const end = params.get('end') === '1';
  const at = Math.max(0, sections.findIndex(s => s.id === params.get('s')));
  const section = sections[at]!;
  const opened = params.get('open') === '1' && section.stories.length > 1;
  const lead = section.stories.find(s => s.id === section.leadId) ?? section.stories[0]!;
  const dialog = useRef<HTMLDialogElement>(null);
  const count = sections.reduce((n, s) => n + s.stories.length, 0);
  useViewEntry(end ? 'focus-end' : `focus-${section.id}-${opened}`, end ? 'end-title' : opened ? 'focus-list-title' : 'focus-head');

  const toSection = (i: number) => go({ s: sections[i]!.id });

  return (
    <div className="focus-root" data-section={end ? undefined : section.id}>
      <div className="focus-toolbar">
        <h2 className="focus-mode">خبر ورا خبر</h2>
        <button type="button" className="focus-index-button" onClick={() => dialog.current?.showModal()}>
          <svg aria-hidden="true" viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M2 4h12M2 8h12M2 12h12" />
          </svg>
          فهرس العدد
        </button>
      </div>
      <div className="focus-progress">
        <span className="focus-count">{end ? 'نهاية العدد' : `قسم ${ar(at + 1)} من ${ar(sections.length)}`}</span>
        <span className="focus-meter" aria-hidden="true">
          <i style={{ inlineSize: `${((end ? sections.length : at + 1) / sections.length) * 100}%` }} />
        </span>
      </div>

      {end ? (
        <EndCard count={count} onAgain={() => go({})} onSettings={onSettings} />
      ) : opened ? (
        <section aria-labelledby="focus-list-title">
          <p className="focus-back">
            <button type="button" className="focus-index-button" onClick={() => back({ s: section.id })}>
              رجوع لغلاف {section.title}
            </button>
          </p>
          <h3 className="focus-list-title" id="focus-list-title" tabIndex={-1}>
            كل أخبار {section.title}
          </h3>
          {section.stories
            .filter(s => s !== lead)
            .map(story => (
              <FocusCard key={story.id} story={story} sectionTitle={section.title} />
            ))}
        </section>
      ) : (
        <FocusCard story={lead} sectionTitle={section.title} headingId="focus-head">
          {section.stories.length > 1 && (
            <p className="focus-all">
              <button type="button" className="focus-link" onClick={() => go({ s: section.id, open: '1' })}>
                كل أخبار {section.title}
              </button>
              <span>{ar(section.stories.length)} أخبار</span>
            </p>
          )}
        </FocusCard>
      )}

      {!end && (
        <nav className="focus-controls" aria-label="التنقل بين الأقسام">
          <button type="button" className="focus-nav-button" disabled={at === 0} onClick={() => toSection(at - 1)}>
            القسم السابق
          </button>
          {at < sections.length - 1 ? (
            <button type="button" className="focus-nav-button primary" onClick={() => toSection(at + 1)}>
              القسم التالي
            </button>
          ) : (
            <button type="button" className="focus-nav-button primary" onClick={() => go({ end: '1' })}>
              خلّصت العدد
            </button>
          )}
        </nav>
      )}

      <dialog ref={dialog} className="focus-index-dialog" aria-labelledby="focus-index-title">
        <div className="focus-index-header">
          <h2 id="focus-index-title">فهرس العدد</h2>
          <button type="button" className="focus-close" onClick={() => dialog.current?.close()}>
            قفل
          </button>
        </div>
        <ol className="focus-index-list">
          {sections.map((s, i) => (
            <li key={s.id}>
              <button
                type="button"
                className="focus-desk"
                aria-current={!end && i === at ? 'step' : undefined}
                onClick={() => {
                  dialog.current?.close();
                  toSection(i);
                }}
              >
                {s.title}
                <span className="focus-desk-count">{ar(s.stories.length)} أخبار</span>
              </button>
            </li>
          ))}
        </ol>
      </dialog>
    </div>
  );
}

function FocusCard(props: { story: StoryDTO; sectionTitle: string; headingId?: string; children?: React.ReactNode }) {
  const { story } = props;
  return (
    <article className={`focus-stage ${story.image ? '' : 'focus-text-only'}`} aria-labelledby={props.headingId ?? `fh-${story.id}`}>
      {story.image && <Photo image={story.image} className="focus-art" />}
      <div className="focus-copy">
        <p className="focus-origin">
          <span className="focus-section">— {props.sectionTitle}</span>
          {story.place && <span className="focus-place">{story.place}</span>}
        </p>
        <h3 dir="auto" className="focus-head" id={props.headingId ?? `fh-${story.id}`} tabIndex={-1}>
          {story.headline}
        </h3>
        <p dir="auto" className="focus-summary">{story.summary}</p>
        <Correction story={story} />
        <p className="focus-source">
          <a className="focus-publisher" href={story.sourceUrl} target="_blank" rel="noopener noreferrer">
            اقرأ الخبر كامل<span className="sr-only"> عند {story.publisher} (صفحة جديدة)</span>
          </a>
          <span>{story.publisher}</span>
        </p>
        {props.children}
      </div>
    </article>
  );
}

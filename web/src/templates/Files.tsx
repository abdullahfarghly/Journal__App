import type { EditionDTO, Region, SectionDTO, StoryDTO } from '../../../shared/edition.ts';
import { Correction, Photo, ReadOn, ar } from '../components.tsx';
import { useUrlParams, useViewEntry } from '../lib/url.ts';

const REGION_LABEL: Record<Region, string> = { eg: 'مصر', me: 'الشرق الأوسط', world: 'العالم' };
const REGIONS: Region[] = ['eg', 'me', 'world'];

/** «ملفات الأقسام»: a cover per section; open a section's file to read the rest. */
export function Files({ edition, onReadAll }: { edition: EditionDTO; onReadAll: () => void }) {
  const { params, go } = useUrlParams();
  const open = edition.sections.find(s => s.id === params.get('file'));
  if (open) return <SectionFile section={open} edition={edition} region={params.get('region')} go={go} />;
  return <Covers edition={edition} go={go} onReadAll={onReadAll} />;
}

function lead(section: SectionDTO): StoryDTO {
  return section.stories.find(s => s.id === section.leadId) ?? section.stories[0]!;
}

function Covers({ edition, go, onReadAll }: { edition: EditionDTO; go: ReturnType<typeof useUrlParams>['go']; onReadAll: () => void }) {
  useViewEntry('files-covers', 'files-title');
  return (
    <div className="files-root">
      <header className="files-header">
        <h2 className="files-title" id="files-title" tabIndex={-1}>
          ملفّات الأقسام
        </h2>
        <button type="button" className="link-button" onClick={onReadAll}>
          قراءة العدد كامل
        </button>
      </header>
      {edition.sections.map(section => {
        const story = lead(section);
        const next = section.stories.find(s => s !== story);
        return (
          <article key={section.id} className="file-cover" data-section={section.id} aria-labelledby={`cover-${section.id}`}>
            <div className="file-strip">
              <span className="file-tab">{section.title}</span>
              <span className="file-tally">{ar(section.stories.length)} أخبار</span>
            </div>
            <div className={`file-face ${story.image ? '' : 'no-art'}`}>
              {story.image && <Photo image={story.image} className="file-visual" />}
              <div className="file-copy">
                {story.place && <span className="file-place">{story.place}</span>}
                <h3 dir="auto" className="file-headline" id={`cover-${section.id}`}>
                  {story.headline}
                </h3>
                <p dir="auto" className="file-summary">{story.summary}</p>
                <Correction story={story} />
                <ReadOn story={story} className="file-end" />
              </div>
            </div>
            {section.stories.length > 1 && (
              <div className="file-cover-foot">
                <button type="button" className="file-open" onClick={() => go({ file: section.id })}>
                  <span className="file-mark" aria-hidden="true" />
                  افتح ملف {section.title}
                </button>
                {next && <span className="file-next-title" aria-hidden="true">{next.headline}</span>}
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}

function SectionFile(props: { section: SectionDTO; edition: EditionDTO; region: string | null; go: ReturnType<typeof useUrlParams>['go'] }) {
  const { section, go } = props;
  const { back } = useUrlParams();
  const regions = REGIONS.filter(r => section.stories.some(s => s.region === r));
  const region = regions.find(r => r === props.region) ?? null;
  const stories = region ? section.stories.filter(s => s.region === region) : section.stories;
  const index = props.edition.sections.indexOf(section);
  const nextSection = props.edition.sections[index + 1];
  useViewEntry(`file-${section.id}-${region ?? 'all'}`, 'file-title');

  return (
    <div className="files-root" data-section={section.id}>
      <p className="file-nav">
        <button type="button" className="link-button" onClick={() => back({})}>
          رجوع للملفات
        </button>
      </p>
      <header className="file-head">
        <h2 className="files-title" id="file-title" tabIndex={-1}>
          ملف {section.title}
        </h2>
        <span className="file-tally">{ar(stories.length)} أخبار</span>
      </header>
      {regions.length > 0 && (
        <div className="file-filters" role="group" aria-label="فلترة حسب المكان">
          <button type="button" className="file-chip" aria-pressed={!region} onClick={() => go({ file: section.id }, { replace: true })}>
            الكل
          </button>
          {regions.map(r => (
            <button key={r} type="button" className="file-chip" aria-pressed={region === r} onClick={() => go({ file: section.id, region: r }, { replace: true })}>
              {REGION_LABEL[r]}
            </button>
          ))}
        </div>
      )}
      <ol className="file-list">
        {stories.map(story => (
          <li key={story.id}>
            <article className="file-story" aria-labelledby={`fs-${story.id}`}>
              {story.place && <span className="file-place">{story.place}</span>}
              <h3 dir="auto" className="file-story-head" id={`fs-${story.id}`}>
                {story.headline}
              </h3>
              {story.image && <Photo image={story.image} />}
              <p dir="auto" className="file-summary">{story.summary}</p>
              <Correction story={story} />
              <ReadOn story={story} className="file-end" />
            </article>
          </li>
        ))}
      </ol>
      <p className="file-done">
        {nextSection ? (
          <button type="button" className="file-open" onClick={() => go({ file: nextSection.id }, { replace: true })}>
            <span className="file-mark" aria-hidden="true" />
            الملف اللي بعده: {nextSection.title}
          </button>
        ) : (
          <span>ده آخر ملف في عدد النهارده.</span>
        )}
      </p>
    </div>
  );
}

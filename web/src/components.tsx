import { useId, useState } from 'react';
import { NotifyPanel } from './Notify.tsx';
import type { EditionDTO, ImageDTO, StoryDTO } from '../../shared/edition.ts';

export const ar = (n: number) => n.toLocaleString('ar-EG');

export function formatDate(date: string, timezone: string): string {
  // Noon UTC keeps the calendar day stable in every time zone.
  return new Intl.DateTimeFormat('ar-EG', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: timezone }).format(
    new Date(`${date}T12:00:00Z`),
  );
}

export const STATUS_WORD: Record<EditionDTO['status'], string> = {
  archive: 'أرشيف',
  complete: 'عدد النهارده',
  partial: 'عدد ناقص أقسام',
};

export function SettingsIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.65">
      <path d="M2 7h8m6 0h6M2 17h4m6 0h10" />
      <circle cx="13" cy="7" r="2.7" />
      <circle cx="9" cy="17" r="2.7" />
    </svg>
  );
}

export function ExternalIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M6 3H3v10h10v-3M9 2h5v5M14 2 7 9" />
    </svg>
  );
}

/** Masthead shared by the three paper templates. */
export function Masthead(props: { edition: EditionDTO; minutes: number; onSettings: () => void; note?: string }) {
  const { edition } = props;
  return (
    <header className="mast">
      <h1 className="brand" id="brand" tabIndex={-1}>
        جورنال الصبح
      </h1>
      <button type="button" className="settings" onClick={props.onSettings}>
        <SettingsIcon />
        تخصيص
      </button>
      <p className="dateline">
        <span className="date">
          {formatDate(edition.date, edition.timezone)}
          {edition.status !== 'complete' && <strong className="status"> · {STATUS_WORD[edition.status]}</strong>}
        </span>
        <span className="budget">نحو {ar(props.minutes)} دقيقة قراءة</span>
      </p>
      {props.note && <p className="mast-note" role="status">{props.note}</p>}
    </header>
  );
}

/** A photo with its credits behind an "i" button, as in the approved reference. */
export function Photo({ image, className }: { image: ImageDTO; className?: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <figure className={`photo ${className ?? ''}`}>
      <img src={image.src} alt={image.alt} width={image.width} height={image.height} loading="lazy" decoding="async" />
      <button type="button" className="photo-info" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        <span aria-hidden="true">i</span>
        <span className="sr-only">مصدر الصورة</span>
      </button>
      <figcaption id={id} hidden={!open}>
        {image.caption && <span>{image.caption} </span>}
        <span className="credits">
          الصورة:{' '}
          {image.credits.map((c, i) => (
            <span key={c.href}>
              {i > 0 && ' · '}
              <a href={c.href} target="_blank" rel="noopener noreferrer">
                {c.text}
              </a>
            </span>
          ))}
        </span>
      </figcaption>
    </figure>
  );
}

/** "اقرأ الخبر كامل" opens the publisher in a new tab; the publisher name sits beside it. */
export function ReadOn({ story, className = 'story-end' }: { story: StoryDTO; className?: string }) {
  return (
    <p className={className}>
      <a className="read-action" href={story.sourceUrl} target="_blank" rel="noopener noreferrer">
        <ExternalIcon />
        اقرأ الخبر كامل<span className="sr-only"> عند {story.publisher} (صفحة جديدة)</span>
      </a>
      <span className="publisher">{story.publisher}</span>
    </p>
  );
}

export function EndCard(props: { count: number; onAgain: () => void; onSettings: () => void }) {
  return (
    <section className="end-card" aria-labelledby="end-title">
      <h2 id="end-title" tabIndex={-1}>
        خلصت عدد النهارده
      </h2>
      <p>عدد النهارده كان {ar(props.count)} خبر. العدد الجاي بكرة الساعة ١٠ الصبح.</p>
      <p className="end-actions">
        <button type="button" onClick={props.onAgain}>
          ارجع لأول العدد
        </button>
        <button type="button" onClick={props.onSettings}>
          غيّر اختياراتك
        </button>
      </p>
      <NotifyPanel />
    </section>
  );
}

/** Shown under a summary that changed after the edition was first published. */
export function Correction({ story }: { story: StoryDTO }) {
  if (!story.correction) return null;
  const at = new Date(story.correction.at);
  const when = new Intl.DateTimeFormat('ar-EG', { timeZone: 'Africa/Cairo', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }).format(at);
  return (
    <p className="correction" role="note">
      <strong>تصحيح</strong> <time dateTime={story.correction.at}>{when}</time>: {story.correction.note}
    </p>
  );
}

import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { SectionDTO } from '../../shared/edition.ts';
import { ar } from './components.tsx';
import { NotifyPanel } from './Notify.tsx';
import { STORIES_FOR } from './lib/budget.ts';
import { DEFAULT_PREFS, MINUTES, READY_TEMPLATES, TEMPLATES, type Minutes, type Prefs, type TemplateId } from './lib/prefs.ts';

const TEMPLATE_INFO: Record<TemplateId, { name: string; line: string }> = {
  stream: { name: 'القراءة المتصلة', line: 'كل الأخبار ورا بعض في صفحة واحدة، من أولها لآخرها.' },
  files: { name: 'ملفّات الأقسام', line: 'غلاف لكل قسم، وتفتح الملف اللي يهمك بس.' },
  focus: { name: 'خبر ورا خبر', line: 'قسم واحد قدامك في كل مرة، وإنت اللي بتحدد السرعة.' },
  radio: { name: 'إذاعة الصبح', line: 'كل قسم محطة. لف المؤشر بصباعك تنتقل من قسم للتاني زي الراديو.' },
  atlas: { name: 'أطلس الصبح', line: 'الأخبار على خريطة، وتلمس المدينة تقرا اللي حصل فيها.' },
};

/**
 * First visit: pick a template, topics and reading time, or start right away with defaults.
 * Later: the same screen opens from «تخصيص», filled with the current choices.
 */
export function Welcome(props: { sections: SectionDTO[]; current: Prefs | null; onDone: (prefs: Prefs) => void; onCancel?: () => void }) {
  const start = props.current ?? DEFAULT_PREFS;
  const [template, setTemplate] = useState<TemplateId>(start.template);
  const [topics, setTopics] = useState<string[]>(start.topics ?? props.sections.map(s => s.id));
  const [minutes, setMinutes] = useState<Minutes>(start.minutes);
  const [problem, setProblem] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const first = !props.current;

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    heading.current?.focus({ preventScroll: true });
  }, []);

  const toggle = (id: string) => setTopics(t => (t.includes(id) ? t.filter(x => x !== id) : [...t, id]));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!topics.length) return setProblem('اختار موضوع واحد على الأقل.');
    const all = topics.length === props.sections.length;
    props.onDone({ version: 1, template, minutes, topics: all ? null : props.sections.map(s => s.id).filter(id => topics.includes(id)) });
  };

  return (
    <main className="welcome">
      <header className="welcome-head">
        <p className="welcome-brand">جورنال الصبح</p>
        <h1 ref={heading} tabIndex={-1}>
          {first ? 'اعمل جورنالك مرة واحدة' : 'تخصيص الجورنال'}
        </h1>
        {first && (
          <>
            <p>تلات اختيارات بس، وبعد كده كل يوم الساعة ١٠ الصبح يفتح معاك على طول. ممكن تغيّرهم في أي وقت.</p>
            <button type="button" className="welcome-skip" onClick={() => props.onDone(DEFAULT_PREFS)}>
              اقرأ على طول بالاختيارات الافتراضية
            </button>
          </>
        )}
      </header>

      <form onSubmit={submit} noValidate>
        <fieldset className="step">
          <legend>
            <span className="step-no">١</span> شكل القراءة
          </legend>
          <div className="choices templates">
            {TEMPLATES.map(id => {
              const ready = READY_TEMPLATES.includes(id);
              return (
                <label key={id} className={`choice template-${id} ${ready ? '' : 'is-soon'}`}>
                  <input type="radio" name="template" value={id} checked={template === id} disabled={!ready} onChange={() => setTemplate(id)} />
                  <span className="choice-name">{TEMPLATE_INFO[id].name}</span>
                  <span className="choice-line">{ready ? TEMPLATE_INFO[id].line : 'جاي قريب في التحديث الجاي.'}</span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <fieldset className="step" aria-describedby={problem ? 'topics-problem' : undefined}>
          <legend>
            <span className="step-no">٢</span> المواضيع اللي تهمك
          </legend>
          <div className="choices topics">
            {props.sections.map(s => (
              <label key={s.id} className="chip">
                <input type="checkbox" checked={topics.includes(s.id)} onChange={() => { toggle(s.id); setProblem(''); }} />
                <span>{s.title}</span>
              </label>
            ))}
          </div>
          {problem && (
            <p className="problem-text" id="topics-problem" role="alert">
              {problem}
            </p>
          )}
        </fieldset>

        <fieldset className="step">
          <legend>
            <span className="step-no">٣</span> وقتك كل يوم
          </legend>
          <div className="choices minutes">
            {MINUTES.map(m => (
              <label key={m} className="chip">
                <input type="radio" name="minutes" value={m} checked={minutes === m} onChange={() => setMinutes(m)} />
                <span>
                  {ar(m)} دقيقة <small>· حوالي {ar(STORIES_FOR[m])} خبر</small>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <p className="welcome-actions">
          <button type="submit" className="primary">
            {first ? 'ابدأ القراءة' : 'احفظ'}
          </button>
          {props.onCancel && (
            <button type="button" onClick={props.onCancel}>
              رجوع من غير تغيير
            </button>
          )}
        </p>
        <p className="welcome-privacy">اختياراتك متخزنة على جهازك بس، ومش بتتبعت لأي حد.</p>
      </form>
      {/* Not on the first visit: the first edition is read without being asked for anything. */}
      {!first && <NotifyPanel />}
    </main>
  );
}

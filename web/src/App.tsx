import { useCallback, useEffect, useMemo, useState } from 'react';
import type { EditionDTO } from '../../shared/edition.ts';
import { cairoToday, loadLatestEdition, type LoadResult } from './api.ts';
import { Masthead } from './components.tsx';
import { planEdition, readingMinutes } from './lib/budget.ts';
import { READY_TEMPLATES, browserStore, loadPrefs, savePrefs, type Prefs, type TemplateId } from './lib/prefs.ts';
import { useUrlParams } from './lib/url.ts';
import { Atlas } from './templates/Atlas.tsx';
import { Files } from './templates/Files.tsx';
import { Focus } from './templates/Focus.tsx';
import { Radio } from './templates/Radio.tsx';
import { Stream } from './templates/Stream.tsx';
import { Welcome } from './Welcome.tsx';

const store = browserStore();

export function App() {
  const [state, setState] = useState<LoadResult | { kind: 'loading' }>({ kind: 'loading' });
  const [prefs, setPrefs] = useState<Prefs | null>(() => loadPrefs(store));

  const load = useCallback((signal?: AbortSignal) => {
    setState({ kind: 'loading' });
    loadLatestEdition(signal).then(setState, () => {});
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  if (state.kind === 'loading') return <Shell><p role="status">بنحمّل عدد النهارده…</p></Shell>;
  if (state.kind === 'empty') return <Shell><p role="status">لسه مفيش عدد منشور. جرّب كمان شوية.</p></Shell>;
  if (state.kind === 'error')
    return (
      <Shell>
        <div role="alert" className="problem">
          <p>{state.message}</p>
          <button type="button" onClick={() => load()}>
            جرّب تاني
          </button>
        </div>
      </Shell>
    );
  return (
    <>
      <Notices edition={state.edition} offline={state.offline} />
      <Reader edition={state.edition} prefs={prefs} setPrefs={setPrefs} />
    </>
  );
}

/** Says plainly when the reader sees a saved copy, or an edition from an earlier day. */
function Notices({ edition, offline }: { edition: EditionDTO; offline?: { savedAt: string | null } }) {
  const lines: { key: string; text: string; className: string }[] = [];
  if (offline) {
    const saved = offline.savedAt && !Number.isNaN(Date.parse(offline.savedAt))
      ? new Intl.DateTimeFormat('ar-EG', { timeZone: 'Africa/Cairo', weekday: 'long', hour: 'numeric', minute: '2-digit' }).format(new Date(offline.savedAt))
      : null;
    lines.push({ key: 'offline', className: 'edition-notice offline', text: `مفيش نت دلوقتي، فبنعرض لك النسخة المحفوظة على جهازك${saved ? ` (اتحفظت ${saved})` : ''}.` });
  }
  if (edition.status !== 'archive' && edition.date < cairoToday()) {
    lines.push({ key: 'stale', className: 'edition-notice', text: 'ده آخر عدد اتنشر. عدد النهارده لسه ماجهزش، وهيوصلك أول ما يتنشر.' });
  }
  if (!lines.length) return null;
  return (
    <div role="status">
      {lines.map(l => (
        <p key={l.key} className={l.className}>{l.text}</p>
      ))}
    </div>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="shell">
      <p className="welcome-brand">جورنال الصبح</p>
      {children}
    </main>
  );
}

function Reader(props: { edition: EditionDTO; prefs: Prefs | null; setPrefs: (p: Prefs) => void }) {
  const { params, go } = useUrlParams();
  const settings = params.get('settings') === '1';

  const choose = (next: Prefs) => {
    savePrefs(store, next);
    props.setPrefs(next);
    go({}, { replace: settings });
  };

  if (!props.prefs || settings) {
    return (
      <Welcome
        sections={props.edition.sections}
        current={props.prefs}
        onDone={choose}
        onCancel={props.prefs ? () => history.back() : undefined}
      />
    );
  }
  // ?view=stream lets «قراءة العدد كامل» show the whole paper once, without changing the saved choice.
  const view = params.get('view');
  const template = (READY_TEMPLATES as readonly string[]).includes(view ?? '') ? (view as TemplateId) : props.prefs.template;
  return <Paper edition={props.edition} prefs={props.prefs} template={template} onSettings={() => go({ settings: '1' })} onReadAll={() => go({ view: 'stream' })} />;
}

function Paper(props: { edition: EditionDTO; prefs: Prefs; template: TemplateId; onSettings: () => void; onReadAll: () => void }) {
  const { edition, prefs, template } = props;
  const plan = useMemo(() => planEdition(edition, prefs.topics, prefs.minutes), [edition, prefs.topics, prefs.minutes]);
  const note = plan.usedAllTopics ? 'المواضيع اللي اخترتها مش في عدد النهارده، فبنعرض لك كل الأقسام.' : undefined;
  const minutes = readingMinutes(plan.storyCount);

  // Radio and atlas carry their own masthead, drawn as part of the design.
  if (template === 'radio' || template === 'atlas') {
    const Template = template === 'radio' ? Radio : Atlas;
    return (
      <main className={`paper t-${template}`}>
        <Template edition={plan.edition} minutes={minutes} note={note} onSettings={props.onSettings} />
      </main>
    );
  }

  return (
    <main className={`paper t-${template}`}>
      <Masthead edition={edition} minutes={minutes} onSettings={props.onSettings} note={note} />
      {template === 'stream' && <Stream edition={plan.edition} onSettings={props.onSettings} />}
      {template === 'files' && <Files edition={plan.edition} onReadAll={props.onReadAll} />}
      {template === 'focus' && <Focus edition={plan.edition} onSettings={props.onSettings} />}
    </main>
  );
}

import { useEffect, useId, useState } from 'react';
import { ar } from './components.tsx';
import { DEFAULT_TIME, PushProblem, TIMES, changeTime, readStored, serverKey, support, sync, turnOff, turnOn, type Stored, type Support } from './lib/push.ts';

const timeLabel = (t: string) => {
  const [h, m] = t.split(':').map(Number) as [number, number];
  return `${ar(h > 12 ? h - 12 : h)}${m ? `:${ar(m).padStart(2, '٠')}` : ''} ${h < 12 ? 'الصبح' : 'الضهر'}`;
};

/**
 * «فكّرني كل يوم»: optional, never on the first visit, and reading never depends on it.
 * Shows the honest state: on, off, blocked in the browser, iPhone needs the home-screen app, or not possible here.
 */
export function NotifyPanel() {
  const [where] = useState<Support>(() => support());
  const [key, setKey] = useState<string | null | undefined>(undefined);
  const [saved, setSaved] = useState<Stored | null>(() => readStored());
  const [time, setTime] = useState(saved?.time ?? DEFAULT_TIME);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [denied, setDenied] = useState(where === 'denied');
  const titleId = useId();

  useEffect(() => {
    if (where !== 'ok') return;
    serverKey().then(setKey);
    sync().then(setSaved, () => {});
  }, [where]);

  const act = async (job: () => Promise<void>) => {
    setBusy(true);
    setMessage('');
    try {
      await job();
    } catch (e) {
      if (e instanceof PushProblem && e.message === 'denied') setDenied(true);
      else if (e instanceof PushProblem && e.message === 'dismissed') setMessage('ماحصلش حاجة. لو حبيت، دوس تاني ووافق على الإشعارات.');
      else setMessage(e instanceof PushProblem ? e.message : 'حصلت مشكلة. جرّب تاني.');
    } finally {
      setBusy(false);
    }
  };

  let body: React.ReactNode;
  if (where === 'ios-install') {
    body = (
      <>
        <p>على الآيفون والآيباد، الإشعار بيشتغل بس لو الجورنال متضاف للشاشة الرئيسية، ومحتاج <bdi dir="ltr">iOS 16.4</bdi> أو أحدث:</p>
        <ol className="notify-steps">
          <li>في <bdi dir="ltr">Safari</bdi>، دوس زرار المشاركة: المربع اللي فيه سهم لفوق.</li>
          <li>اختار «إضافة إلى الشاشة الرئيسية»، وبالإنجليزي <bdi dir="ltr">Add to Home Screen</bdi>.</li>
          <li>افتح الجورنال من الأيقونة الجديدة، وارجع هنا دوس «فكّرني».</li>
        </ol>
      </>
    );
  } else if (where === 'unsupported') {
    body = <p>المتصفح ده مش بيدعم الإشعارات. مفيش مشكلة: الجورنال بيتقري عادي، وعدد كل يوم بيبقى جاهز الساعة ١٠.</p>;
  } else if (denied) {
    body = <p>الإشعارات مقفولة للجورنال من إعدادات المتصفح. عادي، تقدر تقرا من غير إشعارات. لو غيّرت رأيك، افتح إعدادات الموقع وخلّي الإشعارات «سماح».</p>;
  } else if (key === undefined) {
    body = <p role="status">بنشوف الإشعارات…</p>;
  } else if (key === null && !saved) {
    body = <p>الإشعارات لسه مش متفعّلة على السيرفر. العدد بيبقى جاهز كل يوم الساعة ١٠ من غيرها.</p>;
  } else {
    body = (
      <>
        <p>{saved ? `هنفكّرك كل يوم ${timeLabel(saved.time)} لما العدد يجهز.` : 'إشعار واحد في اليوم بس، لما العدد يجهز. وتقدر توقّفه في أي وقت.'}</p>
        <p className="notify-row">
          <label>
            المعاد{' '}
            <select value={time} disabled={busy} onChange={e => {
              const t = e.target.value;
              setTime(t);
              if (saved) void act(async () => setSaved(await changeTime(saved, t)));
            }}>
              {TIMES.map(t => (
                <option key={t} value={t}>
                  {timeLabel(t)}
                </option>
              ))}
            </select>
          </label>
          {saved ? (
            <button type="button" disabled={busy} onClick={() => act(async () => {
              await turnOff(saved);
              setSaved(null);
              setMessage('وقّفنا الإشعارات.');
            })}>
              وقّف الإشعارات
            </button>
          ) : (
            <button type="button" className="primary" disabled={busy || !key} onClick={() => act(async () => setSaved(await turnOn(key!, time)))}>
              فكّرني كل يوم
            </button>
          )}
        </p>
      </>
    );
  }

  return (
    <section className="notify" aria-labelledby={titleId}>
      <h2 id={titleId}>تفكير الصبح</h2>
      {body}
      {message && (
        <p className="notify-message" role="status">
          {message}
        </p>
      )}
    </section>
  );
}

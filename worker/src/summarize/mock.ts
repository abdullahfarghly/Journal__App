// Developer mock: no network, no key, deterministic. Its output is marked and never published for real.
import type { ModelReply, Summarizer, SummaryInput } from './contract.ts';

/** Quotes the source's first sentence and writes a fixed Arabic paragraph around it. */
export function mockSummarizer(overrides: Record<string, string> = {}): Summarizer {
  return {
    name: 'mock',
    model: 'mock-v1',
    isMock: true,
    async complete(input: SummaryInput): Promise<ModelReply> {
      if (overrides[input.id] !== undefined) return { raw: overrides[input.id]!, model: 'mock-v1', costMicros: 0 };
      const first = input.text.split(/(?<=[.!؟?])\s+/)[0]?.trim() ?? '';
      if (first.length < 20) return { raw: JSON.stringify({ status: 'abstain', reason: 'نص المصدر قصير ومفيهوش واقعة كفاية (موديل وهمي).' }), model: 'mock-v1', costMicros: 0 };
      return {
        raw: JSON.stringify({
          status: 'ok',
          headline: '[وهمي] ملخص تجريبي لخبر من المصدر',
          summary:
            'هذه فقرة تجريبية يكتبها الموديل الوهمي أثناء التطوير فقط حتى نختبر مسار التلخيص كاملا من غير شبكة ومن غير مفتاح، ولا تنشر للقراء أبدا لأنها لا تلخص الخبر فعلا ولا تضيف معلومة جديدة عليه.',
          evidence: [first.slice(0, 300)],
        }),
        model: 'mock-v1',
        costMicros: 0,
      };
    },
  };
}

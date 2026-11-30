// The fixed list of sections and topics a reader can pick. We curate it; a model never adds to it.
// db/migrations/0005_taxonomy.sql holds the same list, and a test keeps the two identical.

export interface TopicDef {
  id: string;
  title: string;
}

export interface SectionDef {
  id: string;
  title: string;
  topics: TopicDef[];
}

export const TAXONOMY: readonly SectionDef[] = [
  {
    id: 'news',
    title: 'أخبار',
    topics: [
      { id: 'egypt-politics', title: 'سياسة مصر' },
      { id: 'egypt-society', title: 'مجتمع مصر' },
      { id: 'mideast', title: 'الشرق الأوسط' },
      { id: 'world-politics', title: 'سياسة دولية' },
    ],
  },
  {
    id: 'money',
    title: 'اقتصاد وبيزنس',
    topics: [
      { id: 'egypt-economy', title: 'اقتصاد مصر' },
      { id: 'markets', title: 'أسواق وعملات' },
      { id: 'business', title: 'شركات وبيزنس' },
      { id: 'startups', title: 'شركات ناشئة' },
      { id: 'personal-finance', title: 'فلوسك' },
      { id: 'energy', title: 'طاقة' },
    ],
  },
  {
    id: 'technology',
    title: 'تكنولوجيا',
    topics: [
      { id: 'ai', title: 'ذكاء اصطناعي' },
      { id: 'software', title: 'هندسة برمجيات' },
      { id: 'cybersecurity', title: 'أمن معلومات' },
      { id: 'gadgets', title: 'موبايلات وأجهزة' },
      { id: 'tech-industry', title: 'صناعة التكنولوجيا' },
    ],
  },
  {
    id: 'science',
    title: 'علوم',
    topics: [
      { id: 'studies', title: 'دراسات جديدة' },
      { id: 'space-science', title: 'فضاء' },
      { id: 'climate', title: 'مناخ وبيئة' },
      { id: 'medical-research', title: 'أبحاث طبية' },
    ],
  },
  {
    id: 'wellbeing',
    title: 'صحة ولياقة',
    topics: [
      { id: 'gym', title: 'جيم وتمارين' },
      { id: 'nutrition', title: 'تغذية' },
      { id: 'health', title: 'صحة عامة' },
      { id: 'mental-health', title: 'صحة نفسية' },
    ],
  },
  {
    id: 'work',
    title: 'شغل وتعلّم',
    topics: [
      { id: 'online-work', title: 'شغل أونلاين وفريلانس' },
      { id: 'coaching', title: 'كوتشينج أونلاين' },
      { id: 'careers', title: 'وظائف ومهارات' },
      { id: 'productivity', title: 'إنتاجية' },
      { id: 'education', title: 'تعليم ودراسة' },
    ],
  },
  {
    id: 'sports',
    title: 'رياضة',
    topics: [
      { id: 'football', title: 'كورة' },
      { id: 'egypt-sport', title: 'رياضة مصرية' },
      { id: 'world-sport', title: 'رياضة عالمية' },
    ],
  },
  {
    id: 'arts',
    title: 'ثقافة وفن',
    topics: [
      { id: 'books', title: 'كتب' },
      { id: 'film-tv', title: 'سينما ودراما' },
      { id: 'games', title: 'ألعاب' },
      { id: 'arts-heritage', title: 'فنون وتراث' },
    ],
  },
];

export const TOPIC_IDS: ReadonlySet<string> = new Set(TAXONOMY.flatMap(s => s.topics.map(t => t.id)));

export const isTopicId = (v: unknown): v is string => typeof v === 'string' && TOPIC_IDS.has(v);

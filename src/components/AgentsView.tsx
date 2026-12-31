import { useState } from 'react';
import { Pause, Play, Plus } from 'lucide-react';
import { createCustomAgent, updateAgentStatus } from '../lib/dbService';
import type { AgentCategory, AgentProfile, Language } from '../types';

interface AgentsViewProps {
  uid: string;
  language: Language;
  agents: AgentProfile[];
  seeding: boolean;
  onSeedAgents: () => Promise<void>;
  onRefresh: () => Promise<void>;
}

const CATEGORIES: Array<{ key: 'all' | AgentCategory; ar: string; en: string }> = [
  { key: 'all', ar: 'الكل', en: 'All' },
  { key: 'core', ar: 'قيادة', en: 'Core' },
  { key: 'growth', ar: 'نمو ومبيعات', en: 'Growth' },
  { key: 'engineering', ar: 'هندسة وأمن', en: 'Engineering' },
  { key: 'operations', ar: 'عمليات', en: 'Operations' },
  { key: 'knowledge', ar: 'معرفة ولغات', en: 'Knowledge' },
  { key: 'finance', ar: 'مالية وبيانات', en: 'Finance' },
];

export function AgentsView({
  uid,
  language,
  agents,
  seeding,
  onSeedAgents,
  onRefresh,
}: AgentsViewProps) {
  const isAr = language === 'ar';
  const [filterCat, setFilterCat] = useState<'all' | AgentCategory>('all');
  const [search, setSearch] = useState('');
  const [showCreate, setShowCreate] = useState(false);

  const [newCode, setNewCode] = useState('');
  const [newNameAr, setNewNameAr] = useState('');
  const [newNameEn, setNewNameEn] = useState('');
  const [newRoleAr, setNewRoleAr] = useState('');
  const [newCategory, setNewCategory] = useState<AgentCategory>('operations');
  const [newPrompt, setNewPrompt] = useState('');
  const [saving, setSaving] = useState(false);

  const filtered = agents.filter((a) => {
    const matchCat = filterCat === 'all' || a.category === filterCat;
    const q = search.trim().toLowerCase();
    const matchText =
      !q ||
      a.nameAr.toLowerCase().includes(q) ||
      a.nameEn.toLowerCase().includes(q) ||
      a.roleAr.toLowerCase().includes(q) ||
      a.code.toLowerCase().includes(q);
    return matchCat && matchText;
  });

  const handleToggleStatus = async (agent: AgentProfile) => {
    const next = agent.status === 'paused' ? 'ready' : 'paused';
    await updateAgentStatus(uid, agent.id, next);
    await onRefresh();
  };

  const handleCreateAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNameAr.trim() || !newPrompt.trim()) return;
    setSaving(true);
    try {
      await createCustomAgent(uid, {
        code: newCode.trim() || `custom_${Date.now().toString(36)}`,
        nameAr: newNameAr.trim(),
        nameEn: newNameEn.trim() || newNameAr.trim(),
        roleAr: newRoleAr.trim() || newPrompt.slice(0, 140),
        roleEn: newRoleAr.trim() || newPrompt.slice(0, 140),
        category: newCategory,
        permissions: ['draft_reports', 'read_memory'],
        requiresApprovalFor: ['publish', 'external_message', 'financial'],
        systemPrompt: newPrompt.trim(),
        status: 'ready',
        isCustom: true,
      });
      setNewCode('');
      setNewNameAr('');
      setNewNameEn('');
      setNewRoleAr('');
      setNewPrompt('');
      setShowCreate(false);
      await onRefresh();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold">
            {isAr ? 'الوكلاء المتخصصون' : 'Specialized Agents'}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {isAr
              ? `${agents.length} وكيل مسجل بصلاحيات وحدود واضحة. لا يستطيع أي وكيل تجاوز بوابة الموافقات.`
              : `${agents.length} registered agents with explicit permissions and approval gates.`}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {agents.length < 20 && (
            <button
              type="button"
              disabled={seeding}
              onClick={onSeedAgents}
              className="min-h-[42px] px-4 text-xs font-semibold rounded-lg border border-amber-600/40 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 disabled:opacity-50"
            >
              {seeding
                ? isAr
                  ? 'جاري التهيئة...'
                  : 'Seeding...'
                : isAr
                ? 'تفعيل الوكلاء الـ 20'
                : 'Seed 20 Default Agents'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="min-h-[42px] px-4 inline-flex items-center gap-1.5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-600 text-white"
          >
            <Plus className="w-4 h-4" />
            {isAr ? 'إنشاء وكيل جديد' : 'New agent'}
          </button>
        </div>
      </div>

      {showCreate && (
        <form
          onSubmit={handleCreateAgent}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 grid grid-cols-1 md:grid-cols-2 gap-4"
        >
          <input
            type="text"
            required
            placeholder={isAr ? 'اسم الوكيل بالعربية' : 'Agent Arabic name'}
            value={newNameAr}
            onChange={(e) => setNewNameAr(e.target.value)}
            className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm"
          />
          <input
            type="text"
            placeholder={isAr ? 'الاسم بالإنجليزية (اختياري)' : 'Agent English name'}
            value={newNameEn}
            onChange={(e) => setNewNameEn(e.target.value)}
            className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm"
          />
          <input
            type="text"
            placeholder={isAr ? 'كود تعريفي مثل: real_estate_helper' : 'Code (e.g. real_estate_helper)'}
            value={newCode}
            onChange={(e) => setNewCode(e.target.value)}
            className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm font-mono-tabular"
          />
          <select
            value={newCategory}
            onChange={(e) => setNewCategory(e.target.value as AgentCategory)}
            className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm"
          >
            {CATEGORIES.filter((c) => c.key !== 'all').map((c) => (
              <option key={c.key} value={c.key}>
                {isAr ? c.ar : c.en}
              </option>
            ))}
          </select>
          <input
            type="text"
            placeholder={isAr ? 'وصف مختصر للدور والمسؤولية' : 'Short role description'}
            value={newRoleAr}
            onChange={(e) => setNewRoleAr(e.target.value)}
            className="md:col-span-2 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm"
          />
          <textarea
            required
            rows={3}
            placeholder={isAr ? 'تعليمات النظام (System Prompt) للوكيل الجديد...' : 'System prompt for the custom agent...'}
            value={newPrompt}
            onChange={(e) => setNewPrompt(e.target.value)}
            className="md:col-span-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-sm"
          />
          <div className="md:col-span-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="min-h-[42px] px-4 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700"
            >
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[42px] px-5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-600 text-white disabled:opacity-50"
            >
              {saving ? (isAr ? 'جاري الحفظ...' : 'Saving...') : isAr ? 'حفظ الوكيل' : 'Save agent'}
            </button>
          </div>
        </form>
      )}

      {/* Search + Category Filter Tabs */}
      <div className="flex flex-col md:flex-row md:items-center gap-3 justify-between">
        <div className="flex flex-wrap gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
          {CATEGORIES.map((c) => (
            <button
              key={c.key}
              type="button"
              onClick={() => setFilterCat(c.key)}
              className={`px-3 py-1.5 min-h-[36px] text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                filterCat === c.key
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {isAr ? c.ar : c.en}
            </button>
          ))}
        </div>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={isAr ? 'ابحث باسم الوكيل أو الدور...' : 'Search agents...'}
          className="min-h-[42px] md:w-64 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
        />
      </div>

      {/* Agents Grid */}
      {filtered.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {agents.length === 0
              ? isAr
                ? 'اضغط "تفعيل الوكلاء الـ 20" بالأعلى لإضافة الفريق الكامل إلى قاعدة البيانات.'
                : 'Click "Seed 20 Default Agents" above to initialize the full team in Firestore.'
              : isAr
              ? 'لا توجد نتائج مطابقة.'
              : 'No matching agents.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((agent) => (
            <article
              key={agent.id}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      {isAr ? agent.nameAr : agent.nameEn}
                    </h3>
                    <p className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
                      {agent.code} · {agent.category}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleToggleStatus(agent)}
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    aria-label={agent.status === 'paused' ? 'Resume agent' : 'Pause agent'}
                  >
                    {agent.status === 'paused' ? (
                      <Play className="w-3.5 h-3.5" />
                    ) : (
                      <Pause className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>

                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {isAr ? agent.roleAr : agent.roleEn}
                </p>
              </div>

              <div className="border-t border-slate-100 dark:border-slate-800 pt-3 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>
                  {agent.status === 'paused'
                    ? isAr
                      ? 'متوقف مؤقتاً'
                      : 'Paused'
                    : isAr
                    ? 'جاهز'
                    : 'Ready'}
                </span>
                <span className="font-mono-tabular">
                  {isAr
                    ? `منجز: ${agent.tasksCompleted} · فشل: ${agent.tasksFailed}`
                    : `Done: ${agent.tasksCompleted} · Fail: ${agent.tasksFailed}`}
                </span>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

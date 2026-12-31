import { useState } from 'react';
import { Download, Loader2, Plus, Send, Sparkles, Trash2 } from 'lucide-react';
import { getAuthToken } from '../firebase';
import {
  bumpAiRequestCount,
  createApprovalRequest,
  createCustomerRecord,
  createInvoiceRecord,
  createLeadRecord,
  deleteCustomerRecord,
  deleteInvoiceRecord,
  deleteLeadRecord,
  updateInvoiceStatus,
  updateLeadRecord,
} from '../lib/dbService';
import { isSafeHttpUrl, makeDuplicateKey, safeCsvCell } from '../lib/validation';
import type {
  CustomerRecord,
  InvoiceRecord,
  Language,
  LeadRecord,
  LeadRegion,
} from '../types';

interface CrmViewProps {
  uid: string;
  language: Language;
  leads: LeadRecord[];
  customers: CustomerRecord[];
  invoices: InvoiceRecord[];
  onRefresh: () => Promise<void>;
  onNotify: (type: 'info' | 'success' | 'warning' | 'error', title: string, message: string) => void;
  onSendReport: (params: {
    actionName: string;
    doingNow: string;
    completed: string;
    remaining: string;
    details?: string;
    errorReason?: string;
  }) => Promise<unknown>;
}

type SubTab = 'leads' | 'customers' | 'finance';

export function CrmView({
  uid,
  language,
  leads,
  customers,
  invoices,
  onRefresh,
  onNotify,
  onSendReport,
}: CrmViewProps) {
  const isAr = language === 'ar';
  const [subTab, setSubTab] = useState<SubTab>('leads');
  const [search, setSearch] = useState('');
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [busyLeadId, setBusyLeadId] = useState<string | null>(null);

  // Lead form
  const [businessName, setBusinessName] = useState('');
  const [sector, setSector] = useState('');
  const [region, setRegion] = useState<LeadRegion>('gulf');
  const [country, setCountry] = useState('');
  const [city, setCity] = useState('');
  const [contactInfo, setContactInfo] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [evidenceNotes, setEvidenceNotes] = useState('');

  // Customer form
  const [custBiz, setCustBiz] = useState('');
  const [custContact, setCustContact] = useState('');
  const [custSector, setCustSector] = useState('');
  const [custCountry, setCustCountry] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custEmail, setCustEmail] = useState('');
  const [custNotes, setCustNotes] = useState('');

  // Finance form
  const [invCustomerName, setInvCustomerName] = useState('');
  const [invTitle, setInvTitle] = useState('');
  const [invType, setInvType] = useState<InvoiceRecord['recordType']>('invoice');
  const [invAmount, setInvAmount] = useState('');
  const [invCurrency, setInvCurrency] = useState<InvoiceRecord['currency']>('EGP');
  const [invDueDate, setInvDueDate] = useState('');

  const handleAddLead = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setNotice('');
    if (!businessName.trim()) return;
    if (sourceUrl.trim() && !isSafeHttpUrl(sourceUrl.trim())) {
      setErrorMsg(isAr ? 'رابط المصدر يجب أن يبدأ بـ http:// أو https://' : 'Source URL must use http:// or https://');
      return;
    }

    const dupKey = makeDuplicateKey(businessName, country);
    const duplicate = leads.find((l) => l.duplicateKey === dupKey);
    if (duplicate) {
      setErrorMsg(
        isAr
          ? `تم منع التكرار: النشاط "${duplicate.businessName}" مسجل بالفعل.`
          : `Duplicate prevented: "${duplicate.businessName}" already exists.`
      );
      return;
    }

    const addedName = businessName.trim();
    await createLeadRecord(uid, {
      businessName: addedName,
      sector: sector.trim(),
      region,
      country: country.trim(),
      city: city.trim(),
      contactInfo: contactInfo.trim(),
      sourceUrl: sourceUrl.trim(),
      evidenceNotes: evidenceNotes.trim(),
      status: evidenceNotes.trim() ? 'researched' : 'new',
      score: evidenceNotes.trim() ? 45 : 20,
      proposalDraft: '',
      draftMessage: '',
    });
    onNotify('success', isAr ? 'عميل محتمل جديد' : 'New lead added', addedName);
    void onSendReport({
      actionName: `عميل جديد: ${addedName}`,
      doingNow: 'تم حفظ بيانات العميل المحتمل في قاعدة البيانات.',
      completed: `تسجيل النشاط "${addedName}" (${country.trim() || region}).`,
      remaining: 'توليد مسودة عرض وطلب موافقة المالك قبل أي تواصل.',
    });
    setBusinessName('');
    setSector('');
    setCountry('');
    setCity('');
    setContactInfo('');
    setSourceUrl('');
    setEvidenceNotes('');
    setNotice(isAr ? 'تم حفظ العميل المحتمل.' : 'Lead saved.');
    await onRefresh();
  };

  const handleDraftProposal = async (lead: LeadRecord) => {
    setErrorMsg('');
    setNotice('');
    setBusyLeadId(lead.id);
    try {
      const token = await getAuthToken();
      const resp = await fetch('/api/atlas/lead-research', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          businessName: lead.businessName,
          sector: lead.sector,
          region: lead.region,
          country: lead.country,
          city: lead.city,
          evidenceNotes: lead.evidenceNotes,
          language,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Lead draft failed');

      await updateLeadRecord(lead.id, {
        score: data.score,
        status: 'proposal_drafted',
        proposalDraft: data.proposalDraft,
        draftMessage: data.draftMessage,
        evidenceNotes: lead.evidenceNotes || data.qualificationSummary,
      });
      await bumpAiRequestCount(uid);
      onNotify(
        'success',
        isAr ? 'تم توليد مسودة العرض' : 'Proposal draft ready',
        lead.businessName
      );
      void onSendReport({
        actionName: `توليد مسودة عرض: ${lead.businessName}`,
        doingNow: 'مراجعة مسودة العرض والرسالة قبل طلب الموافقة.',
        completed: `إعداد مسودة عرض مبنية على الأدلة لنشاط "${lead.businessName}" (الدرجة: ${data.score}/100).`,
        remaining: 'طلب موافقة المالك قبل أي تواصل خارجي.',
      });
      setNotice(
        isAr
          ? 'تم توليد مسودة العرض والرسالة المبنية على الأدلة فقط (بانتظار موافقتك قبل الإرسال).'
          : 'Evidence-first proposal and draft message generated (awaiting approval before sending).'
      );
      await onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      onNotify('error', isAr ? 'فشل توليد المسودة' : 'Draft failed', msg);
      void onSendReport({
        actionName: `خطأ في توليد مسودة عرض: ${lead.businessName}`,
        doingNow: 'محاولة توليد مسودة عرض عبر Gemini.',
        completed: 'لا يوجد.',
        remaining: 'إعادة المحاولة بعد مراجعة السبب.',
        errorReason: msg,
      });
    } finally {
      setBusyLeadId(null);
    }
  };

  const handleRequestOutreachApproval = async (lead: LeadRecord) => {
    const title = isAr ? `اعتماد رسالة تواصل مع: ${lead.businessName}` : `Approve outreach to: ${lead.businessName}`;
    await createApprovalRequest(uid, {
      title,
      actionType: 'customer_contact',
      riskLevel: 'medium',
      requestedByAgentId: 'sales_assistant',
      relatedTaskId: lead.id,
      payloadSummary: `${lead.businessName} (${lead.country || lead.region})\n\n${lead.draftMessage || lead.proposalDraft}`.slice(0, 3900),
    });
    await updateLeadRecord(lead.id, { status: 'awaiting_approval' });
    onNotify(
      'warning',
      isAr ? 'طلب موافقة تواصل' : 'Outreach approval requested',
      lead.businessName
    );
    void onSendReport({
      actionName: `طلب موافقة تواصل: ${lead.businessName}`,
      doingNow: 'انتظار قرار المالك (موافق / ارفض) داخل صفحة الموافقات.',
      completed: `رفع مسودة التواصل مع "${lead.businessName}" إلى صفحة الموافقات.`,
      remaining: 'تنفيذ القرار فور موافقة أو رفض المالك.',
    });
    setNotice(isAr ? 'تم إرسال مسودة التواصل إلى مركز الموافقات.' : 'Outreach draft sent to Approval Center.');
    await onRefresh();
  };

  const handleAddCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!custBiz.trim()) return;
    const addedCustomer = custBiz.trim();
    await createCustomerRecord(uid, {
      businessName: addedCustomer,
      contactName: custContact.trim(),
      sector: custSector.trim(),
      country: custCountry.trim(),
      phone: custPhone.trim(),
      email: custEmail.trim(),
      status: 'active',
      notes: custNotes.trim(),
    });
    onNotify('success', isAr ? 'عميل جديد مسجل' : 'Customer added', addedCustomer);
    void onSendReport({
      actionName: `عميل فعلي جديد: ${addedCustomer}`,
      doingNow: 'تم حفظ بيانات العميل في قاعدة البيانات.',
      completed: `تسجيل العميل "${addedCustomer}" (${custCountry.trim() || '—'}).`,
      remaining: 'متابعة الخدمة والفواتير.',
    });
    setCustBiz('');
    setCustContact('');
    setCustSector('');
    setCustCountry('');
    setCustPhone('');
    setCustEmail('');
    setCustNotes('');
    await onRefresh();
  };

  const handleAddInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invTitle.trim() || !invCustomerName.trim()) return;
    await createInvoiceRecord(uid, {
      customerId: '',
      customerName: invCustomerName.trim(),
      title: invTitle.trim(),
      recordType: invType,
      amount: Math.max(0, Number(invAmount) || 0),
      currency: invCurrency,
      status: invType === 'payment' ? 'paid' : 'pending',
      dueDate: invDueDate.trim(),
      notes: '',
    });
    setInvCustomerName('');
    setInvTitle('');
    setInvAmount('');
    setInvDueDate('');
    await onRefresh();
  };

  const exportCsv = () => {
    let lines: string[] = [];
    let filename = 'atlas-export.csv';
    if (subTab === 'leads') {
      filename = 'atlas-leads.csv';
      lines = [
        ['Business', 'Sector', 'Region', 'Country', 'City', 'Score', 'Status', 'Evidence'].map(safeCsvCell).join(','),
        ...leads.map((l) =>
          [l.businessName, l.sector, l.region, l.country, l.city, l.score, l.status, l.evidenceNotes]
            .map(safeCsvCell)
            .join(',')
        ),
      ];
    } else if (subTab === 'customers') {
      filename = 'atlas-customers.csv';
      lines = [
        ['Business', 'Contact', 'Sector', 'Country', 'Phone', 'Email', 'Status'].map(safeCsvCell).join(','),
        ...customers.map((c) =>
          [c.businessName, c.contactName, c.sector, c.country, c.phone, c.email, c.status]
            .map(safeCsvCell)
            .join(',')
        ),
      ];
    } else {
      filename = 'atlas-financial-ledger.csv';
      lines = [
        ['Title', 'Customer', 'Type', 'Amount', 'Currency', 'Status', 'DueDate'].map(safeCsvCell).join(','),
        ...invoices.map((i) =>
          [i.title, i.customerName, i.recordType, i.amount, i.currency, i.status, i.dueDate]
            .map(safeCsvCell)
            .join(',')
        ),
      ];
    }
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const q = search.trim().toLowerCase();
  const filteredLeads = leads.filter(
    (l) =>
      !q ||
      l.businessName.toLowerCase().includes(q) ||
      l.sector.toLowerCase().includes(q) ||
      l.country.toLowerCase().includes(q)
  );
  const filteredCustomers = customers.filter(
    (c) =>
      !q ||
      c.businessName.toLowerCase().includes(q) ||
      c.contactName.toLowerCase().includes(q) ||
      c.country.toLowerCase().includes(q)
  );
  const filteredInvoices = invoices.filter(
    (i) =>
      !q ||
      i.title.toLowerCase().includes(q) ||
      i.customerName.toLowerCase().includes(q)
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold">
            {isAr ? 'العملاء المحتملون و CRM والسجلات المالية' : 'Leads, CRM & Financial Ledger'}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {isAr
              ? 'الأولوية الجغرافية: 1) الخليج 2) مصر 3) الدول العربية 4) الدولية. جميع الرسائل تبقى مسودات حتى الموافقة.'
              : 'Priority: 1) Gulf 2) Egypt 3) Arab 4) International. All outbound messages stay drafts until approved.'}
          </p>
        </div>

        <button
          type="button"
          onClick={exportCsv}
          className="min-h-[42px] px-4 inline-flex items-center gap-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
        >
          <Download className="w-4 h-4" />
          {isAr ? 'تصدير CSV' : 'Export CSV'}
        </button>
      </div>

      {/* Sub-navigation + Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg w-fit">
          <button
            type="button"
            onClick={() => setSubTab('leads')}
            className={`px-3.5 py-1.5 min-h-[38px] text-xs font-semibold rounded-md whitespace-nowrap ${
              subTab === 'leads' ? 'bg-white dark:bg-slate-800 shadow-sm' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {isAr ? `العملاء المحتملون (${leads.length})` : `Leads (${leads.length})`}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('customers')}
            className={`px-3.5 py-1.5 min-h-[38px] text-xs font-semibold rounded-md whitespace-nowrap ${
              subTab === 'customers' ? 'bg-white dark:bg-slate-800 shadow-sm' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {isAr ? `العملاء (${customers.length})` : `Customers (${customers.length})`}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('finance')}
            className={`px-3.5 py-1.5 min-h-[38px] text-xs font-semibold rounded-md whitespace-nowrap ${
              subTab === 'finance' ? 'bg-white dark:bg-slate-800 shadow-sm' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {isAr ? `الفواتير والديون (${invoices.length})` : `Ledger (${invoices.length})`}
          </button>
        </div>

        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={isAr ? 'بحث في السجلات...' : 'Search records...'}
          className="min-h-[42px] sm:w-64 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
        />
      </div>

      {errorMsg && (
        <div className="text-sm text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg p-3">
          {errorMsg}
        </div>
      )}
      {notice && (
        <div className="text-sm text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 rounded-lg p-3">
          {notice}
        </div>
      )}

      {/* LEADS TAB */}
      {subTab === 'leads' && (
        <div className="space-y-6">
          <form
            onSubmit={handleAddLead}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 grid grid-cols-1 md:grid-cols-3 gap-3"
          >
            <input
              type="text"
              required
              placeholder={isAr ? 'اسم النشاط / الشركة *' : 'Business name *'}
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
              className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm"
            />
            <input
              type="text"
              placeholder={isAr ? 'القطاع (مطعم، عيادة، عطارة...)' : 'Sector (restaurant, clinic...)'}
              value={sector}
              onChange={(e) => setSector(e.target.value)}
              className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm"
            />
            <select
              value={region}
              onChange={(e) => setRegion(e.target.value as LeadRegion)}
              className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm"
            >
              <option value="gulf">{isAr ? '1. الخليج العربي' : '1. Gulf'}</option>
              <option value="egypt">{isAr ? '2. مصر' : '2. Egypt'}</option>
              <option value="arab">{isAr ? '3. دول عربية أخرى' : '3. Other Arab'}</option>
              <option value="international">{isAr ? '4. أسواق دولية' : '4. International'}</option>
            </select>
            <input
              type="text"
              placeholder={isAr ? 'الدولة' : 'Country'}
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm"
            />
            <input
              type="text"
              placeholder={isAr ? 'المدينة' : 'City'}
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm"
            />
            <input
              type="url"
              placeholder={isAr ? 'رابط المصدر العام (اختياري)' : 'Public source URL (optional)'}
              value={sourceUrl}
              onChange={(e) => setSourceUrl(e.target.value)}
              className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm"
            />
            <input
              type="text"
              placeholder={isAr ? 'وسيلة تواصل متاحة علناً (اختياري)' : 'Public contact info (optional)'}
              value={contactInfo}
              onChange={(e) => setContactInfo(e.target.value)}
              className="md:col-span-3 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm"
            />
            <textarea
              rows={2}
              placeholder={
                isAr
                  ? 'الأدلة والملاحظات الموثقة عن النشاط (لا يختلق أطلس مشاكل بدون دليل)...'
                  : 'Verified public evidence notes (ATLAS will not invent problems without evidence)...'
              }
              value={evidenceNotes}
              onChange={(e) => setEvidenceNotes(e.target.value)}
              className="md:col-span-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-sm"
            />
            <div className="md:col-span-3 flex justify-end">
              <button
                type="submit"
                className="min-h-[42px] px-5 inline-flex items-center gap-1.5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-600 text-white"
              >
                <Plus className="w-4 h-4" />
                {isAr ? 'إضافة عميل محتمل' : 'Add lead'}
              </button>
            </div>
          </form>

          {filteredLeads.length === 0 ? (
            <p className="text-center py-8 text-sm text-slate-500 dark:text-slate-400">
              {isAr ? 'لا توجد سجلات عملاء محتملين بعد.' : 'No leads recorded yet.'}
            </p>
          ) : (
            <div className="space-y-4">
              {filteredLeads.map((lead) => (
                <article
                  key={lead.id}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-bold">{lead.businessName}</h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {lead.sector || (isAr ? 'غير محدد' : 'Unspecified')}
                        <span aria-hidden="true"> · </span>
                        {lead.region} {lead.country && `/ ${lead.country}`} {lead.city && `/ ${lead.city}`}
                        <span aria-hidden="true"> · </span>
                        <span className="font-mono-tabular">Score {lead.score}/100</span>
                        <span aria-hidden="true"> · </span>
                        {lead.status}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busyLeadId === lead.id}
                        onClick={() => handleDraftProposal(lead)}
                        className="min-h-[38px] px-3 inline-flex items-center gap-1.5 text-xs font-semibold rounded-lg border border-amber-600/40 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 disabled:opacity-50"
                      >
                        {busyLeadId === lead.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5" />
                        )}
                        {isAr ? 'توليد مسودة عرض' : 'Draft proposal'}
                      </button>
                      {(lead.draftMessage || lead.proposalDraft) && lead.status !== 'awaiting_approval' && (
                        <button
                          type="button"
                          onClick={() => handleRequestOutreachApproval(lead)}
                          className="min-h-[38px] px-3 inline-flex items-center gap-1.5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-600 text-white"
                        >
                          <Send className="w-3.5 h-3.5" />
                          {isAr ? 'طلب موافقة تواصل' : 'Request approval'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          await deleteLeadRecord(uid, lead.id);
                          await onRefresh();
                        }}
                        aria-label="Delete lead"
                        className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-600"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  {lead.evidenceNotes && (
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      {lead.evidenceNotes}
                    </p>
                  )}
                  {lead.draftMessage && (
                    <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-3 space-y-1">
                      <div className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                        {isAr ? 'مسودة رسالة (لا تُرسل إلا بموافقة المالك)' : 'DRAFT MESSAGE (requires approval)'}
                      </div>
                      <p className="text-xs whitespace-pre-wrap leading-relaxed">{lead.draftMessage}</p>
                    </div>
                  )}
                  {lead.proposalDraft && (
                    <details className="text-xs">
                      <summary className="cursor-pointer font-semibold text-slate-700 dark:text-slate-300">
                        {isAr ? 'عرض مسودة المقترح الكامل' : 'View full proposal draft'}
                      </summary>
                      <p className="mt-2 whitespace-pre-wrap leading-relaxed text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                        {lead.proposalDraft}
                      </p>
                    </details>
                  )}
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* CUSTOMERS TAB */}
      {subTab === 'customers' && (
        <div className="space-y-6">
          <form
            onSubmit={handleAddCustomer}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 grid grid-cols-1 md:grid-cols-3 gap-3"
          >
            <input type="text" required placeholder={isAr ? 'اسم النشاط *' : 'Business name *'} value={custBiz} onChange={(e) => setCustBiz(e.target.value)} className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm" />
            <input type="text" placeholder={isAr ? 'اسم المسؤول' : 'Contact person'} value={custContact} onChange={(e) => setCustContact(e.target.value)} className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm" />
            <input type="text" placeholder={isAr ? 'القطاع' : 'Sector'} value={custSector} onChange={(e) => setCustSector(e.target.value)} className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm" />
            <input type="text" placeholder={isAr ? 'الدولة' : 'Country'} value={custCountry} onChange={(e) => setCustCountry(e.target.value)} className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm" />
            <input type="text" placeholder={isAr ? 'الهاتف / واتساب' : 'Phone'} value={custPhone} onChange={(e) => setCustPhone(e.target.value)} className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm font-mono-tabular" />
            <input type="email" placeholder={isAr ? 'البريد الإلكتروني' : 'Email'} value={custEmail} onChange={(e) => setCustEmail(e.target.value)} className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm" />
            <input type="text" placeholder={isAr ? 'ملاحظات' : 'Notes'} value={custNotes} onChange={(e) => setCustNotes(e.target.value)} className="md:col-span-2 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm" />
            <button type="submit" className="min-h-[44px] px-4 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-600 text-white">
              {isAr ? 'إضافة عميل' : 'Add customer'}
            </button>
          </form>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="text-start px-4 py-3">{isAr ? 'النشاط' : 'Business'}</th>
                  <th className="text-start px-4 py-3">{isAr ? 'المسؤول' : 'Contact'}</th>
                  <th className="text-start px-4 py-3">{isAr ? 'الدولة' : 'Country'}</th>
                  <th className="text-start px-4 py-3">{isAr ? 'التواصل' : 'Phone/Email'}</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredCustomers.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="text-center py-8 text-slate-500 text-xs">
                      {isAr ? 'لا يوجد عملاء مسجلون بعد.' : 'No customers saved yet.'}
                    </td>
                  </tr>
                ) : (
                  filteredCustomers.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3 font-semibold">{c.businessName}</td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-400">{c.contactName || '—'}</td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-400">{c.country || '—'}</td>
                      <td className="px-4 py-3 font-mono-tabular text-xs">{c.phone || c.email || '—'}</td>
                      <td className="px-4 py-3 text-end">
                        <button
                          type="button"
                          onClick={async () => {
                            await deleteCustomerRecord(uid, c.id);
                            await onRefresh();
                          }}
                          className="p-2 text-slate-500 hover:text-red-600"
                          aria-label="Delete customer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* FINANCE TAB */}
      {subTab === 'finance' && (
        <div className="space-y-6">
          <form
            onSubmit={handleAddInvoice}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 grid grid-cols-1 md:grid-cols-3 gap-3"
          >
            <input type="text" required placeholder={isAr ? 'وصف الفاتورة / الدفعة *' : 'Title *'} value={invTitle} onChange={(e) => setInvTitle(e.target.value)} className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm" />
            <input type="text" required placeholder={isAr ? 'اسم العميل / الجهة *' : 'Customer / Party *'} value={invCustomerName} onChange={(e) => setInvCustomerName(e.target.value)} className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm" />
            <select value={invType} onChange={(e) => setInvType(e.target.value as InvoiceRecord['recordType'])} className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm">
              <option value="invoice">{isAr ? 'فاتورة' : 'Invoice'}</option>
              <option value="payment">{isAr ? 'دفعة مستلمة' : 'Payment'}</option>
              <option value="debt">{isAr ? 'مديونية' : 'Debt'}</option>
              <option value="expense">{isAr ? 'مصروف' : 'Expense'}</option>
            </select>
            <input type="number" step="0.01" min="0" required placeholder={isAr ? 'المبلغ' : 'Amount'} value={invAmount} onChange={(e) => setInvAmount(e.target.value)} className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm font-mono-tabular" />
            <select value={invCurrency} onChange={(e) => setInvCurrency(e.target.value as InvoiceRecord['currency'])} className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm">
              <option value="EGP">EGP</option>
              <option value="SAR">SAR</option>
              <option value="AED">AED</option>
              <option value="USD">USD</option>
              <option value="EUR">EUR</option>
            </select>
            <input type="date" value={invDueDate} onChange={(e) => setInvDueDate(e.target.value)} className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 text-sm font-mono-tabular" />
            <div className="md:col-span-3 flex justify-end">
              <button type="submit" className="min-h-[42px] px-5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-amber-600 text-white">
                {isAr ? 'تسجيل الحركة المالية' : 'Save record'}
              </button>
            </div>
          </form>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="text-start px-4 py-3">{isAr ? 'الوصف' : 'Title'}</th>
                  <th className="text-start px-4 py-3">{isAr ? 'العميل' : 'Party'}</th>
                  <th className="text-start px-4 py-3">{isAr ? 'النوع' : 'Type'}</th>
                  <th className="text-end px-4 py-3">{isAr ? 'المبلغ' : 'Amount'}</th>
                  <th className="text-start px-4 py-3">{isAr ? 'الحالة' : 'Status'}</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredInvoices.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="text-center py-8 text-slate-500 text-xs">
                      {isAr ? 'لا توجد سجلات مالية بعد.' : 'No financial records yet.'}
                    </td>
                  </tr>
                ) : (
                  filteredInvoices.map((inv) => (
                    <tr key={inv.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3 font-semibold">{inv.title}</td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-400">{inv.customerName}</td>
                      <td className="px-4 py-3 text-xs">{inv.recordType}</td>
                      <td className="px-4 py-3 text-end font-mono-tabular font-semibold">
                        {inv.amount.toLocaleString()} {inv.currency}
                      </td>
                      <td className="px-4 py-3">
                        <select
                          value={inv.status}
                          onChange={async (e) => {
                            await updateInvoiceStatus(inv.id, e.target.value as InvoiceRecord['status']);
                            await onRefresh();
                          }}
                          className="text-xs rounded border border-slate-300 dark:border-slate-700 bg-transparent px-2 py-1"
                        >
                          <option value="draft">draft</option>
                          <option value="pending">pending</option>
                          <option value="paid">paid</option>
                          <option value="overdue">overdue</option>
                        </select>
                      </td>
                      <td className="px-4 py-3 text-end">
                        <button
                          type="button"
                          onClick={async () => {
                            await deleteInvoiceRecord(uid, inv.id);
                            await onRefresh();
                          }}
                          className="p-2 text-slate-500 hover:text-red-600"
                          aria-label="Delete invoice"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

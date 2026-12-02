import { useState, useEffect, useCallback, useRef } from 'react';
import { HelpCircle, FileText, Save, Check, Trash2, AlertTriangle } from 'lucide-react';
import { supabase } from '../../lib/supabase';

interface PoliciesFaqsViewProps {
  settings: Record<string, any>;
  onRefresh: () => Promise<void>;
}

const DEFAULT_POLICY_KEYS = [
  { key: 'shipping_returns', label: 'Shipping & Returns Policy (/shipping)' },
  { key: 'size_guide', label: 'Size & Garment Measurement Guide (/size-guide)' },
  { key: 'privacy', label: 'Privacy Policy (/privacy)' },
  { key: 'terms', label: 'Terms & Conditions (/terms)' },
];

export default function PoliciesFaqsView({ onRefresh }: PoliciesFaqsViewProps) {
  const [faqs, setFaqs] = useState<any[]>([]);
  const [policies, setPolicies] = useState<any[]>([]);
  const [selectedPolicyKey, setSelectedPolicyKey] = useState('shipping_returns');
  const [policyTitle, setPolicyTitle] = useState('');
  const [policyBody, setPolicyBody] = useState('');
  const [policyPublished, setPolicyPublished] = useState(true);

  const [newCategory, setNewCategory] = useState('general');
  const [newQ, setNewQ] = useState('');
  const [newA, setNewA] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const selectedPolicyKeyRef = useRef(selectedPolicyKey);
  selectedPolicyKeyRef.current = selectedPolicyKey;

  const loadContent = useCallback(async () => {
    if (!supabase) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setErrorMsg('');
    const [faqRes, polRes] = await Promise.all([
      supabase.from('faqs').select('*').order('display_order'),
      supabase.from('policies').select('*').order('policy_key'),
    ]);
    if (faqRes.error || polRes.error) {
      setErrorMsg(faqRes.error?.message || polRes.error?.message || 'Could not load policies & FAQs.');
    } else {
      setFaqs(faqRes.data || []);
      const polRows = polRes.data || [];
      setPolicies(polRows);
      const current = polRows.find((p: any) => p.policy_key === selectedPolicyKeyRef.current);
      if (current) {
        setPolicyTitle(current.title || '');
        setPolicyBody(current.body_markdown || '');
        setPolicyPublished(Boolean(current.is_published));
      }
    }
    setIsLoading(false);
  }, []);

  useEffect(() => {
    void loadContent();
  }, [loadContent]);

  const handleSelectPolicy = (key: string) => {
    setSelectedPolicyKey(key);
    const found = policies.find((p: any) => p.policy_key === key);
    setPolicyTitle(found?.title || DEFAULT_POLICY_KEYS.find((d) => d.key === key)?.label || key);
    setPolicyBody(found?.body_markdown || '');
    setPolicyPublished(found ? Boolean(found.is_published) : true);
  };

  const handleSavePolicy = async () => {
    if (!supabase) return;
    if (!policyTitle.trim() || !policyBody.trim()) {
      setErrorMsg('Policy title and body content are required.');
      return;
    }
    setIsSaving(true);
    setNotice('');
    setErrorMsg('');
    try {
      const { error } = await supabase.from('policies').upsert(
        {
          policy_key: selectedPolicyKey,
          title: policyTitle.trim(),
          body_markdown: policyBody,
          is_published: policyPublished,
          published_at: policyPublished ? new Date().toISOString() : null,
        },
        { onConflict: 'policy_key' }
      );
      if (error) throw error;
      setNotice(`Saved policy "${selectedPolicyKey}" directly to live storefront tables.`);
      await loadContent();
      await onRefresh();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to save policy.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleAddFaq = async () => {
    if (!supabase || !newQ.trim() || !newA.trim()) return;
    setIsSaving(true);
    setNotice('');
    setErrorMsg('');
    try {
      const { error } = await supabase.from('faqs').insert({
        category: newCategory.trim() || 'general',
        question: newQ.trim(),
        answer_markdown: newA.trim(),
        display_order: faqs.length,
        is_published: true,
      });
      if (error) throw error;
      setNewQ('');
      setNewA('');
      setNotice('Published new FAQ to storefront /faqs.');
      await loadContent();
      await onRefresh();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to add FAQ.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteFaq = async (id: string) => {
    if (!supabase || !window.confirm('Delete this FAQ from the live storefront?')) return;
    setIsSaving(true);
    setErrorMsg('');
    try {
      const { error } = await supabase.from('faqs').delete().eq('id', id);
      if (error) throw error;
      setNotice('FAQ deleted.');
      await loadContent();
      await onRefresh();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to delete FAQ.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-6 animate-fade-in max-w-4xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2">
        <div>
          <h2 className="font-serif text-2xl font-bold text-ink">Policies & FAQs</h2>
          <p className="text-xs text-ink-muted mt-0.5">
            Directly updates published VJ Collection storefront pages (/shipping, /size-guide, /privacy, /terms, /faqs)
          </p>
        </div>
        <button
          onClick={() => void handleSavePolicy()}
          disabled={isSaving || isLoading}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-clay text-white text-xs font-semibold hover:bg-[#b56e57] transition shadow-xs self-start sm:self-auto disabled:opacity-50"
        >
          <Save className="w-4 h-4" />
          <span>{isSaving ? 'Saving...' : 'Save Selected Policy'}</span>
        </button>
      </div>

      {notice && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded-xl flex items-center gap-2">
          <Check className="w-4 h-4 text-emerald-600" />
          <span>{notice}</span>
        </div>
      )}
      {errorMsg && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-xl flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-600" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* POLICIES SECTION */}
      <div className="bg-white rounded-2xl border border-[#E8E2D9] p-6 shadow-2xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-serif font-bold text-base text-ink flex items-center gap-2">
            <FileText className="w-4 h-4 text-clay" />
            <span>Store Policy Documents</span>
          </h3>
          <select
            value={selectedPolicyKey}
            onChange={(e) => handleSelectPolicy(e.target.value)}
            className="px-3 py-1.5 rounded-xl border border-[#E8E2D9] bg-[#FAF7F0] text-xs font-semibold text-ink"
          >
            {DEFAULT_POLICY_KEYS.map((d) => (
              <option key={d.key} value={d.key}>
                {d.label}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-ink uppercase tracking-wider mb-1">
              Document Title
            </label>
            <input
              type="text"
              value={policyTitle}
              onChange={(e) => setPolicyTitle(e.target.value)}
              placeholder="e.g. Shipping & Returns Policy"
              className="w-full px-3.5 py-2 text-xs rounded-xl bg-[#FAF7F0] border border-[#E8E2D9] focus:outline-none focus:border-clay"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-ink uppercase tracking-wider mb-1">
              Markdown / Text Content
            </label>
            <textarea
              rows={6}
              value={policyBody}
              onChange={(e) => setPolicyBody(e.target.value)}
              placeholder="Complimentary insured dispatch across India on orders above ₹1,490..."
              className="w-full px-3.5 py-2 text-xs rounded-xl bg-[#FAF7F0] border border-[#E8E2D9] focus:outline-none focus:border-clay"
            />
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-ink cursor-pointer">
            <input
              type="checkbox"
              checked={policyPublished}
              onChange={(e) => setPolicyPublished(e.target.checked)}
              className="rounded border-[#E8E2D9]"
            />
            <span>Published on storefront</span>
          </label>
        </div>
      </div>

      {/* FAQS SECTION */}
      <div className="bg-white rounded-2xl border border-[#E8E2D9] p-6 shadow-2xs space-y-5">
        <h3 className="font-serif font-bold text-base text-ink flex items-center gap-2">
          <HelpCircle className="w-4 h-4 text-clay" />
          <span>Frequently Asked Questions ({faqs.length})</span>
        </h3>

        {isLoading ? (
          <p className="text-xs text-ink-muted">Loading FAQs…</p>
        ) : (
          <div className="divide-y divide-[#E8E2D9]">
            {faqs.map((f) => (
              <div key={f.id} className="py-3.5 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-xs text-ink">
                    [{f.category}] {f.question}
                  </span>
                  <button
                    onClick={() => void handleDeleteFaq(f.id)}
                    className="p-1 rounded text-ink-muted hover:text-rose-600 transition shrink-0"
                    title="Remove FAQ"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <p className="text-xs text-ink-muted">{f.answer_markdown}</p>
              </div>
            ))}
            {faqs.length === 0 && (
              <p className="py-4 text-xs text-ink-muted">No FAQs published yet. Add your first FAQ below.</p>
            )}
          </div>
        )}

        <div className="pt-4 border-t border-[#E8E2D9] space-y-3">
          <span className="text-xs font-semibold text-ink uppercase tracking-wider block">
            Publish New FAQ
          </span>
          <div className="grid sm:grid-cols-3 gap-2">
            <select
              value={newCategory}
              onChange={(e) => setNewCategory(e.target.value)}
              className="px-3 py-2 text-xs rounded-xl bg-[#FAF7F0] border border-[#E8E2D9]"
            >
              <option value="general">General</option>
              <option value="jewellery">VJ Jewellery</option>
              <option value="women_suits">VJ Suits & Fabrics</option>
              <option value="home_textiles">VJ Living</option>
              <option value="kids">Little Loom</option>
              <option value="shipping">Shipping & Returns</option>
            </select>
            <input
              type="text"
              placeholder="Question title..."
              value={newQ}
              onChange={(e) => setNewQ(e.target.value)}
              className="sm:col-span-2 px-3 py-2 text-xs rounded-xl bg-[#FAF7F0] border border-[#E8E2D9]"
            />
          </div>
          <textarea
            rows={2}
            placeholder="Helpful answer..."
            value={newA}
            onChange={(e) => setNewA(e.target.value)}
            className="w-full px-3 py-2 text-xs rounded-xl bg-[#FAF7F0] border border-[#E8E2D9]"
          />
          <button
            onClick={() => void handleAddFaq()}
            disabled={isSaving || !newQ.trim() || !newA.trim()}
            className="px-4 py-2 rounded-xl bg-ink text-white text-xs font-semibold hover:bg-ink-soft transition disabled:opacity-50"
          >
            + Publish FAQ
          </button>
        </div>
      </div>
    </div>
  );
}

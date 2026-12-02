import { useState, useEffect } from 'react';
import { Mail, Phone, MessageSquare, Clock, Save, Check, AlertTriangle } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { invalidatePublicStoreSettingsCache } from '../../lib/storeSettings';

interface SupportViewProps {
  settings: Record<string, any>;
  onRefresh: () => Promise<void>;
}

const cleanStr = (val: unknown, fallback = '') =>
  val != null ? String(val).replace(/^"|"$/g, '').trim() : fallback;

export default function SupportView({ settings, onRefresh }: SupportViewProps) {
  const existingMeta = settings['customer_support'] || {};
  const [form, setForm] = useState({
    email: cleanStr(settings['support_email'], cleanStr(existingMeta.email, 'care@vjcollection.com')),
    phone: cleanStr(settings['support_phone'], cleanStr(existingMeta.phone, '')),
    whatsapp: cleanStr(settings['support_whatsapp'], cleanStr(existingMeta.whatsapp, '')),
    hours: cleanStr(existingMeta.hours, 'Monday to Saturday, 10:00 AM – 6:00 PM IST'),
    response_sla: cleanStr(existingMeta.response_sla, 'Within 2 to 4 business hours'),
  });
  const [isSaving, setIsSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    const meta = settings['customer_support'] || {};
    setForm({
      email: cleanStr(settings['support_email'], cleanStr(meta.email, 'care@vjcollection.com')),
      phone: cleanStr(settings['support_phone'], cleanStr(meta.phone, '')),
      whatsapp: cleanStr(settings['support_whatsapp'], cleanStr(meta.whatsapp, '')),
      hours: cleanStr(meta.hours, 'Monday to Saturday, 10:00 AM – 6:00 PM IST'),
      response_sla: cleanStr(meta.response_sla, 'Within 2 to 4 business hours'),
    });
  }, [settings]);

  const saveSettings = async () => {
    if (!supabase) return;
    setIsSaving(true);
    setNotice('');
    setErrorMsg('');
    try {
      const now = new Date().toISOString();
      const rows = [
        { setting_key: 'support_email', setting_value: form.email.trim(), is_public: true, updated_at: now },
        { setting_key: 'support_phone', setting_value: form.phone.trim(), is_public: true, updated_at: now },
        { setting_key: 'support_whatsapp', setting_value: form.whatsapp.trim(), is_public: true, updated_at: now },
        { setting_key: 'customer_support', setting_value: form, is_public: false, updated_at: now },
      ];
      const { error } = await supabase.from('store_settings').upsert(rows, { onConflict: 'setting_key' });
      if (error) throw error;
      invalidatePublicStoreSettingsCache();
      setNotice('Customer support channels updated and published to /contact!');
      await onRefresh();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to save support details.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-6 animate-fade-in max-w-3xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2">
        <div>
          <h2 className="font-serif text-2xl font-bold text-ink">Customer Support Channels</h2>
          <p className="text-xs text-ink-muted mt-0.5">
            Configure contact information and live assistance links displayed across the store and order emails
          </p>
        </div>
        <button
          onClick={saveSettings}
          disabled={isSaving}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-clay text-white text-xs font-semibold hover:bg-[#b56e57] transition shadow-xs self-start sm:self-auto"
        >
          <Save className="w-4 h-4" />
          <span>{isSaving ? 'Saving...' : 'Save Settings'}</span>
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

      <div className="bg-white rounded-2xl border border-[#E8E2D9] p-6 shadow-2xs space-y-5">
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-ink uppercase tracking-wider mb-1 flex items-center gap-1.5">
              <Mail className="w-3.5 h-3.5 text-clay" />
              <span>Customer Care Email</span>
            </label>
            <input
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              className="w-full px-3.5 py-2 text-xs rounded-xl bg-[#FAF7F0] border border-[#E8E2D9] focus:outline-none focus:border-clay"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-ink uppercase tracking-wider mb-1 flex items-center gap-1.5">
              <MessageSquare className="w-3.5 h-3.5 text-emerald-600" />
              <span>WhatsApp Support Number</span>
            </label>
            <input
              type="text"
              value={form.whatsapp}
              onChange={(e) => setForm({ ...form, whatsapp: e.target.value })}
              className="w-full px-3.5 py-2 text-xs rounded-xl bg-[#FAF7F0] border border-[#E8E2D9] focus:outline-none focus:border-clay"
            />
            <span className="text-[11px] text-ink-muted mt-1 block">
              Includes country code, e.g. +91 98765 43210
            </span>
          </div>

          <div>
            <label className="block text-xs font-semibold text-ink uppercase tracking-wider mb-1 flex items-center gap-1.5">
              <Phone className="w-3.5 h-3.5 text-clay" />
              <span>Helpline Phone Number</span>
            </label>
            <input
              type="text"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              className="w-full px-3.5 py-2 text-xs rounded-xl bg-[#FAF7F0] border border-[#E8E2D9] focus:outline-none focus:border-clay"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-ink uppercase tracking-wider mb-1 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-clay" />
              <span>Operating Hours</span>
            </label>
            <input
              type="text"
              value={form.hours}
              onChange={(e) => setForm({ ...form, hours: e.target.value })}
              className="w-full px-3.5 py-2 text-xs rounded-xl bg-[#FAF7F0] border border-[#E8E2D9] focus:outline-none focus:border-clay"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-ink uppercase tracking-wider mb-1">
              Expected Response Time SLA
            </label>
            <input
              type="text"
              value={form.response_sla}
              onChange={(e) => setForm({ ...form, response_sla: e.target.value })}
              className="w-full px-3.5 py-2 text-xs rounded-xl bg-[#FAF7F0] border border-[#E8E2D9] focus:outline-none focus:border-clay"
            />
          </div>
        </div>
      </div>
    </div>
  );
}

import React, { useState } from 'react';
import {
  CreditCard,
  Truck,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  Lock,
  Save,
} from 'lucide-react';
import { supabase, extractEdgeFunctionError } from '../../lib/supabase';
import { invalidatePublicStoreSettingsCache } from '../../lib/storeSettings';

interface PaymentShippingSettingsViewProps {
  settings: any;
  onRefresh: () => Promise<void> | void;
  initialTab?: 'payment' | 'shipping';
}

function normalizePickupNickname(raw: unknown): string {
  const val = String(raw || '').trim();
  if (/^home\s+\d{6}$/i.test(val)) return 'Home';
  return val || 'Home';
}

export default function PaymentShippingSettingsView({
  settings,
  onRefresh,
  initialTab = 'payment',
}: PaymentShippingSettingsViewProps) {
  const [activeTab, setActiveTab] = useState<'payment' | 'shipping'>(initialTab);
  const [freeShippingThreshold, setFreeShippingThreshold] = useState(
    settings?.free_shipping_threshold !== undefined ? String(settings.free_shipping_threshold) : '1490'
  );
  const [standardDeliveryFee, setStandardDeliveryFee] = useState(
    settings?.standard_shipping_fee !== undefined ? String(settings.standard_shipping_fee) : '99'
  );
  const [codFee, setCodFee] = useState(
    settings?.cod_surcharge !== undefined ? String(settings.cod_surcharge) : '10'
  );
  const [pickupLocation, setPickupLocation] = useState(
    normalizePickupNickname(settings?.shiprocket_pickup_location)
  );
  const [pickupPincode, setPickupPincode] = useState(
    settings?.shiprocket_pickup_pincode ? String(settings.shiprocket_pickup_pincode) : '110055'
  );
  const [pickupCheckResult, setPickupCheckResult] = useState<any>(null);
  const [gatewayHealth, setGatewayHealth] = useState<any>(null);
  const [isVerifyingPickup, setIsVerifyingPickup] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  React.useEffect(() => {
    const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
    if (!supabaseUrl) return;
    void fetch(`${supabaseUrl}/functions/v1/checkout`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setGatewayHealth(d))
      .catch(() => setGatewayHealth(null));
  }, []);

  React.useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  React.useEffect(() => {
    if (settings?.free_shipping_threshold !== undefined) {
      setFreeShippingThreshold(String(settings.free_shipping_threshold));
    }
    if (settings?.standard_shipping_fee !== undefined) {
      setStandardDeliveryFee(String(settings.standard_shipping_fee));
    }
    if (settings?.cod_surcharge !== undefined) {
      setCodFee(String(settings.cod_surcharge));
    }
    if (settings?.shiprocket_pickup_location) {
      setPickupLocation(normalizePickupNickname(settings.shiprocket_pickup_location));
    }
    if (settings?.shiprocket_pickup_pincode) {
      setPickupPincode(String(settings.shiprocket_pickup_pincode));
    }
  }, [settings]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    const cleanNickname = pickupLocation.trim();
    const cleanPin = pickupPincode.trim();

    if (!cleanNickname || /\d{6}$/.test(cleanNickname)) {
      setFeedback({
        message: 'Enter only the Shiprocket pickup nickname (for example "Home"), without appending the 6-digit PIN code.',
        type: 'error',
      });
      return;
    }
    if (!/^\d{6}$/.test(cleanPin)) {
      setFeedback({
        message: 'Pickup PIN code must be a valid 6-digit Indian PIN (e.g. 110055).',
        type: 'error',
      });
      return;
    }

    setIsSaving(true);
    setFeedback(null);
    try {
      const now = new Date().toISOString();
      const rows = [
        {
          setting_key: 'free_shipping_threshold',
          setting_value: Math.max(0, Number(freeShippingThreshold) || 0),
          is_public: true,
          updated_at: now,
        },
        {
          setting_key: 'standard_shipping_fee',
          setting_value: Math.max(0, Number(standardDeliveryFee) || 0),
          is_public: true,
          updated_at: now,
        },
        {
          setting_key: 'cod_surcharge',
          setting_value: Math.max(0, Number(codFee) || 0),
          is_public: true,
          updated_at: now,
        },
        {
          setting_key: 'shiprocket_pickup_location',
          setting_value: cleanNickname,
          is_public: false,
          updated_at: now,
        },
        {
          setting_key: 'shiprocket_pickup_pincode',
          setting_value: cleanPin,
          is_public: false,
          updated_at: now,
        },
      ];
      const { error } = await supabase
        .from('store_settings')
        .upsert(rows, { onConflict: 'setting_key' });
      if (error) throw error;
      invalidatePublicStoreSettingsCache();
      setFeedback({
        message: `Shipping settings saved (Pickup: "${cleanNickname}", Origin PIN: ${cleanPin}).`,
        type: 'success',
      });
      await onRefresh();
    } catch (err: any) {
      setFeedback({ message: err.message, type: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleVerifyPickup = async () => {
    if (!supabase) return;
    setIsVerifyingPickup(true);
    setFeedback(null);
    try {
      const requested = pickupLocation.trim();
      const { data, error } = await supabase.functions.invoke('shiprocket', {
        body: { action: 'verify_pickup', pickup_location: requested },
      });
      if (error) {
        throw new Error(await extractEdgeFunctionError(error, 'Pickup verification failed.'));
      }
      if (data?.error) {
        throw new Error(data.error);
      }
      setPickupCheckResult(data);

      const primary = data?.primary_pickup;
      const verifiedName = primary?.pickup_location || data?.configured_pickup_location || 'Home';
      const verifiedPin = primary?.pin_code || data?.configured_pickup_pincode || '110055';
      const verifiedAddr = [primary?.address, primary?.address_2, primary?.city, primary?.state]
        .filter(Boolean)
        .join(', ');

      if (data?.matches_registered) {
        setFeedback({
          message: `Verified Shiprocket primary pickup "${verifiedName}" · ${verifiedAddr} · PIN ${verifiedPin}.`,
          type: 'success',
        });
      } else {
        setFeedback({
          message: `Mismatch detected: Entered "${requested || '(empty)'}" or secret "${
            data?.secret_pickup_location || 'unset'
          }" does not match registered Shiprocket primary pickup "${verifiedName}" (PIN ${verifiedPin}${
            verifiedAddr ? `, ${verifiedAddr}` : ''
          }). Save "${verifiedName}" without appending the PIN.`,
          type: 'error',
        });
      }
    } catch (err: any) {
      setFeedback({ message: err.message, type: 'error' });
    } finally {
      setIsVerifyingPickup(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl animate-fade-in">
      {/* HEADER & TAB SELECTOR */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-[#E8E2D9]">
        <div>
          <h2 className="font-serif text-2xl font-bold text-ink">
            {activeTab === 'payment' ? 'Payment Gateway Configuration' : 'Shipping & Logistics Configuration'}
          </h2>
          <p className="text-xs text-ink-muted mt-0.5">
            {activeTab === 'payment'
              ? 'Configure Razorpay API credentials, webhook endpoints, and transaction security'
              : 'Configure Shiprocket courier integration, pickup locations, packaging dimensions, and delivery rates'}
          </p>
        </div>

        <div className="flex items-center gap-1.5 p-1 bg-white rounded-xl border border-[#E8E2D9]">
          <button
            onClick={() => setActiveTab('payment')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
              activeTab === 'payment' ? 'bg-clay text-white shadow-xs' : 'text-ink-muted hover:text-ink'
            }`}
          >
            <CreditCard className="w-3.5 h-3.5" />
            <span>Payment Settings</span>
          </button>
          <button
            onClick={() => setActiveTab('shipping')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
              activeTab === 'shipping' ? 'bg-clay text-white shadow-xs' : 'text-ink-muted hover:text-ink'
            }`}
          >
            <Truck className="w-3.5 h-3.5" />
            <span>Shipping Settings</span>
          </button>
        </div>
      </div>

      {/* FEEDBACK ALERT */}
      {feedback && (
        <div
          className={`p-4 rounded-xl text-xs flex items-center justify-between gap-2 border animate-fade-in ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>{feedback.message}</span>
          </div>
          <button onClick={() => setFeedback(null)} className="font-bold p-1">
            ✕
          </button>
        </div>
      )}

      {/* 1. PAYMENT SETTINGS */}
      {activeTab === 'payment' && (
        <div className="space-y-6">
          {/* GATEWAY STATUS CARD */}
          <div className="bg-white rounded-3xl border border-[#E8E2D9] p-6 shadow-xs space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#E8E2D9]">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-clay/10 text-clay flex items-center justify-center">
                  <CreditCard className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-serif text-lg font-bold text-ink">Razorpay Payment Integration</h3>
                  <p className="text-xs text-ink-muted">UPI (GPay, PhonePe, Paytm), Debit/Credit Cards & Net Banking</p>
                </div>
              </div>

              <span
                className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-bold border ${
                  gatewayHealth && !gatewayHealth.checkout_locked
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-amber-50 text-amber-800 border-amber-200'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>
                  {!gatewayHealth
                    ? 'Checking Gateway…'
                    : gatewayHealth.checkout_locked
                    ? `Locked (${gatewayHealth.mode || 'protected'})`
                    : `${gatewayHealth.mode} Verified & Active`}
                </span>
              </span>
            </div>

            <div className="grid sm:grid-cols-2 gap-4 text-xs">
              <div className="p-4 rounded-2xl bg-[#FAF7F0] border border-[#E8E2D9] space-y-1.5">
                <span className="text-[10px] uppercase font-bold text-ink-muted block">Active Environment</span>
                <span className="font-semibold text-ink text-sm block">
                  {!gatewayHealth
                    ? 'Probing Edge Function…'
                    : gatewayHealth.checkout_locked
                    ? `Protected / Locked (${gatewayHealth.mode || 'test'} mode)`
                    : `${gatewayHealth.mode} Checkout Active (${gatewayHealth.key_prefix || 'rzp'}…)`}
                </span>
                <p className="text-ink-muted leading-relaxed">
                  Credentials stored server-side: {gatewayHealth?.credentials_configured ? 'Configured' : 'Check Supabase secrets'}. Live webhook verified flag: {gatewayHealth?.live_webhook_verified ? 'True' : 'False (Protected)'}.
                </p>
              </div>

              <div className="p-4 rounded-2xl bg-[#FAF7F0] border border-[#E8E2D9] space-y-1.5">
                <span className="text-[10px] uppercase font-bold text-ink-muted block">Webhook Endpoint</span>
                <span className="font-mono text-[11px] text-clay block break-all">
                  https://ctcphbbfycvqdipcqhbi.supabase.co/functions/v1/razorpay-webhook
                </span>
                <p className="text-ink-muted leading-relaxed">
                  Configured with HMAC SHA-256 signature verification and idempotent event tracking.
                </p>
              </div>
            </div>

            {/* SECURITY GUIDELINES */}
            <div className="p-4 rounded-2xl border border-amber-200 bg-amber-50/60 text-xs text-amber-900 space-y-1.5">
              <div className="flex items-center gap-2 font-bold">
                <Lock className="w-4 h-4 text-amber-800" />
                <span>Server-Side Secret Key Policy:</span>
              </div>
              <p className="leading-relaxed">
                In adherence to PCI-DSS standards, <code className="bg-amber-100 px-1 py-0.5 rounded">RAZORPAY_KEY_SECRET</code> and <code className="bg-amber-100 px-1 py-0.5 rounded">RAZORPAY_WEBHOOK_SECRET</code> are never stored in client code or frontend variables. When ready to accept live customer funds, update your production secrets in Supabase Edge Functions with <code className="bg-amber-100 px-1 py-0.5 rounded">rzp_live_...</code> credentials.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* 2. SHIPPING SETTINGS */}
      {activeTab === 'shipping' && (
        <form onSubmit={handleSaveSettings} className="space-y-6">
          {/* SHIPROCKET STATUS CARD */}
          <div className="bg-white rounded-3xl border border-[#E8E2D9] p-6 shadow-xs space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#E8E2D9]">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-clay/10 text-clay flex items-center justify-center">
                  <Truck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-serif text-lg font-bold text-ink">Shiprocket Logistics Gateway</h3>
                  <p className="text-xs text-ink-muted">Automated AWB assignment, courier pickup scheduling & live tracking</p>
                </div>
              </div>

              <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-bold bg-sky-50 text-sky-800 border border-sky-200">
                <CheckCircle2 className="w-3.5 h-3.5 text-sky-700" />
                <span>Modular Provider</span>
              </span>
            </div>

            <div className="space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase text-ink-muted">
                  Warehouse Pickup Configuration (Origin Only — Customer Delivery Addresses Remain Dynamic)
                </span>
                <button
                  type="button"
                  onClick={() => void handleVerifyPickup()}
                  disabled={isVerifyingPickup}
                  className="px-3 py-1.5 rounded-lg border border-[#E8E2D9] bg-[#FAF7F0] text-[11px] font-semibold text-ink hover:border-clay transition disabled:opacity-50"
                >
                  {isVerifyingPickup ? 'Checking API…' : 'Verify Pickup via Shiprocket API'}
                </button>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-ink-muted mb-1">
                    Primary Pickup Location Nickname (Shiprocket API)
                  </label>
                  <input
                    type="text"
                    value={pickupLocation}
                    onChange={(e) => setPickupLocation(e.target.value)}
                    placeholder="Home"
                    className="w-full px-4 py-2.5 rounded-xl border border-[#E8E2D9] text-xs focus:outline-hidden focus:border-clay"
                    required
                  />
                  <span className="text-[10px] text-ink-muted mt-1 block">
                    Exact registered Shiprocket nickname only (<code>Home</code>). Never append the PIN code.
                  </span>
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-ink-muted mb-1">
                    Origin Pickup PIN Code (Separate Setting)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={pickupPincode}
                    onChange={(e) => setPickupPincode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="110055"
                    className="w-full px-4 py-2.5 rounded-xl border border-[#E8E2D9] text-xs focus:outline-hidden focus:border-clay"
                    required
                  />
                  <span className="text-[10px] text-ink-muted mt-1 block">
                    Registered origin warehouse PIN (171 K, Arambagh, Paharganj, New Delhi 110055).
                  </span>
                </div>
              </div>

              {pickupCheckResult?.primary_pickup && (
                <div
                  className={`p-4 rounded-xl border text-[11px] space-y-1 ${
                    pickupCheckResult.matches_registered
                      ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                      : 'bg-amber-50/70 border-amber-200 text-amber-950'
                  }`}
                >
                  <div className="font-semibold">
                    {pickupCheckResult.matches_registered ? 'Verified Primary Pickup: ' : 'Registered Shiprocket Primary: '}
                    <code>{pickupCheckResult.primary_pickup.pickup_location}</code> · PIN{' '}
                    <strong>{pickupCheckResult.primary_pickup.pin_code}</strong>
                  </div>
                  <div>
                    {[
                      pickupCheckResult.primary_pickup.address,
                      pickupCheckResult.primary_pickup.address_2,
                      pickupCheckResult.primary_pickup.city,
                      pickupCheckResult.primary_pickup.state,
                    ]
                      .filter(Boolean)
                      .join(', ')}
                  </div>
                  <div className="text-[10px] opacity-80">
                    Supabase Secret: <code>{pickupCheckResult.secret_pickup_location || 'unset'}</code> · Stored Setting:{' '}
                    <code>{pickupCheckResult.db_pickup_location || 'unset'}</code> · Phone Verified:{' '}
                    {pickupCheckResult.primary_pickup.phone_verified ? 'Yes' : 'Check Shiprocket'}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* STORE DELIVERY RATES CARD */}
          <div className="bg-white rounded-3xl border border-[#E8E2D9] p-6 shadow-xs space-y-4">
            <h3 className="font-serif text-base font-bold text-ink">Storefront Delivery & COD Rates</h3>
            <p className="text-xs text-ink-muted">
              Configure checkout thresholds and shipping fees applied to customer orders
            </p>

            <div className="grid sm:grid-cols-3 gap-4 text-xs">
              <div>
                <label className="block text-[10px] font-bold uppercase text-ink-muted mb-1">
                  Free Shipping Minimum (₹)
                </label>
                <input
                  type="number"
                  value={freeShippingThreshold}
                  onChange={(e) => setFreeShippingThreshold(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl border border-[#E8E2D9] text-xs focus:outline-hidden focus:border-clay"
                  required
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase text-ink-muted mb-1">
                  Standard Shipping Fee (₹)
                </label>
                <input
                  type="number"
                  value={standardDeliveryFee}
                  onChange={(e) => setStandardDeliveryFee(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl border border-[#E8E2D9] text-xs focus:outline-hidden focus:border-clay"
                  required
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase text-ink-muted mb-1">
                  Cash on Delivery Fee (₹)
                </label>
                <input
                  type="number"
                  value={codFee}
                  onChange={(e) => setCodFee(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl border border-[#E8E2D9] text-xs focus:outline-hidden focus:border-clay"
                  required
                />
              </div>
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="submit"
                disabled={isSaving}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-clay text-white text-xs font-semibold hover:bg-[#b56e57] transition disabled:opacity-50 shadow-xs"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{isSaving ? 'Saving Settings...' : 'Save Shipping Settings'}</span>
              </button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}

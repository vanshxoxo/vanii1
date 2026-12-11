import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Lock,
  ShoppingBag,
  ShieldCheck,
  Truck,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  MapPin,
} from 'lucide-react';
import { useStore } from '../useStore';
import { formatINR } from '../data';
import { supabase, extractEdgeFunctionError } from '../lib/supabase';
import { usePublicStoreSettings } from '../lib/storeSettings';
import { usePageMeta } from '../lib/seo';
import Button from '../components/Button';
import Breadcrumbs from '../components/ui';

type PaymentMethod = 'razorpay' | 'cod';
type CourierOption = {
  id: number | string;
  name: string;
  estimated_delivery_days: string;
  etd?: string | null;
  rate: number;
};
type RazorpayResult = { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string };
type RazorpayFailure = {
  error?: {
    code?: string;
    description?: string;
    reason?: string;
    source?: string;
    step?: string;
  };
};
type RazorpayOptions = {
  key: string;
  amount: number;
  currency: string;
  name: string;
  order_id: string;
  description: string;
  prefill?: { name?: string; email?: string; contact?: string };
  handler: (result: RazorpayResult) => void;
  modal: { ondismiss: () => void };
};
type RazorpayInstance = {
  open: () => void;
  on: (event: 'payment.failed', callback: (response: RazorpayFailure) => void) => void;
};
declare global {
  interface Window {
    Razorpay?: new (options: RazorpayOptions) => RazorpayInstance;
  }
}

const blankAddress = {
  recipient_name: '',
  phone: '',
  address_line_1: '',
  address_line_2: '',
  city: '',
  state: '',
  postal_code: '',
  country_code: 'IN',
  delivery_instructions: '',
};
type SavedAddress = typeof blankAddress & { id: string; label: string; is_default: boolean };

function loadRazorpayScript() {
  return new Promise<boolean>((resolve) => {
    if (window.Razorpay) {
      resolve(true);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export default function CheckoutPage() {
  usePageMeta(
    'Secure Checkout — VJ Collection',
    'Verified delivery serviceability, courier selection, and encrypted checkout at VJ Collection.'
  );

  const { cart, cartTotal, clearCart } = useStore();
  const storeSettings = usePublicStoreSettings();

  const [address, setAddress] = useState(blankAddress);
  const [savedAddresses, setSavedAddresses] = useState<SavedAddress[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState('');
  const [saveAddress, setSaveAddress] = useState(true);
  const [method, setMethod] = useState<PaymentMethod>('razorpay');
  const [userEmail, setUserEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locationNote, setLocationNote] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  // Fresh Shiprocket serviceability state — always cleared on PIN/method change
  const [serviceability, setServiceability] = useState<{
    checkedPincode: string;
    checkedMethod: PaymentMethod;
    serviceable: boolean;
    couriers: CourierOption[];
    recommended_courier: CourierOption | null;
    error?: string;
  } | null>(null);
  const [selectedCourierId, setSelectedCourierId] = useState<string>('');
  const [checkingServiceability, setCheckingServiceability] = useState(false);

  const codEnabled = storeSettings.codEnabled;
  const codFee = storeSettings.codSurcharge;
  const freeShippingThreshold = storeSettings.freeShippingThreshold;
  const standardShippingFee = storeSettings.standardShippingFee;

  useEffect(() => {
    if (!codEnabled && method === 'cod') {
      setMethod('razorpay');
    }
  }, [codEnabled, method]);

  const fetchLiveServiceability = async (pin: string, targetMethod: PaymentMethod) => {
    if (!supabase) {
      return {
        checkedPincode: pin,
        checkedMethod: targetMethod,
        serviceable: false,
        couriers: [] as CourierOption[],
        recommended_courier: null,
        error: 'Shipping gateway requires backend configuration.',
      };
    }
    const { data, error: sErr } = await supabase.functions.invoke('shiprocket', {
      body: {
        action: 'serviceability',
        pincode: pin,
        cod: targetMethod === 'cod',
      },
    });
    if (sErr || data?.error) {
      const msg = data?.error || (await extractEdgeFunctionError(sErr, 'Could not verify PIN serviceability.'));
      return {
        checkedPincode: pin,
        checkedMethod: targetMethod,
        serviceable: false,
        couriers: [] as CourierOption[],
        recommended_courier: null,
        error: msg,
      };
    }
    const couriers: CourierOption[] = Array.isArray(data?.couriers) ? data.couriers : [];
    const recommended: CourierOption | null = data?.recommended_courier || couriers[0] || null;
    return {
      checkedPincode: pin,
      checkedMethod: targetMethod,
      serviceable: Boolean(data?.serviceable && couriers.length > 0),
      couriers,
      recommended_courier: recommended,
      error: !data?.serviceable ? `PIN ${pin} is currently not serviceable by Shiprocket couriers.` : undefined,
    };
  };

  // Live Carrier Serviceability Check on valid 6-digit PIN or payment method switch
  useEffect(() => {
    const cleanPin = address.postal_code.trim();
    setServiceability(null);
    setSelectedCourierId('');

    if (!/^\d{6}$/.test(cleanPin)) {
      setCheckingServiceability(false);
      return;
    }

    let alive = true;
    setCheckingServiceability(true);
    const timer = setTimeout(async () => {
      const res = await fetchLiveServiceability(cleanPin, method);
      if (!alive) return;
      setServiceability(res);
      setSelectedCourierId(res.recommended_courier?.id != null ? String(res.recommended_courier.id) : '');
      setCheckingServiceability(false);
    }, 450);

    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [address.postal_code, method]);

  useEffect(() => {
    if (!supabase || cart.length === 0) return;
    void supabase.auth.getUser().then(async ({ data }) => {
      setUserEmail(data.user?.email || '');
      if (!data.user) return;
      const { data: addresses } = await supabase!
        .from('customer_addresses')
        .select('id,label,recipient_name,phone,address_line_1,address_line_2,city,state,postal_code,country_code,is_default')
        .eq('customer_id', data.user.id)
        .order('is_default', { ascending: false })
        .order('created_at', { ascending: false });
      const rows = (addresses || []) as SavedAddress[];
      setSavedAddresses(rows);
      if (rows[0]) {
        setSelectedAddressId(rows[0].id);
        setAddress(rows[0]);
      }
    });
  }, [cart.length]);

  const handleUseMyLocation = () => {
    setLocationNote('');
    setError('');
    if (!navigator.geolocation) {
      setLocationNote('Browser location is unavailable on this device. Please enter your 6-digit PIN manually.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const { latitude, longitude } = pos.coords;
          const res = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
              latitude
            )}&lon=${encodeURIComponent(longitude)}&addressdetails=1`,
            { headers: { Accept: 'application/json' } }
          );
          if (!res.ok) throw new Error('Reverse geocoding service unavailable.');
          const geo = await res.json();
          const addr = geo?.address || {};
          const pin = String(addr.postcode || '').replace(/\D/g, '').slice(0, 6);
          const detectedCity = String(addr.city || addr.town || addr.village || addr.county || '').trim();
          const detectedState = String(addr.state || '').trim();
          const detectedStreet = [addr.house_number, addr.road, addr.suburb || addr.neighbourhood]
            .filter(Boolean)
            .join(', ');

          setSelectedAddressId('');
          setAddress((prev) => ({
            ...prev,
            postal_code: pin || prev.postal_code,
            city: detectedCity || prev.city,
            state: detectedState || prev.state,
            address_line_1: detectedStreet || prev.address_line_1,
          }));
          setLocationNote(
            pin
              ? `Detected ${detectedCity || 'location'} (${pin}). Please verify street and house/flat details below.`
              : 'Location detected, but a 6-digit PIN was not returned. Please enter your PIN manually.'
          );
        } catch {
          setLocationNote('Could not resolve address from GPS coordinates. Please enter your PIN and address manually.');
        } finally {
          setLocating(false);
        }
      },
      (geoErr) => {
        setLocating(false);
        setLocationNote(
          geoErr.code === geoErr.PERMISSION_DENIED
            ? 'Location permission was declined. You can enter your 6-digit PIN manually.'
            : 'Unable to detect current location. Please enter your 6-digit PIN manually.'
        );
      },
      { enableHighAccuracy: false, timeout: 10000 }
    );
  };

  const shippingFee = cartTotal >= freeShippingThreshold ? 0 : standardShippingFee;
  const orderFinalTotal = cartTotal + shippingFee + (method === 'cod' ? codFee : 0);

  const activeCourier =
    serviceability?.couriers.find((c) => String(c.id) === selectedCourierId) ||
    serviceability?.recommended_courier ||
    null;

  const hasValidCartVariants = cart.length > 0 && cart.every((item) => Boolean(item.variantId));
  const cleanPostalCode = address.postal_code.trim();
  const isFreshServiceable =
    Boolean(serviceability) &&
    serviceability?.checkedPincode === cleanPostalCode &&
    serviceability?.checkedMethod === method &&
    serviceability?.serviceable === true &&
    Boolean(activeCourier);

  const canAttemptCheckout =
    !busy &&
    Boolean(supabase) &&
    Boolean(userEmail) &&
    hasValidCartVariants &&
    /^\d{6}$/.test(cleanPostalCode) &&
    !checkingServiceability &&
    isFreshServiceable;

  async function persistAddressIfNeeded() {
    if (!supabase || !saveAddress || !userEmail) return;
    const { data: authData } = await supabase.auth.getUser();
    if (!authData.user) return;
    const matching = savedAddresses.find(
      (saved) =>
        saved.recipient_name === address.recipient_name &&
        saved.phone === address.phone &&
        saved.address_line_1 === address.address_line_1 &&
        saved.address_line_2 === address.address_line_2 &&
        saved.city === address.city &&
        saved.state === address.state &&
        saved.postal_code === address.postal_code &&
        saved.country_code === address.country_code
    );
    if (matching) return;
    const { data: saved } = await supabase
      .from('customer_addresses')
      .insert({
        label: 'Home',
        recipient_name: address.recipient_name,
        phone: address.phone,
        address_line_1: address.address_line_1,
        address_line_2: address.address_line_2,
        city: address.city,
        state: address.state,
        postal_code: address.postal_code,
        country_code: 'IN',
        customer_id: authData.user.id,
      })
      .select('id,label,recipient_name,phone,address_line_1,address_line_2,city,state,postal_code,country_code,is_default')
      .single();
    if (saved) {
      setSavedAddresses((current) => [saved as SavedAddress, ...current]);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    setMessage('');

    if (!supabase || !userEmail) {
      setError('Sign in to your VJ Collection account before placing an order.');
      return;
    }
    if (!hasValidCartVariants) {
      setError('One or more items in your bag are missing verified catalog variant references. Re-add them from the storefront.');
      return;
    }

    const phoneDigits = address.phone.replace(/\D/g, '');
    if (phoneDigits.length < 10) {
      setError('Enter a valid 10-digit Indian mobile number for courier delivery.');
      return;
    }
    if (address.recipient_name.trim().length < 2 || address.address_line_1.trim().length < 5 || address.city.trim().length < 2 || address.state.trim().length < 2) {
      setError('Please provide your complete recipient name, street address, city, and state.');
      return;
    }
    if (!/^\d{6}$/.test(cleanPostalCode)) {
      setError('Enter a valid 6-digit Indian PIN code.');
      return;
    }
    if (method === 'razorpay' && Math.round(orderFinalTotal * 100) < 100) {
      setError('Minimum online payment amount is ₹1.00 (100 paise).');
      return;
    }

    setBusy(true);
    try {
      // Mandatory fresh serviceability recheck right before order creation
      const freshCheck = await fetchLiveServiceability(cleanPostalCode, method);
      setServiceability(freshCheck);
      if (!freshCheck.serviceable || freshCheck.couriers.length === 0) {
        throw new Error(freshCheck.error || `Delivery to PIN ${cleanPostalCode} is unavailable.`);
      }
      const confirmedCourier =
        freshCheck.couriers.find((c) => String(c.id) === selectedCourierId) ||
        freshCheck.recommended_courier ||
        freshCheck.couriers[0];

      const { data: checkoutKey, error: keyError } = await supabase.rpc('get_checkout_idempotency_key');
      if (keyError || typeof checkoutKey !== 'string') {
        throw new Error(keyError?.message || 'A database checkout session could not be created.');
      }

      const checkoutPayload = {
        method,
        courier_id: confirmedCourier.id,
        address: {
          ...address,
          selected_courier: confirmedCourier,
        },
        idempotency_key: checkoutKey,
      };

      if (method === 'cod') {
        const { data, error: checkoutError } = await supabase.functions.invoke('checkout', {
          body: checkoutPayload,
        });
        if (checkoutError) {
          throw new Error(await extractEdgeFunctionError(checkoutError, 'COD checkout failed.'));
        }
        if (data?.error) throw new Error(data.error);

        await persistAddressIfNeeded();
        clearCart();
        setMessage(
          `Order #${data.order_number} placed successfully via ${confirmedCourier.name}. Payment is due upon delivery.`
        );
        setBusy(false);
        return;
      }

      const { data, error: checkoutError } = await supabase.functions.invoke('checkout', {
        body: checkoutPayload,
      });
      if (checkoutError) {
        throw new Error(await extractEdgeFunctionError(checkoutError, 'Checkout could not be initiated.'));
      }
      if (data?.error || !data?.razorpay_order_id) {
        throw new Error(data?.error || 'Razorpay payment order could not be created.');
      }

      await persistAddressIfNeeded();

      if (!(await loadRazorpayScript()) || !window.Razorpay) {
        throw new Error('Razorpay Checkout could not be loaded. Retry shortly.');
      }

      const publicKey =
        data.key_id || ((import.meta.env.VITE_RAZORPAY_KEY_ID as string | undefined)?.trim() || '');
      if (!publicKey) {
        throw new Error('Razorpay public key (VITE_RAZORPAY_KEY_ID) is not configured.');
      }

      const orderLabel = data.order_number || data.razorpay_order_id;
      const checkout = new window.Razorpay({
        key: publicKey,
        amount: data.amount,
        currency: data.currency,
        name: 'VJ Collection',
        order_id: data.razorpay_order_id,
        description: `VJ Collection Order #${orderLabel}`,
        prefill: {
          name: address.recipient_name || undefined,
          email: userEmail || undefined,
          contact: address.phone || undefined,
        },
        handler: async (result) => {
          try {
            const verification = await supabase!.functions.invoke('verify-payment', { body: result });
            if (verification.error || verification.data?.error || !verification.data?.verified) {
              throw new Error(
                verification.data?.error ||
                  (await extractEdgeFunctionError(
                    verification.error,
                    'Payment verification is still pending. Do not retry until your order status is checked.'
                  ))
              );
            }
            clearCart();
            setMessage(
              `Payment confirmed for order #${orderLabel} (Payment ID: ${result.razorpay_payment_id}). Courier: ${confirmedCourier.name}.`
            );
          } catch (verifyErr) {
            setError(
              verifyErr instanceof Error
                ? verifyErr.message
                : 'We received the payment response but could not verify it yet. Your order remains pending. Please contact support before paying again.'
            );
          } finally {
            setBusy(false);
          }
        },
        modal: {
          ondismiss: () => {
            setBusy(false);
            setMessage(
              'Payment was not completed. Your order remains pending; stock reservation expires automatically in 30 minutes if unpaid.'
            );
          },
        },
      });

      checkout.on('payment.failed', (failure) => {
        const reason =
          failure?.error?.description ||
          failure?.error?.reason ||
          'The payment was declined or interrupted.';
        setError(`Payment failed: ${reason} Your order has not been marked as paid. You can try again.`);
        setBusy(false);
      });
      checkout.open();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Checkout could not be completed.');
      setBusy(false);
    }
  }

  if (cart.length === 0 && !message) {
    return (
      <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8 py-24 text-center">
        <div className="w-16 h-16 rounded-full bg-white border border-charcoal/10 flex items-center justify-center mx-auto mb-6 shadow-xs">
          <ShoppingBag size={28} className="text-charcoal-light" />
        </div>
        <h1 className="font-serif text-3xl font-light text-charcoal mb-3">Your Shopping Bag is Empty</h1>
        <p className="text-sm text-charcoal-soft mb-6 max-w-sm mx-auto">
          Add some curated pieces to your bag before proceeding to checkout.
        </p>
        <Link to="/shop">
          <Button variant="primary" size="lg">
            Explore All Collections <ArrowRight size={16} />
          </Button>
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 py-8 lg:py-14">
      <Breadcrumbs
        items={[
          { label: 'Home', href: '/' },
          { label: 'Shopping Bag', href: '/shop' },
          { label: 'Secure Checkout' },
        ]}
      />

      <div className="mt-6 flex flex-col gap-1">
        <span className="text-xs uppercase tracking-[0.24em] font-semibold text-clay">Encrypted Gateway</span>
        <h1 className="font-serif text-3xl sm:text-4xl font-light text-charcoal">Secure Checkout</h1>
      </div>

      {message && (
        <div
          role="status"
          className="mt-6 rounded-2xl bg-emerald-50 border border-emerald-200 p-5 text-sm text-emerald-900 flex items-start gap-3"
        >
          <CheckCircle2 size={18} className="text-emerald-700 shrink-0 mt-0.5" />
          <div className="space-y-2">
            <p>{message}</p>
            <Link to="/orders" className="inline-block text-xs font-semibold underline">
              Track Order in My Account
            </Link>
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="mt-6 rounded-2xl bg-rose-50 border border-rose-200 p-5 text-sm text-rose-800">
          {error}
        </div>
      )}

      {cart.length > 0 && (!supabase || !userEmail) && (
        <div className="mt-6 rounded-2xl bg-amber-50/70 border border-amber-200 p-5 text-sm text-amber-950 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xs">
          <div>
            <p className="font-semibold">Account sign-in required for checkout</p>
            <p className="text-xs text-amber-900">
              Every VJ Collection payment is bound to a verified order and inventory reservation in your account.
            </p>
          </div>
          <Link to="/account">
            <Button size="sm" variant="primary">
              Sign In / Register
            </Button>
          </Link>
        </div>
      )}

      {cart.length > 0 && (
        <div className="mt-8 grid gap-10 lg:grid-cols-12 items-start">
          {/* Left Column: Delivery & Payment Details */}
          <div className="lg:col-span-7">
            <form onSubmit={(event) => void submit(event)} className="space-y-8">
              {/* Delivery Address Section */}
              <div className="rounded-3xl bg-white border border-charcoal/10 p-6 sm:p-8 shadow-xs space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-charcoal/8">
                  <div>
                    <h2 className="font-serif text-xl font-medium text-charcoal">1. Delivery Address & Courier</h2>
                    <span className="text-xs text-charcoal-light">Step 1 of 2 · Enter PIN manually or detect location</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleUseMyLocation}
                    disabled={locating}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-charcoal/20 bg-ivory text-xs font-semibold text-charcoal hover:border-charcoal transition disabled:opacity-50"
                  >
                    <MapPin size={13} className={locating ? 'animate-pulse text-clay' : 'text-clay'} />
                    <span>{locating ? 'Detecting…' : 'Use My Location'}</span>
                  </button>
                </div>

                {locationNote && (
                  <p className="text-xs rounded-xl bg-ivory border border-charcoal/10 px-3.5 py-2.5 text-charcoal-soft">
                    {locationNote}
                  </p>
                )}

                {savedAddresses.length > 0 && (
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-charcoal mb-1.5">
                      Use Saved Address
                    </label>
                    <select
                      value={selectedAddressId}
                      onChange={(event) => {
                        const saved = savedAddresses.find((item) => item.id === event.target.value);
                        setSelectedAddressId(event.target.value);
                        if (saved) setAddress(saved);
                      }}
                      className="w-full rounded-xl border border-charcoal/20 p-3 text-sm bg-ivory/50 text-charcoal focus:outline-charcoal"
                    >
                      <option value="">Enter a new address</option>
                      {savedAddresses.map((saved) => (
                        <option key={saved.id} value={saved.id}>
                          {saved.label} · {saved.address_line_1}, {saved.city} ({saved.postal_code})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-charcoal mb-1">
                      Recipient Full Name
                    </label>
                    <input
                      required
                      minLength={2}
                      autoComplete="name"
                      value={address.recipient_name}
                      onChange={(event) => {
                        setSelectedAddressId('');
                        setAddress({ ...address, recipient_name: event.target.value });
                      }}
                      placeholder="e.g. Priyanshu Sharma"
                      className="w-full rounded-xl border border-charcoal/20 p-3 text-sm bg-ivory/50 text-charcoal focus:outline-charcoal"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-charcoal mb-1">
                      Phone Number (10 digits for courier SMS/OTP)
                    </label>
                    <input
                      required
                      minLength={10}
                      autoComplete="tel"
                      value={address.phone}
                      onChange={(event) => {
                        setSelectedAddressId('');
                        setAddress({ ...address, phone: event.target.value });
                      }}
                      placeholder="+91 98765 43210"
                      className="w-full rounded-xl border border-charcoal/20 p-3 text-sm bg-ivory/50 text-charcoal focus:outline-charcoal"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-charcoal mb-1">
                      Street Address & Building
                    </label>
                    <input
                      required
                      minLength={5}
                      autoComplete="address-line1"
                      value={address.address_line_1}
                      onChange={(event) => {
                        setSelectedAddressId('');
                        setAddress({ ...address, address_line_1: event.target.value });
                      }}
                      placeholder="House/Flat number, building name, street"
                      className="w-full rounded-xl border border-charcoal/20 p-3 text-sm bg-ivory/50 text-charcoal focus:outline-charcoal"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-charcoal mb-1">
                      Apartment / Suite / Landmark (Optional)
                    </label>
                    <input
                      autoComplete="address-line2"
                      value={address.address_line_2}
                      onChange={(event) => {
                        setSelectedAddressId('');
                        setAddress({ ...address, address_line_2: event.target.value });
                      }}
                      placeholder="Near landmark, sector, or floor"
                      className="w-full rounded-xl border border-charcoal/20 p-3 text-sm bg-ivory/50 text-charcoal focus:outline-charcoal"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-charcoal mb-1">
                      City
                    </label>
                    <input
                      required
                      minLength={2}
                      autoComplete="address-level2"
                      value={address.city}
                      onChange={(event) => {
                        setSelectedAddressId('');
                        setAddress({ ...address, city: event.target.value });
                      }}
                      placeholder="e.g. New Delhi"
                      className="w-full rounded-xl border border-charcoal/20 p-3 text-sm bg-ivory/50 text-charcoal focus:outline-charcoal"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-charcoal mb-1">
                      State
                    </label>
                    <input
                      required
                      minLength={2}
                      autoComplete="address-level1"
                      value={address.state}
                      onChange={(event) => {
                        setSelectedAddressId('');
                        setAddress({ ...address, state: event.target.value });
                      }}
                      placeholder="e.g. Delhi"
                      className="w-full rounded-xl border border-charcoal/20 p-3 text-sm bg-ivory/50 text-charcoal focus:outline-charcoal"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-charcoal mb-1">
                      Postal Code / PIN (6 Digits)
                    </label>
                    <input
                      required
                      autoComplete="postal-code"
                      inputMode="numeric"
                      maxLength={6}
                      pattern="\d{6}"
                      value={address.postal_code}
                      onChange={(event) => {
                        const pinOnly = event.target.value.replace(/\D/g, '').slice(0, 6);
                        setSelectedAddressId('');
                        setAddress({ ...address, postal_code: pinOnly });
                      }}
                      placeholder="e.g. 400001"
                      className="w-full rounded-xl border border-charcoal/20 p-3 text-sm bg-ivory/50 text-charcoal focus:outline-charcoal"
                    />
                    {checkingServiceability && (
                      <span className="text-[10px] text-charcoal-light flex items-center gap-1 mt-1">
                        <RefreshCw size={10} className="animate-spin text-clay" />
                        <span>Checking live Shiprocket courier availability…</span>
                      </span>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-charcoal mb-1">
                      Country
                    </label>
                    <input
                      disabled
                      value="India (IN)"
                      className="w-full rounded-xl border border-charcoal/10 p-3 text-sm bg-charcoal/5 text-charcoal-light"
                    />
                  </div>

                  {serviceability && (
                    <div className="sm:col-span-2 space-y-3">
                      <div
                        className={`p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
                          serviceability.serviceable
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                            : 'bg-rose-50 border-rose-200 text-rose-900'
                        }`}
                      >
                        {serviceability.serviceable ? (
                          <CheckCircle2 size={15} className="text-emerald-700 shrink-0 mt-0.5" />
                        ) : (
                          <AlertTriangle size={15} className="text-rose-700 shrink-0 mt-0.5" />
                        )}
                        <span>
                          {serviceability.serviceable
                            ? `PIN ${serviceability.checkedPincode} is serviceable (${serviceability.couriers.length} live courier option${
                                serviceability.couriers.length === 1 ? '' : 's'
                              } from New Delhi 110055).`
                            : serviceability.error ||
                              `PIN ${serviceability.checkedPincode} is currently unserviceable. Please verify your PIN before paying.`}
                        </span>
                      </div>

                      {serviceability.serviceable && serviceability.couriers.length > 0 && (
                        <div className="space-y-2">
                          <label className="block text-xs font-semibold uppercase tracking-wider text-charcoal">
                            Select Courier Partner
                          </label>
                          <div className="grid gap-2">
                            {serviceability.couriers.map((courier) => {
                              const isRec =
                                String(serviceability.recommended_courier?.id) === String(courier.id);
                              const chosen = selectedCourierId === String(courier.id);
                              return (
                                <label
                                  key={String(courier.id)}
                                  className={`flex items-center justify-between gap-3 p-3 rounded-xl border text-xs cursor-pointer transition ${
                                    chosen
                                      ? 'border-charcoal bg-[#FAF7EE]'
                                      : 'border-charcoal/15 bg-white hover:border-charcoal/40'
                                  }`}
                                >
                                  <div className="flex items-center gap-2.5">
                                    <input
                                      type="radio"
                                      name="courierChoice"
                                      checked={chosen}
                                      onChange={() => setSelectedCourierId(String(courier.id))}
                                      className="accent-charcoal"
                                    />
                                    <div>
                                      <span className="font-semibold text-charcoal">{courier.name}</span>
                                      {isRec && (
                                        <span className="ml-2 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[9px] font-bold uppercase tracking-wider">
                                          Recommended
                                        </span>
                                      )}
                                      <span className="block text-[11px] text-charcoal-soft mt-0.5">
                                        Est. {courier.estimated_delivery_days} day(s)
                                        {courier.etd ? ` · Expected ${courier.etd}` : ''}
                                      </span>
                                    </div>
                                  </div>
                                  <span className="font-semibold text-charcoal shrink-0">
                                    Carrier Cost ₹{Math.round(courier.rate)}
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-charcoal mb-1">
                      Delivery Instructions (Optional)
                    </label>
                    <input
                      autoComplete="off"
                      value={address.delivery_instructions}
                      onChange={(event) => {
                        setAddress({ ...address, delivery_instructions: event.target.value });
                      }}
                      placeholder="e.g. Ring the bell, leave at reception, or call on arrival"
                      className="w-full rounded-xl border border-charcoal/20 p-3 text-sm bg-ivory/50 text-charcoal focus:outline-charcoal"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2 pt-2 text-xs text-charcoal-soft cursor-pointer">
                  <input
                    type="checkbox"
                    checked={saveAddress}
                    onChange={(event) => setSaveAddress(event.target.checked)}
                    className="accent-charcoal"
                  />
                  <span>Save this address to my account for future orders</span>
                </label>
              </div>

              {/* Payment Method Section */}
              <div className="rounded-3xl bg-white border border-charcoal/10 p-6 sm:p-8 shadow-xs space-y-4">
                <div className="flex items-center justify-between pb-4 border-b border-charcoal/8">
                  <h2 className="font-serif text-xl font-medium text-charcoal">2. Payment Method</h2>
                  <span className="text-xs text-charcoal-light">Step 2 of 2</span>
                </div>

                <div className="space-y-3">
                  <label
                    className={`flex items-start gap-3.5 p-4 rounded-2xl border transition-all cursor-pointer ${
                      method === 'razorpay'
                        ? 'border-charcoal bg-[#FAF7EE] shadow-2xs'
                        : 'border-charcoal/15 bg-white hover:border-charcoal/30'
                    }`}
                  >
                    <input
                      type="radio"
                      name="paymentMethod"
                      checked={method === 'razorpay'}
                      onChange={() => setMethod('razorpay')}
                      className="accent-charcoal mt-1"
                    />
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-serif text-base font-medium text-charcoal">
                          Pay Online via Razorpay
                        </span>
                        <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-full">
                          Verified Checkout
                        </span>
                      </div>
                      <p className="text-xs text-charcoal-soft mt-1">
                        UPI (Google Pay, PhonePe, Paytm), Credit & Debit Cards, NetBanking, and Wallets.
                      </p>
                    </div>
                  </label>

                  {codEnabled ? (
                    <label
                      className={`flex items-start gap-3.5 p-4 rounded-2xl border transition-all cursor-pointer ${
                        method === 'cod'
                          ? 'border-charcoal bg-[#FAF7EE] shadow-2xs'
                          : 'border-charcoal/15 bg-white hover:border-charcoal/30'
                      }`}
                    >
                      <input
                        type="radio"
                        name="paymentMethod"
                        checked={method === 'cod'}
                        onChange={() => setMethod('cod')}
                        className="accent-charcoal mt-1"
                      />
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-serif text-base font-medium text-charcoal">
                            Cash on Delivery (COD)
                          </span>
                          {codFee > 0 && (
                            <span className="text-xs text-charcoal-soft">(+{formatINR(codFee)} COD charge)</span>
                          )}
                        </div>
                        <p className="text-xs text-charcoal-soft mt-1">
                          Pay in cash or UPI when your shipment arrives at your doorstep.
                        </p>
                      </div>
                    </label>
                  ) : (
                    <div className="p-3.5 rounded-2xl border border-charcoal/10 bg-ivory/60 text-xs text-charcoal-soft">
                      Cash on Delivery (COD) is currently disabled. Online prepaid orders are insured and tracked Pan-India.
                    </div>
                  )}
                </div>

                <div className="pt-3 flex items-center gap-2 text-xs text-charcoal-light">
                  <Lock size={13} className="shrink-0" />
                  <span>256-bit encrypted SSL checkout. Payment details are never stored on this server.</span>
                </div>
              </div>

              {/* Submit CTA */}
              <Button
                type="submit"
                size="lg"
                className="w-full py-4 text-xs font-semibold uppercase tracking-wider rounded-2xl"
                disabled={!canAttemptCheckout}
              >
                {busy
                  ? 'Verifying Availability & Starting Payment…'
                  : checkingServiceability
                  ? 'Verifying PIN Serviceability…'
                  : !isFreshServiceable
                  ? 'Verify Deliverable PIN to Continue'
                  : method === 'cod'
                  ? `Place Cash on Delivery Order (${formatINR(orderFinalTotal)})`
                  : `Proceed to Pay ${formatINR(orderFinalTotal)}`}
              </Button>
            </form>
          </div>

          {/* Right Column: Order Summary */}
          <div className="lg:col-span-5 sticky top-28">
            <div className="rounded-3xl bg-white border border-charcoal/10 p-6 sm:p-7 shadow-xs space-y-5">
              <h2 className="font-serif text-xl font-medium text-charcoal pb-4 border-b border-charcoal/8">
                Order Summary ({cart.reduce((s, i) => s + i.quantity, 0)} Items)
              </h2>

              <ul className="divide-y divide-charcoal/8 max-h-72 overflow-y-auto custom-scroll pr-1">
                {cart.map((item) => (
                  <li key={`${item.productId}-${item.color}-${item.size}`} className="py-3 flex gap-3.5">
                    <img
                      src={item.image}
                      alt={item.name}
                      className="h-16 w-13 rounded-xl object-cover bg-ivory shrink-0"
                    />
                    <div className="flex-1 min-w-0">
                      <p className="font-serif text-xs font-medium text-charcoal truncate">{item.name}</p>
                      {(() => {
                        const parts = [item.color, item.size].filter(
                          (v) => v && !['default', 'standard', 'standard set'].includes(v.trim().toLowerCase())
                        );
                        return parts.length > 0 ? (
                          <p className="text-[11px] text-charcoal-light">{parts.join(' · ')}</p>
                        ) : null;
                      })()}
                      <p className="text-[11px] text-charcoal-soft mt-1">
                        Qty: {item.quantity} × {formatINR(item.price)}
                      </p>
                    </div>
                    <span className="text-xs font-semibold text-charcoal">
                      {formatINR(item.price * item.quantity)}
                    </span>
                  </li>
                ))}
              </ul>

              {/* Cost Calculations */}
              <div className="space-y-2 pt-4 border-t border-charcoal/8 text-xs text-charcoal-soft">
                <div className="flex justify-between">
                  <span>Bag Subtotal</span>
                  <span className="font-semibold text-charcoal">{formatINR(cartTotal)}</span>
                </div>
                <div className="flex justify-between">
                  <span>
                    Pan-India Insured Shipping (Free above {formatINR(freeShippingThreshold)})
                  </span>
                  <span>
                    {shippingFee === 0 ? <strong className="text-emerald-800">FREE</strong> : formatINR(shippingFee)}
                  </span>
                </div>
                {activeCourier && (
                  <div className="flex justify-between text-clay font-medium text-[11px]">
                    <span>Courier ({activeCourier.name})</span>
                    <span>
                      {activeCourier.etd
                        ? `ETD ${activeCourier.etd}`
                        : `${activeCourier.estimated_delivery_days} day(s)`}
                    </span>
                  </div>
                )}
                {method === 'cod' && codFee > 0 && (
                  <div className="flex justify-between">
                    <span>COD Convenience Surcharge</span>
                    <span>{formatINR(codFee)}</span>
                  </div>
                )}
                <div className="flex justify-between pt-3 border-t border-charcoal/10 text-sm">
                  <span className="font-serif text-base font-semibold text-charcoal">Grand Total</span>
                  <span className="font-serif text-lg font-bold text-charcoal">{formatINR(orderFinalTotal)}</span>
                </div>
              </div>

              {/* Trust Signature */}
              <div className="rounded-2xl bg-ivory p-3.5 space-y-2 text-[11px] text-charcoal-soft border border-charcoal/5">
                <div className="flex items-center gap-2">
                  <Truck size={14} className="text-charcoal shrink-0" />
                  <span>Dispatched from VJ Collection New Delhi (110055) via Shiprocket.</span>
                </div>
                <div className="flex items-center gap-2">
                  <ShieldCheck size={14} className="text-charcoal shrink-0" />
                  <span>All shipments tracked with real-time order updates in your account.</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

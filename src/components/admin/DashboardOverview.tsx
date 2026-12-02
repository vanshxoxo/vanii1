import { useEffect, useState } from 'react';
import {
  PlusCircle,
  Images,
  ShoppingBag,
  ArrowRight,
  Sparkles,
  Truck,
  AlertTriangle,
  RotateCcw,
  ShieldCheck,
  Clock,
  Boxes,
  Gem,
  Shirt,
  Home,
  Baby,
} from 'lucide-react';
import { formatINR } from '../../data';
import type { AdminSectionId } from './adminNav';
import type { Department } from '../../types';
import { supabase } from '../../lib/supabase';

interface DashboardOverviewProps {
  dashboard?: any;
  products: any[];
  orders: any[];
  media: any[];
  categories: any[];
  onNavigate: (section: AdminSectionId) => void;
  onNewProduct: (dept?: Department) => void;
}

type IntegrationHealth = {
  loading: boolean;
  checkoutMode?: string;
  checkoutLocked?: boolean;
  razorpayCreds?: boolean;
  shiprocketCreds?: boolean;
  deliveryWebhookOk?: boolean;
  returnRequestsCount: number;
};

const DEPT_TILES: { id: Department; label: string; brand: string; icon: any; tone: string }[] = [
  { id: 'jewellery', label: 'Jewellery', brand: 'VJ Jewellery', icon: Gem, tone: 'text-amber-700 bg-amber-50 border-amber-200' },
  { id: 'women_suits', label: "Women's Suits", brand: 'VJ Suits & Fabrics', icon: Shirt, tone: 'text-rose-700 bg-rose-50 border-rose-200' },
  { id: 'home_textiles', label: 'Home Living', brand: 'VJ Living', icon: Home, tone: 'text-sky-700 bg-sky-50 border-sky-200' },
  { id: 'kids', label: 'Childrenswear', brand: 'Little Loom', icon: Baby, tone: 'text-emerald-700 bg-emerald-50 border-emerald-200' },
];

export default function DashboardOverview({
  products,
  orders,
  media,
  categories,
  onNavigate,
  onNewProduct,
}: DashboardOverviewProps) {
  const [health, setHealth] = useState<IntegrationHealth>({
    loading: true,
    returnRequestsCount: 0,
  });

  useEffect(() => {
    let alive = true;
    async function loadLiveTelemetry() {
      const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
      let checkoutData: any = null;
      let webhookOk = false;
      let pendingReturns = 0;

      if (supabaseUrl) {
        await Promise.all([
          fetch(`${supabaseUrl}/functions/v1/checkout`)
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
              checkoutData = d;
            })
            .catch(() => null),
          fetch(`${supabaseUrl}/functions/v1/delivery-events`)
            .then((r) => {
              webhookOk = r.ok;
            })
            .catch(() => {
              webhookOk = false;
            }),
        ]);
      }

      if (supabase) {
        const { count } = await supabase
          .from('return_requests')
          .select('id', { count: 'exact', head: true })
          .in('status', ['requested', 'approved', 'pickup_scheduled', 'received']);
        pendingReturns = count || 0;
      }

      if (alive) {
        setHealth({
          loading: false,
          checkoutMode: checkoutData?.mode || 'unknown',
          checkoutLocked: checkoutData ? Boolean(checkoutData.checkout_locked) : true,
          razorpayCreds: Boolean(checkoutData?.credentials_configured),
          shiprocketCreds: Boolean(checkoutData?.shiprocket_configured),
          deliveryWebhookOk: webhookOk,
          returnRequestsCount: pendingReturns,
        });
      }
    }
    void loadLiveTelemetry();
    return () => {
      alive = false;
    };
  }, []);

  // Catalog metrics
  const totalProducts = products.length;
  const publishedProducts = products.filter((p) => p.status === 'published').length;
  const draftProducts = products.filter((p) => p.status === 'draft').length;

  const allVariants = products.flatMap((p) => p.product_variants || []);
  const totalVariants = allVariants.length;
  const lowStockVariants = allVariants.filter((v) => {
    const inv = Array.isArray(v.inventory) ? v.inventory[0] : v.inventory;
    const qty = Number(inv?.quantity_on_hand || 0);
    return qty > 0 && qty <= 5;
  }).length;
  const outOfStockVariants = allVariants.filter((v) => {
    const inv = Array.isArray(v.inventory) ? v.inventory[0] : v.inventory;
    return !inv || Number(inv.quantity_on_hand) <= 0;
  }).length;

  // Order & Fulfilment Action Center metrics
  const pendingPayments = orders.filter((o) => o.status === 'pending_payment').length;
  const awaitingDispatch = orders.filter((o) => {
    const eligible =
      ['paid', 'processing'].includes(o.status) ||
      (o.payment_method === 'cod' && !['cancelled', 'refunded', 'delivered'].includes(o.status));
    if (!eligible) return false;
    return !o.shipments?.length || o.shipments.every((s: any) => !s.shipment_id || s.status === 'cancelled');
  }).length;
  const inTransitCount = orders.filter((o) =>
    ['pickup_scheduled', 'in_transit', 'out_for_delivery'].includes(o.shipments?.[0]?.status)
  ).length;
  const deliveryExceptions = orders.filter((o) =>
    ['exception', 'returned'].includes(o.shipments?.[0]?.status)
  ).length;

  const verifiedOrders = orders.filter((o) => ['paid', 'processing', 'shipped', 'delivered'].includes(o.status));
  const verifiedRevenue = verifiedOrders.reduce((sum, o) => sum + (Number(o.total) || 0), 0);
  const productPhotosCount = media.filter((m) => m.purpose === 'product').length;

  return (
    <div className="space-y-8 animate-fade-in">
      {/* 1. VJ COLLECTION EXECUTIVE HEADER */}
      <section className="bg-white rounded-2xl border border-[#E8E2D9] p-6 lg:p-7 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-cream text-clay text-[11px] font-semibold tracking-wider uppercase mb-2">
            <Sparkles className="w-3.5 h-3.5" />
            <span>VJ Collection Flagship Operations</span>
          </div>
          <h2 className="font-serif text-2xl lg:text-3xl font-bold text-ink tracking-tight">
            Store Operations & Dispatch Command
          </h2>
          <p className="text-xs text-ink-muted mt-1 max-w-2xl">
            Monitor customer orders, Shiprocket dispatches, return claims, stock reservations, and live gateway health across all four VJ Collection departments.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            onClick={() => onNewProduct()}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-clay text-white text-xs font-semibold hover:bg-[#b56e57] transition shadow-xs"
          >
            <PlusCircle className="w-4 h-4" />
            <span>New Product</span>
          </button>
          <button
            onClick={() => onNavigate('shipping-dashboard')}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-[#E8E2D9] bg-[#FAF7F0] text-ink text-xs font-semibold hover:border-clay transition"
          >
            <Truck className="w-4 h-4 text-clay" />
            <span>Shipping Studio</span>
          </button>
        </div>
      </section>

      {/* 2. ACTION CENTER METRICS */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-serif text-lg font-bold text-ink">Orders & Fulfilment Action Center</h3>
          <span className="text-xs text-ink-muted">Live database status</span>
        </div>

        <div className="grid gap-3 grid-cols-2 lg:grid-cols-6">
          <button
            onClick={() => onNavigate('shipping-dashboard')}
            className="p-4 rounded-2xl bg-white border border-[#E8E2D9] hover:border-clay text-left transition shadow-2xs"
          >
            <div className="flex items-center justify-between text-amber-700 mb-1">
              <span className="text-[10px] font-bold uppercase tracking-wider">Awaiting Dispatch</span>
              <Truck className="w-4 h-4" />
            </div>
            <div className="font-serif text-2xl font-bold text-ink">{awaitingDispatch}</div>
            <span className="text-[11px] text-ink-muted">Paid orders ready to ship</span>
          </button>

          <button
            onClick={() => onNavigate('abandoned-checkouts')}
            className="p-4 rounded-2xl bg-white border border-[#E8E2D9] hover:border-clay text-left transition shadow-2xs"
          >
            <div className="flex items-center justify-between text-sky-700 mb-1">
              <span className="text-[10px] font-bold uppercase tracking-wider">Pending Payment</span>
              <Clock className="w-4 h-4" />
            </div>
            <div className="font-serif text-2xl font-bold text-ink">{pendingPayments}</div>
            <span className="text-[11px] text-ink-muted">Held 30m reservations</span>
          </button>

          <button
            onClick={() => onNavigate('shipments')}
            className="p-4 rounded-2xl bg-white border border-[#E8E2D9] hover:border-clay text-left transition shadow-2xs"
          >
            <div className="flex items-center justify-between text-indigo-700 mb-1">
              <span className="text-[10px] font-bold uppercase tracking-wider">In Transit</span>
              <ShoppingBag className="w-4 h-4" />
            </div>
            <div className="font-serif text-2xl font-bold text-ink">{inTransitCount}</div>
            <span className="text-[11px] text-ink-muted">Active carrier shipments</span>
          </button>

          <button
            onClick={() => onNavigate('shipments')}
            className="p-4 rounded-2xl bg-white border border-[#E8E2D9] hover:border-clay text-left transition shadow-2xs"
          >
            <div className="flex items-center justify-between text-rose-700 mb-1">
              <span className="text-[10px] font-bold uppercase tracking-wider">Exceptions / RTO</span>
              <AlertTriangle className="w-4 h-4" />
            </div>
            <div className="font-serif text-2xl font-bold text-ink">{deliveryExceptions}</div>
            <span className="text-[11px] text-ink-muted">NDR / Delay / Return</span>
          </button>

          <button
            onClick={() => onNavigate('returns')}
            className="p-4 rounded-2xl bg-white border border-[#E8E2D9] hover:border-clay text-left transition shadow-2xs"
          >
            <div className="flex items-center justify-between text-clay mb-1">
              <span className="text-[10px] font-bold uppercase tracking-wider">Open Returns</span>
              <RotateCcw className="w-4 h-4" />
            </div>
            <div className="font-serif text-2xl font-bold text-ink">{health.returnRequestsCount}</div>
            <span className="text-[11px] text-ink-muted">Awaiting staff review</span>
          </button>

          <button
            onClick={() => onNavigate('stock')}
            className="p-4 rounded-2xl bg-white border border-[#E8E2D9] hover:border-clay text-left transition shadow-2xs"
          >
            <div className="flex items-center justify-between text-amber-800 mb-1">
              <span className="text-[10px] font-bold uppercase tracking-wider">Stock Alerts</span>
              <Boxes className="w-4 h-4" />
            </div>
            <div className="font-serif text-2xl font-bold text-ink">{lowStockVariants + outOfStockVariants}</div>
            <span className="text-[11px] text-ink-muted">
              {outOfStockVariants} out · {lowStockVariants} low (≤5)
            </span>
          </button>
        </div>
      </section>

      {/* 3. REVENUE, CATALOG & LIVE INTEGRATION HEALTH */}
      <section className="grid gap-4 lg:grid-cols-3">
        <div className="p-5 rounded-2xl bg-white border border-[#E8E2D9] shadow-2xs space-y-2">
          <span className="text-xs font-semibold text-ink-muted uppercase tracking-wider">Verified Revenue</span>
          <div className="font-serif text-2xl font-bold text-ink">{formatINR(verifiedRevenue)}</div>
          <p className="text-xs text-ink-muted">
            {verifiedOrders.length} paid/active orders ({orders.length} total recorded)
          </p>
        </div>

        <div className="p-5 rounded-2xl bg-white border border-[#E8E2D9] shadow-2xs space-y-2">
          <span className="text-xs font-semibold text-ink-muted uppercase tracking-wider">Catalogue & Media</span>
          <div className="font-serif text-2xl font-bold text-ink">
            {publishedProducts}{' '}
            <span className="text-sm font-sans font-normal text-ink-muted">/ {totalProducts} published</span>
          </div>
          <p className="text-xs text-ink-muted">
            {draftProducts} drafts · {totalVariants} SKUs · {productPhotosCount} product photos
          </p>
        </div>

        <div className="p-5 rounded-2xl bg-white border border-[#E8E2D9] shadow-2xs space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-ink-muted uppercase tracking-wider flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-clay" />
              <span>Integration Health (Live Probe)</span>
            </span>
            <button
              onClick={() => onNavigate('payment-settings')}
              className="text-[11px] font-semibold text-clay hover:underline"
            >
              Configure
            </button>
          </div>
          {health.loading ? (
            <p className="text-xs text-ink-muted">Checking gateway endpoints…</p>
          ) : (
            <div className="space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-ink-soft">Razorpay Checkout</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                    !health.checkoutLocked
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}
                >
                  {health.checkoutLocked ? 'Locked (Protected)' : `${health.checkoutMode} Active`}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-ink-soft">Shiprocket API</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                    health.shiprocketCreds
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-rose-50 text-rose-800 border-rose-200'
                  }`}
                >
                  {health.shiprocketCreds ? 'Configured (Home · 110055)' : 'Missing Credentials'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-ink-soft">Delivery Webhook</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                    health.deliveryWebhookOk
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-rose-50 text-rose-800 border-rose-200'
                  }`}
                >
                  {health.deliveryWebhookOk ? 'Online (200 OK)' : 'Unreachable'}
                </span>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* 4. FOUR DEPARTMENTS BREAKDOWN */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-serif text-lg font-bold text-ink">Departments Overview</h3>
          <button
            onClick={() => onNavigate('departments')}
            className="text-xs font-semibold text-clay hover:underline"
          >
            Manage Departments →
          </button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {DEPT_TILES.map((dept) => {
            const Icon = dept.icon;
            const deptProds = products.filter((p) => (p.product_type || 'kids') === dept.id);
            const liveCount = deptProds.filter((p) => p.status === 'published').length;
            return (
              <div key={dept.id} className="p-4 rounded-2xl bg-white border border-[#E8E2D9] space-y-3">
                <div className="flex items-center justify-between">
                  <span className={`p-2 rounded-xl border ${dept.tone}`}>
                    <Icon className="w-4 h-4" />
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                      liveCount > 0 ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'
                    }`}
                  >
                    {liveCount > 0 ? `${liveCount} Live` : 'Coming Soon'}
                  </span>
                </div>
                <div>
                  <h4 className="font-serif font-bold text-sm text-ink">{dept.brand}</h4>
                  <p className="text-[11px] text-ink-muted">
                    {deptProds.length} total piece(s) · {deptProds.length - liveCount} draft
                  </p>
                </div>
                <button
                  onClick={() => onNewProduct(dept.id)}
                  className="w-full py-1.5 rounded-lg border border-[#E8E2D9] bg-[#FAF7F0] text-xs font-semibold text-ink hover:border-clay transition"
                >
                  + Add {dept.label}
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* 5. RECENT ORDERS & QUICK LINKS */}
      <div className="grid gap-6 lg:grid-cols-3">
        <section className="lg:col-span-2 bg-white rounded-2xl border border-[#E8E2D9] p-5 shadow-2xs">
          <div className="flex items-center justify-between pb-4 border-b border-[#E8E2D9]">
            <div>
              <h3 className="font-serif text-base font-bold text-ink">Recent Orders</h3>
              <p className="text-xs text-ink-muted">Latest customer checkouts</p>
            </div>
            <button
              onClick={() => onNavigate('orders')}
              className="text-xs font-semibold text-clay hover:underline flex items-center gap-1"
            >
              <span>View all</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {orders.length === 0 ? (
            <div className="py-12 text-center text-ink-muted">
              <ShoppingBag className="w-8 h-8 mx-auto text-ink-muted/50 mb-2" />
              <p className="text-sm font-medium">No customer orders placed yet.</p>
              <p className="text-xs mt-1">Orders will appear here automatically once checkout is completed.</p>
            </div>
          ) : (
            <div className="divide-y divide-[#E8E2D9]/70 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="text-ink-muted uppercase tracking-wider">
                    <th className="py-3 px-2 font-semibold">Order</th>
                    <th className="py-3 px-2 font-semibold">Items</th>
                    <th className="py-3 px-2 font-semibold">Total</th>
                    <th className="py-3 px-2 font-semibold">Status</th>
                    <th className="py-3 px-2 font-semibold">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E8E2D9]/50">
                  {orders.slice(0, 6).map((order) => (
                    <tr key={order.id} className="hover:bg-[#FAF7F0] transition">
                      <td className="py-3 px-2 font-mono font-medium text-ink">#{order.order_number}</td>
                      <td className="py-3 px-2 text-ink-soft">{order.order_items?.length || 0} items</td>
                      <td className="py-3 px-2 font-semibold text-ink">
                        {formatINR(Number(order.total) || 0)}
                      </td>
                      <td className="py-3 px-2">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider ${
                            order.status === 'delivered'
                              ? 'bg-emerald-100 text-emerald-800'
                              : order.status === 'cancelled'
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {(order.status || '').replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="py-3 px-2 text-ink-muted">
                        {new Date(order.placed_at).toLocaleDateString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="bg-white rounded-2xl border border-[#E8E2D9] p-5 shadow-2xs space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#E8E2D9]">
            <div>
              <h3 className="font-serif text-base font-bold text-ink">Quick Studio Access</h3>
              <p className="text-xs text-ink-muted">{categories.length} categories configured</p>
            </div>
          </div>

          <div className="space-y-2.5 text-xs">
            <button
              onClick={() => onNavigate('media')}
              className="w-full p-3 rounded-xl bg-[#FAF7F0] border border-[#E8E2D9] hover:border-clay flex items-center justify-between text-left transition"
            >
              <span className="flex items-center gap-2 font-semibold text-ink">
                <Images className="w-4 h-4 text-sky-700" /> Media Library ({media.length})
              </span>
              <ArrowRight className="w-3.5 h-3.5 text-ink-muted" />
            </button>
            <button
              onClick={() => onNavigate('categories')}
              className="w-full p-3 rounded-xl bg-[#FAF7F0] border border-[#E8E2D9] hover:border-clay flex items-center justify-between text-left transition"
            >
              <span className="font-semibold text-ink">Manage Categories & Taxonomy</span>
              <ArrowRight className="w-3.5 h-3.5 text-ink-muted" />
            </button>
            <button
              onClick={() => onNavigate('homepage')}
              className="w-full p-3 rounded-xl bg-[#FAF7F0] border border-[#E8E2D9] hover:border-clay flex items-center justify-between text-left transition"
            >
              <span className="font-semibold text-ink">Homepage Banners & Copy</span>
              <ArrowRight className="w-3.5 h-3.5 text-ink-muted" />
            </button>
            <button
              onClick={() => onNavigate('policies-faqs')}
              className="w-full p-3 rounded-xl bg-[#FAF7F0] border border-[#E8E2D9] hover:border-clay flex items-center justify-between text-left transition"
            >
              <span className="font-semibold text-ink">Policies, Size Guide & FAQs</span>
              <ArrowRight className="w-3.5 h-3.5 text-ink-muted" />
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}

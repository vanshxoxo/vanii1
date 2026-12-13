import React, { useEffect, useState } from 'react';
import {
  Truck,
  Navigation,
  Compass,
  ExternalLink,
  Printer,
  Calendar,
  AlertTriangle,
  CheckCircle2,
  FileText,
  Receipt,
  XCircle,
  Send,
  RefreshCw,
} from 'lucide-react';
import { supabase, extractEdgeFunctionError } from '../../lib/supabase';
import { formatINR } from '../../data';

interface DeliveryManagementViewProps {
  orders: any[];
  onRefresh: () => Promise<void> | void;
  initialTab?: 'dashboard' | 'shipments' | 'tracking';
}

function getOrderAddress(order: any) {
  const addr = Array.isArray(order.shipping_addresses)
    ? order.shipping_addresses[0]
    : order.shipping_addresses;
  if (addr && Object.keys(addr).length > 0) return addr;
  return order.shipping_address_snapshot || {};
}

export default function DeliveryManagementView({
  orders,
  onRefresh,
  initialTab = 'dashboard',
}: DeliveryManagementViewProps) {
  const [activeTab, setActiveTab] = useState<'dashboard' | 'shipments' | 'tracking'>(initialTab);
  const [trackingAwb, setTrackingAwb] = useState('');
  const [trackingResult, setTrackingResult] = useState<any>(null);
  const [checkPincode, setCheckPincode] = useState('');
  const [checkCod, setCheckCod] = useState(false);
  const [serviceabilityResult, setServiceabilityResult] = useState<any>(null);
  const [courierPickerOrderId, setCourierPickerOrderId] = useState<string | null>(null);
  const [availableCouriers, setAvailableCouriers] = useState<any[]>([]);
  const [selectedCourierId, setSelectedCourierId] = useState<string>('');
  const [isActionBusy, setIsActionBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  // Orders with active/historical shipment records
  const ordersWithShipments = orders.filter((o) => o.shipments && o.shipments.length > 0);
  // Confirmed eligible orders needing shipment (paid prepaid or active non-cancelled COD without active shipment)
  const ordersNeedingShipment = orders.filter((o) => {
    const eligibleOrder =
      ['paid', 'processing'].includes(o.status) ||
      (o.payment_method === 'cod' && !['cancelled', 'refunded', 'delivered'].includes(o.status));
    if (!eligibleOrder) return false;
    if (!o.shipments || o.shipments.length === 0) return true;
    return o.shipments.every((s: any) => !s.shipment_id || s.status === 'cancelled');
  });

  // Metrics
  const metrics = {
    awaiting_dispatch: ordersNeedingShipment.length,
    in_transit: ordersWithShipments.filter((o) => o.shipments[0]?.status === 'in_transit').length,
    out_for_delivery: ordersWithShipments.filter((o) => o.shipments[0]?.status === 'out_for_delivery').length,
    delivered: ordersWithShipments.filter((o) => o.shipments[0]?.status === 'delivered').length,
    pickup_scheduled: ordersWithShipments.filter((o) => o.shipments[0]?.status === 'pickup_scheduled').length,
    returned_rto: ordersWithShipments.filter((o) =>
      ['returned', 'rto', 'cancelled', 'exception'].includes(o.shipments[0]?.status)
    ).length,
  };

  const invokeShiprocket = async (payload: Record<string, unknown>, fallbackMsg: string) => {
    if (!supabase) throw new Error('Supabase client is unavailable.');
    const { data, error } = await supabase.functions.invoke('shiprocket', { body: payload });
    if (error) {
      throw new Error(await extractEdgeFunctionError(error, fallbackMsg));
    }
    if (data?.error) {
      throw new Error(data.error);
    }
    return data;
  };

  const handleLoadCouriersForOrder = async (order: any) => {
    const addr = getOrderAddress(order);
    const pin = String(addr?.postal_code || '').trim();
    if (!/^\d{6}$/.test(pin)) {
      setFeedback({ message: 'Valid 6-digit recipient PIN code is required to fetch courier quotes.', type: 'error' });
      return;
    }
    setIsActionBusy(true);
    setFeedback(null);
    try {
      const data = await invokeShiprocket(
        { action: 'serviceability', pincode: pin, cod: order.payment_method === 'cod' },
        'Failed to load available couriers.'
      );
      setCourierPickerOrderId(order.id);
      setAvailableCouriers(data.couriers || []);
      setSelectedCourierId(data.recommended_courier?.id ? String(data.recommended_courier.id) : '');
    } catch (err: any) {
      setFeedback({ message: err.message, type: 'error' });
    } finally {
      setIsActionBusy(false);
    }
  };

  const handleCreateShipment = async (orderId: string, courierId?: string) => {
    setIsActionBusy(true);
    setFeedback(null);
    try {
      const data = await invokeShiprocket(
        {
          action: 'create',
          order_id: orderId,
          ...(courierId ? { courier_id: Number(courierId) } : {}),
        },
        'Failed to create shipment.'
      );
      setFeedback({
        message: `Shipment created!${data.awb_code ? ` AWB: ${data.awb_code}` : ' Awaiting AWB assignment.'}${
          data.courier_name ? ` (${data.courier_name})` : ''
        }`,
        type: 'success',
      });
      setCourierPickerOrderId(null);
      await onRefresh();
    } catch (err: any) {
      setFeedback({ message: err.message, type: 'error' });
    } finally {
      setIsActionBusy(false);
    }
  };

  const handleAssignAwb = async (orderId: string, courierId?: string) => {
    setIsActionBusy(true);
    setFeedback(null);
    try {
      const data = await invokeShiprocket(
        {
          action: 'assign_awb',
          order_id: orderId,
          ...(courierId ? { courier_id: Number(courierId) } : {}),
        },
        'Failed to assign AWB.'
      );
      setFeedback({
        message: `AWB assigned: ${data.awb_code} (${data.courier_name || 'Courier'}).`,
        type: 'success',
      });
      await onRefresh();
    } catch (err: any) {
      setFeedback({ message: err.message, type: 'error' });
    } finally {
      setIsActionBusy(false);
    }
  };

  const handleGenerateLabel = async (orderId: string) => {
    setIsActionBusy(true);
    setFeedback(null);
    try {
      const data = await invokeShiprocket({ action: 'generate_label', order_id: orderId }, 'Label generation failed.');
      if (data.label_url) {
        window.open(data.label_url, '_blank', 'noopener,noreferrer');
        setFeedback({ message: 'Shipping label opened in a new tab.', type: 'success' });
      } else {
        throw new Error('Label URL was not returned by Shiprocket.');
      }
    } catch (err: any) {
      setFeedback({ message: err.message, type: 'error' });
    } finally {
      setIsActionBusy(false);
    }
  };

  const handleGenerateManifest = async (orderId: string) => {
    setIsActionBusy(true);
    setFeedback(null);
    try {
      const data = await invokeShiprocket(
        { action: 'generate_manifest', order_id: orderId },
        'Manifest generation failed.'
      );
      if (data.manifest_url) {
        window.open(data.manifest_url, '_blank', 'noopener,noreferrer');
        setFeedback({ message: 'Courier manifest opened in a new tab.', type: 'success' });
      } else {
        setFeedback({ message: 'Manifest generated in Shiprocket.', type: 'success' });
      }
    } catch (err: any) {
      setFeedback({ message: err.message, type: 'error' });
    } finally {
      setIsActionBusy(false);
    }
  };

  const handleGenerateInvoice = async (orderId: string) => {
    setIsActionBusy(true);
    setFeedback(null);
    try {
      const data = await invokeShiprocket(
        { action: 'generate_invoice', order_id: orderId },
        'Invoice generation failed.'
      );
      if (data.invoice_url) {
        window.open(data.invoice_url, '_blank', 'noopener,noreferrer');
        setFeedback({ message: 'Shiprocket invoice opened in a new tab.', type: 'success' });
      } else {
        setFeedback({ message: 'Invoice generated in Shiprocket.', type: 'success' });
      }
    } catch (err: any) {
      setFeedback({ message: err.message, type: 'error' });
    } finally {
      setIsActionBusy(false);
    }
  };

  const handleSchedulePickup = async (orderId: string) => {
    setIsActionBusy(true);
    setFeedback(null);
    try {
      await invokeShiprocket({ action: 'schedule_pickup', order_id: orderId }, 'Pickup scheduling failed.');
      setFeedback({ message: 'Pickup requested successfully with courier partner.', type: 'success' });
      await onRefresh();
    } catch (err: any) {
      setFeedback({ message: err.message, type: 'error' });
    } finally {
      setIsActionBusy(false);
    }
  };

  const handleCancelShipment = async (orderId: string, orderNumber: number) => {
    if (!window.confirm(`Cancel the Shiprocket shipment for Order #${orderNumber}?`)) return;
    setIsActionBusy(true);
    setFeedback(null);
    try {
      await invokeShiprocket({ action: 'cancel', order_id: orderId }, 'Shipment cancellation failed.');
      setFeedback({ message: `Shipment for Order #${orderNumber} has been cancelled.`, type: 'success' });
      await onRefresh();
    } catch (err: any) {
      setFeedback({ message: err.message, type: 'error' });
    } finally {
      setIsActionBusy(false);
    }
  };

  const handleCheckServiceability = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(checkPincode.trim())) {
      setFeedback({ message: 'Enter a valid 6-digit destination PIN code.', type: 'error' });
      return;
    }
    setIsActionBusy(true);
    setFeedback(null);
    setServiceabilityResult(null);
    try {
      const data = await invokeShiprocket(
        { action: 'serviceability', pincode: checkPincode.trim(), cod: checkCod },
        'Serviceability check failed.'
      );
      setServiceabilityResult(data);
    } catch (err: any) {
      setFeedback({ message: err.message, type: 'error' });
    } finally {
      setIsActionBusy(false);
    }
  };

  const handleLookupTracking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trackingAwb.trim()) return;
    setIsActionBusy(true);
    setTrackingResult(null);
    setFeedback(null);
    try {
      const matchingOrder = orders.find(
        (o) => o.shipments?.[0]?.awb_code === trackingAwb.trim() || String(o.order_number) === trackingAwb.trim()
      );
      if (!matchingOrder) {
        throw new Error(`No order found matching AWB or order #${trackingAwb.trim()}.`);
      }
      const data = await invokeShiprocket(
        { action: 'track', order_id: matchingOrder.id },
        'Tracking lookup failed.'
      );
      setTrackingResult({ ...data, order: matchingOrder });
      await onRefresh();
    } catch (err: any) {
      setFeedback({ message: err.message, type: 'error' });
    } finally {
      setIsActionBusy(false);
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status?.toLowerCase()) {
      case 'delivered':
        return 'bg-emerald-50 text-emerald-800 border-emerald-200';
      case 'out_for_delivery':
        return 'bg-amber-50 text-amber-800 border-amber-200';
      case 'in_transit':
      case 'pickup_scheduled':
        return 'bg-sky-50 text-sky-800 border-sky-200';
      case 'created':
        return 'bg-indigo-50 text-indigo-800 border-indigo-200';
      case 'returned':
      case 'cancelled':
      case 'exception':
        return 'bg-rose-50 text-rose-800 border-rose-200';
      default:
        return 'bg-gray-50 text-gray-800 border-gray-200';
    }
  };

  return (
    <div className="space-y-6 max-w-6xl animate-fade-in">
      {/* TOP TABS & ACTIONS */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-[#E8E2D9]">
        <div>
          <h2 className="font-serif text-2xl font-bold text-ink">Shipping & Delivery Studio</h2>
          <p className="text-xs text-ink-muted mt-0.5">
            Primary Pickup: Home (PIN 110055, Arambagh, New Delhi) · Courier assignment, AWB labels, manifests, pickup & tracking
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 p-1 bg-white rounded-xl border border-[#E8E2D9]">
          <button
            type="button"
            onClick={() =>
              void invokeShiprocket({ action: 'verify_pickup' }, 'Could not verify pickup location.')
                .then((d) => {
                  const p = d?.primary_pickup;
                  const nick = p?.pickup_location || d?.configured_pickup_location || 'Home';
                  const pin = p?.pin_code || d?.configured_pickup_pincode || '110055';
                  const addr = [p?.address, p?.address_2, p?.city, p?.state].filter(Boolean).join(', ');
                  setFeedback({
                    message: d?.matches_registered
                      ? `Verified Shiprocket primary pickup "${nick}" · ${addr} · PIN ${pin}.`
                      : `Registered primary pickup is "${nick}" (${addr || 'New Delhi'}, PIN ${pin}), while secret is "${
                          d?.secret_pickup_location || 'unset'
                        }".`,
                    type: d?.matches_registered ? 'success' : 'error',
                  });
                })
                .catch((e) => setFeedback({ message: e.message, type: 'error' }))
            }
            disabled={isActionBusy}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold text-ink bg-[#FAF7F0] border border-[#E8E2D9] hover:border-clay transition disabled:opacity-50"
          >
            Verify Pickup
          </button>
          <button
            onClick={() => setActiveTab('dashboard')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
              activeTab === 'dashboard' ? 'bg-clay text-white shadow-xs' : 'text-ink-muted hover:text-ink'
            }`}
          >
            Dashboard
          </button>
          <button
            onClick={() => setActiveTab('shipments')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
              activeTab === 'shipments' ? 'bg-clay text-white shadow-xs' : 'text-ink-muted hover:text-ink'
            }`}
          >
            All Shipments ({ordersWithShipments.length})
          </button>
          <button
            onClick={() => setActiveTab('tracking')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
              activeTab === 'tracking' ? 'bg-clay text-white shadow-xs' : 'text-ink-muted hover:text-ink'
            }`}
          >
            Live Tracking & Rates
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

      {/* 1. DASHBOARD VIEW */}
      {activeTab === 'dashboard' && (
        <div className="space-y-6">
          {/* STATS METRIC TILES */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="bg-white p-4 rounded-2xl border border-[#E8E2D9] space-y-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-amber-700 block">
                Awaiting Dispatch
              </span>
              <span className="text-2xl font-serif font-bold text-ink">{metrics.awaiting_dispatch}</span>
            </div>
            <div className="bg-white p-4 rounded-2xl border border-[#E8E2D9] space-y-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-sky-700 block">
                Pickup Scheduled
              </span>
              <span className="text-2xl font-serif font-bold text-ink">{metrics.pickup_scheduled}</span>
            </div>
            <div className="bg-white p-4 rounded-2xl border border-[#E8E2D9] space-y-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-700 block">
                In Transit
              </span>
              <span className="text-2xl font-serif font-bold text-ink">{metrics.in_transit}</span>
            </div>
            <div className="bg-white p-4 rounded-2xl border border-[#E8E2D9] space-y-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-purple-700 block">
                Out for Delivery
              </span>
              <span className="text-2xl font-serif font-bold text-ink">{metrics.out_for_delivery}</span>
            </div>
            <div className="bg-white p-4 rounded-2xl border border-[#E8E2D9] space-y-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 block">
                Delivered
              </span>
              <span className="text-2xl font-serif font-bold text-ink">{metrics.delivered}</span>
            </div>
            <div className="bg-white p-4 rounded-2xl border border-[#E8E2D9] space-y-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-rose-700 block">
                RTO / Exceptions
              </span>
              <span className="text-2xl font-serif font-bold text-ink">{metrics.returned_rto}</span>
            </div>
          </div>

          {/* ORDERS AWAITING SHIPMENT DISPATCH */}
          <div className="bg-white rounded-3xl border border-[#E8E2D9] p-6 shadow-xs space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#E8E2D9]">
              <div>
                <h3 className="font-serif text-lg font-bold text-ink">Orders Awaiting Dispatch</h3>
                <p className="text-xs text-ink-muted">Confirmed paid or COD orders ready to be packed and booked with Shiprocket</p>
              </div>
              <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-900 border border-amber-200">
                {ordersNeedingShipment.length} Orders
              </span>
            </div>

            {ordersNeedingShipment.length === 0 ? (
              <div className="text-center py-10 text-xs text-ink-muted">
                <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto mb-2" />
                All confirmed orders have been dispatched or assigned courier shipments!
              </div>
            ) : (
              <div className="divide-y divide-[#E8E2D9]">
                {ordersNeedingShipment.map((order) => {
                  const addr = getOrderAddress(order);
                  const showPicker = courierPickerOrderId === order.id;
                  return (
                    <div key={order.id} className="py-4 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-serif text-base font-bold text-ink">Order #{order.order_number}</span>
                            <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border bg-amber-50 text-amber-900 border-amber-200">
                              {order.payment_method?.toUpperCase()}
                            </span>
                          </div>
                          <p className="text-xs text-ink-muted mt-0.5">
                            {addr?.recipient_name || 'Client'} · {addr?.city || 'City'}, {addr?.state || 'State'} ({addr?.postal_code || '—'})
                          </p>
                          <p className="text-xs font-medium text-ink mt-1">
                            Total: {formatINR(Number(order.total))} ({order.order_items?.length || 0} items)
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            onClick={() => void handleLoadCouriersForOrder(order)}
                            disabled={isActionBusy}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#E8E2D9] bg-[#FAF7F0] text-ink text-xs font-semibold hover:border-ink transition disabled:opacity-50"
                          >
                            <Compass className="w-3.5 h-3.5" />
                            <span>Compare Couriers</span>
                          </button>
                          <button
                            onClick={() => void handleCreateShipment(order.id)}
                            disabled={isActionBusy}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-clay text-white text-xs font-semibold hover:bg-[#b56e57] transition disabled:opacity-50 shadow-xs"
                          >
                            <Truck className="w-3.5 h-3.5" />
                            <span>Auto-Create Shipment</span>
                          </button>
                        </div>
                      </div>

                      {showPicker && (
                        <div className="p-4 rounded-2xl bg-[#FAF7F0] border border-[#E8E2D9] space-y-3 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-ink">Select Shiprocket Courier (From PIN 110055)</span>
                            <button
                              onClick={() => setCourierPickerOrderId(null)}
                              className="text-ink-muted hover:text-ink font-bold"
                            >
                              ✕
                            </button>
                          </div>
                          {availableCouriers.length === 0 ? (
                            <p className="text-ink-muted">No live courier rates returned for PIN {addr?.postal_code}.</p>
                          ) : (
                            <div className="flex flex-col sm:flex-row gap-3">
                              <select
                                value={selectedCourierId}
                                onChange={(e) => setSelectedCourierId(e.target.value)}
                                className="flex-1 px-3 py-2 rounded-xl border border-[#E8E2D9] bg-white text-ink text-xs"
                              >
                                {availableCouriers.map((c) => (
                                  <option key={c.id} value={String(c.id)}>
                                    {c.name} — ₹{c.rate} ({c.estimated_delivery_days} days)
                                  </option>
                                ))}
                              </select>
                              <button
                                onClick={() => void handleCreateShipment(order.id, selectedCourierId)}
                                disabled={isActionBusy || !selectedCourierId}
                                className="px-4 py-2 rounded-xl bg-ink text-white font-semibold text-xs disabled:opacity-50"
                              >
                                Dispatch with Selected Courier
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 2. ALL SHIPMENTS TABLE */}
      {activeTab === 'shipments' && (
        <div className="bg-white rounded-3xl border border-[#E8E2D9] p-6 shadow-xs space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#E8E2D9]">
            <h3 className="font-serif text-lg font-bold text-ink">Active & Historical Shipments</h3>
            <span className="text-xs text-ink-muted">{ordersWithShipments.length} on record</span>
          </div>

          {ordersWithShipments.length === 0 ? (
            <div className="text-center py-12 text-xs text-ink-muted">
              <Navigation className="w-8 h-8 text-ink-muted mx-auto mb-2" />
              No shipments created yet. Dispatched orders will appear here with live AWB tracking.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E8E2D9] text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                    <th className="pb-3">Order</th>
                    <th className="pb-3">Customer</th>
                    <th className="pb-3">Carrier / AWB</th>
                    <th className="pb-3">Status</th>
                    <th className="pb-3 text-right">Operations</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E8E2D9]">
                  {ordersWithShipments.map((order) => {
                    const shipment = order.shipments[0];
                    const addr = getOrderAddress(order);
                    const isCancelled = shipment?.status === 'cancelled';
                    const isDelivered = shipment?.status === 'delivered';
                    return (
                      <tr key={order.id} className="hover:bg-[#FAF7F0] transition">
                        <td className="py-3.5 font-medium text-ink">
                          #{order.order_number}
                          <span className="block text-[10px] text-ink-muted">
                            {new Date(order.placed_at).toLocaleDateString()} · {order.payment_method === 'cod' ? 'COD' : 'Prepaid'}
                          </span>
                          <span className="block text-[10px] text-ink-soft">
                            Ship: {formatINR(Number(order.shipping_total || 0))}
                          </span>
                        </td>
                        <td className="py-3.5">
                          <span className="font-medium text-ink block">{addr?.recipient_name || 'Client'}</span>
                          <span className="text-[10px] text-ink-muted">
                            {addr?.city || '—'}, {addr?.postal_code || '—'}
                          </span>
                        </td>
                        <td className="py-3.5">
                          <span className="font-semibold text-ink block">{shipment?.courier_name || 'Shiprocket Partner'}</span>
                          {shipment?.awb_code ? (
                            <span className="font-mono text-[11px] text-clay">{shipment.awb_code}</span>
                          ) : (
                            <span className="text-[10px] text-amber-700 font-medium">AWB Pending</span>
                          )}
                          {shipment?.raw_status && (
                            <span className="block text-[10px] text-ink-muted mt-0.5">{shipment.raw_status}</span>
                          )}
                        </td>
                        <td className="py-3.5">
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${getStatusBadge(
                              shipment?.status
                            )}`}
                          >
                            {(shipment?.status || 'created').replace(/_/g, ' ')}
                          </span>
                          {shipment?.awb_code && shipment?.status === 'created' && (
                            <span className="block text-[10px] text-amber-700 font-semibold mt-1">
                              Pickup not scheduled yet
                            </span>
                          )}
                          {shipment?.provider_payload?.pickup_error && (
                            <span className="block text-[10px] text-rose-700 mt-0.5 max-w-[200px] truncate" title={String(shipment.provider_payload.pickup_error)}>
                              Pickup error: {String(shipment.provider_payload.pickup_error)}
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            {!shipment?.awb_code && shipment?.shipment_id && !isCancelled && (
                              <button
                                onClick={() => void handleAssignAwb(order.id)}
                                disabled={isActionBusy}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-clay text-white text-[11px] font-semibold hover:bg-[#b56e57] transition disabled:opacity-50"
                                title="Assign Courier & Generate AWB"
                              >
                                <Send className="w-3 h-3" />
                                <span>Assign AWB</span>
                              </button>
                            )}
                            {shipment?.awb_code && !isCancelled && (
                              <>
                                <button
                                  onClick={() => void handleGenerateLabel(order.id)}
                                  disabled={isActionBusy}
                                  className="p-1.5 rounded-lg border border-[#E8E2D9] text-ink-muted hover:text-ink hover:border-ink transition"
                                  title="Download Shipping Label"
                                >
                                  <Printer className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  onClick={() => void handleGenerateManifest(order.id)}
                                  disabled={isActionBusy}
                                  className="p-1.5 rounded-lg border border-[#E8E2D9] text-ink-muted hover:text-ink hover:border-ink transition"
                                  title="Generate Courier Manifest"
                                >
                                  <FileText className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  onClick={() => void handleGenerateInvoice(order.id)}
                                  disabled={isActionBusy}
                                  className="p-1.5 rounded-lg border border-[#E8E2D9] text-ink-muted hover:text-ink hover:border-ink transition"
                                  title="Download Shiprocket Invoice"
                                >
                                  <Receipt className="w-3.5 h-3.5" />
                                </button>
                                {!['pickup_scheduled', 'picked_up', 'in_transit', 'out_for_delivery', 'delivered'].includes(
                                  shipment?.status
                                ) && (
                                  <button
                                    onClick={() => void handleSchedulePickup(order.id)}
                                    disabled={isActionBusy}
                                    className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border transition ${
                                      shipment?.provider_payload?.pickup_error
                                        ? 'border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100 text-[11px] font-semibold'
                                        : 'border-[#E8E2D9] text-ink-muted hover:text-ink hover:border-ink'
                                    }`}
                                    title={
                                      shipment?.provider_payload?.pickup_error
                                        ? 'Retry Courier Pickup'
                                        : 'Schedule Courier Pickup'
                                    }
                                  >
                                    <Calendar className="w-3.5 h-3.5" />
                                    {shipment?.provider_payload?.pickup_error && <span>Retry Pickup</span>}
                                  </button>
                                )}
                                <button
                                  onClick={() =>
                                    void invokeShiprocket({ action: 'track', order_id: order.id }, 'Sync failed.')
                                      .then(() => onRefresh())
                                      .catch((e) => setFeedback({ message: e.message, type: 'error' }))
                                  }
                                  disabled={isActionBusy}
                                  className="p-1.5 rounded-lg border border-[#E8E2D9] text-ink-muted hover:text-ink hover:border-ink transition"
                                  title="Sync Tracking Telemetry"
                                >
                                  <RefreshCw className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                            {shipment?.tracking_url && (
                              <a
                                href={shipment.tracking_url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex p-1.5 rounded-lg border border-[#E8E2D9] text-clay hover:border-clay transition"
                                title="View Provider Tracking Page"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                            )}
                            {!isCancelled && !isDelivered && (
                              <button
                                onClick={() => void handleCancelShipment(order.id, order.order_number)}
                                disabled={isActionBusy}
                                className="p-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 transition"
                                title="Cancel Shipment"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 3. LIVE TRACKING & SERVICEABILITY CHECK */}
      {activeTab === 'tracking' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="bg-white rounded-3xl border border-[#E8E2D9] p-6 sm:p-8 shadow-xs space-y-6">
            <div>
              <h3 className="font-serif text-lg font-bold text-ink">Real-Time Telemetry Lookup</h3>
              <p className="text-xs text-ink-muted mt-0.5">
                Enter any Shiprocket AWB number or VJ Collection order number to sync tracking status
              </p>
            </div>

            <form onSubmit={handleLookupTracking} className="flex gap-3">
              <input
                type="text"
                placeholder="e.g. 143243294823 or Order Number"
                value={trackingAwb}
                onChange={(e) => setTrackingAwb(e.target.value)}
                className="flex-1 px-4 py-2.5 rounded-xl border border-[#E8E2D9] text-xs focus:outline-hidden focus:border-clay"
              />
              <button
                type="submit"
                disabled={isActionBusy}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-clay text-white text-xs font-semibold hover:bg-[#b56e57] transition disabled:opacity-50"
              >
                <Compass className={`w-3.5 h-3.5 ${isActionBusy ? 'animate-spin' : ''}`} />
                <span>Track</span>
              </button>
            </form>

            {trackingResult && (
              <div className="rounded-2xl bg-[#FAF7F0] border border-[#E8E2D9] p-5 space-y-4 animate-fade-in">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E8E2D9]">
                  <div>
                    <span className="text-[10px] font-bold uppercase text-ink-muted tracking-wider block">
                      Order #{trackingResult.order?.order_number}
                    </span>
                    <span className="font-serif text-base font-bold text-ink">
                      AWB: {trackingResult.awb_code || 'N/A'}
                    </span>
                  </div>
                  <span
                    className={`px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider border ${getStatusBadge(
                      trackingResult.status
                    )}`}
                  >
                    {trackingResult.status}
                  </span>
                </div>

                <div className="grid sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <span className="text-[10px] uppercase font-bold text-ink-muted block">Courier</span>
                    <span className="font-semibold text-ink">{trackingResult.courier_name || 'Express Carrier'}</span>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase font-bold text-ink-muted block">Raw Status</span>
                    <span className="font-semibold text-ink">{trackingResult.raw_status || 'In Transit'}</span>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase font-bold text-ink-muted block">Estimated Delivery</span>
                    <span className="font-semibold text-ink">{trackingResult.etd || '3-5 Business Days'}</span>
                  </div>
                </div>

                {trackingResult.tracking_url && (
                  <div className="pt-2 border-t border-[#E8E2D9]">
                    <a
                      href={trackingResult.tracking_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-clay hover:underline"
                    >
                      <span>Open Live Shiprocket Tracking Page</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="bg-white rounded-3xl border border-[#E8E2D9] p-6 sm:p-8 shadow-xs space-y-6">
            <div>
              <h3 className="font-serif text-lg font-bold text-ink">Serviceability & Rate Check</h3>
              <p className="text-xs text-ink-muted mt-0.5">
                Verify courier partners from VJ Collection origin PIN 110055 to any Indian destination PIN
              </p>
            </div>

            <form onSubmit={handleCheckServiceability} className="space-y-3 text-xs">
              <div className="flex gap-3">
                <input
                  type="text"
                  maxLength={6}
                  placeholder="6-digit destination PIN (e.g. 400001)"
                  value={checkPincode}
                  onChange={(e) => setCheckPincode(e.target.value)}
                  className="flex-1 px-4 py-2.5 rounded-xl border border-[#E8E2D9] text-xs focus:outline-hidden focus:border-clay"
                />
                <button
                  type="submit"
                  disabled={isActionBusy}
                  className="px-4 py-2.5 rounded-xl bg-ink text-white text-xs font-semibold hover:bg-ink-soft transition disabled:opacity-50"
                >
                  Check PIN
                </button>
              </div>
              <label className="inline-flex items-center gap-2 text-ink-muted cursor-pointer">
                <input
                  type="checkbox"
                  checked={checkCod}
                  onChange={(e) => setCheckCod(e.target.checked)}
                  className="rounded border-[#E8E2D9]"
                />
                <span>Check Cash on Delivery (COD) availability</span>
              </label>
            </form>

            {serviceabilityResult && (
              <div className="rounded-2xl bg-[#FAF7F0] border border-[#E8E2D9] p-4 space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-ink">
                    {serviceabilityResult.serviceable
                      ? `Serviceable (${serviceabilityResult.courier_count} couriers)`
                      : 'Not serviceable for this PIN'}
                  </span>
                  {serviceabilityResult.recommended_courier && (
                    <span className="text-emerald-800 font-semibold">
                      Best: {serviceabilityResult.recommended_courier.name} (₹
                      {serviceabilityResult.recommended_courier.rate})
                    </span>
                  )}
                </div>
                {Array.isArray(serviceabilityResult.couriers) && serviceabilityResult.couriers.length > 0 && (
                  <div className="divide-y divide-[#E8E2D9] pt-1">
                    {serviceabilityResult.couriers.map((c: any) => (
                      <div key={c.id} className="py-1.5 flex items-center justify-between">
                        <span className="font-medium text-ink">{c.name}</span>
                        <span className="text-ink-muted">
                          {c.estimated_delivery_days} days · <strong>₹{c.rate}</strong>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

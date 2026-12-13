import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

export const DEFAULT_PICKUP_PINCODE = "110055";

export const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};

export const safeProviderError = async (response: Response) =>
  (await response.text()).slice(0, 300);

export function normalizeIndianPhone(rawPhone: unknown): string {
  const digits = String(rawPhone || "").replace(/\D/g, "");
  if (digits.length >= 10) {
    return digits.slice(-10);
  }
  return digits;
}

/** Map Shiprocket text status and optional numeric status ID to our shipment enum. */
export function mapShiprocketStatus(raw: string, statusId?: number | string | null): string {
  const id = statusId != null ? Number(statusId) : NaN;
  if (Number.isFinite(id)) {
    if (id === 7) return "delivered";
    if (id === 17) return "out_for_delivery";
    if ([6, 18, 21, 22, 38, 42].includes(id)) return "in_transit";
    if ([3, 4, 5, 52].includes(id)) return "pickup_scheduled";
    if ([8, 45].includes(id)) return "cancelled";
    if ([9, 10, 14, 15, 16].includes(id)) return "returned";
    if ([19, 20, 23, 24].includes(id)) return "exception";
  }

  const value = raw.toLowerCase();
  if (value.includes("delivered") && !value.includes("undelivered")) return "delivered";
  if (value.includes("out for delivery")) return "out_for_delivery";
  if (
    value.includes("in transit") ||
    value.includes("shipped") ||
    value.includes("picked up") ||
    value.includes("reached") ||
    value.includes("dispatched")
  ) {
    return "in_transit";
  }
  if (
    value.includes("pickup") &&
    (value.includes("scheduled") || value.includes("queued") || value.includes("booked") || value.includes("generated"))
  ) {
    return "pickup_scheduled";
  }
  if (value.includes("cancel")) return "cancelled";
  if (value.includes("rto") || value.includes("return")) return "returned";
  if (
    value.includes("exception") ||
    value.includes("undelivered") ||
    value.includes("lost") ||
    value.includes("ndr") ||
    value.includes("damaged") ||
    value.includes("delay")
  ) {
    return "exception";
  }
  return "created";
}

interface OrderItemRow {
  id?: string;
  product_name_snapshot?: string;
  sku_snapshot?: string;
  quantity?: number;
  unit_price?: number;
}

interface ShipmentDimensions {
  weight?: number | string;
  length?: number | string;
  breadth?: number | string;
  height?: number | string;
}

export class ShiprocketProvider {
  name = "shiprocket";
  private email: string;
  private pass: string;
  private tokenCache: { token: string; expiresAt: number } | null = null;

  constructor(email: string, pass: string) {
    this.email = email;
    this.pass = pass;
  }

  async getToken(): Promise<string> {
    const now = Date.now();
    if (this.tokenCache && this.tokenCache.expiresAt > now + 60000) {
      return this.tokenCache.token;
    }
    const response = await fetch("https://apiv2.shiprocket.in/v1/external/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: this.email, password: this.pass }),
    });
    if (!response.ok) {
      throw new Error(`Shiprocket authentication failed (${response.status}). Check API credentials.`);
    }
    const data = asRecord(await response.json());
    if (typeof data.token !== "string") {
      throw new Error("Shiprocket did not return an API authorization token.");
    }
    this.tokenCache = { token: data.token, expiresAt: now + 3600000 };
    return data.token;
  }

  async getPickupAddresses() {
    const token = await this.getToken();
    const res = await fetch("https://apiv2.shiprocket.in/v1/external/settings/company/pickup", {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      throw new Error(`Pickup location verification failed (${res.status}): ${await safeProviderError(res)}`);
    }
    const payload = asRecord(await res.json());
    const dataBlock = asRecord(payload.data);
    const rows = Array.isArray(dataBlock.shipping_address)
      ? dataBlock.shipping_address
      : Array.isArray(payload.shipping_address)
      ? payload.shipping_address
      : [];
    return rows.map((row) => asRecord(row));
  }

  async checkServiceability(pickupPincode: string, deliveryPincode: string, weightKg: number, isCod: boolean) {
    const token = await this.getToken();
    const query = new URLSearchParams({
      pickup_postcode: pickupPincode,
      delivery_postcode: deliveryPincode,
      weight: String(Math.max(0.1, weightKg)),
      cod: isCod ? "1" : "0",
    });
    const res = await fetch(`https://apiv2.shiprocket.in/v1/external/courier/serviceability/?${query.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      throw new Error(`Serviceability check failed (${res.status}): ${await safeProviderError(res)}`);
    }
    const payload = asRecord(await res.json());
    const dataBlock = asRecord(payload.data);
    const rawCouriers = Array.isArray(dataBlock.available_courier_companies)
      ? dataBlock.available_courier_companies
      : [];
    const couriers = rawCouriers.map((entry) => asRecord(entry));

    const isServiceable = couriers.length > 0;
    const sorted = [...couriers].sort((a, b) => Number(a.rate) - Number(b.rate));
    const recommended = sorted[0] || null;

    return {
      serviceable: isServiceable,
      courier_count: couriers.length,
      pickup_pincode: pickupPincode,
      delivery_pincode: deliveryPincode,
      recommended_courier: recommended
        ? {
            id: recommended.courier_company_id,
            name: recommended.courier_name,
            estimated_delivery_days: recommended.estimated_delivery_days || "3-5",
            etd: recommended.etd || null,
            rate: Number(recommended.rate) || 0,
          }
        : null,
      couriers: sorted.slice(0, 8).map((c) => ({
        id: c.courier_company_id,
        name: c.courier_name,
        estimated_delivery_days: c.estimated_delivery_days || "3-5",
        etd: c.etd || null,
        rate: Number(c.rate) || 0,
      })),
    };
  }

  async createShipment(
    order: Record<string, unknown>,
    pickupLocation: string,
    dimensions: ShipmentDimensions,
    resolvedAddress?: Record<string, unknown>
  ) {
    const token = await this.getToken();
    const rawShippingAddr = Array.isArray(order.shipping_addresses)
      ? order.shipping_addresses[0]
      : order.shipping_addresses;
    const address = asRecord(resolvedAddress || rawShippingAddr || order.shipping_address_snapshot);
    const fullName = String(address.recipient_name || "").trim();
    const [firstName, ...lastNames] = fullName.split(/\s+/);
    const normalizedPhone = normalizeIndianPhone(address.phone);
    if (!/^[6-9]\d{9}$/.test(normalizedPhone)) {
      throw new Error("A valid 10-digit recipient phone number is required for Shiprocket dispatch.");
    }

    const rawItems = Array.isArray(order.order_items) ? (order.order_items as OrderItemRow[]) : [];
    const orderItems = rawItems.map((item) => ({
      name: String(item.product_name_snapshot || "VJ Collection Piece").slice(0, 120),
      sku: String(item.sku_snapshot || item.id || "VJC-SKU").slice(0, 50),
      units: Math.max(1, Number(item.quantity || 1)),
      selling_price: Number(item.unit_price || 0),
      discount: 0,
    }));

    const totalUnits = rawItems.reduce((sum, item) => sum + Number(item.quantity || 1), 0);
    const totalWeight = Math.max(0.1, Number(dimensions.weight || 0.5) * Math.max(1, totalUnits));

    const payload = {
      order_id: `VJ-${String(order.order_number || "")}`,
      order_date: new Date(String(order.placed_at || "") || Date.now()).toISOString().slice(0, 16).replace("T", " "),
      pickup_location: pickupLocation,
      billing_customer_name: (firstName || "Valued").slice(0, 60),
      billing_last_name: (lastNames.join(" ") || "Client").slice(0, 60),
      billing_address: String(address.address_line_1 || "").trim().slice(0, 190),
      billing_address_2: String(address.address_line_2 || "").trim().slice(0, 190),
      billing_city: String(address.city || "").trim().slice(0, 60),
      billing_pincode: String(address.postal_code || "").trim(),
      billing_state: String(address.state || "").trim().slice(0, 60),
      billing_country: address.country_code === "IN" ? "India" : String(address.country_code || "India"),
      billing_email: String(order.customer_email_snapshot || "care@vjcollection.com"),
      billing_phone: normalizedPhone,
      shipping_is_billing: true,
      order_items: orderItems,
      payment_method: order.payment_method === "cod" ? "COD" : "Prepaid",
      shipping_charges: Number(order.shipping_total || 0),
      sub_total: Number(order.subtotal || order.total || 0),
      length: Number(dimensions.length || 20),
      breadth: Number(dimensions.breadth || 15),
      height: Number(dimensions.height || 5),
      weight: totalWeight,
    };

    const res = await fetch("https://apiv2.shiprocket.in/v1/external/orders/create/adhoc", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      throw new Error(`Shiprocket order creation failed (${res.status}): ${await safeProviderError(res)}`);
    }
    return res.json();
  }

  async assignAwb(shipmentId: string, courierId?: number | string) {
    const token = await this.getToken();
    const payload: Record<string, unknown> = { shipment_id: shipmentId };
    if (courierId != null && String(courierId).trim() !== "") {
      payload.courier_id = Number(courierId);
    }
    const res = await fetch("https://apiv2.shiprocket.in/v1/external/courier/assign/awb", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      throw new Error(`AWB assignment failed (${res.status}): ${await safeProviderError(res)}`);
    }
    return res.json();
  }

  async trackAwb(awbCode: string) {
    const token = await this.getToken();
    const res = await fetch(
      `https://apiv2.shiprocket.in/v1/external/courier/track/awb/${encodeURIComponent(awbCode)}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!res.ok) {
      throw new Error(`Tracking request failed (${res.status}): ${await safeProviderError(res)}`);
    }
    return res.json();
  }

  async generateLabel(shipmentId: string) {
    const token = await this.getToken();
    const res = await fetch("https://apiv2.shiprocket.in/v1/external/courier/generate/label", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ shipment_id: [shipmentId] }),
    });
    if (!res.ok) {
      throw new Error(`Label generation failed (${res.status}): ${await safeProviderError(res)}`);
    }
    return res.json();
  }

  async generateManifest(shipmentId: string) {
    const token = await this.getToken();
    const res = await fetch("https://apiv2.shiprocket.in/v1/external/manifests/generate", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ shipment_id: [shipmentId] }),
    });
    if (!res.ok) {
      throw new Error(`Manifest generation failed (${res.status}): ${await safeProviderError(res)}`);
    }
    return res.json();
  }

  async generateInvoice(providerOrderIds: number[]) {
    const token = await this.getToken();
    const res = await fetch("https://apiv2.shiprocket.in/v1/external/orders/print/invoice", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ids: providerOrderIds }),
    });
    if (!res.ok) {
      throw new Error(`Invoice generation failed (${res.status}): ${await safeProviderError(res)}`);
    }
    return res.json();
  }

  async schedulePickup(shipmentId: string, pickupDate?: string) {
    const token = await this.getToken();
    const payload: Record<string, unknown> = { shipment_id: [shipmentId] };
    if (pickupDate) payload.pickup_date = [pickupDate];

    const res = await fetch("https://apiv2.shiprocket.in/v1/external/courier/generate/pickup", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      throw new Error(`Pickup scheduling failed (${res.status}): ${await safeProviderError(res)}`);
    }
    return res.json();
  }

  async cancelShipment(options: { awbs?: string[]; providerOrderIds?: number[] }) {
    const token = await this.getToken();
    const awbs = (options.awbs || []).filter(Boolean);
    const ids = (options.providerOrderIds || []).filter((id) => Number.isFinite(id));
    const results: Record<string, unknown> = {};

    if (awbs.length > 0) {
      const awbRes = await fetch("https://apiv2.shiprocket.in/v1/external/orders/cancel/shipment/awbs", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ awbs }),
      });
      if (!awbRes.ok) {
        throw new Error(`Shipment AWB cancellation failed (${awbRes.status}): ${await safeProviderError(awbRes)}`);
      }
      results.awb_cancellation = await awbRes.json().catch(() => ({ ok: true }));
    }

    if (ids.length > 0) {
      const orderRes = await fetch("https://apiv2.shiprocket.in/v1/external/orders/cancel", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
      });
      if (!orderRes.ok) {
        throw new Error(`Shiprocket order cancellation failed (${orderRes.status}): ${await safeProviderError(orderRes)}`);
      }
      results.order_cancellation = await orderRes.json().catch(() => ({ ok: true }));
    }

    if (awbs.length === 0 && ids.length === 0) {
      throw new Error("No Shiprocket order or AWB identifier available to cancel.");
    }

    return results;
  }
}

export function cleanPickupNickname(raw: unknown): string {
  const val = String(raw || "").trim();
  const stripped = val.replace(/\s+\d{6}$/, "").trim();
  return stripped || val;
}

export async function resolvePickupLocation(service: SupabaseClient): Promise<{
  effective: string;
  secretValue: string;
  dbValue: string;
}> {
  const secretValue = cleanPickupNickname(Deno.env.get("SHIPROCKET_PICKUP_LOCATION"));
  const { data } = await service
    .from("store_settings")
    .select("setting_value")
    .eq("setting_key", "shiprocket_pickup_location")
    .maybeSingle();

  const rawDbValue = typeof data?.setting_value === "string" ? data.setting_value.trim() : "";
  const dbValue = cleanPickupNickname(rawDbValue);
  return {
    effective: secretValue || dbValue,
    secretValue,
    dbValue: rawDbValue,
  };
}

export async function resolvePickupPincode(service: SupabaseClient): Promise<string> {
  const envPin = Deno.env.get("SHIPROCKET_PICKUP_PINCODE")?.trim();
  if (envPin && /^\d{6}$/.test(envPin)) return envPin;

  const { data } = await service
    .from("store_settings")
    .select("setting_value")
    .eq("setting_key", "shiprocket_pickup_pincode")
    .maybeSingle();

  const dbPin = data?.setting_value != null ? String(data.setting_value).trim() : "";
  if (/^\d{6}$/.test(dbPin)) return dbPin;
  return DEFAULT_PICKUP_PINCODE;
}

export interface DispatchOutcome {
  ok: boolean;
  statusCode: number;
  data?: Record<string, unknown>;
  error?: string;
}

/**
 * Idempotently creates a Shiprocket shipment + assigns AWB for an eligible paid or confirmed COD order.
 * Cleans up uncommitted `pending` claim rows if Shiprocket rejects before returning a shipment_id.
 */
export async function dispatchShiprocketOrder(
  service: SupabaseClient,
  orderId: string,
  options?: { courierId?: number | string }
): Promise<DispatchOutcome> {
  const email = Deno.env.get("SHIPROCKET_EMAIL")?.trim() || "";
  const password = Deno.env.get("SHIPROCKET_PASSWORD")?.trim() || "";
  const pickupConfig = await resolvePickupLocation(service);
  const pickupLocation = pickupConfig.effective;

  if (!email || !password || !pickupLocation) {
    return {
      ok: false,
      statusCode: 503,
      error: "Shiprocket credentials or registered pickup-location name are not configured.",
    };
  }

  const { data: order, error: orderError } = await service
    .from("orders")
    .select("*, shipping_addresses(*), order_items(*)")
    .eq("id", orderId)
    .single();

  if (orderError || !order) {
    return { ok: false, statusCode: 404, error: "Order details could not be loaded." };
  }

  if (["cancelled", "refunded", "pending_payment"].includes(order.status)) {
    return {
      ok: false,
      statusCode: 400,
      error: `Cannot create shipment for order with status: ${order.status}.`,
    };
  }

  if (!Array.isArray(order.order_items) || order.order_items.length === 0) {
    return { ok: false, statusCode: 400, error: "Order contains no line items for shipment creation." };
  }

  const rawAddress = Array.isArray(order.shipping_addresses)
    ? order.shipping_addresses[0]
    : order.shipping_addresses;
  const resolvedAddress = asRecord(
    rawAddress && Object.keys(asRecord(rawAddress)).length > 0
      ? rawAddress
      : order.shipping_address_snapshot
  );

  const requiredFields = ["recipient_name", "phone", "address_line_1", "city", "state", "postal_code"];
  const missingField = requiredFields.find((f) => !String(resolvedAddress[f] || "").trim());
  if (missingField) {
    return {
      ok: false,
      statusCode: 400,
      error: `Complete shipping address required before dispatch (missing ${missingField}).`,
    };
  }
  if (!/^\d{6}$/.test(String(resolvedAddress.postal_code).trim())) {
    return {
      ok: false,
      statusCode: 400,
      error: "Valid 6-digit Indian PIN code is required on the shipping address.",
    };
  }

  const { data: claim, error: claimError } = await service.rpc("claim_shiprocket_shipment", {
    p_order_id: orderId,
  });
  if (claimError) return { ok: false, statusCode: 409, error: claimError.message };

  const claimRecord = asRecord(claim);
  if (claimRecord.claimed !== true) {
    const { data: existingShipment } = await service
      .from("shipments")
      .select("id,shipment_id,awb_code,courier_name,tracking_url,status")
      .eq("order_id", orderId)
      .eq("provider", "shiprocket")
      .maybeSingle();

    if (existingShipment?.shipment_id) {
      return {
        ok: true,
        statusCode: 200,
        data: {
          shipment_id: existingShipment.shipment_id,
          awb_code: existingShipment.awb_code,
          courier_name: existingShipment.courier_name,
          tracking_url: existingShipment.tracking_url,
          status: existingShipment.status,
          already_created: true,
        },
      };
    }
    return {
      ok: false,
      statusCode: 409,
      error: "Shipment creation is already in progress or needs reconciliation.",
    };
  }

  const provider = new ShiprocketProvider(email, password);
  let resolvedPickupNickname = pickupLocation;
  try {
    const registeredPickups = await provider.getPickupAddresses();
    const exactMatch = registeredPickups.find(
      (p) => String(p.pickup_location || "").trim().toLowerCase() === pickupLocation.toLowerCase()
    );
    if (exactMatch && typeof exactMatch.pickup_location === "string") {
      resolvedPickupNickname = exactMatch.pickup_location;
    } else if (registeredPickups.length > 0) {
      const primary =
        registeredPickups.find((p) => Number(p.is_primary_location) === 1 || p.is_primary_location === true) ||
        registeredPickups.find((p) => String(p.pin_code || "").trim() === DEFAULT_PICKUP_PINCODE) ||
        registeredPickups[0];
      if (primary && typeof primary.pickup_location === "string" && primary.pickup_location.trim()) {
        resolvedPickupNickname = primary.pickup_location.trim();
      }
    }
  } catch {
    // Non-blocking lookup; proceed with configured SHIPROCKET_PICKUP_LOCATION nickname
  }

  const dimensions: ShipmentDimensions = {
    weight: Deno.env.get("SHIPROCKET_DEFAULT_WEIGHT_KG") || 0.5,
    length: Deno.env.get("SHIPROCKET_DEFAULT_LENGTH_CM") || 20,
    breadth: Deno.env.get("SHIPROCKET_DEFAULT_BREADTH_CM") || 15,
    height: Deno.env.get("SHIPROCKET_DEFAULT_HEIGHT_CM") || 5,
  };

  try {
    const created = asRecord(
      await provider.createShipment(order, resolvedPickupNickname, dimensions, resolvedAddress)
    );
    const createdShipmentId = created.shipment_id;
    if (!created.order_id || !createdShipmentId) {
      await service
        .from("shipments")
        .delete()
        .eq("id", claimRecord.id)
        .is("shipment_id", null);
      return {
        ok: false,
        statusCode: 502,
        error: "Shiprocket response omitted shipment identifiers.",
        data: { detail: created },
      };
    }

    await service
      .from("shipments")
      .update({
        provider_order_id: String(created.order_id),
        shipment_id: String(createdShipmentId),
        status: "created",
        provider_payload: { status: created.status || "created" },
      })
      .eq("id", claimRecord.id);

    let awbCode: string | null = null;
    let courierName: string | null = null;
    let finalShipmentStatus = "created";
    let pickupScheduled = false;
    let pickupError: string | null = null;
    try {
      const snapshotCourierId = asRecord(asRecord(order.shipping_address_snapshot).selected_courier).id;
      const effectiveCourierId =
        options?.courierId ??
        (snapshotCourierId != null && String(snapshotCourierId).trim() !== ""
          ? (snapshotCourierId as number | string)
          : undefined);
      const awbResult = asRecord(await provider.assignAwb(String(createdShipmentId), effectiveCourierId));
      const responseObj = asRecord(awbResult.response);
      const awbInfo = asRecord(responseObj.data || awbResult.response);
      const courierInfo = asRecord(awbInfo.courier_company_info);
      const rawAwb = awbInfo.awb_code || awbInfo.awb || awbResult.awb_code || null;
      const rawCourier = courierInfo.courier_name || awbInfo.courier_name || null;
      awbCode = rawAwb ? String(rawAwb) : null;
      courierName = rawCourier ? String(rawCourier) : null;

      if (awbCode) {
        const trackingUrl = `https://shiprocket.co/tracking/${encodeURIComponent(awbCode)}`;
        if ((Deno.env.get("SHIPROCKET_AUTO_SCHEDULE_PICKUP") || "true").toLowerCase() !== "false") {
          try {
            await provider.schedulePickup(String(createdShipmentId));
            finalShipmentStatus = "pickup_scheduled";
            pickupScheduled = true;
          } catch (pkErr: unknown) {
            pickupError = pkErr instanceof Error ? pkErr.message : String(pkErr);
            console.error("Pickup scheduling notice:", pickupError);
          }
        }
        await service
          .from("shipments")
          .update({
            awb_code: awbCode,
            courier_name: courierName,
            tracking_url: trackingUrl,
            status: finalShipmentStatus,
            provider_payload: {
              status: finalShipmentStatus,
              pickup_scheduled: pickupScheduled,
              ...(pickupError ? { pickup_error: pickupError } : {}),
            },
          })
          .eq("id", claimRecord.id);
      }
    } catch (awbErr: unknown) {
      console.error("AWB assignment notice:", awbErr instanceof Error ? awbErr.message : String(awbErr));
    }

    if (order.status === "paid") {
      await service.from("orders").update({ status: "processing" }).eq("id", orderId);
    }

    try {
      await service.from("customer_notifications").insert({
        customer_id: order.customer_id,
        order_id: order.id,
        event_type: pickupScheduled ? "pickup_scheduled" : "shipment_created",
        title: pickupScheduled ? "Courier Pickup Scheduled" : "Shipment Created",
        message: `Shipment for order #${order.order_number} has been created with courier ${
          courierName || "partner"
        }.${awbCode ? ` AWB: ${awbCode}` : ""}${pickupScheduled ? " Courier pickup is scheduled." : ""}`,
        metadata: {
          shipment_id: createdShipmentId,
          awb_code: awbCode,
          courier: courierName,
          pickup_scheduled: pickupScheduled,
        },
      });
    } catch {
      // Non-blocking notification insert
    }

    return {
      ok: true,
      statusCode: 200,
      data: {
        shipment_id: String(createdShipmentId),
        provider_order_id: String(created.order_id),
        awb_code: awbCode,
        courier_name: courierName,
        tracking_url: awbCode ? `https://shiprocket.co/tracking/${encodeURIComponent(awbCode)}` : null,
        status: finalShipmentStatus,
        pickup_scheduled: pickupScheduled,
        ...(pickupError ? { pickup_error: pickupError } : {}),
      },
    };
  } catch (err: unknown) {
    // Release uncommitted claim row so transient Shiprocket API failures can be retried
    await service
      .from("shipments")
      .delete()
      .eq("id", claimRecord.id)
      .is("shipment_id", null);
    return {
      ok: false,
      statusCode: 502,
      error: err instanceof Error ? err.message : "Failed to create shipment with Shiprocket.",
    };
  }
}

/**
 * Non-blocking auto-dispatch helper invoked after verified payment or COD order confirmation.
 * Respects SHIPROCKET_AUTO_DISPATCH=false kill-switch and never throws to callers.
 */
export async function autoDispatchShiprocketOrder(service: SupabaseClient, orderId: string): Promise<void> {
  if ((Deno.env.get("SHIPROCKET_AUTO_DISPATCH") || "true").toLowerCase() === "false") {
    return;
  }
  try {
    const result = await dispatchShiprocketOrder(service, orderId);
    if (!result.ok && result.statusCode !== 503 && result.statusCode !== 409) {
      console.error("Shiprocket auto-dispatch notice:", result.error);
    }
  } catch (err: unknown) {
    console.error("Shiprocket auto-dispatch exception:", err instanceof Error ? err.message : String(err));
  }
}

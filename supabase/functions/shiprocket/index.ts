import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders, isAllowedOrigin } from "../_shared/cors.ts";
import {
  ShiprocketProvider,
  asRecord,
  dispatchShiprocketOrder,
  mapShiprocketStatus,
  resolvePickupLocation,
  resolvePickupPincode,
} from "../_shared/shiprocket.ts";

const json = (body: unknown, status = 200, origin: string | null = null, extraHeaders: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(origin), "Content-Type": "application/json", ...extraHeaders },
  });

const SERVICEABILITY_WINDOW_MS = 60_000;
const SERVICEABILITY_MAX_REQ_PER_IP = 20;
const SERVICEABILITY_CACHE_TTL_MS = 60_000;
const ipHits = new Map<string, number[]>();
const pinCache = new Map<string, { expiresAt: number; data: unknown }>();

function extractClientIp(request: Request): string {
  const xff = request.headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }
  return (
    request.headers.get("cf-connecting-ip")?.trim() ||
    request.headers.get("x-real-ip")?.trim() ||
    "unknown"
  );
}

function checkServiceabilityRateLimit(ip: string, now = Date.now()): { allowed: boolean; retryAfterSec: number } {
  const cutoff = now - SERVICEABILITY_WINDOW_MS;
  if (ipHits.size > 2000) {
    for (const [key, stamps] of ipHits.entries()) {
      const fresh = stamps.filter((t) => t > cutoff);
      if (fresh.length === 0) ipHits.delete(key);
      else ipHits.set(key, fresh);
    }
  }
  const existing = (ipHits.get(ip) || []).filter((t) => t > cutoff);
  if (existing.length >= SERVICEABILITY_MAX_REQ_PER_IP) {
    const oldest = existing[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + SERVICEABILITY_WINDOW_MS - now) / 1000));
    ipHits.set(ip, existing);
    return { allowed: false, retryAfterSec };
  }
  existing.push(now);
  ipHits.set(ip, existing);
  return { allowed: true, retryAfterSec: 0 };
}

Deno.serve(async (request) => {
  const requestOrigin = request.headers.get("Origin");
  const reply = (body: unknown, status = 200, extraHeaders: Record<string, string> = {}) =>
    json(body, status, requestOrigin, extraHeaders);
  if (!isAllowedOrigin(requestOrigin)) return reply({ error: "Origin is not allowed." }, 403);
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(requestOrigin) });
  if (request.method !== "POST") return reply({ error: "Method not allowed." }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const email = Deno.env.get("SHIPROCKET_EMAIL")?.trim() || "";
  const password = Deno.env.get("SHIPROCKET_PASSWORD")?.trim() || "";

  if (!url || !anonKey || !serviceKey) {
    return reply({ error: "Shipping gateway is not configured." }, 503);
  }

  let body: Record<string, any> = {};
  try {
    body = await request.json();
  } catch {
    return reply({ error: "Invalid request payload." }, 400);
  }

  const action = String(body.action || "").trim();

  // ACTION 1: PINCODE SERVICEABILITY CHECK (Customer checkout & Admin estimate)
  if (action === "serviceability") {
    const clientIp = extractClientIp(request);
    const rate = checkServiceabilityRateLimit(clientIp);
    if (!rate.allowed) {
      return reply(
        { error: "Too many PIN serviceability checks. Please wait a minute and try again." },
        429,
        { "Retry-After": String(rate.retryAfterSec) }
      );
    }

    const deliveryPincode = String(body.pincode || body.delivery_pincode || "").trim();
    if (!/^\d{6}$/.test(deliveryPincode)) {
      return reply({ error: "Valid 6-digit Indian PIN code required." }, 400);
    }
    const serviceForPin = createClient(url, serviceKey, { auth: { persistSession: false } });
    const pickupPincode = String(
      body.pickup_pincode || (await resolvePickupPincode(serviceForPin))
    ).trim();
    const weightKg = Number(body.weight_kg || 0.5);
    const isCod = Boolean(body.cod);

    if (!email || !password) {
      return reply({ error: "Live Shiprocket credentials are not configured." }, 503);
    }

    const cacheKey = `${pickupPincode}:${deliveryPincode}:${weightKg}:${isCod ? 1 : 0}`;
    const now = Date.now();
    const cached = pinCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return reply(cached.data);
    }

    try {
      const provider = new ShiprocketProvider(email, password);
      const result = await provider.checkServiceability(pickupPincode, deliveryPincode, weightKg, isCod);
      if (pinCache.size >= 500) {
        for (const [k, v] of pinCache.entries()) {
          if (v.expiresAt <= now) pinCache.delete(k);
        }
        if (pinCache.size >= 500) {
          const oldestKey = pinCache.keys().next().value;
          if (oldestKey) pinCache.delete(oldestKey);
        }
      }
      pinCache.set(cacheKey, { expiresAt: now + SERVICEABILITY_CACHE_TTL_MS, data: result });
      return reply(result);
    } catch (err: any) {
      return reply({ error: err?.message || "Courier serviceability check failed." }, 502);
    }
  }

  // AUTHENTICATION CHECK FOR ORDER/ADMIN ACTIONS
  const authorization = request.headers.get("Authorization");
  if (!authorization) return reply({ error: "Authentication required." }, 401);

  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false },
  });
  const {
    data: { user },
  } = await userClient.auth.getUser();
  if (!user) return reply({ error: "Your session has expired." }, 401);

  const service = createClient(url, serviceKey, { auth: { persistSession: false } });

  const { data: roles } = await service
    .from("admin_roles")
    .select("role")
    .eq("user_id", user.id)
    .in("role", ["owner", "admin", "order_manager"]);
  const isOrderManager = (roles?.length || 0) > 0;

  // ACTION 1B: VERIFY REGISTERED PICKUP LOCATIONS (Admin-only, read-only GET)
  if (action === "verify_pickup") {
    if (!isOrderManager) {
      return reply({ error: "Staff order-management role is required." }, 403);
    }
    if (!email || !password) {
      return reply(
        { error: "Shiprocket credentials (SHIPROCKET_EMAIL & SHIPROCKET_PASSWORD) are not configured." },
        503
      );
    }
    try {
      const pickupConfig = await resolvePickupLocation(service);
      const configuredPickupPin = await resolvePickupPincode(service);
      const requestedPickup = String(body.pickup_location || "").trim();
      const targetNickname = requestedPickup || pickupConfig.effective;
      const provider = new ShiprocketProvider(email, password);
      const pickups = await provider.getPickupAddresses();

      const matched = pickups.find(
        (p) => String(p.pickup_location || "").trim() === targetNickname
      );
      const secretMatched = pickups.find(
        (p) => String(p.pickup_location || "").trim() === pickupConfig.secretValue
      );
      const primary =
        matched ||
        pickups.find((p) => Number(p.is_primary_location) === 1 || p.is_primary_location === true) ||
        pickups[0] ||
        null;

      // Self-heal legacy concatenated db value (e.g. "Home 110055") without touching shipping/COD rates
      let syncedDbLocation = pickupConfig.dbValue;
      if (
        primary &&
        typeof primary.pickup_location === "string" &&
        primary.pickup_location.trim() &&
        /\s+\d{6}$/.test(pickupConfig.dbValue)
      ) {
        const cleanPrimaryName = primary.pickup_location.trim();
        const cleanPrimaryPin = String(primary.pin_code || configuredPickupPin || "110055").trim();
        await service.from("store_settings").upsert(
          [
            {
              setting_key: "shiprocket_pickup_location",
              setting_value: cleanPrimaryName,
              is_public: false,
              updated_at: new Date().toISOString(),
            },
            {
              setting_key: "shiprocket_pickup_pincode",
              setting_value: cleanPrimaryPin,
              is_public: false,
              updated_at: new Date().toISOString(),
            },
          ],
          { onConflict: "setting_key" }
        );
        syncedDbLocation = cleanPrimaryName;
      }

      return reply({
        configured_pickup_location: pickupConfig.effective || null,
        secret_pickup_location: pickupConfig.secretValue || null,
        db_pickup_location: syncedDbLocation || null,
        requested_pickup_location: requestedPickup || null,
        configured_pickup_pincode: configuredPickupPin,
        matches_registered: Boolean(matched) && Boolean(secretMatched),
        requested_matches_registered: Boolean(matched),
        secret_matches_registered: Boolean(secretMatched),
        primary_pickup: primary
          ? {
              pickup_location: primary.pickup_location,
              pin_code: primary.pin_code,
              city: primary.city,
              state: primary.state,
              address: primary.address,
              address_2: primary.address_2 || "",
              name: primary.name,
              phone_verified: primary.phone_verified,
              status: primary.status,
              is_primary: Number(primary.is_primary_location) === 1 || primary.is_primary_location === true,
            }
          : null,
        locations: pickups.map((p) => ({
          pickup_location: p.pickup_location,
          pin_code: p.pin_code,
          city: p.city,
          state: p.state,
          address: p.address,
          is_primary: Number(p.is_primary_location) === 1 || p.is_primary_location === true,
          status: p.status,
        })),
      });
    } catch (err: any) {
      return reply({ error: err?.message || "Could not verify Shiprocket pickup addresses." }, 502);
    }
  }

  const orderId = String(body.order_id || "").trim();
  if (!orderId) return reply({ error: "Order identifier required." }, 400);

  const { data: orderAccess } = await userClient
    .from("orders")
    .select("id")
    .eq("id", orderId)
    .maybeSingle();

  if ((!orderAccess || !orderAccess.id) && !isOrderManager) {
    return reply({ error: "Order was not found for this account." }, 404);
  }

  // ACTION 2: TRACK SHIPMENT (Customer Owner OR Admin)
  if (action === "track") {
    const { data: shipment } = await service
      .from("shipments")
      .select("id,awb_code,status,courier_name,tracking_url,raw_status")
      .eq("order_id", orderId)
      .eq("provider", "shiprocket")
      .maybeSingle();

    if (!shipment?.awb_code) {
      return reply({
        status: shipment?.status || "pending",
        awb_code: null,
        courier_name: shipment?.courier_name || null,
        message: "Order is confirmed and being prepared for courier dispatch.",
      });
    }

    if (!email || !password) {
      return reply({
        status: shipment.status || "created",
        awb_code: shipment.awb_code,
        courier_name: shipment.courier_name || "Express Courier",
        tracking_url:
          shipment.tracking_url || `https://shiprocket.co/tracking/${encodeURIComponent(shipment.awb_code)}`,
      });
    }

    try {
      const provider = new ShiprocketProvider(email, password);
      const trackResponse = asRecord(await provider.trackAwb(shipment.awb_code));
      const trackData = Array.isArray(trackResponse)
        ? asRecord(trackResponse[0]).tracking_data
        : trackResponse.tracking_data;
      const tracking = asRecord(trackData);
      const current = Array.isArray(tracking.shipment_track) ? asRecord(tracking.shipment_track[0]) : {};
      const rawStatus = String(current.current_status || tracking.current_status || shipment.raw_status || "");
      const status = mapShiprocketStatus(rawStatus, current.current_status_id ?? tracking.shipment_status);
      const trackingUrl =
        typeof tracking.track_url === "string" && tracking.track_url
          ? tracking.track_url
          : `https://shiprocket.co/tracking/${encodeURIComponent(shipment.awb_code)}`;

      await service
        .from("shipments")
        .update({
          status,
          raw_status: rawStatus,
          tracking_url: trackingUrl,
          provider_payload: {
            etd: tracking.etd || null,
            status: rawStatus,
            activities: Array.isArray(tracking.shipment_track_activities)
              ? tracking.shipment_track_activities.slice(0, 10)
              : [],
          },
        })
        .eq("id", shipment.id);

      const { data: order } = await service
        .from("orders")
        .select("customer_id,order_number,status,payment_method,payments(status)")
        .eq("id", orderId)
        .single();

      if (order) {
        const paymentRow = Array.isArray(order.payments) ? order.payments[0] : order.payments;
        const paymentSettled = order.payment_method !== "cod" || paymentRow?.status === "collected";

        if (["in_transit", "out_for_delivery"].includes(status) && ["paid", "processing"].includes(order.status)) {
          await service.from("orders").update({ status: "shipped" }).eq("id", orderId);
        } else if (status === "delivered" && ["paid", "processing", "shipped"].includes(order.status) && paymentSettled) {
          await service.from("orders").update({ status: "delivered" }).eq("id", orderId);
        }
      }

      return reply({
        status,
        raw_status: rawStatus,
        courier_name: shipment.courier_name,
        awb_code: shipment.awb_code,
        tracking_url: trackingUrl,
        etd: tracking.etd || null,
        activities: tracking.shipment_track_activities || [],
      });
    } catch (err: any) {
      return reply({ error: err?.message || "Tracking lookup failed." }, 502);
    }
  }

  // ADMIN-ONLY ACTIONS FROM HERE
  if (!isOrderManager) {
    return reply({ error: "Staff order-management role is required." }, 403);
  }

  if (!email || !password) {
    return reply(
      { error: "Shiprocket credentials (SHIPROCKET_EMAIL & SHIPROCKET_PASSWORD) are not configured." },
      503
    );
  }

  // ACTION 3: CREATE SHIPMENT
  if (action === "create") {
    const outcome = await dispatchShiprocketOrder(service, orderId, {
      courierId: body.courier_id,
    });
    if (!outcome.ok) {
      return reply({ error: outcome.error, ...(outcome.data || {}) }, outcome.statusCode);
    }
    return reply(outcome.data, 200);
  }

  const provider = new ShiprocketProvider(email, password);

  // ACTION 4: ASSIGN OR RE-ASSIGN AWB / COURIER
  if (action === "assign_awb") {
    const { data: shipment } = await service
      .from("shipments")
      .select("id,shipment_id,awb_code,status")
      .eq("order_id", orderId)
      .eq("provider", "shiprocket")
      .maybeSingle();

    if (!shipment?.shipment_id) {
      return reply({ error: "Shipment must be created before assigning a courier or AWB." }, 400);
    }
    if (shipment.status === "cancelled") {
      return reply({ error: "Cannot assign AWB to a cancelled shipment." }, 409);
    }

    try {
      const awbResult = asRecord(await provider.assignAwb(String(shipment.shipment_id), body.courier_id));
      const awbInfo = asRecord(asRecord(awbResult.response).data || awbResult.response);
      const awbCode = awbInfo.awb_code || awbInfo.awb || awbResult.awb_code || null;
      const courierName = asRecord(awbInfo.courier_company_info).courier_name || awbInfo.courier_name || null;

      if (!awbCode) {
        return reply({ error: "Shiprocket did not return an AWB number for this shipment.", detail: awbResult }, 502);
      }

      const trackingUrl = `https://shiprocket.co/tracking/${encodeURIComponent(String(awbCode))}`;
      await service
        .from("shipments")
        .update({
          awb_code: String(awbCode),
          courier_name: courierName,
          tracking_url: trackingUrl,
          status: shipment.status === "pending" ? "created" : shipment.status,
        })
        .eq("id", shipment.id);

      return reply({
        success: true,
        awb_code: String(awbCode),
        courier_name: courierName,
        tracking_url: trackingUrl,
      });
    } catch (err: any) {
      return reply({ error: err?.message || "Courier assignment failed." }, 502);
    }
  }

  // ACTION 5: SCHEDULE PICKUP
  if (action === "schedule_pickup") {
    const { data: shipment } = await service
      .from("shipments")
      .select("id,shipment_id,awb_code,status")
      .eq("order_id", orderId)
      .eq("provider", "shiprocket")
      .maybeSingle();
    if (!shipment?.shipment_id) return reply({ error: "Shipment does not exist yet." }, 400);
    if (!shipment.awb_code) return reply({ error: "Assign an AWB before scheduling courier pickup." }, 400);
    if (shipment.status === "cancelled") return reply({ error: "Cannot schedule pickup for a cancelled shipment." }, 409);

    try {
      const pickupResult = await provider.schedulePickup(shipment.shipment_id, body.pickup_date);
      await service.from("shipments").update({ status: "pickup_scheduled" }).eq("id", shipment.id);
      return reply({ success: true, pickup: pickupResult });
    } catch (err: any) {
      return reply({ error: err?.message || "Pickup scheduling failed." }, 502);
    }
  }

  // ACTION 6: GENERATE LABEL
  if (action === "generate_label") {
    const { data: shipment } = await service
      .from("shipments")
      .select("shipment_id,awb_code")
      .eq("order_id", orderId)
      .eq("provider", "shiprocket")
      .maybeSingle();
    if (!shipment?.shipment_id) return reply({ error: "Shipment does not exist yet." }, 400);
    if (!shipment.awb_code) return reply({ error: "Assign an AWB before generating a shipping label." }, 400);

    try {
      const labelResult = await provider.generateLabel(shipment.shipment_id);
      const labelUrl = labelResult.label_url || labelResult.response?.label_url;
      return reply({ success: true, label_url: labelUrl });
    } catch (err: any) {
      return reply({ error: err?.message || "Label generation failed." }, 502);
    }
  }

  // ACTION 7: GENERATE MANIFEST
  if (action === "generate_manifest") {
    const { data: shipment } = await service
      .from("shipments")
      .select("shipment_id")
      .eq("order_id", orderId)
      .eq("provider", "shiprocket")
      .maybeSingle();
    if (!shipment?.shipment_id) return reply({ error: "Shipment does not exist yet." }, 400);

    try {
      const manifestResult = await provider.generateManifest(shipment.shipment_id);
      const manifestUrl = manifestResult.manifest_url || manifestResult.response?.manifest_url;
      return reply({ success: true, manifest_url: manifestUrl });
    } catch (err: any) {
      return reply({ error: err?.message || "Manifest generation failed." }, 502);
    }
  }

  // ACTION 8: CANCEL SHIPMENT
  if (action === "cancel") {
    const { data: shipment } = await service
      .from("shipments")
      .select("id,provider_order_id,shipment_id,awb_code,status")
      .eq("order_id", orderId)
      .eq("provider", "shiprocket")
      .maybeSingle();
    if (!shipment) return reply({ error: "No Shiprocket shipment exists for this order." }, 404);
    if (["delivered", "returned"].includes(shipment.status)) {
      return reply({ error: `Cannot cancel shipment in state: ${shipment.status}.` }, 409);
    }
    if (shipment.status === "cancelled") {
      return reply({ success: true, already_cancelled: true, status: "cancelled" });
    }

    try {
      const providerOrderId = shipment.provider_order_id ? Number(shipment.provider_order_id) : NaN;
      const cancelResult = await provider.cancelShipment({
        awbs: shipment.awb_code ? [shipment.awb_code] : [],
        providerOrderIds: Number.isFinite(providerOrderId) ? [providerOrderId] : [],
      });

      await service
        .from("shipments")
        .update({ status: "cancelled", raw_status: "Cancelled by staff" })
        .eq("id", shipment.id);

      const { data: order } = await service
        .from("orders")
        .select("customer_id,order_number")
        .eq("id", orderId)
        .maybeSingle();
      if (order) {
        try {
          await service.from("customer_notifications").insert({
            customer_id: order.customer_id,
            order_id: orderId,
            event_type: "shipment_cancelled",
            title: "Shipment Cancelled",
            message: `Courier shipment for order #${order.order_number} has been cancelled by staff.`,
            metadata: { shipment_id: shipment.shipment_id, awb_code: shipment.awb_code },
          });
        } catch {
          // Non-blocking notification
        }
      }

      return reply({ success: true, status: "cancelled", detail: cancelResult });
    } catch (err: any) {
      return reply({ error: err?.message || "Shipment cancellation failed." }, 502);
    }
  }

  return reply({ error: `Unknown action: ${action}.` }, 400);
});

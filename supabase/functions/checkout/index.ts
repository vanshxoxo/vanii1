import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders, isAllowedOrigin } from "../_shared/cors.ts";
import {
  ShiprocketProvider,
  asRecord,
  autoDispatchShiprocketOrder,
  normalizeIndianPhone,
  resolvePickupPincode,
} from "../_shared/shiprocket.ts";

const json = (body: unknown, status = 200, origin: string | null = null) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(origin), "Content-Type": "application/json" },
  });

Deno.serve(async (request) => {
  const origin = request.headers.get("Origin");
  const reply = (body: unknown, status = 200) => json(body, status, origin);
  if (!isAllowedOrigin(origin)) return reply({ error: "Origin is not allowed." }, 403);
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(origin) });

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  const keyId = Deno.env.get("RAZORPAY_KEY_ID");
  const keySecret = Deno.env.get("RAZORPAY_KEY_SECRET");
  const webhookSecret = Deno.env.get("RAZORPAY_WEBHOOK_SECRET");
  const mode = (Deno.env.get("PAYMENTS_MODE") || "test").toLowerCase();
  const liveEnabled = Deno.env.get("PAYMENTS_LIVE_ENABLED") === "true";
  const liveWebhookVerified = Deno.env.get("PAYMENTS_LIVE_WEBHOOK_VERIFIED") === "true";

  // Safe non-secret integration status probe (used by Admin Integration Health)
  if (request.method === "GET") {
    const credentialsConfigured = Boolean(keyId && keySecret && webhookSecret);
    const liveReady =
      mode === "live" &&
      Boolean(keyId?.startsWith("rzp_live_")) &&
      liveEnabled &&
      liveWebhookVerified &&
      credentialsConfigured;
    const testReady = mode === "test" && Boolean(keyId?.startsWith("rzp_test_")) && credentialsConfigured;
    return reply({
      service: "checkout",
      mode,
      credentials_configured: credentialsConfigured,
      key_prefix: keyId ? keyId.slice(0, 8) : null,
      live_enabled: liveEnabled,
      live_webhook_verified: liveWebhookVerified,
      checkout_locked: !liveReady && !testReady,
      shiprocket_configured: Boolean(
        Deno.env.get("SHIPROCKET_EMAIL") &&
          Deno.env.get("SHIPROCKET_PASSWORD") &&
          Deno.env.get("SHIPROCKET_PICKUP_LOCATION")
      ),
    });
  }

  if (request.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  if (!url || !anonKey || !serviceKey) {
    return reply({ error: "Checkout service is not configured." }, 503);
  }

  const authorization = request.headers.get("Authorization");
  if (!authorization) return reply({ error: "Sign in before checkout." }, 401);

  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false },
  });
  const {
    data: { user },
    error: userError,
  } = await userClient.auth.getUser();
  if (userError || !user) return reply({ error: "Your session has expired. Sign in again." }, 401);

  const service = createClient(url, serviceKey, { auth: { persistSession: false } });

  let body: {
    action?: string;
    method?: string;
    address?: Record<string, unknown>;
    idempotency_key?: string;
    courier_id?: number | string;
  };
  try {
    body = await request.json();
  } catch {
    return reply({ error: "Invalid request body." }, 400);
  }

  // Optional Admin maintenance action: trigger expire_stale_payment_orders() on demand
  if (body.action === "cleanup_expired") {
    const { data: roles } = await service
      .from("admin_roles")
      .select("role")
      .eq("user_id", user.id)
      .in("role", ["owner", "admin", "order_manager", "catalog_manager"]);
    if (!roles?.length) {
      return reply({ error: "Staff permission required to expire stale reservations." }, 403);
    }
    const { data: releasedCount, error: cleanupErr } = await service.rpc("expire_stale_payment_orders");
    if (cleanupErr) return reply({ error: cleanupErr.message }, 500);
    return reply({ expired_orders_cancelled: Number(releasedCount || 0) });
  }

  // Non-blocking opportunistic cleanup of expired 30-minute pending orders before reserving stock
  try {
    await service.rpc("expire_stale_payment_orders");
  } catch {
    // Do not block checkout if cleanup fails transiently
  }

  const method = body.method;
  const address = body.address;
  const key = body.idempotency_key;

  if (
    !address ||
    typeof address !== "object" ||
    typeof key !== "string" ||
    key.length < 16 ||
    key.length > 100
  ) {
    return reply({ error: "Delivery address and idempotency key are required." }, 400);
  }

  // Validate full Indian delivery address cleanly
  const recipientName = String(address.recipient_name || "").trim();
  const normalizedPhone = normalizeIndianPhone(address.phone);
  const addressLine1 = String(address.address_line_1 || "").trim();
  const city = String(address.city || "").trim();
  const state = String(address.state || "").trim();
  const postalCode = String(address.postal_code || "").trim();

  if (recipientName.length < 2 || addressLine1.length < 5 || city.length < 2 || state.length < 2) {
    return reply({ error: "Complete recipient name, street address, city, and state are required." }, 400);
  }
  if (!/^[6-9]\d{9}$/.test(normalizedPhone) && normalizedPhone.length !== 10) {
    return reply({ error: "A valid 10-digit Indian mobile number is required for courier delivery." }, 400);
  }
  if (!/^\d{6}$/.test(postalCode)) {
    return reply({ error: "A valid 6-digit Indian delivery PIN code is required." }, 400);
  }

  // Mandatory live Shiprocket serviceability check before order/payment creation
  const srEmail = Deno.env.get("SHIPROCKET_EMAIL")?.trim() || "";
  const srPassword = Deno.env.get("SHIPROCKET_PASSWORD")?.trim() || "";
  if (!srEmail || !srPassword) {
    return reply({ error: "Courier serviceability check unavailable: Shiprocket credentials not configured." }, 503);
  }

  let verifiedCourier: Record<string, unknown> | null = null;
  try {
    const pickupPin = await resolvePickupPincode(service);
    const provider = new ShiprocketProvider(srEmail, srPassword);
    const serviceability = await provider.checkServiceability(pickupPin, postalCode, 0.5, method === "cod");
    if (!serviceability.serviceable || serviceability.couriers.length === 0) {
      return reply(
        { error: `PIN ${postalCode} is currently unserviceable by Shiprocket courier partners.` },
        400
      );
    }
    const requestedCourierId = body.courier_id ?? asRecord(address.selected_courier).id;
    const matchedCourier =
      requestedCourierId != null && String(requestedCourierId).trim() !== ""
        ? serviceability.couriers.find((c) => String(c.id) === String(requestedCourierId))
        : null;
    if (requestedCourierId != null && String(requestedCourierId).trim() !== "" && !matchedCourier) {
      return reply(
        { error: "Selected courier is unavailable for this PIN code. Re-check delivery serviceability." },
        400
      );
    }
    verifiedCourier = matchedCourier || serviceability.recommended_courier || serviceability.couriers[0];
  } catch (err: unknown) {
    return reply(
      {
        error:
          err instanceof Error
            ? `Courier serviceability check failed: ${err.message}`
            : "Could not verify delivery serviceability.",
      },
      502
    );
  }

  const enrichedAddress: Record<string, unknown> = {
    ...address,
    recipient_name: recipientName,
    phone: normalizedPhone,
    address_line_1: addressLine1,
    city,
    state,
    postal_code: postalCode,
    country_code: "IN",
    selected_courier: verifiedCourier,
  };

  // 1. CASH ON DELIVERY (COD)
  if (method === "cod") {
    const { data: orderId, error: orderError } = await userClient.rpc("place_cod_order", {
      p_address: enrichedAddress,
      p_idempotency_key: key,
    });
    if (orderError) return reply({ error: orderError.message }, 400);

    const { data: order, error: readError } = await userClient
      .from("orders")
      .select("id,order_number,status,total,currency,payment_method")
      .eq("id", orderId)
      .single();

    if (readError) {
      return reply({ error: "Order was created but confirmation details could not be loaded." }, 500);
    }

    try {
      await service.from("customer_notifications").insert({
        customer_id: user.id,
        order_id: order.id,
        event_type: "order_placed",
        title: "Order Placed Successfully",
        message: `Your COD order #${order.order_number} for ₹${Number(order.total).toLocaleString(
          "en-IN"
        )} has been placed. Payment is due on delivery.`,
        metadata: {
          order_number: order.order_number,
          payment_method: "cod",
          total: order.total,
          courier: verifiedCourier?.name || null,
        },
      });
    } catch {
      // Non-blocking notification insert
    }

    await autoDispatchShiprocketOrder(service, order.id);

    return reply({
      order_id: order.id,
      order_number: order.order_number,
      status: order.status,
      payment_method: order.payment_method,
      selected_courier: verifiedCourier,
    });
  }

  // 2. PREPAID ONLINE CHECKOUT (RAZORPAY)
  if (method !== "razorpay") return reply({ error: "Choose a supported payment method." }, 400);

  if (!keyId || !keySecret) {
    return reply(
      { error: "Online payments are not enabled. Razorpay API credentials are required." },
      503
    );
  }

  if (mode === "live") {
    if (!keyId.startsWith("rzp_live_") || !liveEnabled || !liveWebhookVerified) {
      return reply(
        { error: "Live payments are locked until production credentials and webhook are verified." },
        503
      );
    }
  } else if (mode === "test") {
    if (!keyId.startsWith("rzp_test_")) {
      return reply(
        { error: "Test payments require a Razorpay test key (rzp_test_...)." },
        503
      );
    }
  } else {
    return reply({ error: "Unsupported payment gateway mode configuration." }, 503);
  }

  // Create or retrieve existing order for this idempotency key
  const { data: orderId, error: orderError } = await userClient.rpc("place_order_from_active_cart", {
    p_address: enrichedAddress,
    p_idempotency_key: key,
  });
  if (orderError) return reply({ error: orderError.message }, 400);

  const { data: order, error: readError } = await userClient
    .from("orders")
    .select("id,order_number,total,currency,payment_method,customer_email_snapshot")
    .eq("id", orderId)
    .single();

  if (readError) return reply({ error: "Order was saved but could not be loaded." }, 500);
  if (order.payment_method !== "razorpay") {
    return reply({ error: "This checkout session was already used for another payment method." }, 409);
  }

  const { data: payment, error: paymentReadError } = await service
    .from("payments")
    .select("provider_order_id,provider_order_creation_started_at")
    .eq("order_id", order.id)
    .single();

  if (paymentReadError) return reply({ error: "Payment record is not available." }, 500);

  let providerOrderId = payment.provider_order_id as string | null;

  if (!providerOrderId) {
    const { data: claimed, error: claimError } = await service.rpc("claim_razorpay_order_creation", {
      p_order_id: order.id,
    });
    if (claimError) return reply({ error: "Could not safely start payment. Retry shortly." }, 503);

    if (!claimed) {
      for (let attempt = 0; attempt < 8; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        const { data: current } = await service
          .from("payments")
          .select("provider_order_id")
          .eq("order_id", order.id)
          .single();
        if (current?.provider_order_id) {
          providerOrderId = current.provider_order_id;
          break;
        }
      }
      if (!providerOrderId) {
        return reply({ error: "This payment is already being prepared. Retry in a few seconds." }, 409);
      }
    } else {
      const amountPaise = Math.round(Number(order.total) * 100);
      if (!Number.isFinite(amountPaise) || amountPaise < 100) {
        return reply({ error: "Order amount must be at least 100 paise (INR 1.00)." }, 400);
      }
      let providerResponse: Response;
      try {
        providerResponse = await fetch("https://api.razorpay.com/v1/orders", {
          method: "POST",
          headers: {
            Authorization: "Basic " + btoa(keyId + ":" + keySecret),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            amount: amountPaise,
            currency: order.currency || "INR",
            receipt: `VJ-${order.order_number}`,
            notes: {
              vj_collection_order_id: order.id,
              order_number: String(order.order_number),
              customer_email: order.customer_email_snapshot || "",
              courier_id: verifiedCourier?.id ? String(verifiedCourier.id) : "",
            },
          }),
        });
      } catch {
        return reply(
          {
            error: "Razorpay gateway response was interrupted. The order is safely held; retry payment shortly.",
          },
          503
        );
      }

      if (!providerResponse.ok) {
        const failed = await providerResponse.text();
        if (
          providerResponse.status >= 400 &&
          providerResponse.status < 500 &&
          providerResponse.status !== 408 &&
          providerResponse.status !== 429
        ) {
          await service
            .from("payments")
            .update({ provider: "unconfigured", provider_order_creation_started_at: null })
            .eq("order_id", order.id)
            .is("provider_order_id", null);
        }
        return reply(
          {
            error: `Razorpay could not create the payment order (${providerResponse.status}).`,
            detail: failed.slice(0, 300),
          },
          providerResponse.status === 401 ? 401 : 502
        );
      }

      const created = await providerResponse.json();
      providerOrderId = created.id;

      const { error: saveError } = await service
        .from("payments")
        .update({
          provider: "razorpay",
          provider_order_id: providerOrderId,
          provider_order_creation_started_at: null,
        })
        .eq("order_id", order.id)
        .is("provider_order_id", null);

      if (saveError) {
        return reply(
          {
            error: "Razorpay order created but reference could not be saved. Contact support before retrying.",
          },
          500
        );
      }
    }
  }

  return reply({
    order_id: order.id,
    order_number: order.order_number,
    razorpay_order_id: providerOrderId,
    key_id: keyId,
    amount: Math.round(Number(order.total) * 100),
    currency: order.currency || "INR",
    selected_courier: verifiedCourier,
  });
});

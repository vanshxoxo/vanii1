import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { asRecord, mapShiprocketStatus } from "../_shared/shiprocket.ts";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, x-api-key, x-shiprocket-token, Authorization",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

function matchesSecret(supplied: string, secret: string): boolean {
  const a = new TextEncoder().encode(supplied);
  const b = new TextEncoder().encode(secret);
  let mismatch = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    mismatch |= (a[i] || 0) ^ (b[i] || 0);
  }
  return mismatch === 0;
}

Deno.serve(async (request) => {
  try {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    if (request.method === "GET" || request.method === "HEAD") {
      return json({ service: "delivery-events", status: "ok" }, 200);
    }
    if (request.method !== "POST") {
      return json({ error: "Method not allowed" }, 405);
    }

    const secret =
      Deno.env.get("SHIPROCKET_WEBHOOK_SECRET")?.trim() ||
      Deno.env.get("SHIPROCKET_WEBHOOK_TOKEN")?.trim() ||
      "";
    if (!secret) {
      return json({ error: "Webhook secret is not configured." }, 503);
    }

    const authHeader = request.headers.get("authorization") || "";
    const bearerToken = authHeader.toLowerCase().startsWith("bearer ")
      ? authHeader.slice(7).trim()
      : "";
    const supplied =
      request.headers.get("x-api-key")?.trim() ||
      request.headers.get("x-shiprocket-token")?.trim() ||
      bearerToken;

    if (!supplied || !matchesSecret(supplied, secret)) {
      return json({ error: "Unauthorized" }, 401);
    }

    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !serviceKey) {
      return json({ error: "Server is not configured" }, 503);
    }

    const rawText = await request.text();
    if (!rawText.trim()) {
      return json({ received: true, matched: false, ping: true }, 200);
    }

    let body: Record<string, unknown> | null = null;
    try {
      const parsed = JSON.parse(rawText);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        body = parsed as Record<string, unknown>;
      }
    } catch {
      return json({ error: "Invalid JSON" }, 400);
    }
    if (!body) {
      return json({ error: "Invalid JSON" }, 400);
    }

    const awb = String(body.awb || body.awb_code || "").trim();
    const srOrderId = String(body.sr_order_id || "").trim();
    const srShipmentId = String(body.shipment_id || "").trim();
    const scans = Array.isArray(body.scans) ? body.scans : [];
    const latestScan = scans.length > 0 ? asRecord(scans[0]) : {};
    const rawStatus = String(
      body.current_status ||
        body.shipment_status ||
        body.status ||
        latestScan.activity ||
        latestScan["sr-status-label"] ||
        ""
    ).trim();
    const statusId = body.current_status_id ?? body.shipment_status_id ?? null;

    // Authenticated empty/test/ping payload from Shiprocket webhook tester (no shipment identifier)
    if (
      Object.keys(body).length === 0 ||
      body.test === true ||
      String(body.event || "").toLowerCase() === "test" ||
      (!awb && !srOrderId && !srShipmentId)
    ) {
      return json({ received: true, matched: false, ping: true }, 200);
    }

    if (!rawStatus && statusId == null) {
      return json(
        { error: "current_status is required when tracking an active shipment" },
        400
      );
    }

    const db = createClient(url, serviceKey, { auth: { persistSession: false } });

    let shipment: {
      id: string;
      order_id: string;
      status: string;
      raw_status: string | null;
      awb_code: string | null;
      courier_name: string | null;
    } | null = null;

    if (awb) {
      const { data, error } = await db
        .from("shipments")
        .select("id,order_id,status,raw_status,awb_code,courier_name")
        .eq("provider", "shiprocket")
        .eq("awb_code", awb)
        .maybeSingle();
      if (error) return json({ error: "Could not resolve shipment by AWB" }, 500);
      shipment = data;
    }

    if (!shipment && srShipmentId) {
      const { data, error } = await db
        .from("shipments")
        .select("id,order_id,status,raw_status,awb_code,courier_name")
        .eq("provider", "shiprocket")
        .eq("shipment_id", srShipmentId)
        .maybeSingle();
      if (error) return json({ error: "Could not resolve shipment by shipment_id" }, 500);
      shipment = data;
    }

    if (!shipment && srOrderId) {
      const { data, error } = await db
        .from("shipments")
        .select("id,order_id,status,raw_status,awb_code,courier_name")
        .eq("provider", "shiprocket")
        .eq("provider_order_id", srOrderId)
        .maybeSingle();
      if (error) return json({ error: "Could not resolve shipment by provider_order_id" }, 500);
      shipment = data;
    }

    if (!shipment) {
      return json({ received: true, matched: false }, 200);
    }

    const nextStatus = mapShiprocketStatus(rawStatus, statusId as number | string | null);
    const normalizedRawStatus = rawStatus || String(statusId || nextStatus);

    // Idempotent duplicate webhook short-circuit when shipment already reflects this exact status
    if (
      shipment.status === nextStatus &&
      (shipment.raw_status || "").toLowerCase() === normalizedRawStatus.toLowerCase()
    ) {
      return json({ received: true, matched: true, duplicate: true, status: nextStatus }, 200);
    }
    const resolvedAwb = awb || shipment.awb_code || null;
    const courierName = String(body.courier_name || shipment.courier_name || "").trim() || null;

    const safePayload = {
      current_status: rawStatus || String(statusId || nextStatus),
      current_status_id: statusId,
      courier_name: courierName,
      etd: body.etd || null,
      current_timestamp: body.current_timestamp || new Date().toISOString(),
      scans: scans.slice(0, 10),
    };

    const { error: updateError } = await db
      .from("shipments")
      .update({
        status: nextStatus,
        raw_status: rawStatus || String(statusId || nextStatus),
        awb_code: resolvedAwb,
        courier_name: courierName,
        provider_payload: safePayload,
        tracking_url: resolvedAwb
          ? `https://shiprocket.co/tracking/${encodeURIComponent(resolvedAwb)}`
          : null,
      })
      .eq("id", shipment.id);

    if (updateError) {
      console.error("delivery-events shipment update error:", updateError.message);
      return json({ error: "Could not update shipment" }, 500);
    }

    // Load order details cleanly for status progression & customer notification
    const { data: orderRow } = await db
      .from("orders")
      .select("id,order_number,customer_id,status,payment_method,payments(status)")
      .eq("id", shipment.order_id)
      .maybeSingle();

    if (orderRow) {
      const paymentRow = Array.isArray(orderRow.payments)
        ? orderRow.payments[0]
        : orderRow.payments;
      const codSettled = orderRow.payment_method !== "cod" || paymentRow?.status === "collected";

      if (["in_transit", "out_for_delivery"].includes(nextStatus)) {
        if (["paid", "processing"].includes(orderRow.status)) {
          await db.from("orders").update({ status: "shipped" }).eq("id", orderRow.id);
        }
      } else if (nextStatus === "delivered" && codSettled) {
        if (["paid", "processing", "shipped"].includes(orderRow.status)) {
          await db.from("orders").update({ status: "delivered" }).eq("id", orderRow.id);
        }
      }

      if (
        shipment.status !== nextStatus &&
        ["pickup_scheduled", "in_transit", "out_for_delivery", "delivered", "exception", "returned"].includes(
          nextStatus
        )
      ) {
        const titles: Record<string, string> = {
          pickup_scheduled: "Courier Pickup Scheduled",
          in_transit: "Order Dispatched & In Transit",
          out_for_delivery: "Out for Delivery Today",
          delivered: "Order Delivered",
          exception: "Delivery Attempt Exception",
          returned: "Shipment Returning to Origin (RTO)",
        };
        try {
          await db.from("customer_notifications").insert({
            customer_id: orderRow.customer_id,
            order_id: orderRow.id,
            event_type: `shipment_${nextStatus}`,
            title: titles[nextStatus] || "Shipment Update",
            message: `Order #${orderRow.order_number} update: ${rawStatus || nextStatus.replaceAll("_", " ")}${
              resolvedAwb ? ` (AWB: ${resolvedAwb})` : ""
            }.`,
            metadata: {
              shipment_id: shipment.id,
              awb_code: resolvedAwb,
              courier: courierName,
              status: nextStatus,
            },
          });
        } catch {
          // Non-blocking notification insert
        }
      }
    }

    return json({ received: true, matched: true, status: nextStatus }, 200);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("delivery-events unhandled error:", msg);
    return json({ error: "Failed to process delivery webhook payload." }, 400);
  }
});

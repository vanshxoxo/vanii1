import { useEffect, useState } from 'react';
import { supabase } from './supabase';

export interface PublicStoreSettings {
  freeShippingThreshold: number;
  standardShippingFee: number;
  codEnabled: boolean;
  codSurcharge: number;
  codOrderLimit: number;
  supportEmail: string;
  supportPhone: string;
  supportWhatsapp: string;
}

const DEFAULT_SETTINGS: PublicStoreSettings = {
  freeShippingThreshold: 1490,
  standardShippingFee: 99,
  codEnabled: false,
  codSurcharge: 10,
  codOrderLimit: 10000,
  supportEmail: 'care@vjcollection.com',
  supportPhone: '',
  supportWhatsapp: '',
};

let cachedSettings: PublicStoreSettings | null = null;
let inflightPromise: Promise<PublicStoreSettings> | null = null;

async function fetchPublicStoreSettings(): Promise<PublicStoreSettings> {
  if (!supabase) return DEFAULT_SETTINGS;
  try {
    const { data, error } = await supabase
      .from('store_settings')
      .select('setting_key,setting_value')
      .in('setting_key', [
        'free_shipping_threshold',
        'standard_shipping_fee',
        'cod_enabled',
        'cod_surcharge',
        'cod_order_limit',
        'support_email',
        'support_phone',
        'support_whatsapp',
      ]);
    if (error || !data) return DEFAULT_SETTINGS;

    const map = Object.fromEntries(
      (data as Array<{ setting_key: string; setting_value: unknown }>).map((r) => [r.setting_key, r.setting_value])
    );
    const cleanStr = (val: unknown, fallback = '') =>
      val != null ? String(val).replace(/^"|"$/g, '').trim() : fallback;

    const resolved: PublicStoreSettings = {
      freeShippingThreshold:
        map.free_shipping_threshold !== undefined
          ? Number(map.free_shipping_threshold)
          : DEFAULT_SETTINGS.freeShippingThreshold,
      standardShippingFee:
        map.standard_shipping_fee !== undefined
          ? Number(map.standard_shipping_fee)
          : DEFAULT_SETTINGS.standardShippingFee,
      codEnabled: map.cod_enabled === true || map.cod_enabled === 'true',
      codSurcharge:
        map.cod_surcharge !== undefined
          ? Number(map.cod_surcharge)
          : DEFAULT_SETTINGS.codSurcharge,
      codOrderLimit:
        map.cod_order_limit !== undefined
          ? Number(map.cod_order_limit)
          : DEFAULT_SETTINGS.codOrderLimit,
      supportEmail: cleanStr(map.support_email, DEFAULT_SETTINGS.supportEmail),
      supportPhone: cleanStr(map.support_phone),
      supportWhatsapp: cleanStr(map.support_whatsapp),
    };
    cachedSettings = resolved;
    return resolved;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function invalidatePublicStoreSettingsCache() {
  cachedSettings = null;
  inflightPromise = null;
}

export function usePublicStoreSettings(): PublicStoreSettings {
  const [settings, setSettings] = useState<PublicStoreSettings>(cachedSettings || DEFAULT_SETTINGS);

  useEffect(() => {
    let alive = true;
    if (cachedSettings) {
      setSettings(cachedSettings);
      return;
    }
    if (!inflightPromise) {
      inflightPromise = fetchPublicStoreSettings().finally(() => {
        inflightPromise = null;
      });
    }
    void inflightPromise.then((resolved) => {
      if (alive) setSettings(resolved);
    });
    return () => {
      alive = false;
    };
  }, []);

  return settings;
}

import { useEffect, useState } from 'react';
import { publicMediaUrl, supabase } from './supabase';

export interface CmsSection {
  section_key: string;
  section_type: string;
  heading: string;
  body: string;
  cta_label: string | null;
  cta_href: string | null;
  desktopImage: string;
  mobileImage: string;
  content: Record<string, unknown>;
}

const CMS_CACHE_TTL_MS = 60_000;
const cmsCache = new Map<string, { data: CmsSection | null; fetchedAt: number }>();
const cmsInflight = new Map<string, Promise<CmsSection | null>>();

export function useCmsSection(sectionKey: string): CmsSection | null {
  const cached = cmsCache.get(sectionKey);
  const fresh = cached && Date.now() - cached.fetchedAt < CMS_CACHE_TTL_MS ? cached.data : null;
  const [section, setSection] = useState<CmsSection | null>(fresh);

  useEffect(() => {
    if (!supabase) return;
    const entry = cmsCache.get(sectionKey);
    if (entry && Date.now() - entry.fetchedAt < CMS_CACHE_TTL_MS) {
      setSection(entry.data);
      return;
    }
    let active = true;
    let promise = cmsInflight.get(sectionKey);
    if (!promise) {
      promise = Promise.resolve(
        supabase
          .from('homepage_sections')
          .select(
            'section_key,section_type,heading,body,cta_label,cta_href,content,desktop:media_assets!homepage_sections_desktop_asset_id_fkey(provider,delivery_url,external_url,resource_type),mobile:media_assets!homepage_sections_mobile_asset_id_fkey(provider,delivery_url,external_url,resource_type)'
          )
          .eq('section_key', sectionKey)
          .eq('is_published', true)
          .maybeSingle()
      )
        .then(({ data }) => {
          if (!data) {
            cmsCache.set(sectionKey, { data: null, fetchedAt: Date.now() });
            return null;
          }
          const desktop = Array.isArray(data.desktop) ? data.desktop[0] : data.desktop;
          const mobile = Array.isArray(data.mobile) ? data.mobile[0] : data.mobile;
          const mapped: CmsSection = {
            section_key: data.section_key,
            section_type: data.section_type,
            heading: data.heading || '',
            body: data.body || '',
            cta_label: data.cta_label,
            cta_href: data.cta_href,
            desktopImage: desktop ? publicMediaUrl(desktop as any, 1400) : '',
            mobileImage: mobile ? publicMediaUrl(mobile as any, 800) : '',
            content: (data.content || {}) as Record<string, unknown>,
          };
          cmsCache.set(sectionKey, { data: mapped, fetchedAt: Date.now() });
          return mapped;
        })
        .catch(() => null)
        .finally(() => {
          cmsInflight.delete(sectionKey);
        });
      cmsInflight.set(sectionKey, promise);
    }
    void promise.then((data) => {
      if (active) setSection(data);
    });
    return () => {
      active = false;
    };
  }, [sectionKey]);

  return section;
}

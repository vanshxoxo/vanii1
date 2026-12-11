import { useEffect } from 'react';

export interface PageMetaOptions {
  canonicalPath?: string;
  image?: string;
  type?: 'website' | 'product';
  noIndex?: boolean;
  structuredData?: Record<string, unknown> | Record<string, unknown>[];
}

const SITE_URL = 'https://www.vjcollection.com';

function upsertMeta(attr: 'name' | 'property', key: string, content: string) {
  let el = document.querySelector(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

/** Updates document title, meta description, canonical URL, Open Graph, Twitter Card, robots, and JSON-LD. */
export function usePageMeta(title: string, description?: string, options?: PageMetaOptions) {
  const canonicalUrl = options?.canonicalPath
    ? `${SITE_URL}${options.canonicalPath.startsWith('/') ? options.canonicalPath : `/${options.canonicalPath}`}`
    : typeof window !== 'undefined'
      ? `${SITE_URL}${window.location.pathname}`
      : SITE_URL;

  const image = options?.image || `${SITE_URL}/images/hero-editorial.jpg`;
  const type = options?.type || 'website';
  const noIndex = Boolean(options?.noIndex);
  const jsonLd = options?.structuredData ? JSON.stringify(options.structuredData) : '';

  useEffect(() => {
    document.title = title;
    if (description) {
      upsertMeta('name', 'description', description);
      upsertMeta('property', 'og:description', description);
      upsertMeta('name', 'twitter:description', description);
    }

    upsertMeta('property', 'og:title', title);
    upsertMeta('property', 'og:type', type);
    upsertMeta('property', 'og:url', canonicalUrl);
    upsertMeta('property', 'og:image', image);
    upsertMeta('property', 'og:site_name', 'VJ Collection');

    upsertMeta('name', 'twitter:card', 'summary_large_image');
    upsertMeta('name', 'twitter:title', title);
    upsertMeta('name', 'twitter:image', image);
    upsertMeta('name', 'robots', noIndex ? 'noindex, nofollow' : 'index, follow');

    let link = document.querySelector('link[rel="canonical"]');
    if (!link) {
      link = document.createElement('link');
      link.setAttribute('rel', 'canonical');
      document.head.appendChild(link);
    }
    link.setAttribute('href', canonicalUrl);

    const scriptId = 'vj-structured-data';
    const existingScript = document.getElementById(scriptId);
    if (jsonLd) {
      const script = existingScript || document.createElement('script');
      script.id = scriptId;
      script.setAttribute('type', 'application/ld+json');
      script.textContent = jsonLd;
      if (!existingScript) document.head.appendChild(script);
    } else if (existingScript) {
      existingScript.remove();
    }
  }, [title, description, canonicalUrl, image, type, noIndex, jsonLd]);
}

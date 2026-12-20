import { useEffect, useState } from 'react';
import type { AgeInfo, CategoryInfo, Department, Product } from '../types';
import { isSupabaseConfigured, publicMediaUrl, responsiveMediaSrcSet, supabase } from './supabase';
import { resolveLaunchAge, resolveLaunchCategory, getCanonicalDepartmentId, allDepartmentCategories } from '../data/storeNavigation';

type RawAsset = { provider: 'cloudinary' | 'imagekit' | 'external' | 'supabase'; delivery_url: string | null; external_url: string | null; resource_type?: string };
export type StoreHero = { heading: string; body: string; image: string; mobileImage: string; ctaLabel: string; ctaHref: string };
export type StoreCollection = { id: string; name: string; slug: string; description: string; image: string };
type CatalogResult = { products: Product[]; hasPublishedRecords: boolean; ages: AgeInfo[]; categories: CategoryInfo[]; collections: StoreCollection[]; hero: StoreHero | null; loading: boolean; error: string | null };

const unavailable = !isSupabaseConfigured ? 'The store catalogue is unavailable because the Supabase connection is not configured.' : null;
const CATALOG_CACHE_TTL_MS = 60_000;
let cachedCatalog: { data: CatalogResult; fetchedAt: number } | null = null;
let inflightCatalogPromise: Promise<CatalogResult> | null = null;

export function invalidateCatalogCache() {
  cachedCatalog = null;
  inflightCatalogPromise = null;
}

export function useCatalog(): CatalogResult {
  const freshCache =
    cachedCatalog && Date.now() - cachedCatalog.fetchedAt < CATALOG_CACHE_TTL_MS
      ? cachedCatalog.data
      : null;
  const [result, setResult] = useState<CatalogResult>(
    freshCache || { products: [], hasPublishedRecords: false, ages: [], categories: [], collections: [], hero: null, loading: Boolean(supabase), error: unavailable }
  );

  useEffect(() => {
    if (!supabase) return;
    if (cachedCatalog && Date.now() - cachedCatalog.fetchedAt < CATALOG_CACHE_TTL_MS) {
      setResult(cachedCatalog.data);
      return;
    }
    let cancelled = false;
    async function fetchCatalog(): Promise<CatalogResult> {
      const client = supabase!;
      const [productResponse, categoryResponse, heroResponse, collectionResponse] = await Promise.all([
        client
          .from('products')
          .select('*,product_variants(id,sku,size,colour,colour_hex,price_override),product_media(id,asset_id,variant_id,display_order,is_primary,alt_text,view_label,media_assets(provider,delivery_url,external_url,resource_type,duration_seconds)),product_categories(categories:categories(id,kind,name,slug,department,display_order,image_asset:media_assets(provider,delivery_url,external_url,resource_type))),collection_products(collections:collections(slug))')
          .eq('status', 'published')
          .order('published_at', { ascending: false }),
        client
          .from('categories')
          .select('id,kind,name,slug,department,description,display_order,image_asset:media_assets(provider,delivery_url,external_url,resource_type)')
          .eq('is_active', true)
          .order('display_order'),
        client
          .from('homepage_sections')
          .select('heading,body,cta_label,cta_href,desktop:media_assets!homepage_sections_desktop_asset_id_fkey(provider,delivery_url,external_url,resource_type),mobile:media_assets!homepage_sections_mobile_asset_id_fkey(provider,delivery_url,external_url,resource_type)')
          .eq('section_key', 'hero')
          .eq('is_published', true)
          .maybeSingle(),
        client
          .from('collections')
          .select('id,name,slug,description,cover:media_assets!collections_cover_asset_id_fkey(provider,delivery_url,external_url,resource_type)')
          .eq('status', 'published')
          .order('display_order'),
      ]);
      const queryError = productResponse.error || categoryResponse.error;
      const variantIds = (productResponse.data || []).flatMap((row: any) => (row.product_variants || []).map((variant: any) => variant.id));
      const availabilityResponse = variantIds.length ? await supabase!.from('variant_availability').select('variant_id,is_available').in('variant_id', variantIds) : { data: [], error: null };
      const catalogError = queryError || availabilityResponse.error;
      if (catalogError) {
        return { products: [], hasPublishedRecords: Boolean(productResponse.data?.length), ages: [], categories: [], collections: [], hero: null, loading: false, error: catalogError.message };
      }

      const rows = productResponse.data || [];
      const availability = new Map((availabilityResponse.data || []).map((item: any) => [item.variant_id, item.is_available]));
      const products = rows.map((row: any) => {
        const relations = row.product_categories || [];
        const productCats = relations.map((item: any) => item.categories).filter(Boolean);
        const ageNames = productCats.filter((category: any) => category.kind === 'age').map((category: any) => category.name);
        const mainCategory = productCats.find((category: any) => category.kind === 'product')?.name || '';
        const mainCatSlug = productCats.find((category: any) => category.kind === 'product')?.slug || '';
        const matchedDeptCat = allDepartmentCategories.find((c) => c.value === mainCategory || c.label === mainCategory || c.slug === mainCatSlug);
        const canonicalFromType = getCanonicalDepartmentId(row.product_type);
        const catDepartment = (canonicalFromType || matchedDeptCat?.department || (productCats.find((c: any) => c.department)?.department) || (ageNames.length > 0 ? 'kids' : 'kids')) as Department;
        const resolvedDepartment: Department = catDepartment;
        const variants = (row.product_variants || []).filter((v: any) => v.is_active !== false);
        const gallery = (row.product_media || []).sort((a: any, b: any) => {
          const aPrimaryImg = a.is_primary && a.media_assets?.resource_type !== 'video' ? 1 : 0;
          const bPrimaryImg = b.is_primary && b.media_assets?.resource_type !== 'video' ? 1 : 0;
          if (aPrimaryImg !== bPrimaryImg) return bPrimaryImg - aPrimaryImg;
          return a.display_order - b.display_order;
        });
        const imagePairsByUrl = new Map<string, { url: string; srcSet: string; alt: string }>();
        const mediaItemsByUrl = new Map<string, { url: string; type: 'image' | 'video'; srcSet: string; alt: string; durationSeconds?: number | null; variantId?: string | null }>();
        gallery.forEach((entry: any) => {
          const asset = entry.media_assets as (RawAsset & { duration_seconds?: number | null }) | null;
          if (!asset) return;
          const isVideo = asset.resource_type === 'video';
          const url = publicMediaUrl(asset, isVideo ? undefined : 900);
          if (!url) return;
          if (!mediaItemsByUrl.has(url)) {
            mediaItemsByUrl.set(url, {
              url,
              type: isVideo ? 'video' : 'image',
              srcSet: isVideo ? '' : responsiveMediaSrcSet(asset) || '',
              alt: entry.alt_text || row.name,
              durationSeconds: asset.duration_seconds ?? null,
              variantId: entry.variant_id || null,
            });
          }
          if (!isVideo && !imagePairsByUrl.has(url)) {
            imagePairsByUrl.set(url, { url, srcSet: responsiveMediaSrcSet(asset) || '', alt: entry.alt_text || row.name });
          }
        });
        const images = [...imagePairsByUrl.values()];
        const media = [...mediaItemsByUrl.values()];
        const PLACEHOLDER_OPTIONS = new Set(['default', 'standard', 'standard set', 'one size', 'free size', 'n/a', 'na']);
        const LEGACY_JEWELLERY_MATRIX_SIZES = new Set(['standard set', 'one size', 'size 6']);
        const availableVariants = variants.filter((v: any) => availability.get(v.id) === true);
        const rawColors = [...new Map(variants.map((variant: any) => [variant.colour, { name: variant.colour, hex: variant.colour_hex || undefined }])).values()] as Product['colors'];
        const rawSizes = [...new Set(variants.map((variant: any) => variant.size))] as string[];
        const isLegacyAutoMatrix =
          resolvedDepartment === 'jewellery' &&
          !row.specifications?.explicitVariants &&
          rawSizes.length > 0 &&
          rawSizes.every((s) => LEGACY_JEWELLERY_MATRIX_SIZES.has(String(s).trim().toLowerCase())) &&
          rawSizes.some((s) => ['standard set', 'one size'].includes(String(s).trim().toLowerCase()));
        const isSingleActiveSku = variants.length <= 1 || availableVariants.length <= 1 || isLegacyAutoMatrix;
        const hasOnlyPlaceholderColor =
          isSingleActiveSku ||
          (rawColors.length <= 1 && (!rawColors[0] || PLACEHOLDER_OPTIONS.has(String(rawColors[0].name).trim().toLowerCase())));
        const hasOnlyPlaceholderSize =
          isSingleActiveSku ||
          (rawSizes.length <= 1 && (!rawSizes[0] || PLACEHOLDER_OPTIONS.has(String(rawSizes[0]).trim().toLowerCase())));
        const isSimpleProduct = isSingleActiveSku;
        const colors = hasOnlyPlaceholderColor ? [] : rawColors;
        const sizes = hasOnlyPlaceholderSize ? [] : rawSizes;
        const collections = (row.collection_products || []).map((entry: any) => entry.collections?.slug);
        return {
          id: row.id, slug: row.slug, name: row.name, description: row.description,
          price: Number(row.price), originalPrice: row.compare_at_price ? Number(row.compare_at_price) : undefined,
          category: mainCategory, department: resolvedDepartment, productType: resolvedDepartment,
          specifications: row.specifications || {},
          ages: ageNames, sizes, colors, isSimpleProduct,
          images: images.map((image) => image.url), imageSrcSets: images.map((image) => image.srcSet), imageAltTexts: images.map((image) => image.alt),
          media,
          fabric: row.fabric_composition || row.material || '', material: row.material || '', care: row.care_instructions || '',
          sizeMeasurements: row.size_measurements || '',
          tags: row.tags || [], isNew: collections.includes('new-arrivals'), isBestseller: collections.includes('bestsellers'),
          collections,
          variants: variants.map((variant: any) => ({ id: variant.id, sku: variant.sku, size: variant.size, colour: variant.colour, price: Number(variant.price_override ?? row.price), available: availability.get(variant.id) === true })),
          inStock: variants.some((variant: any) => availability.get(variant.id) === true),
        } as Product;
      }).filter((product: Product) => {
        const isKids = (product.department || product.productType || 'kids') === 'kids';
        const hasBaseValidations =
          product.price > 0 &&
          product.category &&
          product.images.length > 0 &&
          product.variants?.length &&
          product.variants.every((variant) => variant.sku.trim() && variant.size.trim() && variant.colour.trim()) &&
          product.description.trim();

        if (!hasBaseValidations) return false;
        if (isKids) {
          return product.ages.length > 0 && product.fabric.trim() && product.care.trim();
        }
        return true;
      });

      const allCategories = categoryResponse.data || [];
      const ages = allCategories.filter((category: any) => category.kind === 'age').map((category: any) => {
        const launchAge = resolveLaunchAge(category.name);
        return {
          id: category.name, label: launchAge?.label || category.name, range: launchAge?.range || '',
          image: category.image_asset ? publicMediaUrl(category.image_asset as RawAsset, 600) : launchAge?.image || '',
          description: category.description || launchAge?.introduction || '',
        };
      }) as AgeInfo[];
      const categories = allCategories.filter((category: any) => category.kind === 'product').map((category: any) => {
        const launchCat = resolveLaunchCategory(category.slug) || resolveLaunchCategory(category.name);
        return {
          id: category.name,
          name: launchCat?.label || category.name,
          image: category.image_asset ? publicMediaUrl(category.image_asset as RawAsset, 700) : (launchCat?.image || ''),
          description: category.description || launchCat?.introduction || '',
          span: 'normal',
          department: ((category as any).department || launchCat?.department || 'kids') as Department,
          kind: 'product' as const,
        };
      }) as CategoryInfo[];
      const heroData = heroResponse.data;
      const desktopAsset = Array.isArray(heroData?.desktop) ? heroData.desktop[0] : heroData?.desktop;
      const mobileAsset = Array.isArray(heroData?.mobile) ? heroData.mobile[0] : heroData?.mobile;
      const hero = heroData ? {
        heading: heroData.heading || '', body: heroData.body || '',
        image: desktopAsset ? publicMediaUrl(desktopAsset as RawAsset, 1400) : '',
        mobileImage: mobileAsset ? publicMediaUrl(mobileAsset as RawAsset, 800) : '',
        ctaLabel: heroData.cta_label || '', ctaHref: heroData.cta_href || '',
      } : null;
      const collections = collectionResponse.error ? [] : (collectionResponse.data || []).map((row: any) => {
        const cover = Array.isArray(row.cover) ? row.cover[0] : row.cover;
        return { id: row.id, name: row.name, slug: row.slug, description: row.description, image: cover ? publicMediaUrl(cover as RawAsset, 800) : '' };
      });
      const payload: CatalogResult = { products, hasPublishedRecords: rows.length > 0, ages, categories, collections, hero, loading: false, error: null };
      cachedCatalog = { data: payload, fetchedAt: Date.now() };
      return payload;
    }
    if (!inflightCatalogPromise) {
      inflightCatalogPromise = fetchCatalog().finally(() => {
        inflightCatalogPromise = null;
      });
    }
    void inflightCatalogPromise
      .then((payload) => {
        if (!cancelled) setResult(payload);
      })
      .catch((cause) => {
        if (!cancelled) setResult({ products: [], hasPublishedRecords: false, ages: [], categories: [], collections: [], hero: null, loading: false, error: cause instanceof Error ? cause.message : 'The store catalogue could not be loaded.' });
      });
    return () => { cancelled = true; };
  }, []);

  return result;
}

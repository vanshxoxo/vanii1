import { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import {
  Heart,
  Minus,
  Plus,
  ShoppingBag,
  Ruler,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ArrowRight,
  ShieldCheck,
  Truck,
  RotateCcw,
  Share2,
  Check,
  Copy,
  Maximize2,
  X,
  Zap,
  MapPin,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { formatINR } from '../data';
import { usePublicStoreSettings } from '../lib/storeSettings';
import { usePageMeta } from '../lib/seo';
import { useCatalog } from '../lib/catalog';
import { useStore } from '../useStore';
import type { Department } from '../types';
import Button from '../components/Button';
import Breadcrumbs from '../components/ui';
import ProductCard from '../components/ProductCard';
import Reveal from '../components/Reveal';
import { resolveDepartment } from '../data/storeNavigation';
import { useAccessibleDialog } from '../lib/useAccessibleDialog';

export default function ProductPage() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const { products, loading: catalogLoading } = useCatalog();
  const product = products.find((item) => item.slug === slug);

  const { addToCart, toggleWishlist, isWishlisted } = useStore();

  const [activeImage, setActiveImage] = useState(0);
  const [selectedColor, setSelectedColor] = useState<string | null>(null);
  const [selectedSize, setSelectedSize] = useState<string | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [errors, setErrors] = useState<{ color?: string; size?: string }>({});
  const [openSection, setOpenSection] = useState<string | null>('description');
  const [addedFeedback, setAddedFeedback] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [etaPin, setEtaPin] = useState('');
  const [etaLoading, setEtaLoading] = useState(false);
  const [etaResult, setEtaResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [recentSlugs, setRecentSlugs] = useState<string[]>([]);
  const [touchStartX, setTouchStartX] = useState<number | null>(null);
  const lightboxRef = useRef<HTMLDivElement>(null);
  const lightboxCloseRef = useRef<HTMLButtonElement>(null);
  const closeLightbox = useCallback(() => setLightboxOpen(false), []);
  useAccessibleDialog(lightboxOpen, lightboxRef, closeLightbox, lightboxCloseRef);
  const { freeShippingThreshold } = usePublicStoreSettings();

  const canonicalPath = product ? `/product/${product.slug}` : '/shop';
  const canonicalUrl = `https://www.vjcollection.com${canonicalPath}`;

  usePageMeta(
    product ? `${product.name} | VJ Collection` : 'Product Details | VJ Collection',
    product?.description ? product.description.slice(0, 155) : 'Explore curated creations at VJ Collection.',
    product
      ? {
          canonicalPath,
          image: product.images[0],
          type: 'product',
          structuredData: [
            {
              '@context': 'https://schema.org',
              '@type': 'Product',
              name: product.name,
              image: product.images,
              description: product.description,
              brand: { '@type': 'Brand', name: 'VJ Collection' },
              offers: {
                '@type': 'Offer',
                url: canonicalUrl,
                priceCurrency: 'INR',
                price: product.price,
                availability: product.inStock
                  ? 'https://schema.org/InStock'
                  : 'https://schema.org/OutOfStock',
              },
            },
            {
              '@context': 'https://schema.org',
              '@type': 'BreadcrumbList',
              itemListElement: [
                { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://www.vjcollection.com/' },
                { '@type': 'ListItem', position: 2, name: 'Shop', item: 'https://www.vjcollection.com/shop' },
                { '@type': 'ListItem', position: 3, name: product.name, item: canonicalUrl },
              ],
            },
          ],
        }
      : undefined
  );

  useEffect(() => {
    setMounted(true);
    setActiveImage(0);
    setSelectedColor(null);
    setSelectedSize(null);
    setQuantity(1);
    setErrors({});
    setLightboxOpen(false);
    setShareOpen(false);
    setEtaResult(null);
    if (slug) {
      try {
        const stored: string[] = JSON.parse(localStorage.getItem('vj_recently_viewed') || '[]');
        setRecentSlugs(stored.filter((s) => s !== slug));
        const updated = [slug, ...stored.filter((s) => s !== slug)].slice(0, 6);
        localStorage.setItem('vj_recently_viewed', JSON.stringify(updated));
      } catch {
        // ignore storage errors
      }
    }
  }, [slug]);

  if (!product && catalogLoading) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-28 text-center text-sm text-espresso-light">
        Loading product details…
      </div>
    );
  }

  if (!product) {
    return (
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-24 text-center">
        <h1 className="font-serif text-3xl text-espresso mb-4">Piece Currently Unavailable</h1>
        <p className="text-sm text-espresso-soft mb-6">
          This piece is not currently published in the catalog.
        </p>
        <Button variant="forest" onClick={() => navigate('/shop')}>
          Browse All Collections
        </Button>
      </div>
    );
  }

  const productDept: Department = (product.department || product.productType || 'kids') as Department;
  const deptInfo = resolveDepartment(productDept);
  const specs = product.specifications;

  const wished = isWishlisted(product.id);
  const deptProducts = products.filter((p) => (p.department || p.productType || 'kids') === productDept);
  const related = deptProducts
    .filter((item) => item.id !== product.id && item.category === product.category)
    .concat(deptProducts.filter((item) => item.id !== product.id && item.category !== product.category))
    .slice(0, 4);

  const hasDiscount = product.originalPrice && product.originalPrice > product.price;

  const availableDefaultColor = product.colors.find((color) =>
    product.variants?.some((variant) => variant.colour === color.name && variant.available)
  )?.name;
  const chosenColor = selectedColor || availableDefaultColor || product.colors[0]?.name || product.variants?.[0]?.colour || 'Default';
  const availableDefaultSize = product.sizes.find((size) =>
    product.variants?.some(
      (variant) => variant.size === size && (!chosenColor || variant.colour === chosenColor) && variant.available
    )
  );
  const chosenSize = selectedSize || availableDefaultSize || product.sizes[0] || product.variants?.[0]?.size || 'Standard';
  const selectedVariant =
    product.variants?.find((variant) => variant.colour === chosenColor && variant.size === chosenSize) ||
    product.variants?.[0];
  const displayPrice = selectedVariant?.price ?? product.price;

  const activeAvailableVariants = (product.variants || []).filter((v) => v.available !== false);
  const isSinglePurchasableSku = (product.variants?.length ?? 0) <= 1 || activeAvailableVariants.length <= 1;
  const showColorSelector = !isSinglePurchasableSku && !product.isSimpleProduct && product.colors.length > 1;
  const showSizeSelector = !isSinglePurchasableSku && !product.isSimpleProduct && product.sizes.length > 1;

  const switchMediaForVariant = (nextColor?: string | null, nextSize?: string | null) => {
    if (!product.media?.length || !product.variants?.length) return;
    const match = product.variants.find(
      (v) => v.colour === (nextColor || chosenColor) && v.size === (nextSize || chosenSize)
    );
    if (!match) return;
    const mediaIdx = product.media.findIndex((m) => m.variantId === match.id);
    if (mediaIdx >= 0) setActiveImage(mediaIdx);
  };

  const isJewellery = productDept === 'jewellery';
  const isWomenSuits = productDept === 'women_suits';
  const isHomeTextiles = productDept === 'home_textiles';
  const isKids = productDept === 'kids' || !productDept;

  const sizeLabel = isJewellery
    ? product.category.toLowerCase().includes('ring') || specs?.jewellery?.ringSize
      ? 'Ring Size'
      : 'Size'
    : isWomenSuits
      ? 'Suit Cut / Length'
      : isHomeTextiles
        ? 'Bed Size / Dimensions'
        : 'Size';

  const validateAndAdd = () => {
    const newErrors: { color?: string; size?: string } = {};
    if (product.colors.length > 1 && !selectedColor) {
      newErrors.color = 'Please select a colour option';
    }
    if (product.sizes.length > 1 && !selectedSize) {
      newErrors.size = `Please select a ${sizeLabel.toLowerCase()}`;
    }
    if (product.variants?.length && (!selectedVariant || !selectedVariant.available)) {
      newErrors.size = 'This option combination is currently unavailable';
    }
    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return false;
    }

    addToCart({
      productId: product.id,
      slug: product.slug,
      name: product.name,
      price: displayPrice,
      image: product.images[0],
      color: chosenColor,
      size: chosenSize,
      quantity,
      variantId: selectedVariant?.id,
    });
    return true;
  };

  const handleAddToCart = () => {
    if (!validateAndAdd()) return;
    setAddedFeedback(true);
    setTimeout(() => setAddedFeedback(false), 2200);
  };

  const handleBuyNow = () => {
    if (!validateAndAdd()) return;
    navigate('/checkout');
  };

  const handleShare = async () => {
    const shareText = `Discover ${product.name} at VJ Collection.`;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: product.name, text: shareText, url: canonicalUrl });
        return;
      } catch {
        // Fallback to share menu if user cancels or Web Share rejects
      }
    }
    setShareOpen((prev) => !prev);
  };

  const handleCopyShareLink = async () => {
    try {
      await navigator.clipboard.writeText(canonicalUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleCheckPincode = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPin = etaPin.trim();
    if (!/^\d{6}$/.test(cleanPin)) {
      setEtaResult({ ok: false, text: 'Enter a valid 6-digit Indian PIN code.' });
      return;
    }
    if (!supabase) {
      setEtaResult({ ok: false, text: 'Delivery estimate is currently unavailable.' });
      return;
    }
    setEtaLoading(true);
    setEtaResult(null);
    try {
      const { data, error } = await supabase.functions.invoke('shiprocket', {
        body: { action: 'serviceability', pincode: cleanPin, weight_kg: 0.5, cod: false },
      });
      if (error || !data?.serviceable || !data?.recommended_courier) {
        setEtaResult({
          ok: false,
          text: data?.message || `Delivery is not currently serviceable to PIN ${cleanPin}.`,
        });
      } else {
        const c = data.recommended_courier;
        setEtaResult({
          ok: true,
          text: `Deliverable via ${c.name} · Est. ${c.estimated_delivery_days} day(s)${c.etd ? ` (${c.etd})` : ''}`,
        });
      }
    } catch {
      setEtaResult({ ok: false, text: 'Could not check serviceability right now. Please try again.' });
    } finally {
      setEtaLoading(false);
    }
  };

  const fadeInStyle = (delay: number) => ({
    opacity: mounted ? 1 : 0,
    transform: mounted ? 'translateY(0)' : 'translateY(16px)',
    transition: `all 0.5s ease-out ${delay}s`,
  });

  return (
    <div className="min-h-screen pb-24 lg:pb-16 bg-[#F6F2E9]">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-6 lg:py-8">
        {/* Breadcrumb Hierarchy */}
        <Breadcrumbs
          items={[
            { label: 'Home', href: '/' },
            { label: 'Shop', href: '/shop' },
            ...(deptInfo ? [{ label: deptInfo.brand, href: deptInfo.landingPath }] : []),
            { label: product.category, href: `/shop?department=${productDept}&category=${encodeURIComponent(product.category)}` },
            { label: product.name },
          ]}
        />

        <div className="mt-5 grid lg:grid-cols-12 gap-8 lg:gap-10 items-start">
          {/* Left: Gallery Column (sticky on desktop, zero stretched empty space) */}
          <div
            className="lg:col-span-7 lg:sticky lg:top-28 flex flex-col-reverse sm:flex-row gap-4 items-start focus:outline-none"
            style={fadeInStyle(0)}
            tabIndex={0}
            aria-label="Product gallery — use Left and Right arrow keys to browse media"
            onTouchStart={(e) => setTouchStartX(e.touches[0]?.clientX ?? null)}
            onTouchEnd={(e) => {
              if (touchStartX === null) return;
              const endX = e.changedTouches[0]?.clientX ?? touchStartX;
              const diff = touchStartX - endX;
              const count = product.media?.length || product.images.length;
              if (count > 1 && Math.abs(diff) > 40) {
                setActiveImage((i) => (diff > 0 ? (i + 1) % count : (i - 1 + count) % count));
              }
              setTouchStartX(null);
            }}
            onKeyDown={(e) => {
              const count = product.media?.length || product.images.length;
              if (count <= 1) return;
              if (e.key === 'ArrowRight') {
                e.preventDefault();
                setActiveImage((i) => (i + 1) % count);
              } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                setActiveImage((i) => (i - 1 + count) % count);
              }
            }}
          >
            {/* Thumbnails */}
            {(() => {
              const galleryMedia =
                product.media && product.media.length > 0
                  ? product.media
                  : product.images.map((url, idx) => ({
                      url,
                      type: 'image' as const,
                      srcSet: product.imageSrcSets?.[idx] || '',
                      alt: product.imageAltTexts?.[idx] || `${product.name} view ${idx + 1}`,
                    }));
              return (
                <>
                  {galleryMedia.length > 1 && (
                    <div className="flex sm:flex-col gap-2.5 overflow-x-auto no-scrollbar sm:overflow-visible shrink-0">
                      {galleryMedia.map((item, i) => (
                        <button
                          key={i}
                          onClick={() => setActiveImage(i)}
                          className={`relative h-20 w-16 sm:h-24 sm:w-20 rounded-xl overflow-hidden border-2 transition-all duration-200 ${
                            activeImage === i
                              ? 'border-forest scale-105 shadow-xs'
                              : 'border-transparent opacity-60 hover:opacity-100 bg-white'
                          }`}
                        >
                          {item.type === 'video' ? (
                            <>
                              <video
                                src={item.url}
                                muted
                                playsInline
                                preload="metadata"
                                className="h-full w-full object-cover bg-black"
                              />
                              <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1.5 py-0.5 text-[9px] font-bold text-white uppercase">
                                Video
                              </span>
                            </>
                          ) : (
                            <img
                              src={item.url}
                              alt={item.alt || `${product.name} view ${i + 1}`}
                              className="h-full w-full object-cover"
                            />
                          )}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Main Stage Media */}
                  <div className="flex-1 self-start w-full relative overflow-hidden rounded-3xl bg-white border border-espresso/10 shadow-xs group">
                    <div
                      className={`aspect-[4/5] relative bg-linen ${
                        galleryMedia[activeImage]?.type !== 'video' ? 'cursor-zoom-in' : ''
                      }`}
                      onClick={() => {
                        if (galleryMedia[activeImage]?.type !== 'video') setLightboxOpen(true);
                      }}
                    >
                      {galleryMedia.map((item, i) =>
                        item.type === 'video' ? (
                          <video
                            key={i}
                            src={item.url}
                            controls
                            playsInline
                            preload="metadata"
                            className={`absolute inset-0 h-full w-full object-contain bg-black transition-opacity duration-500 ${
                              activeImage === i ? 'opacity-100 z-10' : 'opacity-0 pointer-events-none'
                            }`}
                          />
                        ) : (
                          <img
                            key={i}
                            src={item.url}
                            srcSet={item.srcSet || undefined}
                            sizes="(max-width: 1024px) 100vw, 55vw"
                            alt={item.alt || product.name}
                            className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-500 ${
                              activeImage === i ? 'opacity-100' : 'opacity-0 pointer-events-none'
                            }`}
                          />
                        )
                      )}
                    </div>

              {/* Department Tag on Image */}
              {deptInfo && (
                <span
                  className="absolute top-4 left-4 z-20 rounded-full px-3 py-1 text-[10px] font-semibold uppercase tracking-wider backdrop-blur-md shadow-xs"
                  style={{
                    backgroundColor: 'rgba(255, 255, 255, 0.94)',
                    color: deptInfo.accentText,
                    border: `1px solid ${deptInfo.accentBorder}`,
                  }}
                >
                  {deptInfo.brand}
                </span>
              )}

              {/* Zoom & Prev/Next Controls */}
              {galleryMedia[activeImage]?.type !== 'video' && (
                <button
                  type="button"
                  onClick={() => setLightboxOpen(true)}
                  aria-label="Open full-screen image viewer"
                  className="absolute top-4 right-4 z-20 h-9 w-9 rounded-full bg-white/90 text-espresso border border-espresso/10 flex items-center justify-center shadow-xs hover:bg-white transition"
                >
                  <Maximize2 size={15} />
                </button>
              )}
              {galleryMedia.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() => setActiveImage((i) => (i - 1 + galleryMedia.length) % galleryMedia.length)}
                    aria-label="Previous image"
                    className="absolute left-3 top-1/2 -translate-y-1/2 z-20 h-9 w-9 rounded-full bg-white/90 text-espresso border border-espresso/10 flex items-center justify-center shadow-xs opacity-90 hover:bg-white transition"
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveImage((i) => (i + 1) % galleryMedia.length)}
                    aria-label="Next image"
                    className="absolute right-3 top-1/2 -translate-y-1/2 z-20 h-9 w-9 rounded-full bg-white/90 text-espresso border border-espresso/10 flex items-center justify-center shadow-xs opacity-90 hover:bg-white transition"
                  >
                    <ChevronRight size={16} />
                  </button>
                </>
              )}
                  </div>
                </>
              );
            })()}
          </div>

          {/* Right: Sticky Information Column */}
          <div className="lg:col-span-5 flex flex-col gap-4 lg:py-1">
            <div style={fadeInStyle(0.08)}>
              <div className="flex items-center gap-2 mb-2">
                <span className="text-[11px] font-semibold uppercase tracking-[0.24em] text-terracotta">
                  {deptInfo?.brand || 'VJ Collection'}
                </span>
                <span className="text-espresso-light">&middot;</span>
                <span className="text-[11px] font-medium uppercase tracking-wider text-espresso-light">
                  {product.category}
                </span>
              </div>

              <h1 className="font-serif text-3xl sm:text-4xl font-light text-espresso leading-tight">
                {product.name}
              </h1>

              {/* Pricing Display */}
              <div className="mt-4 flex items-baseline gap-3">
                <span className="text-2xl sm:text-3xl font-semibold text-espresso">
                  {formatINR(displayPrice)}
                </span>
                {hasDiscount && (
                  <>
                    <span className="text-base text-espresso-light line-through">
                      {formatINR(product.originalPrice!)}
                    </span>
                    <span className="text-xs font-semibold text-terracotta px-2 py-0.5 rounded-full bg-terracotta-soft">
                      Save {formatINR(product.originalPrice! - product.price)}
                    </span>
                  </>
                )}
              </div>
              <p className="mt-1 text-xs text-espresso-light">Inclusive of all taxes &middot; Complimentary insured shipping above {formatINR(freeShippingThreshold)}</p>

              {/* Real Availability & SKU Indicator */}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {product.inStock && (!selectedVariant || selectedVariant.available) ? (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                    <span className="h-2 w-2 rounded-full bg-emerald-600 animate-pulse" />
                    In Stock · Ready for Insured Pan-India Dispatch
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-espresso/10 text-espresso border border-espresso/20">
                    <span className="h-2 w-2 rounded-full bg-espresso/60" />
                    Out of Stock · Restocking Soon
                  </span>
                )}
              </div>
            </div>

            {/* Colour Selector (only when product has multiple colour/finish variants) */}
            {showColorSelector && (
            <div style={fadeInStyle(0.14)} className="pt-2 border-t border-espresso/8">
              <label className="text-xs font-semibold uppercase tracking-wider text-espresso block mb-2.5">
                Colour{' '}
                {chosenColor && <span className="text-espresso-soft font-normal">&middot; {chosenColor}</span>}
              </label>

              <div className="flex flex-wrap gap-2.5">
                {product.colors.map((color) => {
                  const disabled =
                    Boolean(product.variants?.length) &&
                    !product.variants?.some((variant) => variant.colour === color.name && variant.available);
                  return (
                    <button
                      key={color.name}
                      disabled={disabled}
                      onClick={() => {
                        setSelectedColor(color.name);
                        let nextSize = selectedSize;
                        if (
                          selectedSize &&
                          product.variants?.length &&
                          !product.variants.some(
                            (variant) => variant.colour === color.name && variant.size === selectedSize && variant.available
                          )
                        ) {
                          setSelectedSize(null);
                          nextSize = null;
                        }
                        switchMediaForVariant(color.name, nextSize);
                        setErrors((prev) => ({ ...prev, color: undefined }));
                      }}
                      aria-label={color.name}
                      className={`relative h-9 w-9 rounded-full border-2 transition-all duration-200 ${
                        chosenColor === color.name
                          ? 'border-forest ring-2 ring-forest/25 scale-110 shadow-xs'
                          : 'border-espresso/15 hover:border-espresso/40 hover:scale-105'
                      } ${disabled ? 'cursor-not-allowed opacity-30' : ''}`}
                      style={{ backgroundColor: color.hex || '#E5E5E5' }}
                      title={color.name}
                    />
                  );
                })}
              </div>
              {errors.color && <p className="mt-1.5 text-xs text-terracotta animate-slide-down">{errors.color}</p>}
            </div>
            )}

            {/* Size Selector (only when product has multiple size/dimension variants) */}
            {showSizeSelector && (
            <div style={fadeInStyle(0.18)} className="pt-2 border-t border-espresso/8">
              <div className="flex items-center justify-between mb-2.5">
                <label className="text-xs font-semibold uppercase tracking-wider text-espresso">
                  {sizeLabel}{' '}
                  {chosenSize && <span className="text-espresso-soft font-normal">&middot; {chosenSize}</span>}
                </label>
                {isKids && (
                  <Link
                    to="/size-guide"
                    className="flex items-center gap-1.5 text-xs text-terracotta hover:text-espresso transition-colors font-medium"
                  >
                    <Ruler size={13} /> Size Guide
                  </Link>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                {product.sizes.map((size) => {
                  const disabled =
                    Boolean(product.variants?.length) &&
                    !product.variants?.some(
                      (variant) => variant.size === size && (!chosenColor || variant.colour === chosenColor) && variant.available
                    );
                  return (
                    <button
                      key={size}
                      disabled={disabled}
                      onClick={() => {
                        setSelectedSize(size);
                        switchMediaForVariant(chosenColor, size);
                        setErrors((prev) => ({ ...prev, size: undefined }));
                      }}
                      className={`min-w-[3.25rem] px-3.5 py-2 text-xs font-semibold uppercase tracking-wider rounded-xl border transition-all duration-200 ${
                        chosenSize === size
                          ? 'border-forest bg-forest text-ivory shadow-xs scale-105'
                          : 'border-espresso/15 text-espresso hover:border-espresso bg-white'
                      } ${disabled ? 'cursor-not-allowed opacity-30 line-through' : ''}`}
                    >
                      {size}
                    </button>
                  );
                })}
              </div>
              {errors.size && <p className="mt-1.5 text-xs text-terracotta animate-slide-down">{errors.size}</p>}
            </div>
            )}

            {/* Quantity Stepper */}
            <div style={fadeInStyle(0.22)} className="pt-2 border-t border-espresso/8">
              <label className="text-xs font-semibold uppercase tracking-wider text-espresso block mb-2">
                Quantity
              </label>
              <div className="inline-flex items-center border border-espresso/15 rounded-xl bg-white shadow-2xs">
                <button
                  onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                  aria-label="Decrease quantity"
                  className="p-2.5 text-espresso hover:text-terracotta disabled:opacity-30 transition-all active:scale-90"
                  disabled={quantity <= 1}
                >
                  <Minus size={15} />
                </button>
                <span className="px-4 text-xs font-semibold tabular-nums text-espresso">{quantity}</span>
                <button
                  onClick={() => setQuantity((q) => q + 1)}
                  aria-label="Increase quantity"
                  className="p-2.5 text-espresso hover:text-terracotta transition-all active:scale-90"
                  disabled={quantity >= 99}
                >
                  <Plus size={15} />
                </button>
              </div>
            </div>

            {/* Primary Action Buttons */}
            <div className="space-y-2.5 pt-2" style={fadeInStyle(0.26)}>
              <div className="grid grid-cols-2 gap-2.5">
                <Button
                  variant="forest"
                  size="lg"
                  magnetic
                  className="w-full group py-3.5 rounded-full shadow-sm"
                  onClick={handleAddToCart}
                  disabled={!product.inStock || (Boolean(product.variants?.length) && !selectedVariant?.available)}
                >
                  <ShoppingBag size={18} className={addedFeedback ? 'animate-wiggle' : ''} />
                  <span>
                    {!product.inStock || (Boolean(product.variants?.length) && !selectedVariant?.available)
                      ? 'Out of Stock'
                      : addedFeedback
                      ? 'Added to Bag!'
                      : 'Add to Bag'}
                  </span>
                </Button>
                <Button
                  variant="primary"
                  size="lg"
                  className="w-full py-3.5 rounded-full shadow-sm"
                  onClick={handleBuyNow}
                  disabled={!product.inStock || (Boolean(product.variants?.length) && !selectedVariant?.available)}
                >
                  <Zap size={16} />
                  <span>Buy Now</span>
                </Button>
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => toggleWishlist(product.id, product.name)}
                  aria-label={wished ? 'Remove from wishlist' : 'Add to wishlist'}
                  className={`flex-1 inline-flex h-11 items-center justify-center gap-2 rounded-full border text-xs font-semibold uppercase tracking-wider transition-all duration-300 ${
                    wished
                      ? 'border-terracotta bg-terracotta text-white shadow-xs'
                      : 'border-espresso/15 bg-white text-espresso hover:border-espresso'
                  }`}
                >
                  <Heart size={16} fill={wished ? 'currentColor' : 'none'} className={wished ? 'animate-wiggle' : ''} />
                  <span>{wished ? 'Saved to Wishlist' : 'Wishlist'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShareOpen((prev) => !prev)}
                  aria-label="Share product"
                  aria-expanded={shareOpen}
                  className="flex-1 inline-flex h-11 items-center justify-center gap-2 rounded-full border border-espresso/15 bg-white text-espresso text-xs font-semibold uppercase tracking-wider hover:border-espresso transition-all"
                >
                  <Share2 size={16} />
                  <span>Share</span>
                </button>
              </div>

              {shareOpen && (
                <div className="rounded-2xl bg-white border border-espresso/12 p-3.5 shadow-sm flex flex-wrap items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => void handleCopyShareLink()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-linen text-espresso font-medium hover:bg-espresso/10 transition"
                  >
                    {copiedLink ? <Check size={13} className="text-forest" /> : <Copy size={13} />}
                    <span>{copiedLink ? 'Link copied' : 'Copy Link'}</span>
                  </button>
                  {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
                    <button
                      type="button"
                      onClick={() => void handleShare()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-espresso text-ivory font-medium hover:bg-espresso/90 transition"
                    >
                      <Share2 size={13} />
                      <span>Device Share</span>
                    </button>
                  )}
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(`Discover ${product.name} at VJ Collection. ${canonicalUrl}`)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="px-3 py-1.5 rounded-xl bg-emerald-50 text-emerald-800 font-medium hover:bg-emerald-100 transition"
                  >
                    WhatsApp
                  </a>
                  <a
                    href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(canonicalUrl)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="px-3 py-1.5 rounded-xl bg-blue-50 text-blue-800 font-medium hover:bg-blue-100 transition"
                  >
                    Facebook
                  </a>
                  <a
                    href={`https://pinterest.com/pin/create/button/?url=${encodeURIComponent(canonicalUrl)}&media=${encodeURIComponent(product.images[0] || '')}&description=${encodeURIComponent(`Discover ${product.name} at VJ Collection.`)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="px-3 py-1.5 rounded-xl bg-rose-50 text-rose-800 font-medium hover:bg-rose-100 transition"
                  >
                    Pinterest
                  </a>
                  <a
                    href={`mailto:?subject=${encodeURIComponent(`${product.name} | VJ Collection`)}&body=${encodeURIComponent(`Discover ${product.name} at VJ Collection: ${canonicalUrl}`)}`}
                    className="px-3 py-1.5 rounded-xl bg-linen text-espresso font-medium hover:bg-espresso/10 transition"
                  >
                    Email
                  </a>
                </div>
              )}
            </div>

            {/* Live Shiprocket Delivery Estimate */}
            <form onSubmit={(e) => void handleCheckPincode(e)} className="rounded-2xl bg-white p-4 border border-espresso/10 space-y-2.5 shadow-xs">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-espresso flex items-center gap-1.5">
                <MapPin size={13} className="text-terracotta" />
                Check Delivery Estimate
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={etaPin}
                  onChange={(e) => setEtaPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="Enter 6-digit PIN code"
                  className="flex-1 px-3 py-2 text-xs rounded-xl bg-linen border border-espresso/15 focus:outline-none focus:border-espresso"
                />
                <button
                  type="submit"
                  disabled={etaLoading}
                  className="px-4 py-2 rounded-xl bg-espresso text-ivory text-xs font-semibold hover:bg-espresso/90 transition disabled:opacity-50"
                >
                  {etaLoading ? 'Checking…' : 'Check'}
                </button>
              </div>
              {etaResult && (
                <p className={`text-xs font-medium ${etaResult.ok ? 'text-forest' : 'text-terracotta'}`}>
                  {etaResult.text}
                </p>
              )}
            </form>

            {/* Delivery & Trust Highlights */}
            <div className="rounded-2xl bg-white p-4 border border-espresso/10 space-y-2.5 text-xs text-espresso-soft shadow-xs">
              <div className="flex items-center gap-2.5">
                <Truck size={15} className="text-forest shrink-0" />
                <span>Complimentary Pan-India Insured Dispatch on orders above {formatINR(freeShippingThreshold)}.</span>
              </div>
              <div className="flex items-center gap-2.5">
                <ShieldCheck size={15} className="text-forest shrink-0" />
                <span>100% genuine certified {deptInfo?.brand || 'artisan'} quality.</span>
              </div>
              <div className="flex items-center gap-2.5">
                <RotateCcw size={15} className="text-forest shrink-0" />
                <span>Transparent exchanges and dedicated WhatsApp client concierge.</span>
              </div>
            </div>

            {/* Dynamic Product Specification Accordions */}
            <div className="border-t border-espresso/10 pt-2" style={fadeInStyle(0.32)}>
              {/* Product Narrative / Description */}
              <Accordion
                title="Product Narrative & Details"
                isOpen={openSection === 'description'}
                onToggle={() => setOpenSection(openSection === 'description' ? null : 'description')}
              >
                <p className="text-xs sm:text-sm text-espresso-soft leading-relaxed">{product.description}</p>
              </Accordion>

              {/* Jewellery Specifications */}
              {isJewellery && (specs?.jewellery || product.fabric || product.care) && (
                <Accordion
                  title="Jewellery Specifications & Plating"
                  isOpen={openSection === 'jewellery-specs'}
                  onToggle={() => setOpenSection(openSection === 'jewellery-specs' ? null : 'jewellery-specs')}
                >
                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3 text-xs">
                    {(specs?.jewellery?.material || product.fabric) && (
                      <div>
                        <dt className="font-semibold uppercase tracking-wider text-espresso-light">Base Material</dt>
                        <dd className="font-medium text-espresso mt-0.5">{specs?.jewellery?.material || product.fabric}</dd>
                      </div>
                    )}
                    {specs?.jewellery?.plating && (
                      <div>
                        <dt className="font-semibold uppercase tracking-wider text-espresso-light">Plating / Finish</dt>
                        <dd className="font-medium text-espresso mt-0.5">{specs.jewellery.plating}</dd>
                      </div>
                    )}
                    {specs?.jewellery?.pieceCount && (
                      <div>
                        <dt className="font-semibold uppercase tracking-wider text-espresso-light">Set Pieces</dt>
                        <dd className="font-medium text-espresso mt-0.5">{specs.jewellery.pieceCount} Pieces Included</dd>
                      </div>
                    )}
                    {specs?.jewellery?.setContents && (
                      <div className="sm:col-span-2">
                        <dt className="font-semibold uppercase tracking-wider text-espresso-light">Contents</dt>
                        <dd className="font-medium text-espresso mt-0.5">{specs.jewellery.setContents}</dd>
                      </div>
                    )}
                    {specs?.jewellery?.earringType && (
                      <div>
                        <dt className="font-semibold uppercase tracking-wider text-espresso-light">Earring Style</dt>
                        <dd className="font-medium text-espresso mt-0.5">{specs.jewellery.earringType}</dd>
                      </div>
                    )}
                    {specs?.jewellery?.closureType && (
                      <div>
                        <dt className="font-semibold uppercase tracking-wider text-espresso-light">Closure Type</dt>
                        <dd className="font-medium text-espresso mt-0.5">{specs.jewellery.closureType}</dd>
                      </div>
                    )}
                    {specs?.jewellery?.ringSize && (
                      <div>
                        <dt className="font-semibold uppercase tracking-wider text-espresso-light">Ring Fit</dt>
                        <dd className="font-medium text-espresso mt-0.5">
                          {specs.jewellery.ringSize} ({specs.jewellery.isAdjustable ? 'Adjustable Size' : 'Fixed Size'})
                        </dd>
                      </div>
                    )}
                    {(specs?.jewellery?.care || product.care) && (
                      <div className="sm:col-span-2 pt-2 border-t border-espresso/6">
                        <dt className="font-semibold uppercase tracking-wider text-espresso-light">Care & Handling</dt>
                        <dd className="text-espresso-soft mt-0.5 leading-relaxed">{specs?.jewellery?.care || product.care}</dd>
                      </div>
                    )}
                  </dl>
                </Accordion>
              )}

              {/* Women's Unstitched Suits Specifications */}
              {isWomenSuits && (specs?.womenSuits || product.fabric || product.care) && (
                <Accordion
                  title="Fabric Purity & Cut Measurements"
                  isOpen={openSection === 'suits-specs'}
                  onToggle={() => setOpenSection(openSection === 'suits-specs' ? null : 'suits-specs')}
                >
                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3 text-xs">
                    {(specs?.womenSuits?.fabricType || product.fabric) && (
                      <div>
                        <dt className="font-semibold uppercase tracking-wider text-espresso-light">Fabric Quality</dt>
                        <dd className="font-medium text-espresso mt-0.5">{specs?.womenSuits?.fabricType || product.fabric}</dd>
                      </div>
                    )}
                    {specs?.womenSuits?.pattern && (
                      <div>
                        <dt className="font-semibold uppercase tracking-wider text-espresso-light">Weave & Pattern</dt>
                        <dd className="font-medium text-espresso mt-0.5">{specs.womenSuits.pattern}</dd>
                      </div>
                    )}
                    {specs?.womenSuits?.piecesIncluded && (
                      <div>
                        <dt className="font-semibold uppercase tracking-wider text-espresso-light">Suit Pieces</dt>
                        <dd className="font-medium text-espresso mt-0.5">{specs.womenSuits.piecesIncluded}</dd>
                      </div>
                    )}
                    {specs?.womenSuits?.topLength && (
                      <div>
                        <dt className="font-semibold uppercase tracking-wider text-espresso-light">Top (Kurta) Fabric</dt>
                        <dd className="font-medium text-espresso mt-0.5">{specs.womenSuits.topLength} {specs.womenSuits.lengthUnit || 'meters'}</dd>
                      </div>
                    )}
                    {specs?.womenSuits?.bottomLength && (
                      <div>
                        <dt className="font-semibold uppercase tracking-wider text-espresso-light">Bottom Fabric</dt>
                        <dd className="font-medium text-espresso mt-0.5">{specs.womenSuits.bottomLength} {specs.womenSuits.lengthUnit || 'meters'}</dd>
                      </div>
                    )}
                    {specs?.womenSuits?.dupattaIncluded !== undefined && (
                      <div>
                        <dt className="font-semibold uppercase tracking-wider text-espresso-light">Dupatta Included</dt>
                        <dd className="font-medium text-espresso mt-0.5">{specs.womenSuits.dupattaIncluded ? 'Yes' : 'No'}</dd>
                      </div>
                    )}
                    {specs?.womenSuits?.dupattaIncluded && (specs?.womenSuits?.dupattaFabric || specs?.womenSuits?.dupattaLength) && (
                      <div>
                        <dt className="font-semibold uppercase tracking-wider text-espresso-light">Dupatta Specifications</dt>
                        <dd className="font-medium text-espresso mt-0.5">
                          {[specs.womenSuits.dupattaFabric, specs.womenSuits.dupattaLength ? `${specs.womenSuits.dupattaLength} ${specs.womenSuits.dupattaUnit || specs.womenSuits.lengthUnit || 'meters'}` : null].filter(Boolean).join(' · ')}
                        </dd>
                      </div>
                    )}
                    {(specs?.womenSuits?.washCare || product.care) && (
                      <div className="sm:col-span-2 pt-2 border-t border-espresso/6">
                        <dt className="font-semibold uppercase tracking-wider text-espresso-light">Wash & Care</dt>
                        <dd className="text-espresso-soft mt-0.5 leading-relaxed">{specs?.womenSuits?.washCare || product.care}</dd>
                      </div>
                    )}
                  </dl>
                </Accordion>
              )}

              {/* Home Textiles Specifications */}
              {isHomeTextiles && (specs?.homeTextiles || product.fabric || product.care) && (
                <Accordion
                  title="Bedding Dimensions & Specifications"
                  isOpen={openSection === 'textiles-specs'}
                  onToggle={() => setOpenSection(openSection === 'textiles-specs' ? null : 'textiles-specs')}
                >
                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3 text-xs">
                    {specs?.homeTextiles?.productType && (
                      <div>
                        <dt className="font-semibold uppercase tracking-wider text-espresso-light">Product Classification</dt>
                        <dd className="font-medium text-espresso mt-0.5">{specs.homeTextiles.productType}</dd>
                      </div>
                    )}
                    {specs?.homeTextiles?.bedSize && (
                      <div>
                        <dt className="font-semibold uppercase tracking-wider text-espresso-light">Bed Size</dt>
                        <dd className="font-medium text-espresso mt-0.5">{specs.homeTextiles.bedSize}</dd>
                      </div>
                    )}
                    {(specs?.homeTextiles?.length || specs?.homeTextiles?.width) && (
                      <div className="sm:col-span-2">
                        <dt className="font-semibold uppercase tracking-wider text-espresso-light">
                          Dimensions {specs.homeTextiles.unitConfirmed ? '(Confirmed Unit)' : '(Handwritten Specification)'}
                        </dt>
                        <dd className="font-medium text-espresso mt-0.5 flex flex-wrap items-center gap-2">
                          <span>
                            {specs.homeTextiles.length || '90'} &times; {specs.homeTextiles.width || '60'}
                            {specs.homeTextiles.unitConfirmed && specs.homeTextiles.dimensionUnit && specs.homeTextiles.dimensionUnit !== 'pending_confirmation'
                              ? ` ${specs.homeTextiles.dimensionUnit}`
                              : ' (Unit pending owner confirmation)'}
                          </span>
                          {!specs.homeTextiles.unitConfirmed && (
                            <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                              Unit Awaiting Verification
                            </span>
                          )}
                        </dd>
                      </div>
                    )}
                    {(specs?.homeTextiles?.fabric || product.fabric) && (
                      <div>
                        <dt className="font-semibold uppercase tracking-wider text-espresso-light">Fabric Purity</dt>
                        <dd className="font-medium text-espresso mt-0.5">{specs?.homeTextiles?.fabric || product.fabric}</dd>
                      </div>
                    )}
                    {specs?.homeTextiles?.design && (
                      <div>
                        <dt className="font-semibold uppercase tracking-wider text-espresso-light">Design / Print</dt>
                        <dd className="font-medium text-espresso mt-0.5">{specs.homeTextiles.design}</dd>
                      </div>
                    )}
                    {specs?.homeTextiles?.pillowCoversCount !== undefined && (
                      <div>
                        <dt className="font-semibold uppercase tracking-wider text-espresso-light">Pillow Covers</dt>
                        <dd className="font-medium text-espresso mt-0.5">
                          {specs.homeTextiles.pillowCoversCount} Included
                          {specs.homeTextiles.pillowCoverDimensions ? ` (${specs.homeTextiles.pillowCoverDimensions})` : ''}
                        </dd>
                      </div>
                    )}
                    {specs?.homeTextiles?.packQuantity && (
                      <div>
                        <dt className="font-semibold uppercase tracking-wider text-espresso-light">Pack Quantity</dt>
                        <dd className="font-medium text-espresso mt-0.5">{specs.homeTextiles.packQuantity} Pack</dd>
                      </div>
                    )}
                    {specs?.homeTextiles?.closureType && (
                      <div>
                        <dt className="font-semibold uppercase tracking-wider text-espresso-light">Closure Type</dt>
                        <dd className="font-medium text-espresso mt-0.5">{specs.homeTextiles.closureType}</dd>
                      </div>
                    )}
                    {product.care && (
                      <div className="sm:col-span-2 pt-2 border-t border-espresso/6">
                        <dt className="font-semibold uppercase tracking-wider text-espresso-light">Care & Laundering</dt>
                        <dd className="text-espresso-soft mt-0.5 leading-relaxed">{product.care}</dd>
                      </div>
                    )}
                  </dl>
                </Accordion>
              )}

              {/* Kids Clothing Fabric & Measurements */}
              {isKids && (product.fabric || product.care) && (
                <Accordion
                  title="Organic Fabric & Tender Care"
                  isOpen={openSection === 'fabric'}
                  onToggle={() => setOpenSection(openSection === 'fabric' ? null : 'fabric')}
                >
                  <div className="space-y-2 text-xs text-espresso-soft">
                    {product.fabric && (
                      <div>
                        <span className="font-semibold uppercase tracking-wider text-espresso">Fabric: </span>
                        {product.fabric}
                      </div>
                    )}
                    {product.care && (
                      <div>
                        <span className="font-semibold uppercase tracking-wider text-espresso">Care: </span>
                        {product.care}
                      </div>
                    )}
                  </div>
                </Accordion>
              )}

              {isKids && product.sizeMeasurements?.trim() && (
                <Accordion
                  title="Garment Measurements"
                  isOpen={openSection === 'measurements'}
                  onToggle={() => setOpenSection(openSection === 'measurements' ? null : 'measurements')}
                >
                  <p className="whitespace-pre-line text-xs leading-relaxed text-espresso-soft">{product.sizeMeasurements}</p>
                </Accordion>
              )}
            </div>
          </div>
        </div>

        {/* Related Products */}
        {related.length > 0 && (
          <div className="mt-20 lg:mt-28 pt-12 border-t border-espresso/10">
            <Reveal>
              <div className="flex items-end justify-between gap-4 mb-8">
                <div>
                  <span className="text-xs font-semibold uppercase tracking-[0.24em] text-terracotta">Curated Pairings</span>
                  <h2 className="mt-1 font-serif text-2xl lg:text-3xl font-light text-espresso">
                    You May Also <span className="italic font-normal">Admire</span>
                  </h2>
                </div>
                <Link
                  to={`/shop?department=${productDept}&category=${encodeURIComponent(product.category)}`}
                  className="text-xs font-semibold uppercase tracking-wider text-espresso hover:text-forest inline-flex items-center gap-1 transition-colors"
                >
                  <span>More in {product.category}</span>
                  <ArrowRight size={13} />
                </Link>
              </div>
            </Reveal>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 lg:gap-6">
              {related.map((p, i) => (
                <Reveal key={p.id} delay={i * 80}>
                  <ProductCard product={p} />
                </Reveal>
              ))}
            </div>
          </div>
        )}

        {/* Recently Viewed Products */}
        {(() => {
          const recentProducts = recentSlugs
            .map((s) => products.find((p) => p.slug === s))
            .filter((p): p is NonNullable<typeof p> => Boolean(p))
            .slice(0, 4);
          if (recentProducts.length === 0) return null;
          return (
            <div className="mt-16 pt-12 border-t border-espresso/10">
              <div className="mb-8">
                <span className="text-xs font-semibold uppercase tracking-[0.24em] text-espresso-light">Your Browsing History</span>
                <h2 className="mt-1 font-serif text-2xl font-light text-espresso">Recently Viewed</h2>
              </div>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 lg:gap-6">
                {recentProducts.map((p) => (
                  <ProductCard key={p.id} product={p} />
                ))}
              </div>
            </div>
          );
        })()}
      </div>

      {/* Full-Screen Image Lightbox */}
      {lightboxOpen && (
        <div
          ref={lightboxRef}
          role="dialog"
          aria-modal="true"
          aria-label="Full-screen product image viewer"
          tabIndex={-1}
          className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4 focus:outline-none"
          onClick={closeLightbox}
        >
          <button
            ref={lightboxCloseRef}
            type="button"
            onClick={closeLightbox}
            aria-label="Close image viewer"
            className="absolute top-4 right-4 h-10 w-10 rounded-full bg-white/15 text-white hover:bg-white/25 flex items-center justify-center transition"
          >
            <X size={20} />
          </button>
          <img
            src={product.media?.[activeImage]?.url || product.images[activeImage] || product.images[0]}
            alt={product.name}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[88vh] max-w-[92vw] object-contain rounded-xl"
          />
        </div>
      )}

      {/* Mobile Sticky Add to Bag Bar */}
      <div className="fixed bottom-0 left-0 right-0 z-40 lg:hidden bg-[#F6F2E9]/98 backdrop-blur-md border-t border-espresso/12 p-3.5 flex items-center justify-between gap-4 shadow-xl">
        <div className="min-w-0 flex-1">
          <p className="text-[10px] uppercase font-bold text-terracotta truncate">{product.name}</p>
          <p className="text-base font-semibold text-espresso">{formatINR(displayPrice)}</p>
        </div>
        <Button
          variant="forest"
          size="md"
          className="px-6 py-3 text-xs font-semibold uppercase tracking-wider rounded-full shrink-0 shadow-xs"
          onClick={handleAddToCart}
          disabled={Boolean(product.variants?.length) && !product.inStock}
        >
          <span>{addedFeedback ? 'Added!' : 'Add to Bag'}</span>
        </Button>
      </div>
    </div>
  );
}

function Accordion({
  title,
  children,
  isOpen,
  onToggle,
}: {
  title: string;
  children: React.ReactNode;
  isOpen: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="border-b border-espresso/8">
      <button
        onClick={onToggle}
        className="flex w-full items-center justify-between py-4 text-left group"
        aria-expanded={isOpen}
      >
        <span className="text-xs font-semibold uppercase tracking-wider text-espresso group-hover:text-forest transition-colors">
          {title}
        </span>
        <ChevronDown
          size={16}
          className={`text-espresso-light transition-transform duration-300 ${isOpen ? 'rotate-180 text-forest' : ''}`}
        />
      </button>
      <div className={`accordion-content ${isOpen ? 'open' : ''}`}>
        <div>
          <div className="pb-5 pt-1">{children}</div>
        </div>
      </div>
    </div>
  );
}

import { X, Search as SearchIcon, ArrowRight, Sparkles, Gem, Shirt, Home, Baby, Clock } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useStore } from '../useStore';
import { formatINR } from '../data';
import { useCatalog } from '../lib/catalog';
import { useEffect, useMemo, useRef, useState } from 'react';
import { departments, resolveDepartment } from '../data/storeNavigation';
import type { Department } from '../types';
import { useAccessibleDialog } from '../lib/useAccessibleDialog';

export default function SearchOverlay() {
  const { products } = useCatalog();
  const { isSearchOpen, closeSearch } = useStore();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [selectedDept, setSelectedDept] = useState<Department | 'all'>('all');
  const [recentSearches, setRecentSearches] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('vj_recent_searches');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useAccessibleDialog(isSearchOpen, dialogRef, closeSearch, inputRef);

  const saveRecentSearch = (term: string) => {
    const trimmed = term.trim();
    if (!trimmed) return;
    setRecentSearches((prev) => {
      const next = [trimmed, ...prev.filter((item) => item.toLowerCase() !== trimmed.toLowerCase())].slice(0, 6);
      try {
        localStorage.setItem('vj_recent_searches', JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const clearRecentSearches = () => {
    setRecentSearches([]);
    try {
      localStorage.removeItem('vj_recent_searches');
    } catch {
      // ignore storage errors
    }
  };

  useEffect(() => {
    if (!isSearchOpen) {
      setQuery('');
      setSelectedDept('all');
    }
  }, [isSearchOpen]);

  const results = useMemo(() => {
    if (!query.trim() && selectedDept === 'all') return [];
    const q = query.toLowerCase().trim();

    return products
      .filter((p) => {
        const matchesDept = selectedDept === 'all' || (p.department || p.productType || 'kids') === selectedDept;
        if (!matchesDept) return false;
        if (!q) return true;

        const matchesName = p.name.toLowerCase().includes(q);
        const matchesCategory = p.category.toLowerCase().includes(q);
        const matchesDescription = (p.description || '').toLowerCase().includes(q);
        const matchesDeptName = (p.department || '').toLowerCase().includes(q);
        const matchesFabric = (p.fabric || '').toLowerCase().includes(q);
        const matchesAges = p.ages.some((a) => a.toLowerCase().includes(q));
        const matchesTags = p.tags?.some((t) => t.toLowerCase().includes(q));

        return matchesName || matchesCategory || matchesDescription || matchesDeptName || matchesFabric || matchesAges || matchesTags;
      })
      .slice(0, 8);
  }, [query, selectedDept, products]);

  if (!isSearchOpen) return null;

  return (
    <div className="fixed inset-0 z-50">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-espresso/60 backdrop-blur-md animate-fade-in"
        onClick={closeSearch}
        aria-hidden="true"
      />

      {/* Search Sheet */}
      <div
        id="search-overlay-dialog"
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="search-overlay-title"
        tabIndex={-1}
        className="relative bg-[#F6F2E9] animate-slide-up max-h-[85vh] overflow-y-auto border-b border-espresso/15 shadow-2xl focus:outline-none"
      >
        <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 py-8">
          {/* Top Bar */}
          <div className="flex items-center justify-between pb-4 border-b border-espresso/10">
            <h2 id="search-overlay-title" className="text-[11px] font-semibold uppercase tracking-[0.26em] text-terracotta flex items-center gap-1.5">
              <Sparkles size={13} aria-hidden="true" />
              Search VJ Collection Flagship
            </h2>
            <button
              type="button"
              onClick={closeSearch}
              aria-label="Close search"
              className="p-2 -mr-2 text-espresso hover:text-terracotta transition-colors min-h-11 min-w-11 inline-flex items-center justify-center"
            >
              <X size={22} />
            </button>
          </div>

          {/* Search Input */}
          <div className="relative mt-6">
            <label htmlFor="site-search-input" className="sr-only">
              Search VJ Collection products
            </label>
            <SearchIcon size={22} aria-hidden="true" className="absolute left-0 top-1/2 -translate-y-1/2 text-espresso-light" />
            <input
              id="site-search-input"
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && query.trim()) {
                  saveRecentSearch(query);
                  closeSearch();
                  navigate(`/shop?search=${encodeURIComponent(query.trim())}`);
                }
              }}
              placeholder="Search necklace sets, unstitched salwar suits, 60×90 cotton bedsheets, rompers..."
              className="w-full pl-9 pr-4 py-4 text-base sm:text-xl bg-transparent border-b-2 border-espresso/20 focus:border-espresso outline-none transition-colors font-serif placeholder:font-sans placeholder:text-sm sm:placeholder:text-base placeholder:text-espresso-light text-espresso"
            />
          </div>

          {/* Department Filter Pills */}
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <span className="text-[11px] uppercase tracking-wider font-semibold text-espresso-light mr-1">
              Filter by:
            </span>
            <button
              onClick={() => setSelectedDept('all')}
              className={`px-3.5 py-1.5 rounded-full text-xs uppercase tracking-wider font-semibold transition-all ${
                selectedDept === 'all'
                  ? 'bg-espresso text-ivory shadow-xs'
                  : 'bg-white text-espresso-soft border border-espresso/15 hover:border-espresso'
              }`}
            >
              All Departments
            </button>
            {departments.map((dept) => {
              const active = selectedDept === dept.id;
              return (
                <button
                  key={dept.id}
                  onClick={() => setSelectedDept(dept.id)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs uppercase tracking-wider font-semibold transition-all ${
                    active
                      ? 'bg-espresso text-ivory shadow-xs'
                      : 'bg-white text-espresso-soft border border-espresso/15 hover:border-espresso'
                  }`}
                >
                  {dept.id === 'jewellery' && <Gem size={12} className={active ? 'text-brass' : 'text-brass'} />}
                  {dept.id === 'women_suits' && <Shirt size={12} className={active ? 'text-terracotta' : 'text-terracotta'} />}
                  {dept.id === 'home_textiles' && <Home size={12} className={active ? 'text-forest' : 'text-forest'} />}
                  {dept.id === 'kids' && <Baby size={12} className={active ? 'text-[#C87D65]' : 'text-[#C87D65]'} />}
                  <span>{dept.brand.replace('VJ ', '')}</span>
                </button>
              );
            })}
          </div>

          {/* Recent Searches (when query is empty) */}
          {!query.trim() && recentSearches.length > 0 && (
            <div className="mt-6 pt-5 border-t border-espresso/10">
              <div className="flex items-center justify-between mb-3">
                <span className="text-[11px] uppercase tracking-wider font-semibold text-espresso-light flex items-center gap-1.5">
                  <Clock size={12} />
                  Recent Searches
                </span>
                <button
                  type="button"
                  onClick={clearRecentSearches}
                  className="text-[11px] font-medium text-espresso-soft hover:text-terracotta transition-colors"
                >
                  Clear History
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {recentSearches.map((term) => (
                  <button
                    key={term}
                    type="button"
                    onClick={() => setQuery(term)}
                    className="px-3 py-1.5 rounded-full text-xs bg-white border border-espresso/15 text-espresso hover:border-espresso transition"
                  >
                    {term}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Results Section */}
          {query.trim() && (
            <div className="mt-8 pt-6 border-t border-espresso/10" role="status" aria-live="polite">
              {results.length === 0 ? (
                <div className="py-12 text-center">
                  <p className="font-serif text-xl text-espresso">No pieces matching &ldquo;{query}&rdquo;</p>
                  <p className="mt-2 text-xs text-espresso-soft max-w-sm mx-auto">
                    Try searching for &ldquo;necklace&rdquo;, &ldquo;cotton suit&rdquo;, &ldquo;silk&rdquo;, &ldquo;bedsheet&rdquo;, or &ldquo;romper&rdquo;.
                  </p>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between mb-4">
                    <p className="text-xs uppercase tracking-wider font-semibold text-espresso-light">
                      Found {results.length} piece{results.length > 1 ? 's' : ''}
                    </p>
                    <Link
                      to={selectedDept !== 'all' ? `/shop?department=${selectedDept}&search=${encodeURIComponent(query)}` : `/shop?search=${encodeURIComponent(query)}`}
                      onClick={closeSearch}
                      className="text-xs font-semibold uppercase tracking-wider text-forest hover:text-espresso inline-flex items-center gap-1"
                    >
                      <span>View in full storefront</span>
                      <ArrowRight size={13} />
                    </Link>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {results.map((product) => {
                      const dept = resolveDepartment(product.department || product.productType || 'kids');
                      return (
                        <Link
                          key={product.id}
                          to={`/product/${product.slug}`}
                          onClick={() => {
                            if (query.trim()) saveRecentSearch(query);
                            closeSearch();
                          }}
                          className="flex items-center gap-4 p-3.5 rounded-2xl bg-white border border-espresso/10 hover:border-espresso/30 hover:shadow-sm transition-all"
                        >
                          <img
                            src={product.images[0]}
                            alt={product.name}
                            className="h-20 w-16 rounded-xl object-cover bg-linen shrink-0 border border-espresso/6"
                          />
                          <div className="flex-1 min-w-0">
                            {dept && (
                              <span className="text-[10px] font-semibold uppercase tracking-wider text-terracotta block">
                                {dept.brand}
                              </span>
                            )}
                            <p className="font-serif text-sm font-medium text-espresso truncate mt-0.5">
                              {product.name}
                            </p>
                            <p className="text-xs text-espresso-light">{product.category}</p>
                            <p className="text-xs font-semibold text-espresso mt-1">
                              {formatINR(product.price)}
                            </p>
                          </div>
                          <ArrowRight size={16} className="text-espresso-light shrink-0" />
                        </Link>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          )}

          {/* Popular Search Suggestions */}
          {!query.trim() && (
            <div className="mt-8 pt-6 border-t border-espresso/10">
              <p className="text-xs uppercase tracking-wider font-semibold text-espresso-light mb-3">
                Curated Suggestions
              </p>
              <div className="flex flex-wrap gap-2">
                {[
                  'Necklace Sets',
                  'Kundan Earrings',
                  'Artisanal Rings',
                  'Pure Cotton Suits',
                  'Banarasi Suits',
                  'Double Bedsheets',
                  '60x90 Chaddars',
                  'Pillow Covers',
                  'Organic Rompers',
                  'Newborn Essentials',
                ].map((term) => (
                  <button
                    key={term}
                    onClick={() => setQuery(term)}
                    className="px-4 py-2 text-xs rounded-full bg-white border border-espresso/15 text-espresso-soft hover:text-espresso hover:border-espresso transition-colors shadow-2xs"
                  >
                    {term}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

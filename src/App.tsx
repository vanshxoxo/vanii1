import { BrowserRouter, Routes, Route, Link, useLocation, useNavigate, Navigate } from 'react-router-dom';
import { lazy, Suspense, useEffect } from 'react';
import { usePageMeta } from './lib/seo';
import { StoreProvider } from './store';
import Header from './components/Header';
import Footer from './components/Footer';
import CartDrawer from './components/CartDrawer';
import SearchOverlay from './components/SearchOverlay';
import MobileNav from './components/MobileNav';
import ToastContainer from './components/Toast';
import ErrorBoundary from './components/ErrorBoundary';
import HomePage from './pages/HomePage';

const ShopPage = lazy(() => import('./pages/ShopPage'));
const ProductPage = lazy(() => import('./pages/ProductPage'));
const DepartmentLandingPage = lazy(() => import('./pages/DepartmentLandingPage'));
const CheckoutPage = lazy(() => import('./pages/CheckoutPage'));
const WishlistPage = lazy(() => import('./pages/WishlistPage'));
const AccountPage = lazy(() => import('./pages/AccountPage'));
const AdminPage = lazy(() => import('./pages/AdminPage'));
const OrdersPage = lazy(() => import('./pages/OrdersPage'));
const ContactPage = lazy(() => import('./pages/StoreContentPage').then((m) => ({ default: m.ContactPage })));
const FaqPage = lazy(() => import('./pages/StoreContentPage').then((m) => ({ default: m.FaqPage })));
const PolicyPage = lazy(() => import('./pages/StoreContentPage').then((m) => ({ default: m.PolicyPage })));

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

function HandleHashScroll() {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (hash && hash.length > 1) {
      try {
        const id = decodeURIComponent(hash.slice(1));
        const el = document.getElementById(id) || document.querySelector(hash);
        if (el) {
          setTimeout(() => el.scrollIntoView({ behavior: 'smooth' }), 100);
        }
      } catch {
        // Silently ignore invalid selectors (e.g. #, OAuth tokens, query fragments)
      }
    }
  }, [pathname, hash]);
  return null;
}

function PageTransition({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation();
  return (
    <div key={pathname} className="animate-fade-in">
      {children}
    </div>
  );
}

function OAuthCallbackBridge() {
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    if (pathname === '/account') return;
    const hasOAuthParams =
      search.includes('code=') ||
      search.includes('error=') ||
      hash.includes('access_token=') ||
      hash.includes('error=');
    if (hasOAuthParams) {
      navigate(`/account${search}${hash}`, { replace: true });
    }
  }, [pathname, search, hash, navigate]);
  return null;
}

export default function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <StoreProvider>
          <ScrollToTop />
          <HandleHashScroll />
          <OAuthCallbackBridge />
          <div className="flex min-h-screen flex-col overflow-x-clip bg-ivory text-charcoal">
            <a
              href="#main-content"
              className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-full focus:bg-espresso focus:px-4 focus:py-2 focus:text-xs focus:font-semibold focus:text-ivory focus:shadow-lg"
            >
              Skip to main content
            </a>
            <Header />
            <main id="main-content" tabIndex={-1} className="flex-1 focus:outline-none">
              <ErrorBoundary>
              <PageTransition>
                <Suspense fallback={<div className="min-h-[50vh] flex items-center justify-center text-sm text-espresso-soft" role="status" aria-live="polite">Loading…</div>}>
                <Routes>
                <Route path="/" element={<HomePage />} />
                {/* Department Landing Pages */}
                <Route path="/department/:departmentId" element={<DepartmentLandingPage />} />
                <Route path="/department" element={<Navigate to="/shop" replace />} />
                <Route path="/jewellery" element={<DepartmentLandingPage departmentId="jewellery" />} />
                <Route path="/suits" element={<DepartmentLandingPage departmentId="women_suits" />} />
                <Route path="/women_suits" element={<DepartmentLandingPage departmentId="women_suits" />} />
                <Route path="/women-suits" element={<DepartmentLandingPage departmentId="women_suits" />} />
                <Route path="/living" element={<DepartmentLandingPage departmentId="home_textiles" />} />
                <Route path="/home_textiles" element={<DepartmentLandingPage departmentId="home_textiles" />} />
                <Route path="/home-textiles" element={<DepartmentLandingPage departmentId="home_textiles" />} />
                <Route path="/little-loom" element={<DepartmentLandingPage departmentId="kids" />} />
                <Route path="/kids" element={<DepartmentLandingPage departmentId="kids" />} />

                {/* Catalog & Products */}
                <Route path="/products" element={<ShopPage />} />
                <Route path="/products/:slug" element={<ProductPage />} />
                <Route path="/shop" element={<ShopPage />} />
                <Route path="/product/:slug" element={<ProductPage />} />

                {/* Commerce Journey */}
                <Route path="/checkout" element={<CheckoutPage />} />
                <Route path="/wishlist" element={<WishlistPage />} />
                <Route path="/account" element={<AccountPage />} />
                <Route path="/orders" element={<OrdersPage />} />
                <Route path="/admin" element={<AdminPage />} />

                {/* Store Policies & Support */}
                <Route path="/contact" element={<ContactPage />} />
                <Route path="/shipping" element={<PolicyPage policyKey="shipping_returns" label="Shipping & Returns" />} />
                <Route path="/size-guide" element={<PolicyPage policyKey="size_guide" label="Size Guide" />} />
                <Route path="/faqs" element={<FaqPage />} />
                <Route path="/privacy" element={<PolicyPage policyKey="privacy" label="Privacy Policy" />} />
                <Route path="/terms" element={<PolicyPage policyKey="terms" label="Terms & Conditions" />} />
                <Route path="*" element={<NotFoundPage />} />
              </Routes>
              </Suspense>
            </PageTransition>
          </ErrorBoundary>
        </main>
          <Footer />
        </div>
        <CartDrawer />
        <SearchOverlay />
        <MobileNav />
        <ToastContainer />
      </StoreProvider>
    </BrowserRouter>
    </ErrorBoundary>
  );
}

function NotFoundPage() {
  usePageMeta(
    'Page Not Found | VJ Collection',
    'The requested VJ Collection page was not found. Browse our four signature departments or return to the homepage.'
  );
  return (
    <section className="mx-auto flex min-h-[55vh] max-w-3xl flex-col items-center justify-center px-4 py-20 text-center">
      <span className="text-xs font-semibold uppercase tracking-[0.25em] text-clay">404 · VJ Collection</span>
      <h1 className="mt-3 font-serif text-3xl font-light text-charcoal sm:text-4xl">Page Not Found</h1>
      <p className="mt-3 max-w-md text-sm leading-6 text-charcoal-soft">
        The destination you are looking for may have moved or been curated into another department.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <Link to="/" className="rounded-full bg-charcoal px-6 py-3 text-xs font-semibold uppercase tracking-wider text-ivory hover:bg-charcoal/90 transition-colors">
          Return to Homepage
        </Link>
        <Link to="/shop" className="rounded-full border border-charcoal/20 bg-white px-6 py-3 text-xs font-semibold uppercase tracking-wider text-charcoal hover:border-charcoal transition-colors">
          Browse Storefront
        </Link>
        <Link to="/contact" className="rounded-full border border-charcoal/20 px-6 py-3 text-xs font-semibold uppercase tracking-wider text-charcoal hover:bg-white transition-colors">
          Contact Concierge
        </Link>
      </div>
    </section>
  );
}

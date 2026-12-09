import React, { Suspense, lazy, useEffect, useState } from 'react';
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom';
import Navbar from './components/Navbar';
import Home from './pages/Home';
import Footer from './components/Footer';
import BottomNav from './components/BottomNav';
import useStore from './store/useStore';
import { GuestOnly, RequireAuth } from './components/RouteGuards';
import { Toaster } from 'react-hot-toast';
import type { AuthTokenResponse, MeResponse } from './types/api';

// Code splitting: each page below is its own file, downloaded the first time it is opened.
// Home stays in the main bundle because almost every visit starts there. Heavy libraries
// used by one page (emoji picker, image cropper, image compression) move out with it.
const Search = lazy(() => import('./pages/Search'));
const ProductDetails = lazy(() => import('./pages/ProductDetails'));
const Sell = lazy(() => import('./pages/Sell'));
const EditListing = lazy(() => import('./pages/EditListing'));
const Profile = lazy(() => import('./pages/Profile'));
const Messages = lazy(() => import('./pages/Messages'));
const Alerts = lazy(() => import('./pages/Alerts'));
const Login = lazy(() => import('./pages/Login'));
const Signup = lazy(() => import('./pages/Signup'));
const Verify = lazy(() => import('./pages/Verify'));

/** Shown for the moment a page's code is downloading (usually a few ms). */
const PageLoading = () => (
  <div className="min-h-[60vh] flex items-center justify-center">
    <p className="font-metadata text-metadata text-on-surface-variant uppercase tracking-widest animate-pulse">LOADING...</p>
  </div>
);

function App() {
  const { isDarkMode, login, setUser, setAuthLoading, clearSession } = useStore();
  const [initializing, setInitializing] = useState(true);

  useEffect(() => {
    if (isDarkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [isDarkMode]);

  // Session restoration on app startup
  useEffect(() => {
    const restoreSession = async () => {
      const existingToken = localStorage.getItem('lumina_token');

      // Strategy 1: Try restoring from existing JWT
      if (existingToken) {
        try {
          const res = await fetch(import.meta.env.VITE_API_URL + '/api/auth/me', {
            headers: { 'Authorization': `Bearer ${existingToken}` }
          });
          const text = await res.text();
          let data: MeResponse | Record<string, never> = {};
          if (text) {
            try { data = JSON.parse(text) as MeResponse; } catch { /* ignore */ }
          }
          if ('success' in data && data.success) {
            login(existingToken);
            setUser(data.user);
            setAuthLoading(false);
            setInitializing(false);
            return;
          }
        } catch (e) {
          // Token invalid — fall through to Firebase check
        }
        // Token was invalid or expired: forget it everywhere (storage AND app state),
        // so the route guards treat this visitor as logged out.
        clearSession();
      }

      // Strategy 2: Firebase onAuthStateChanged for Google users
      // Firebase (~590 KB of source) is loaded only here, when there is no valid JWT, instead
      // of in the main bundle: a returning user with a valid token never downloads it.
      const [{ auth }, { onAuthStateChanged }] = await Promise.all([import('./firebase'), import('firebase/auth')]);
      const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
        if (firebaseUser) {
          try {
            const idToken = await firebaseUser.getIdToken(true);
            const res = await fetch(import.meta.env.VITE_API_URL + '/api/auth/refresh-session', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ firebaseIdToken: idToken })
            });
            const text = await res.text();
            let data: AuthTokenResponse | Record<string, never> = {};
            if (text) {
              try { data = JSON.parse(text) as AuthTokenResponse; } catch { /* ignore */ }
            }
            if ('success' in data && data.success) {
              login(data.token);
              setUser(data.user);
            }
          } catch (e) {
            console.error('Firebase session restore failed:', e);
          }
        }
        setAuthLoading(false);
        setInitializing(false);
      });

      return () => unsubscribe();
    };

    restoreSession();
  }, []);

  if (initializing) {
    return (
      <div className="min-h-screen bg-surface flex items-center justify-center">
        <div className="text-center">
          <h1 className="font-headline-lg text-headline-lg text-on-background tracking-tighter animate-pulse">CollegeMart</h1>
          <p className="font-metadata text-metadata text-on-surface-variant mt-2 uppercase tracking-widest">RESTORING SESSION...</p>
        </div>
      </div>
    );
  }

  return (
    <Router>
      <div className={`min-h-[100dvh] flex flex-col bg-surface text-on-surface font-body-md relative pt-[64px] md:pt-0 pb-[calc(64px+env(safe-area-inset-bottom))] md:pb-0`}>
        <Navbar />
        <main className="w-full relative flex-1">
          <Suspense fallback={<PageLoading />}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/search" element={<Search />} />
            <Route path="/product/:id" element={<ProductDetails />} />
            {/* Logged-in users only: others are sent to /login and brought back afterwards. */}
            <Route path="/sell" element={<RequireAuth><Sell /></RequireAuth>} />
            <Route path="/edit/:id" element={<RequireAuth><EditListing /></RequireAuth>} />
            <Route path="/profile" element={<RequireAuth><Profile /></RequireAuth>} />
            <Route path="/messages" element={<RequireAuth><Messages /></RequireAuth>} />
            <Route path="/alerts" element={<RequireAuth><Alerts /></RequireAuth>} />
            {/* Visitors only: a logged-in user has nothing to do here. */}
            <Route path="/login" element={<GuestOnly><Login /></GuestOnly>} />
            <Route path="/signup" element={<GuestOnly><Signup /></GuestOnly>} />
            <Route path="/verify" element={<GuestOnly><Verify /></GuestOnly>} />
          </Routes>
          </Suspense>
        </main>
        <Footer />
        <BottomNav />
        <Toaster position="bottom-right" />
      </div>
    </Router>
  );
}

export default App;

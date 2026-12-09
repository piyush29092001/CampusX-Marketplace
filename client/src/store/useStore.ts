import { create } from 'zustand';
import type { AuthUser } from '../types/api';

interface AppState {
    user: AuthUser | null;
    isAuthenticated: boolean;
    token: string | null;
    authLoading: boolean;
    login: (token: string) => void;
    setUser: (user: AuthUser | null) => void;

    globalUnread: number;
    setGlobalUnread: (val: number) => void;

    setAuthLoading: (loading: boolean) => void;
    /** Forget a token the server no longer accepts (expired, user deleted). Keeps Firebase. */
    clearSession: () => void;
    logout: () => Promise<void>;

    // UI States
    isDarkMode: boolean;
    toggleTheme: () => void;
}

const useStore = create<AppState>((set) => ({
    user: null,
    isAuthenticated: !!localStorage.getItem('lumina_token'),
    token: localStorage.getItem('lumina_token') || null,
    authLoading: true,

    login: (token) => {
        localStorage.setItem('lumina_token', token);
        set({ token, isAuthenticated: true });
    },

    setUser: (user) => {
        set({ user });
    },

    globalUnread: 0,
    setGlobalUnread: (val) => set({ globalUnread: val }),

    setAuthLoading: (loading) => {
        set({ authLoading: loading });
    },

    clearSession: () => {
        localStorage.removeItem('lumina_token');
        set({ user: null, isAuthenticated: false, token: null });
    },

    logout: async () => {
        localStorage.removeItem('lumina_token');
        try {
            // Loaded on demand: Firebase is large and only Google sign-in needs it.
            const [{ auth }, { signOut }] = await Promise.all([import('../firebase'), import('firebase/auth')]);
            await signOut(auth);
        } catch {
            // Firebase signOut may fail if no session — safe to ignore
        }
        set({ user: null, isAuthenticated: false, token: null, authLoading: false });
    },

    // UI States
    isDarkMode: localStorage.getItem('theme') === 'dark' || false,
    toggleTheme: () =>
        set((state) => {
            const newVal = !state.isDarkMode;
            if (newVal) {
                document.documentElement.classList.add('dark');
                localStorage.setItem('theme', 'dark');
            } else {
                document.documentElement.classList.remove('dark');
                localStorage.setItem('theme', 'light');
            }
            return { isDarkMode: newVal };
        }),
}));

export default useStore;

import { useEffect, useRef } from 'react';

/**
 * Runs `task` every `intervalMs` while the tab is visible, and once right away when the
 * user comes back to the tab.
 *
 * Why polling: the API runs on Vercel serverless functions, which cannot keep the
 * long-lived connections Socket.IO needs. Checking every few seconds gives near-live
 * chat without another service. A hidden tab does not poll (saves requests and would
 * otherwise mark messages "read" that nobody is looking at).
 */
export function usePolling(task: () => Promise<void> | void, intervalMs: number, enabled = true): void {
    const taskRef = useRef(task);
    useEffect(() => {
        taskRef.current = task; // always call the latest closure, without restarting the timer
    });

    useEffect(() => {
        if (!enabled) return;
        let running = false;
        const run = async () => {
            if (running || document.visibilityState !== 'visible') return; // never overlap
            running = true;
            try {
                await taskRef.current();
            } catch (e) {
                console.error('Polling task failed', e);
            } finally {
                running = false;
            }
        };
        const timer = setInterval(run, intervalMs);
        const onVisible = () => {
            if (document.visibilityState === 'visible') void run();
        };
        document.addEventListener('visibilitychange', onVisible);
        window.addEventListener('focus', onVisible);
        return () => {
            clearInterval(timer);
            document.removeEventListener('visibilitychange', onVisible);
            window.removeEventListener('focus', onVisible);
        };
    }, [intervalMs, enabled]);
}

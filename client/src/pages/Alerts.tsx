import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import toast from 'react-hot-toast';
import type { ApiData, ApiError, WantedAlert } from '../types/api';

/**
 * Wanted alerts: "email me when someone lists a calculator under ₹800".
 * The server checks every new listing against these and emails matching users,
 * so they hear about it even when the site is closed.
 */

const CATEGORIES = ['ELECTRONICS', 'STUDY & ACADEMICS', 'VEHICLES & MOBILITY', 'HOSTEL & LIVING'];
const API = `${import.meta.env.VITE_API_URL}/api/alerts`;

const authHeaders = () => ({
    'Content-Type': 'application/json',
    Authorization: `Bearer ${localStorage.getItem('lumina_token') ?? ''}`,
});

const describe = (a: Pick<WantedAlert, 'keyword' | 'category' | 'minPrice' | 'maxPrice'>) => {
    const what = a.keyword ? `"${a.keyword}"` : 'anything';
    const where = a.category ? ` in ${a.category}` : '';
    const price =
        a.minPrice != null && a.maxPrice != null ? ` between ₹${a.minPrice} and ₹${a.maxPrice}`
        : a.maxPrice != null ? ` under ₹${a.maxPrice}`
        : a.minPrice != null ? ` above ₹${a.minPrice}`
        : '';
    return `${what}${where}${price}`;
};

const inputClass = 'w-full bg-surface-container-lowest border border-on-background p-3 font-body-md focus:outline-none focus:border-primary';

const Alerts = () => {
    const location = useLocation();
    // Search can open this page pre-filled: /alerts?keyword=lamp&category=HOSTEL%20%26%20LIVING
    const params = new URLSearchParams(location.search);
    const [keyword, setKeyword] = useState(params.get('keyword') ?? '');
    const [category, setCategory] = useState(CATEGORIES.includes(params.get('category') ?? '') ? params.get('category')! : '');
    const [minPrice, setMinPrice] = useState('');
    const [maxPrice, setMaxPrice] = useState('');
    const [alerts, setAlerts] = useState<WantedAlert[]>([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);

    const load = async () => {
        try {
            const res = await fetch(API, { headers: authHeaders() });
            const data = (await res.json()) as ApiData<WantedAlert[]>;
            if (data.success) setAlerts(data.data);
        } catch {
            toast.error('Could not load your alerts.');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        load();
    }, []);

    const create = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!keyword.trim() && !category) return toast.error('Add a keyword or pick a category.');
        if (minPrice && maxPrice && Number(minPrice) > Number(maxPrice)) return toast.error('Minimum price is above the maximum.');
        setSaving(true);
        try {
            const res = await fetch(API, {
                method: 'POST',
                headers: authHeaders(),
                body: JSON.stringify({ keyword: keyword.trim(), category, minPrice, maxPrice }),
            });
            const data = (await res.json()) as ApiData<WantedAlert> | ApiError;
            if (!data.success) {
                toast.error(data.error === 'ALERT_LIMIT' && data.message ? data.message : 'Could not save the alert.');
                return;
            }
            setAlerts((prev) => [data.data, ...prev]);
            setKeyword('');
            setMinPrice('');
            setMaxPrice('');
            toast.success("Alert saved. We'll email you when a match is listed.");
        } catch {
            toast.error('Could not save the alert.');
        } finally {
            setSaving(false);
        }
    };

    const toggle = async (a: WantedAlert) => {
        const res = await fetch(`${API}/${a._id}`, { method: 'PATCH', headers: authHeaders(), body: JSON.stringify({ active: !a.active }) });
        const data = (await res.json()) as ApiData<WantedAlert>;
        if (data.success) setAlerts((prev) => prev.map((x) => (x._id === a._id ? { ...x, active: data.data.active } : x)));
        else toast.error('Could not update the alert.');
    };

    const remove = async (a: WantedAlert) => {
        const res = await fetch(`${API}/${a._id}`, { method: 'DELETE', headers: authHeaders() });
        const data = (await res.json()) as ApiData<unknown>;
        if (data.success) setAlerts((prev) => prev.filter((x) => x._id !== a._id));
        else toast.error('Could not delete the alert.');
    };

    return (
        <main className="max-w-[900px] mx-auto px-4 md:px-margin py-6 md:py-12 pb-24 md:pb-12 w-full">
            <header className="border-b-technical pb-4 mb-6">
                <h1 className="font-headline-lg text-[24px] md:text-headline-lg text-on-background blinking-cursor tracking-tighter uppercase md:normal-case">&gt; WANTED_ALERTS</h1>
                <p className="font-metadata text-metadata text-on-surface-variant mt-2">
                    Tell us what you're looking for. When someone lists a match, we email you, even if you're offline.
                </p>
            </header>

            <form onSubmit={create} className="border-technical bg-surface-container-lowest shadow-hard p-4 md:p-6 mb-8 grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="flex flex-col gap-1 md:col-span-2">
                    <span className="font-label-caps text-label-caps">KEYWORD</span>
                    <input className={inputClass} value={keyword} onChange={(e) => setKeyword(e.target.value)} maxLength={60} placeholder="e.g. calculator, study lamp, cycle" />
                </label>
                <label className="flex flex-col gap-1 md:col-span-2">
                    <span className="font-label-caps text-label-caps">CATEGORY</span>
                    <select className={inputClass} value={category} onChange={(e) => setCategory(e.target.value)}>
                        <option value="">ANY CATEGORY</option>
                        {CATEGORIES.map((c) => (
                            <option key={c} value={c}>{c}</option>
                        ))}
                    </select>
                </label>
                <label className="flex flex-col gap-1">
                    <span className="font-label-caps text-label-caps">MIN PRICE (₹)</span>
                    <input className={inputClass} type="number" min={0} value={minPrice} onChange={(e) => setMinPrice(e.target.value)} placeholder="Any" />
                </label>
                <label className="flex flex-col gap-1">
                    <span className="font-label-caps text-label-caps">MAX PRICE (₹)</span>
                    <input className={inputClass} type="number" min={0} value={maxPrice} onChange={(e) => setMaxPrice(e.target.value)} placeholder="Any" />
                </label>
                <button type="submit" disabled={saving} className="md:col-span-2 bg-primary text-on-primary font-label-caps py-3 border border-primary hover:bg-on-background transition-colors disabled:opacity-60">
                    {saving ? 'SAVING...' : '[ CREATE_ALERT ]'}
                </button>
            </form>

            <h2 className="font-headline-md border-b border-on-background pb-2 mb-4">MY_ALERTS ({alerts.length}/10)</h2>
            {loading ? (
                <p className="font-metadata text-on-surface-variant">LOADING...</p>
            ) : alerts.length === 0 ? (
                <p className="font-metadata text-on-surface-variant">
                    No alerts yet. Create one above, or use "Notify me" on the <Link className="underline" to="/search">search page</Link>.
                </p>
            ) : (
                <ul className="flex flex-col gap-3">
                    {alerts.map((a) => (
                        <li key={a._id} className={`border-technical bg-surface-container-lowest p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 ${a.active ? '' : 'opacity-60'}`}>
                            <div>
                                <p className="font-body-md text-on-background">{describe(a)}</p>
                                <p className="font-metadata text-[11px] text-on-surface-variant mt-1">
                                    {a.active ? 'ACTIVE' : 'PAUSED'}
                                    {a.lastNotifiedAt ? ` // LAST EMAIL ${new Date(a.lastNotifiedAt).toLocaleString()}` : ''}
                                </p>
                            </div>
                            <div className="flex gap-2">
                                <button onClick={() => toggle(a)} className="font-label-caps text-label-caps border border-on-background px-3 py-2 hover:bg-surface-container-highest">
                                    {a.active ? 'PAUSE' : 'RESUME'}
                                </button>
                                <button onClick={() => remove(a)} className="font-label-caps text-label-caps border border-error text-error px-3 py-2 hover:bg-error hover:text-on-error">
                                    DELETE
                                </button>
                            </div>
                        </li>
                    ))}
                </ul>
            )}
        </main>
    );
};

export default Alerts;

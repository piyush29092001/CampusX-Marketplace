import { waitUntil } from '@vercel/functions';
import Alert, { type IAlert } from '../models/Alert';
import type { IProduct } from '../models/Product';
import User from '../models/User';
import sendEmail from '../utils/sendEmail';
import { escapeHtml } from '../utils/escapeHtml';
import { env } from '../config/env';

/**
 * Wanted alerts: when a new listing is published, email every user whose alert matches it.
 *
 * Why email: it reaches people who are offline (the site is closed), and Resend is
 * already used for sign-up codes, so there is no new service or key.
 */

/** One alert emails at most once per this window, so a seller posting 20 lamps is not 20 emails. */
export const ALERT_COOLDOWN_MS = 15 * 60 * 1000;
/** Upper bound of emails one listing can trigger (protects the email quota). */
const MAX_EMAILS_PER_LISTING = 50;

type ListingForAlerts = Pick<IProduct, 'title' | 'description' | 'category' | 'price' | 'tags' | 'searchKeywords' | 'seller'> & {
    _id: unknown;
};

/** Does this listing match the alert? (Category and price are also filtered in the query.) */
export const matchesAlert = (alert: Pick<IAlert, 'keyword' | 'category' | 'minPrice' | 'maxPrice'>, p: ListingForAlerts): boolean => {
    if (alert.category && alert.category !== p.category) return false;
    if (alert.minPrice != null && p.price < alert.minPrice) return false;
    if (alert.maxPrice != null && p.price > alert.maxPrice) return false;
    if (!alert.keyword) return true;
    // Every word of the keyword must appear somewhere in the listing ("casio calculator").
    const haystack = [p.title, p.description, ...(p.tags ?? []), ...(p.searchKeywords ?? [])].join(' ').toLowerCase();
    return alert.keyword
        .split(/\s+/)
        .filter(Boolean)
        .every((word) => haystack.includes(word));
};

const frontendUrl = () => (env.FRONTEND_URL || 'http://localhost:5173').replace(/\/$/, '');

const alertEmail = (p: ListingForAlerts) => {
    const link = `${frontendUrl()}/product/${String(p._id)}`;
    const manage = `${frontendUrl()}/alerts`;
    const price = `₹${p.price}`;
    return {
        subject: `New on CampusX: ${p.title} for ${price}`,
        text: `A new listing matches your CampusX alert:\n\n${p.title} - ${price} (${p.category})\n\nSee it: ${link}\n\nManage your alerts: ${manage}`,
        html: `
            <h2>A new listing matches your CampusX alert</h2>
            <p><strong>${escapeHtml(p.title)}</strong> - ${escapeHtml(price)}<br/>${escapeHtml(p.category)}</p>
            <p><a href="${link}">View the listing</a></p>
            <p style="color:#777">You get this because of an alert you set. <a href="${manage}">Manage or turn off your alerts</a>.</p>
        `,
    };
};

/**
 * Emails the owners of every alert this listing matches. Never throws.
 * One email per user per listing, never to the seller, never to unverified emails,
 * and at most one email per alert per ALERT_COOLDOWN_MS.
 */
export async function notifyMatchingAlerts(product: ListingForAlerts): Promise<number> {
    try {
        const cooledDown = new Date(Date.now() - ALERT_COOLDOWN_MS);
        const candidates = await Alert.find({
            active: true,
            user: { $ne: product.seller },
            category: { $in: ['', product.category] },
            $and: [
                { $or: [{ minPrice: null }, { minPrice: { $lte: product.price } }] },
                { $or: [{ maxPrice: null }, { maxPrice: { $gte: product.price } }] },
                { $or: [{ lastNotifiedAt: null }, { lastNotifiedAt: { $lt: cooledDown } }] },
            ],
        }).lean();

        const matching = candidates.filter((a) => matchesAlert(a, product));
        if (matching.length === 0) return 0;

        // One email per user, even if several of their alerts match.
        const alertsByUser = new Map<string, typeof matching>();
        for (const a of matching) {
            const key = String(a.user);
            alertsByUser.set(key, [...(alertsByUser.get(key) ?? []), a]);
        }
        const userIds = [...alertsByUser.keys()].slice(0, MAX_EMAILS_PER_LISTING);
        const users = await User.find({ _id: { $in: userIds }, emailVerified: true }).select('email').lean();

        const content = alertEmail(product);
        const results = await Promise.allSettled(users.map((u) => sendEmail({ email: u.email, ...content })));

        // Start the cooldown only for alerts whose email actually went out.
        const sentTo = users.filter((_, i) => results[i].status === 'fulfilled').map((u) => String(u._id));
        const alertIds = sentTo.flatMap((id) => (alertsByUser.get(id) ?? []).map((a) => a._id));
        if (alertIds.length) await Alert.updateMany({ _id: { $in: alertIds } }, { $set: { lastNotifiedAt: new Date() } });

        results.forEach((r) => {
            if (r.status === 'rejected') console.error('[alerts] email failed:', (r.reason as Error)?.message);
        });
        return sentTo.length;
    } catch (err) {
        console.error('[alerts] matching failed (listing was saved anyway):', (err as Error).message);
        return 0;
    }
}

/**
 * Runs the alert emails after the response is sent, so the seller does not wait for them.
 * On Vercel, waitUntil keeps the function alive until they finish; on a long-running
 * server (local, Docker) the promise simply runs. Returns the promise for tests.
 */
export const notifyInBackground = (product: ListingForAlerts): Promise<number> => {
    const job = notifyMatchingAlerts(product);
    try {
        waitUntil(job);
    } catch {
        /* not on Vercel: nothing to register */
    }
    return job;
};

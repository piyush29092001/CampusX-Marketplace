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

type ListingForAlerts = Pick<IProduct, 'title' | 'description' | 'category' | 'price' | 'tags' | 'searchKeywords' | 'seller'> &
    Partial<Pick<IProduct, 'images'>> & {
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

/** Only https image URLs go into the email (never a data: URL or arbitrary scheme). */
const safeImage = (url?: string) => (url && /^https:\/\//i.test(url) ? url : null);

export const alertEmail = (p: ListingForAlerts) => {
    const link = `${frontendUrl()}/product/${String(p._id)}`;
    const manage = `${frontendUrl()}/alerts`;
    const price = `₹${p.price.toLocaleString('en-IN')}`;
    const title = escapeHtml(p.title);
    const image = safeImage(p.images?.[0]);
    // Calm subject (sales words like "Hurry" in a subject are a spam signal); the urgency lives in the body.
    return {
        subject: `${p.title} for ${price} just listed on CollegeMart`,
        unsubscribeUrl: manage,
        text: [
            `Hurry: something you wanted was just listed on CollegeMart.`,
            ``,
            `${p.title} - ${price} (${p.category})`,
            ``,
            `Good deals on campus go fast. Message the seller before someone else does:`,
            link,
            ``,
            `You get this because you set a wanted alert. Manage or turn off alerts: ${manage}`,
        ].join('\n'),
        html: `
<div style="background:#f4f2ff;padding:24px 12px;font-family:Arial,Helvetica,sans-serif;color:#1b1b24">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border:2px solid #1b1b24;border-radius:12px;overflow:hidden">
    <div style="background:#250fc2;color:#ffffff;padding:14px 24px;font-size:20px;font-weight:bold;letter-spacing:0.5px"><img src="${frontendUrl()}/logo-icon-192.png" alt="" width="28" height="28" style="vertical-align:middle;margin-right:8px;border:0"/><span style="vertical-align:middle">CollegeMart</span></div>
    <div style="padding:24px">
      <div style="display:inline-block;background:#ff5a36;color:#ffffff;font-size:12px;font-weight:bold;padding:4px 10px;border-radius:999px;text-transform:uppercase;letter-spacing:1px">Just listed &middot; matches your alert</div>
      <h1 style="font-size:24px;line-height:1.3;margin:16px 0 8px">Hurry, this one won't last long</h1>
      <p style="margin:0 0 16px;color:#464555;font-size:15px">Something you were waiting for just went up on campus. Good deals go fast &mdash; reach the seller first.</p>
      ${image ? `<a href="${link}"><img src="${image}" alt="${title}" width="472" style="width:100%;max-width:472px;height:auto;border-radius:8px;border:1px solid #e4e1ee;display:block"/></a>` : ''}
      <div style="margin:16px 0 4px;font-size:18px;font-weight:bold">${title}</div>
      <div style="font-size:28px;font-weight:bold;color:#250fc2">${escapeHtml(price)}</div>
      <div style="font-size:13px;color:#777587;margin:4px 0 20px">${escapeHtml(p.category)}</div>
      <a href="${link}" style="display:block;text-align:center;background:#250fc2;color:#ffffff;text-decoration:none;font-weight:bold;font-size:16px;padding:14px 20px;border-radius:8px">Grab it before it's gone &rarr;</a>
      <p style="margin:12px 0 0;text-align:center;font-size:13px;color:#777587">First to message the seller usually gets it.</p>
    </div>
    <div style="padding:16px 24px;border-top:1px solid #e4e1ee;font-size:12px;color:#777587">
      You get this because you set a wanted alert on CollegeMart.
      <a href="${manage}" style="color:#250fc2">Manage or turn off your alerts</a>.
    </div>
  </div>
</div>`,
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

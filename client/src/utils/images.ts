import { TOKEN_KEY } from './token';

/**
 * Listing photos.
 *
 * Upload: the browser sends each photo straight to Cloudinary with a signature from our
 * API (the API secret stays on the server). Only the returned https URL goes into the
 * listing. If the server says Cloudinary is not configured, photos stay base64 as before.
 */

interface UploadSignature {
    enabled: true;
    cloudName: string;
    apiKey: string;
    timestamp: number;
    folder: string;
    allowedFormats: string;
    signature: string;
}
type SignatureResponse = { success: true; data: UploadSignature | { enabled: false } } | { success: false; message?: string };

const isBase64 = (img: string) => img.startsWith('data:image/');

async function getSignature(): Promise<UploadSignature | null> {
    const res = await fetch(`${import.meta.env.VITE_API_URL}/api/uploads/signature`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${localStorage.getItem(TOKEN_KEY) ?? ''}` },
    });
    const body = (await res.json()) as SignatureResponse;
    if (!body.success) throw new Error(body.message || 'Could not prepare the photo upload.');
    return body.data.enabled ? body.data : null;
}

async function uploadOne(dataUrl: string, sig: UploadSignature): Promise<string> {
    const form = new FormData();
    form.append('file', dataUrl);
    form.append('api_key', sig.apiKey);
    form.append('timestamp', String(sig.timestamp));
    form.append('folder', sig.folder);
    form.append('allowed_formats', sig.allowedFormats);
    form.append('signature', sig.signature);
    const res = await fetch(`https://api.cloudinary.com/v1_1/${sig.cloudName}/image/upload`, { method: 'POST', body: form });
    const body = (await res.json()) as { secure_url?: string; error?: { message: string } };
    if (!res.ok || !body.secure_url) throw new Error(body.error?.message || 'Photo upload failed.');
    return body.secure_url;
}

/**
 * Uploads every new (base64) photo and returns the list with URLs in the same order.
 * Photos that are already URLs (when editing a listing) are kept as they are.
 * Throws if an upload fails, so a listing is never saved with half of its photos.
 */
export async function uploadListingImages(images: string[]): Promise<string[]> {
    if (!images.some(isBase64)) return images;
    const sig = await getSignature();
    if (!sig) return images; // Cloudinary not configured: keep base64 (previous behaviour)
    return Promise.all(images.map((img) => (isBase64(img) ? uploadOne(img, sig) : img)));
}

/**
 * A resized, auto-format (WebP/AVIF) version of one of our Cloudinary photos, for cards
 * and thumbnails: a 400 px card needs a fraction of the bytes of the full photo.
 * Any other image (base64, other sites) is returned unchanged.
 */
export function imageUrl(src: string | undefined, width: number): string | undefined {
    if (!src || !src.startsWith('https://res.cloudinary.com/')) return src;
    return src.replace('/image/upload/', `/image/upload/f_auto,q_auto,c_limit,w_${width}/`);
}

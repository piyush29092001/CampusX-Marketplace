import { v2 as cloudinary } from 'cloudinary';
import { env } from '../config/env';

/**
 * Listing photos on Cloudinary.
 *
 * How an upload works (signed direct upload):
 * 1. The browser asks our API for a signature (POST /api/uploads/signature).
 * 2. The API signs the upload parameters (folder, timestamp, allowed formats) with the
 *    API SECRET, which never leaves the server.
 * 3. The browser sends the photo straight to Cloudinary with that signature and gets
 *    back an https URL. Only that short URL is sent to our API and stored in MongoDB.
 *
 * Why direct: the photo bytes never pass through our serverless function (Vercel caps
 * request bodies at 4.5 MB), and the signature means nobody can upload to our account
 * without first logging in to CollegeMart.
 */

/** Formats a listing photo may have; Cloudinary rejects anything else. */
export const ALLOWED_FORMATS = 'jpg,jpeg,png,webp';

export const isCloudinaryEnabled = (): boolean =>
    Boolean(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET);

/** Configures the SDK from the current environment (read on every call, like env). */
const sdk = () => {
    cloudinary.config({
        cloud_name: env.CLOUDINARY_CLOUD_NAME,
        api_key: env.CLOUDINARY_API_KEY,
        api_secret: env.CLOUDINARY_API_SECRET,
        secure: true,
    });
    return cloudinary;
};

export interface UploadSignature {
    cloudName: string;
    apiKey: string;
    timestamp: number;
    folder: string;
    allowedFormats: string;
    signature: string;
}

/**
 * Signs one upload. Cloudinary accepts a signature for one hour after `timestamp`.
 * Every signed parameter must be sent unchanged, so the browser cannot pick another folder.
 */
export const signUpload = (nowSeconds = Math.floor(Date.now() / 1000)): UploadSignature => {
    const params = { timestamp: nowSeconds, folder: env.CLOUDINARY_FOLDER, allowed_formats: ALLOWED_FORMATS };
    const signature = sdk().utils.api_sign_request(params, env.CLOUDINARY_API_SECRET as string);
    return {
        cloudName: env.CLOUDINARY_CLOUD_NAME as string,
        apiKey: env.CLOUDINARY_API_KEY as string,
        timestamp: nowSeconds,
        folder: params.folder,
        allowedFormats: ALLOWED_FORMATS,
        signature,
    };
};

/**
 * The Cloudinary public id of one of OUR images, or null for anything else
 * (base64, 'default', another cloud, another site).
 *   https://res.cloudinary.com/<cloud>/image/upload/v1712345/campusx/listings/abc.jpg
 *   -> campusx/listings/abc
 */
export const publicIdFromUrl = (url: string): string | null => {
    const cloud = env.CLOUDINARY_CLOUD_NAME;
    if (!cloud) return null;
    const prefix = `https://res.cloudinary.com/${cloud}/image/upload/`;
    if (!url.startsWith(prefix)) return null;
    const path = url
        .slice(prefix.length)
        .split('?')[0]
        .replace(/^v\d+\//, '');
    if (!path.startsWith(`${env.CLOUDINARY_FOLDER}/`)) return null; // never touch other folders
    return path.replace(/\.[a-z0-9]+$/i, '');
};

/**
 * Deletes photos that are no longer used by any listing. Best effort: a failure is logged
 * and never fails the user's request (an orphaned photo only costs a little storage).
 */
export const deleteImages = async (urls: string[]): Promise<void> => {
    if (!isCloudinaryEnabled()) return;
    const ids = urls.map(publicIdFromUrl).filter((id): id is string => Boolean(id));
    if (ids.length === 0) return;
    try {
        await sdk().api.delete_resources(ids);
    } catch (err) {
        console.error('Cloudinary cleanup failed (photos left in place):', (err as Error).message);
    }
};

export interface UploadedImage {
    url: string;
    bytes: number;
    format: string;
}

/**
 * Server-side upload, used by the migration script for photos that are still base64.
 * `publicId` is fixed per listing and position, so re-running the migration overwrites
 * the same asset instead of creating duplicates.
 */
export const uploadDataUri = async (dataUri: string, publicId: string): Promise<UploadedImage> => {
    const res = await sdk().uploader.upload(dataUri, {
        folder: env.CLOUDINARY_FOLDER,
        public_id: publicId,
        overwrite: true,
        resource_type: 'image',
    });
    return { url: res.secure_url, bytes: res.bytes, format: res.format };
};

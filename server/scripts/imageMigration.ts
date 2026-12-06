/**
 * Moves listing photos stored as base64 inside MongoDB to Cloudinary.
 * The command-line wrapper is scripts/migrate-images.ts; this module holds the logic so
 * it can be tested against an in-memory database with a fake uploader.
 *
 * Safety rules:
 * 1. Back up first. The backup is a local JSONL file (one listing per line with its
 *    original images), so it costs no database storage, and --restore can put every
 *    photo back exactly as it was.
 * 2. A listing is migrated only if it is in the backup.
 * 3. Every upload is verified (Cloudinary reports the bytes, and the URL is fetched)
 *    before the listing is switched to the new URLs.
 * 4. The switch is conditional: it only happens if the listing's images are still the
 *    ones we started from, so a seller editing the listing at the same moment wins.
 * 5. A listing is all-or-nothing: if one of its photos fails, it is left untouched.
 * 6. Re-running is safe: photos get a fixed id per listing and position, so a second
 *    run overwrites the same Cloudinary asset instead of creating duplicates.
 */
import fs from 'fs';
import readline from 'readline';
import type { Model } from 'mongoose';
import type { IProduct } from '../models/Product';

export interface UploadResult {
    url: string;
    bytes: number;
}

export interface MigrationDeps {
    /** Uploads one data URI under a fixed public id. */
    upload: (dataUri: string, publicId: string) => Promise<UploadResult>;
    /** True if the URL serves an image. */
    check: (url: string) => Promise<boolean>;
    log: (message: string) => void;
}

const isBase64Image = (img: string): boolean => img.startsWith('data:image/');
const HAS_BASE64 = { images: { $elemMatch: { $regex: '^data:image/' } } };

interface BackupLine {
    _id: string;
    images: string[];
}

export interface Plan {
    listings: number;
    photos: number;
    megabytes: number;
}

/** What a migration would do. Reads only. */
export async function planMigration(Product: Model<IProduct>): Promise<Plan> {
    const plan: Plan = { listings: 0, photos: 0, megabytes: 0 };
    let bytes = 0;
    const cursor = Product.find(HAS_BASE64).select('images').lean().cursor();
    for await (const p of cursor) {
        plan.listings += 1;
        for (const img of p.images) {
            if (isBase64Image(img)) {
                plan.photos += 1;
                bytes += img.length;
            }
        }
    }
    plan.megabytes = Math.round((bytes / 1024 / 1024) * 10) / 10;
    return plan;
}

/** Writes every listing that still has base64 photos, with ALL its images, to a JSONL file. */
export async function backupImages(Product: Model<IProduct>, file: string): Promise<number> {
    // 'wx' = create only: throws if the file exists, so an earlier backup is never overwritten.
    const out = fs.createWriteStream('', { fd: fs.openSync(file, 'wx') });
    let count = 0;
    const cursor = Product.find(HAS_BASE64).select('images').lean().cursor();
    for await (const p of cursor) {
        const line: BackupLine = { _id: String(p._id), images: p.images };
        if (!out.write(`${JSON.stringify(line)}\n`)) await new Promise<void>((r) => out.once('drain', () => r()));
        count += 1;
    }
    await new Promise<void>((resolve, reject) => out.end((err?: Error | null) => (err ? reject(err) : resolve())));
    return count;
}

/** Reads a backup file into a map of listing id -> original images. */
export async function readBackup(file: string): Promise<Map<string, string[]>> {
    const map = new Map<string, string[]>();
    const lines = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
    for await (const raw of lines) {
        if (!raw.trim()) continue;
        const line = JSON.parse(raw) as BackupLine;
        map.set(line._id, line.images);
    }
    return map;
}

export interface MigrationResult {
    migrated: number;
    photos: number;
    skippedNotInBackup: number;
    skippedChanged: number;
    failed: { id: string; reason: string }[];
}

/** Uploads base64 photos in batches and switches each listing to Cloudinary URLs. */
export async function migrateImages(
    Product: Model<IProduct>,
    backup: Map<string, string[]>,
    deps: MigrationDeps,
    { batchSize = 10, limit = Infinity }: { batchSize?: number; limit?: number } = {}
): Promise<MigrationResult> {
    const result: MigrationResult = { migrated: 0, photos: 0, skippedNotInBackup: 0, skippedChanged: 0, failed: [] };
    const ids = (await Product.find(HAS_BASE64).select('_id').lean()).map((p) => String(p._id)).slice(0, limit);

    for (let start = 0; start < ids.length; start += batchSize) {
        const batch = ids.slice(start, start + batchSize);
        // Listings in a batch run in parallel; photos of one listing run one after another.
        await Promise.all(batch.map((id) => migrateOne(Product, id, backup, deps, result)));
        deps.log(`  ${Math.min(start + batchSize, ids.length)}/${ids.length} listings processed`);
    }
    return result;
}

async function migrateOne(
    Product: Model<IProduct>,
    id: string,
    backup: Map<string, string[]>,
    deps: MigrationDeps,
    result: MigrationResult
): Promise<void> {
    const product = await Product.findById(id).select('images').lean();
    if (!product) return;
    const original = product.images;

    const backedUp = backup.get(id);
    if (!backedUp || backedUp.length !== original.length || backedUp.some((img, i) => img !== original[i])) {
        // Not in the backup, or edited since the backup was taken: never touch it unbacked.
        result.skippedNotInBackup += 1;
        return;
    }

    try {
        const next: string[] = [];
        let uploaded = 0;
        for (let i = 0; i < original.length; i++) {
            const img = original[i];
            if (!isBase64Image(img)) {
                next.push(img); // already a URL (or 'default'): keep as is
                continue;
            }
            const res = await deps.upload(img, `${id}_${i}`);
            if (!res.url.startsWith('https://') || !(res.bytes > 0)) throw new Error(`photo ${i}: bad upload response`);
            if (!(await deps.check(res.url))) throw new Error(`photo ${i}: uploaded URL does not serve an image`);
            next.push(res.url);
            uploaded += 1;
        }

        const update = await Product.updateOne({ _id: id, images: original }, { $set: { images: next } });
        if (update.modifiedCount === 1) {
            result.migrated += 1;
            result.photos += uploaded;
        } else {
            result.skippedChanged += 1; // the seller edited it meanwhile; next run picks it up
        }
    } catch (err) {
        result.failed.push({ id, reason: (err as Error).message });
    }
}

export interface VerifyResult {
    remainingBase64Listings: number;
    cloudinaryPhotos: number;
    brokenPhotos: { id: string; url: string }[];
}

/** Checks that no base64 photos remain and that every Cloudinary photo loads. */
export async function verifyMigration(
    Product: Model<IProduct>,
    cloudName: string,
    deps: Pick<MigrationDeps, 'check'>
): Promise<VerifyResult> {
    const prefix = `https://res.cloudinary.com/${cloudName}/`;
    const out: VerifyResult = {
        remainingBase64Listings: await Product.countDocuments(HAS_BASE64),
        cloudinaryPhotos: 0,
        brokenPhotos: [],
    };
    const cursor = Product.find({ images: { $elemMatch: { $regex: `^${prefix.replace(/[.]/g, '\\.')}` } } })
        .select('images')
        .lean()
        .cursor();
    for await (const p of cursor) {
        for (const url of p.images.filter((img) => img.startsWith(prefix))) {
            out.cloudinaryPhotos += 1;
            if (!(await deps.check(url))) out.brokenPhotos.push({ id: String(p._id), url });
        }
    }
    return out;
}

/** Puts the original images from the backup back on every listing that still exists. */
export async function restoreImages(Product: Model<IProduct>, backup: Map<string, string[]>): Promise<number> {
    let restored = 0;
    for (const [id, images] of backup) {
        const res = await Product.updateOne({ _id: id }, { $set: { images } });
        restored += res.modifiedCount;
    }
    return restored;
}

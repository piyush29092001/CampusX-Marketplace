/**
 * Move listing photos from base64-in-MongoDB to Cloudinary. Run from server/:
 *
 *   npx tsx scripts/migrate-images.ts                      1. dry run: what would change (reads only)
 *   npx tsx scripts/migrate-images.ts --backup             2. write originals to scripts/backups/<time>.jsonl
 *   npx tsx scripts/migrate-images.ts --apply --backup-file=<file> --confirm-host=<host> [--batch=10] [--limit=N]
 *                                                          3. upload, verify, switch listings to URLs
 *   npx tsx scripts/migrate-images.ts --verify             4. no base64 left? every Cloudinary photo loads?
 *   npx tsx scripts/migrate-images.ts --restore --backup-file=<file> --confirm-host=<host>
 *                                                          undo: put the original images back
 *
 * Uses MONGO_URI and CLOUDINARY_* from server/.env. Writing commands need
 * --confirm-host=<the database host printed by the dry run>, so they can never run
 * against a database you did not mean.
 * Keep the backup file until --verify is clean and the site has been checked; then delete it.
 * Details: scripts/imageMigration.ts
 */
import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import { env } from '../config/env';
import Product from '../models/Product';
import { isCloudinaryEnabled, uploadDataUri } from '../services/cloudinary';
import {
    backupImages,
    migrateImages,
    planMigration,
    readBackup,
    restoreImages,
    verifyMigration,
    type MigrationDeps,
} from './imageMigration';

const args = new Map(
    process.argv.slice(2).map((a) => {
        const [k, ...v] = a.replace(/^--/, '').split('=');
        return [k, v.length ? v.join('=') : 'true'] as const;
    })
);
const has = (k: string) => args.has(k);
const fail = (msg: string): never => {
    console.error(`\n✖ ${msg}\n`);
    process.exit(1);
};

const checkImageUrl = async (url: string): Promise<boolean> => {
    try {
        const res = await fetch(url, { method: 'HEAD' });
        return res.ok && (res.headers.get('content-type') || '').startsWith('image/');
    } catch {
        return false;
    }
};

const deps: MigrationDeps = {
    upload: (dataUri, publicId) => uploadDataUri(dataUri, publicId),
    check: checkImageUrl,
    log: (m) => console.log(m),
};

async function main() {
    const uri = env.MONGO_URI || fail('MONGO_URI is not set (server/.env).');
    const host = new URL(uri.replace(/^mongodb(\+srv)?:/, 'http:')).hostname;
    const writing = has('apply') || has('restore');
    if (writing && args.get('confirm-host') !== host) {
        fail(`This writes to the database on "${host}". Re-run with --confirm-host=${host} if that is right.`);
    }
    if ((has('apply') || has('verify')) && !isCloudinaryEnabled()) {
        fail('CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET must be set (server/.env).');
    }

    await mongoose.connect(uri, { serverSelectionTimeoutMS: 10_000 });
    console.log(`Database: ${host}/${mongoose.connection.name}`);
    try {
        if (has('backup')) {
            const dir = path.join(__dirname, 'backups');
            fs.mkdirSync(dir, { recursive: true });
            const file = path.join(dir, `images-${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`);
            const n = await backupImages(Product, file);
            console.log(`Backed up ${n} listings to ${file}`);
            console.log(`Next: --apply --backup-file="${file}" --confirm-host=${host}`);
        } else if (has('apply')) {
            const file = args.get('backup-file') || fail('--apply needs --backup-file=<file from --backup>.');
            const backup = await readBackup(file);
            console.log(`Backup has ${backup.size} listings. Migrating...`);
            const r = await migrateImages(Product, backup, deps, {
                batchSize: Number(args.get('batch')) || 10,
                limit: Number(args.get('limit')) || Infinity,
            });
            console.log(`\nMigrated ${r.migrated} listings (${r.photos} photos).`);
            if (r.skippedNotInBackup) console.log(`Skipped ${r.skippedNotInBackup}: not in this backup (take a new backup and re-run).`);
            if (r.skippedChanged) console.log(`Skipped ${r.skippedChanged}: edited during the run (re-run to finish).`);
            r.failed.forEach((f) => console.log(`FAILED ${f.id}: ${f.reason} (left unchanged)`));
            console.log('\nNext: --verify');
            if (r.failed.length) process.exitCode = 1;
        } else if (has('verify')) {
            const v = await verifyMigration(Product, env.CLOUDINARY_CLOUD_NAME as string, deps);
            console.log(`Listings still with base64 photos: ${v.remainingBase64Listings}`);
            console.log(`Cloudinary photos checked: ${v.cloudinaryPhotos}, broken: ${v.brokenPhotos.length}`);
            v.brokenPhotos.forEach((b) => console.log(`BROKEN ${b.id}: ${b.url}`));
            const clean = v.remainingBase64Listings === 0 && v.brokenPhotos.length === 0;
            console.log(clean ? '\n✔ Migration verified.' : '\n✖ Not clean yet (see above).');
            if (!clean) process.exitCode = 1;
        } else if (has('restore')) {
            const file = args.get('backup-file') || fail('--restore needs --backup-file=<file>.');
            const n = await restoreImages(Product, await readBackup(file));
            console.log(`Restored original images on ${n} listings.`);
        } else {
            const plan = await planMigration(Product);
            console.log(`DRY RUN (nothing changed): ${plan.listings} listings, ${plan.photos} base64 photos, ${plan.megabytes} MB.`);
            console.log('Next: --backup');
        }
    } finally {
        await mongoose.disconnect();
    }
}

main().catch((err) => fail((err as Error).message));

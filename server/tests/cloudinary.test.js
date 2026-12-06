/**
 * Cloudinary photos: upload signatures, cleanup of removed photos, and the
 * base64 -> Cloudinary migration. Nothing here calls Cloudinary: the SDK's network
 * calls are spied on, and the migration gets a fake uploader.
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { v2: cloudinarySdk } = require('cloudinary');
const Product = require('../models/Product').default;
const { publicIdFromUrl } = require('../services/cloudinary');
const migration = require('../scripts/imageMigration');
const { api, createUser, auth, createProduct } = require('./helpers');

const CLOUD = { CLOUDINARY_CLOUD_NAME: 'campus-test', CLOUDINARY_API_KEY: '123456', CLOUDINARY_API_SECRET: 'test-secret' };
const ours = (id) => `https://res.cloudinary.com/campus-test/image/upload/v1712345/campusx/listings/${id}.jpg`;
const base64 = (tag) => `data:image/jpeg;base64,${Buffer.from(`photo-${tag}`).toString('base64')}`;

const withCloudinary = () => {
    beforeEach(() => Object.assign(process.env, CLOUD));
    afterEach(() => Object.keys(CLOUD).forEach((k) => delete process.env[k]));
};

describe('POST /api/uploads/signature', () => {
    it('requires login', async () => {
        expect((await api().post('/api/uploads/signature')).status).toBe(401);
    });

    it('answers enabled:false when Cloudinary is not configured (client keeps base64)', async () => {
        const res = await api().post('/api/uploads/signature').set(auth(await createUser()));
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ success: true, data: { enabled: false } });
    });

    describe('when configured', () => {
        withCloudinary();

        it('returns a valid Cloudinary signature and never the secret', async () => {
            const res = await api().post('/api/uploads/signature').set(auth(await createUser()));
            const d = res.body.data;
            expect(d).toMatchObject({ enabled: true, cloudName: 'campus-test', apiKey: '123456', folder: 'campusx/listings' });
            // Cloudinary's algorithm: sha1 of the sorted params "k=v&k=v" followed by the secret.
            const toSign = `allowed_formats=${d.allowedFormats}&folder=${d.folder}&timestamp=${d.timestamp}`;
            expect(d.signature).toBe(crypto.createHash('sha1').update(toSign + 'test-secret').digest('hex'));
            expect(JSON.stringify(res.body)).not.toContain('test-secret');
        });
    });
});

describe('publicIdFromUrl', () => {
    withCloudinary();

    it('extracts the id of our own photos only', () => {
        expect(publicIdFromUrl(ours('abc'))).toBe('campusx/listings/abc');
        expect(publicIdFromUrl('https://res.cloudinary.com/campus-test/image/upload/campusx/listings/x.webp')).toBe('campusx/listings/x');
        expect(publicIdFromUrl('https://res.cloudinary.com/someone-else/image/upload/v1/campusx/listings/x.jpg')).toBeNull();
        expect(publicIdFromUrl('https://res.cloudinary.com/campus-test/image/upload/v1/other-folder/x.jpg')).toBeNull();
        expect(publicIdFromUrl(base64('a'))).toBeNull();
        expect(publicIdFromUrl('default')).toBeNull();
    });
});

describe('removing photos deletes them from Cloudinary', () => {
    withCloudinary();
    let destroy;
    beforeEach(() => {
        destroy = jest.spyOn(cloudinarySdk.api, 'delete_resources').mockResolvedValue({ deleted: {} });
    });
    afterEach(() => destroy.mockRestore());

    it('on delete: removes our photos, ignores base64 and other sites', async () => {
        const seller = await createUser();
        const p = await createProduct(seller, { images: [ours('a'), base64('b'), 'https://example.com/c.jpg'] });
        const res = await api().delete(`/api/products/${p._id}`).set(auth(seller));
        expect(res.status).toBe(200);
        expect(destroy).toHaveBeenCalledWith(['campusx/listings/a']);
    });

    it('on edit: removes only the photos the seller took out', async () => {
        const seller = await createUser();
        const p = await createProduct(seller, { images: [ours('keep'), ours('drop')] });
        const res = await api().put(`/api/products/${p._id}`).set(auth(seller)).send({ images: [ours('keep'), ours('new')] });
        expect(res.status).toBe(200);
        expect(destroy).toHaveBeenCalledWith(['campusx/listings/drop']);
    });

    it('a Cloudinary error never fails the request', async () => {
        destroy.mockRejectedValue(new Error('Cloudinary down'));
        const seller = await createUser();
        const p = await createProduct(seller, { images: [ours('a')] });
        expect((await api().delete(`/api/products/${p._id}`).set(auth(seller))).status).toBe(200);
    });

    it('does nothing when Cloudinary is not configured', async () => {
        Object.keys(CLOUD).forEach((k) => delete process.env[k]);
        const seller = await createUser();
        const p = await createProduct(seller, { images: [ours('a')] });
        await api().delete(`/api/products/${p._id}`).set(auth(seller));
        expect(destroy).not.toHaveBeenCalled();
    });
});

describe('image migration (scripts/imageMigration.ts)', () => {
    let dir;
    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'img-migration-'));
    });
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    /** A fake Cloudinary: records uploads, can be told to fail. */
    const fakeDeps = ({ failOn = () => false, brokenUrls = new Set() } = {}) => {
        const uploads = [];
        return {
            uploads,
            log: () => {},
            upload: async (dataUri, publicId) => {
                if (failOn(publicId)) throw new Error('upload failed');
                uploads.push(publicId);
                return { url: `https://res.cloudinary.com/campus-test/image/upload/v1/campusx/listings/${publicId}.jpg`, bytes: dataUri.length };
            },
            check: async (url) => !brokenUrls.has(url),
        };
    };

    const backupNow = async () => {
        const file = path.join(dir, 'backup.jsonl');
        await migration.backupImages(Product, file);
        return migration.readBackup(file);
    };

    it('dry run counts listings and photos, changes nothing', async () => {
        const seller = await createUser();
        await createProduct(seller, { images: [base64('a'), base64('b')] });
        await createProduct(seller, { images: ['https://example.com/x.jpg'] });
        const plan = await migration.planMigration(Product);
        expect(plan).toMatchObject({ listings: 1, photos: 2 });
        expect(await Product.countDocuments({ images: /^data:/ })).toBe(1);
    });

    it('backup -> migrate: switches base64 to verified URLs, keeps other images, keeps order', async () => {
        const seller = await createUser();
        const p = await createProduct(seller, { images: [base64('a'), 'https://example.com/x.jpg', base64('c')] });
        const backup = await backupNow();
        expect(backup.get(String(p._id))).toEqual(p.images);

        const deps = fakeDeps();
        const r = await migration.migrateImages(Product, backup, deps, { batchSize: 2 });
        expect(r).toMatchObject({ migrated: 1, photos: 2, failed: [] });
        const after = await Product.findById(p._id).lean();
        expect(after.images).toEqual([
            `https://res.cloudinary.com/campus-test/image/upload/v1/campusx/listings/${p._id}_0.jpg`,
            'https://example.com/x.jpg',
            `https://res.cloudinary.com/campus-test/image/upload/v1/campusx/listings/${p._id}_2.jpg`,
        ]);
    });

    it('never migrates a listing that is not in the backup', async () => {
        const seller = await createUser();
        const backup = await backupNow(); // empty: taken before the listing existed
        await createProduct(seller, { images: [base64('a')] });
        const r = await migration.migrateImages(Product, backup, fakeDeps());
        expect(r).toMatchObject({ migrated: 0, skippedNotInBackup: 1 });
    });

    it('all or nothing per listing: one failed photo leaves the listing untouched', async () => {
        const seller = await createUser();
        const p = await createProduct(seller, { images: [base64('a'), base64('b')] });
        const r = await migration.migrateImages(Product, await backupNow(), fakeDeps({ failOn: (id) => id.endsWith('_1') }));
        expect(r.migrated).toBe(0);
        expect(r.failed).toEqual([{ id: String(p._id), reason: 'upload failed' }]);
        expect((await Product.findById(p._id).lean()).images).toEqual(p.images);
    });

    it('an upload whose URL does not load is treated as a failure', async () => {
        const seller = await createUser();
        const p = await createProduct(seller, { images: [base64('a')] });
        const broken = new Set([`https://res.cloudinary.com/campus-test/image/upload/v1/campusx/listings/${p._id}_0.jpg`]);
        const r = await migration.migrateImages(Product, await backupNow(), fakeDeps({ brokenUrls: broken }));
        expect(r.failed).toHaveLength(1);
        expect((await Product.findById(p._id).lean()).images).toEqual(p.images);
    });

    it('a seller edit during the run wins (listing skipped, not overwritten)', async () => {
        const seller = await createUser();
        const p = await createProduct(seller, { images: [base64('a')] });
        const backup = await backupNow();
        const deps = fakeDeps();
        const upload = deps.upload;
        deps.upload = async (...a) => {
            await Product.updateOne({ _id: p._id }, { $set: { images: ['https://example.com/new.jpg'] } });
            return upload(...a);
        };
        const r = await migration.migrateImages(Product, backup, deps);
        expect(r).toMatchObject({ migrated: 0, skippedChanged: 1 });
        expect((await Product.findById(p._id).lean()).images).toEqual(['https://example.com/new.jpg']);
    });

    it('is safe to re-run, and verify/restore work', async () => {
        const seller = await createUser();
        const p = await createProduct(seller, { images: [base64('a')] });
        const backup = await backupNow();
        await migration.migrateImages(Product, backup, fakeDeps());
        const again = await migration.migrateImages(Product, backup, fakeDeps());
        expect(again.migrated).toBe(0); // nothing base64 left to do

        const v = await migration.verifyMigration(Product, 'campus-test', { check: async () => true });
        expect(v).toEqual({ remainingBase64Listings: 0, cloudinaryPhotos: 1, brokenPhotos: [] });

        expect(await migration.restoreImages(Product, backup)).toBe(1);
        expect((await Product.findById(p._id).lean()).images).toEqual(p.images);
    });

    it('never overwrites an existing backup file', async () => {
        const file = path.join(dir, 'backup.jsonl');
        fs.writeFileSync(file, 'earlier backup');
        await expect(migration.backupImages(Product, file)).rejects.toThrow();
        expect(fs.readFileSync(file, 'utf8')).toBe('earlier backup');
    });
});

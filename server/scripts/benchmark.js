/**
 * Performance benchmark: realistic data in an IN-MEMORY MongoDB, the real Express app,
 * real HTTP requests. Never touches a real database (MONGO_URI is ignored).
 *
 *   npx tsx scripts/benchmark.js [label]
 *   npx tsx scripts/benchmark.js <label> --cloudinary   (photos stored as Cloudinary URLs, not base64)
 *
 * Prints, per endpoint: response size and median time; per query: MongoDB's plan
 * (COLLSCAN = reads the whole collection, IXSCAN = uses an index) and how many
 * documents it had to read to return its results. Results are also written to
 * scripts/benchmark-results/<label>.json so runs can be compared.
 *
 * Data (deliberately conservative: real phone photos are usually larger):
 * - 300 listings from 21 sellers, 2 images each, ~150 KB of base64 per image
 * - one seller with 60 listings
 * - one buyer with 40 conversations; ~1,500 messages in total, one chat has 300
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

// Configure BEFORE the app is loaded. Empty Upstash vars => in-memory rate limits.
Object.assign(process.env, {
    NODE_ENV: 'benchmark',
    JWT_SECRET: 'benchmark-secret',
    JWT_EXPIRE: '1h',
    UPSTASH_REDIS_REST_URL: '',
    UPSTASH_REDIS_REST_TOKEN: '',
    DOTENV_CONFIG_QUIET: 'true',
});

const { MongoMemoryServer } = require('mongodb-memory-server');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');

const RUNS = 15;
const label = process.argv[2] || 'run';

const fakeImage = (kb) => `data:image/jpeg;base64,${crypto.randomBytes(Math.floor((kb * 1024 * 3) / 4)).toString('base64')}`;
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;

async function seed() {
    const User = require('../models/User').default;
    const Product = require('../models/Product').default;
    const Conversation = require('../models/Conversation').default;
    const Message = require('../models/Message').default;

    const mkUser = (i) => ({
        name: `User ${i}`,
        email: `user${i}@bench.ac.in`,
        password: 'x'.repeat(60), // never used to log in; tokens are signed directly
        college: `College ${i % 3}`,
        department: 'CS',
        year: '2',
        emailVerified: true,
        isVerified: true,
    });
    // insertMany skips the password-hashing hook (fast) - fine for a benchmark.
    const users = await User.insertMany(Array.from({ length: 22 }, (_, i) => mkUser(i)), { lean: true });
    const [mainSeller, buyer, ...others] = users;

    const categories = ['ELECTRONICS', 'STUDY & ACADEMICS', 'VEHICLES & MOBILITY', 'HOSTEL & LIVING'];
    const words = ['calculator', 'textbook', 'cycle', 'lamp', 'laptop', 'mattress', 'kettle', 'notes'];
    const base64Images = [fakeImage(150), fakeImage(150)]; // same bytes reused: size is what matters
    const asUrl = (i, k) => `https://res.cloudinary.com/campus/image/upload/v1712345678/campusx/listings/${i}_${k}.jpg`;
    const useUrls = process.argv.includes('--cloudinary');
    const products = [];
    for (let i = 0; i < 300; i++) {
        const seller = i < 60 ? mainSeller : others[i % others.length];
        products.push({
            title: `Used ${words[i % words.length]} #${i}`,
            description: `A well kept ${words[i % words.length]}, used for one semester. Pickup from hostel.`,
            price: 100 + i,
            category: categories[i % categories.length],
            condition: 'Good',
            images: useUrls ? [asUrl(i, 0), asUrl(i, 1)] : base64Images,
            seller: seller._id,
            college: seller.college,
            status: i % 10 === 0 ? 'Sold' : 'Available',
            views: i,
            tags: [words[i % words.length]],
            createdAt: new Date(Date.now() - i * 60_000),
        });
    }
    const savedProducts = await Product.insertMany(products, { lean: true });

    // 40 conversations for the buyer, with other sellers' products
    const conversations = await Conversation.insertMany(
        others.slice(0, 20).flatMap((seller, i) => [0, 1].map((k) => ({
            participants: [buyer._id, seller._id],
            product: savedProducts[60 + i * 2 + k]._id,
            lastMessage: 'see you at the gate',
            lastMessageAt: new Date(Date.now() - (i * 2 + k) * 3_600_000),
            unreadCounts: { [buyer._id.toString()]: 1 },
        }))),
        { lean: true }
    );

    const messages = [];
    conversations.forEach((c, ci) => {
        const seller = c.participants[1];
        const count = ci === 0 ? 300 : 30;
        for (let m = 0; m < count; m++) {
            const fromBuyer = m % 2 === 0;
            messages.push({
                conversation: c._id,
                sender: fromBuyer ? buyer._id : seller,
                receiver: fromBuyer ? seller : buyer._id,
                text: `Message ${m}: is it still available? I can pick it up after class.`,
                status: 'read',
                productId: c.product,
                productName: 'Item',
                createdAt: new Date(Date.now() - (count - m) * 60_000),
            });
        }
    });
    await Message.insertMany(messages, { lean: true });

    return { mainSeller, buyer, productId: savedProducts[1]._id, longChatId: conversations[0]._id };
}

async function explainQueries({ mainSeller, buyer, longChatId }) {
    const Product = require('../models/Product').default;
    const Conversation = require('../models/Conversation').default;
    const Message = require('../models/Message').default;

    const plan = (stats) => {
        // Walk the winning plan down to its leaf stage (COLLSCAN or IXSCAN)
        let stage = stats.queryPlanner.winningPlan;
        while (stage.inputStage || stage.queryPlan) stage = stage.inputStage || stage.queryPlan;
        return {
            stage: stage.stage,
            docsExamined: stats.executionStats.totalDocsExamined,
            returned: stats.executionStats.nReturned,
        };
    };

    const q = {
        'products: list (home/search)': () => Product.find({ status: 'Available' }).sort({ createdAt: -1 }).limit(12),
        'products: by category': () =>
            Product.find({ status: 'Available', category: 'ELECTRONICS' }).sort({ createdAt: -1 }).limit(12),
        'products: my listings': () => Product.find({ seller: mainSeller._id }).sort('-createdAt'),
        'dashboard: active count': () => Product.find({ seller: mainSeller._id, status: 'Available' }),
        'conversations: inbox': () =>
            Conversation.find({ participants: buyer._id, hiddenFor: { $ne: buyer._id } }).sort({ lastMessageAt: -1 }).limit(50),
        'messages: chat history': () => Message.find({ conversation: longChatId }).sort({ createdAt: -1 }).limit(50),
        'messages: unread to mark read': () =>
            Message.find({ conversation: longChatId, receiver: buyer._id, status: { $ne: 'read' } }),
        'messages: inquiries (dashboard)': () => Message.find({ receiver: mainSeller._id, productId: { $ne: null } }),
    };

    const out = {};
    for (const [name, build] of Object.entries(q)) out[name] = plan(await build().explain('executionStats'));
    return out;
}

async function timeEndpoints(base, { mainSeller, buyer, productId, longChatId }) {
    const tokenFor = (u) => jwt.sign({ id: u._id }, process.env.JWT_SECRET, { expiresIn: '1h' });
    const sellerAuth = { Authorization: `Bearer ${tokenFor(mainSeller)}` };
    const buyerAuth = { Authorization: `Bearer ${tokenFor(buyer)}` };

    const endpoints = {
        'GET /api/products (search page, 12)': ['/api/products', {}],
        'GET /api/products?limit=2 (home)': ['/api/products?limit=2', {}],
        'GET /api/products?category=ELECTRONICS': ['/api/products?category=ELECTRONICS', {}],
        'GET /api/products?keyword=calculator': ['/api/products?keyword=calculator', {}],
        'GET /api/products/:id': [`/api/products/${productId}`, {}],
        'GET /api/products/my-listings (60)': ['/api/products/my-listings', sellerAuth],
        'GET /api/dashboard/overview': ['/api/dashboard/overview', sellerAuth],
        'GET /api/messages/conversations (40)': ['/api/messages/conversations', buyerAuth],
        'GET /api/messages/:id (300-message chat)': [`/api/messages/${longChatId}`, buyerAuth],
    };

    const out = {};
    for (const [name, [url, headers]] of Object.entries(endpoints)) {
        const times = [];
        let bytes = 0;
        let status = 0;
        for (let i = 0; i < RUNS + 2; i++) {
            const t0 = process.hrtime.bigint();
            const res = await fetch(base + url, { headers });
            const body = await res.arrayBuffer();
            const ms = Number(process.hrtime.bigint() - t0) / 1e6;
            if (i >= 2) times.push(ms); // first 2 runs warm up caches
            bytes = body.byteLength;
            status = res.status;
        }
        out[name] = { status, bytes, medianMs: Number(median(times).toFixed(1)) };
    }
    return out;
}

(async () => {
    const mongod = await MongoMemoryServer.create();
    try {
        await mongoose.connect(mongod.getUri(), { dbName: 'benchmark' });
        // Build the indexes the models declare, as production does on startup.
        await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));

        const app = require('../app').default;
        const ctx = await seed();
        const server = http.createServer(app);
        await new Promise((r) => server.listen(0, '127.0.0.1', r));
        const base = `http://127.0.0.1:${server.address().port}`;

        const endpoints = await timeEndpoints(base, ctx);
        const queries = await explainQueries(ctx);
        server.close();

        console.log(`\n## Endpoints (${label}, median of ${RUNS})\n`);
        console.log('| Endpoint | Status | Size | Median |\n|---|---|---|---|');
        for (const [k, v] of Object.entries(endpoints)) console.log(`| ${k} | ${v.status} | ${kb(v.bytes)} | ${v.medianMs} ms |`);
        console.log(`\n## Queries (${label})\n`);
        console.log('| Query | Plan | Docs read | Returned |\n|---|---|---|---|');
        for (const [k, v] of Object.entries(queries)) console.log(`| ${k} | ${v.stage} | ${v.docsExamined} | ${v.returned} |`);

        const dir = path.join(__dirname, 'benchmark-results');
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, `${label}.json`), JSON.stringify({ endpoints, queries }, null, 2));
    } finally {
        await mongoose.disconnect();
        await mongod.stop();
    }
})();

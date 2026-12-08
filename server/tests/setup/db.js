// Each test file gets its own database on the shared in-memory server,
// so files can run in parallel without seeing each other's data.
const mongoose = require('mongoose');

beforeAll(async () => {
    const dbName = `test_${process.env.JEST_WORKER_ID}_${Date.now()}`;
    await mongoose.connect(process.env.MONGO_TEST_URI, { dbName });
    // Build indexes (e.g. the product text index) before tests query them.
    await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
});

// Every test starts with empty rate-limit counters (in-memory store, see setup/env.js).
const { resetRateLimits } = require('../../rateLimit/store');
beforeEach(() => resetRateLimits());

afterEach(async () => {
    const collections = await mongoose.connection.db.collections();
    await Promise.all(collections.map((c) => c.deleteMany({})));
});

afterAll(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
});

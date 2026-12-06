// Starts ONE in-memory MongoDB for the whole test run.
// Tests never touch the real database: MONGO_URI from .env is ignored.
const { MongoMemoryServer } = require('mongodb-memory-server');

module.exports = async () => {
    const mongod = await MongoMemoryServer.create();
    globalThis.__MONGOD__ = mongod;
    process.env.MONGO_TEST_URI = mongod.getUri();
};

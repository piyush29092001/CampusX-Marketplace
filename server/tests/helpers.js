const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../app').default;
const User = require('../models/User').default;
const Product = require('../models/Product').default;

const api = () => request(app);

const PASSWORD = 'Passw0rd!x';

let counter = 0;
const uniqueEmail = (prefix = 'user') => `${prefix}${++counter}_${Date.now()}@college.ac.in`;

/** Creates a verified local user straight in the DB (password is hashed by the model hook). */
const createUser = (overrides = {}) =>
    User.create({
        name: 'Test User',
        email: uniqueEmail(),
        password: PASSWORD,
        provider: 'local',
        college: 'Test College',
        department: 'CSE',
        year: '2',
        emailVerified: true,
        isVerified: true,
        ...overrides,
    });

/** Signs a JWT exactly like authController.sendTokenResponse does. */
const tokenFor = (user) =>
    jwt.sign({ id: user._id, email: user.email, role: user.role }, process.env.JWT_SECRET, { expiresIn: '1h' });

const auth = (user) => ({ Authorization: `Bearer ${tokenFor(user)}` });

const productInput = (overrides = {}) => ({
    title: 'Casio FX-991EX Calculator',
    description: 'Scientific calculator, barely used.',
    price: 900,
    category: 'STUDY & ACADEMICS',
    subcategory: 'Calculators',
    tags: ['calculator'],
    searchKeywords: ['casio', 'calculator'],
    condition: 'Like New',
    images: ['https://example.com/a.jpg'],
    ...overrides,
});

const createProduct = (seller, overrides = {}) =>
    Product.create({ ...productInput(), seller: seller._id, college: seller.college, ...overrides });

/**
 * Turns a JSON value into its "shape": keys and value types, no data.
 * Snapshots of shapes are the API contract: if a later change renames,
 * removes or retypes a field, the snapshot test fails.
 */
const shape = (value) => {
    if (value === null) return 'null';
    if (Array.isArray(value)) return value.length ? [shape(value[0])] : [];
    if (typeof value === 'object') {
        // Map fields such as unreadCounts use user ids as keys; normalize them so
        // the snapshot describes the structure, not this run's random ids.
        return Object.keys(value)
            .sort()
            .reduce((acc, k) => ({ ...acc, [/^[a-f0-9]{24}$/.test(k) ? '<objectId>' : k]: shape(value[k]) }), {});
    }
    return typeof value;
};

module.exports = { api, PASSWORD, uniqueEmail, createUser, tokenFor, auth, productInput, createProduct, shape };

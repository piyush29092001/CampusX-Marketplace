import type { UserDocument } from '../models/User';

declare global {
    namespace Express {
        interface Request {
            /**
             * Set by the `protect` middleware.
             * It can be null: a valid token whose user was deleted is NOT rejected
             * by `protect` today (known bug, see tests/auth.test.js).
             */
            user?: UserDocument | null;
        }
    }
}

export {};

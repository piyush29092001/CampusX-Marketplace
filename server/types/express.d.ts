import type { UserDocument } from '../models/User';

declare global {
    namespace Express {
        interface Request {
            /** Set by the `protect` middleware. Read it with authUser(req) / authUserId(req). */
            user?: UserDocument;
        }
    }
}

export {};

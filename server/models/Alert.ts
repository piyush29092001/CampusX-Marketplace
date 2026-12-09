import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import { PRODUCT_CATEGORIES } from './Product';

/**
 * A "wanted" alert: "email me when someone lists <keyword> in <category> between
 * <minPrice> and <maxPrice>". Empty keyword/category and null prices mean "any".
 */
export interface IAlert {
    user: Types.ObjectId;
    keyword: string;
    category: string;
    minPrice: number | null;
    maxPrice: number | null;
    active: boolean;
    /** Last time this alert sent an email (limits how often one alert can email). */
    lastNotifiedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
}

export type AlertDocument = HydratedDocument<IAlert>;

/** One user may keep at most this many alerts. */
export const MAX_ALERTS_PER_USER = 10;

const alertSchema = new Schema<IAlert>(
    {
        user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        keyword: { type: String, trim: true, lowercase: true, maxlength: 60, default: '' },
        category: { type: String, enum: ['', ...PRODUCT_CATEGORIES], default: '' },
        minPrice: { type: Number, min: 0, default: null },
        maxPrice: { type: Number, min: 0, default: null },
        active: { type: Boolean, default: true },
        lastNotifiedAt: { type: Date, default: null },
    },
    { timestamps: true }
);

// "My alerts" page.
alertSchema.index({ user: 1, createdAt: -1 });
// New listing -> candidate alerts: active ones for that category (or any category).
alertSchema.index({ active: 1, category: 1 });

const Alert = model<IAlert>('Alert', alertSchema);

export default Alert;

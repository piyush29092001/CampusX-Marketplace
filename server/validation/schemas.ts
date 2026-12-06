/**
 * Zod schemas for every request body.
 *
 * Design rule for this phase: Zod checks TYPES, controllers keep the BUSINESS RULES.
 * - Fields are optional here when the controller already answers a missing field with
 *   its own specific error (e.g. "Please provide email and OTP"). That keeps every
 *   existing response exactly the same.
 * - What Zod adds: a field that should be text can no longer be an object or a number.
 *   That blocks NoSQL operator injection such as { "email": { "$ne": null } }.
 *
 * Request types are inferred from these schemas (z.infer), so the type and the
 * runtime check can never drift apart.
 */
import { z } from 'zod';

const text = z.string();
const optionalText = text.optional();
/** Numbers that Mongoose would also accept as numeric strings ("900"). */
const numberLike = z.union([z.number(), z.string()]);
const stringList = z.array(z.string());

// ---------- auth ----------
export const registerBody = z.object({
    name: optionalText,
    email: optionalText,
    password: optionalText,
    college: optionalText,
    department: optionalText,
    year: z.union([z.string(), z.number()]).optional(),
});

export const loginBody = z.object({
    email: optionalText,
    password: optionalText,
});

export const verifyEmailBody = z.object({
    email: optionalText,
    otp: optionalText,
});

export const resendOtpBody = z.object({
    email: optionalText,
});

export const googleAuthBody = z.object({
    idToken: optionalText,
});

export const refreshSessionBody = z.object({
    firebaseIdToken: optionalText,
});

// ---------- products ----------
const productFields = {
    title: optionalText,
    description: optionalText,
    price: numberLike.optional(),
    category: optionalText,
    subcategory: optionalText,
    tags: stringList.optional(),
    searchKeywords: stringList.optional(),
    condition: optionalText,
    images: stringList.optional(),
    college: optionalText,
};

/**
 * looseObject keeps unknown keys because createProduct saves the whole body today.
 * KNOWN ISSUE (security phase): that lets a client set fields like `views`.
 */
export const createProductBody = z.looseObject(productFields);

export const updateProductBody = z.object(productFields);

export const updateProductStatusBody = z.object({
    status: text.nullish(),
});

// ---------- messages ----------
export const startConversationBody = z.object({
    productId: optionalText,
});

export const sendMessageBody = z.object({
    conversationId: optionalText,
    receiverId: optionalText,
    type: optionalText,
    text: optionalText,
    imageUrl: optionalText,
    replyTo: text.nullish(),
    productId: text.nullish(),
    productName: text.nullish(),
});

// ---------- AI ----------
export const analyzeListingBody = z.looseObject({
    productName: optionalText,
    category: optionalText,
    brand: optionalText,
    model: optionalText,
    purchaseYear: numberLike.optional(),
    originalPrice: numberLike.optional(),
    additionalInformation: optionalText,
    productImages: stringList.optional(),
});

export type RegisterBody = z.infer<typeof registerBody>;
export type LoginBody = z.infer<typeof loginBody>;
export type VerifyEmailBody = z.infer<typeof verifyEmailBody>;
export type ResendOtpBody = z.infer<typeof resendOtpBody>;
export type GoogleAuthBody = z.infer<typeof googleAuthBody>;
export type RefreshSessionBody = z.infer<typeof refreshSessionBody>;
export type CreateProductBody = z.infer<typeof createProductBody>;
export type UpdateProductBody = z.infer<typeof updateProductBody>;
export type UpdateProductStatusBody = z.infer<typeof updateProductStatusBody>;
export type StartConversationBody = z.infer<typeof startConversationBody>;
export type SendMessageBody = z.infer<typeof sendMessageBody>;
export type AnalyzeListingBody = z.infer<typeof analyzeListingBody>;

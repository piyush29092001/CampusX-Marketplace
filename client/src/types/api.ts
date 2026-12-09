/**
 * The API's JSON as the browser receives it ("wire types").
 *
 * Why separate from the server's Mongoose types: after JSON.stringify, ObjectIds
 * become strings and Dates become ISO strings, so the browser never sees the
 * server's in-memory types. These mirror server/types/api.ts and the response
 * shapes pinned by server/tests/__snapshots__.
 */

export type Id = string;
/** ISO date string, e.g. "2026-12-06T10:00:00.000Z" */
export type IsoDate = string;

// ---------- envelopes ----------
export interface ApiError {
    success: false;
    error?: string;
    message?: string;
    code?: string;
    details?: { path: string; message: string }[];
}

export type ApiData<T> = { success: true; data: T } | ApiError;
export type ApiMessage = { success: true; message: string } | ApiError;

// ---------- auth ----------
export type AuthProvider = 'local' | 'google';

export interface AuthUser {
    id: Id;
    name: string;
    email: string;
    college: string;
    department: string;
    avatar?: string;
    isVerified?: boolean;
    emailVerified: boolean;
    role: 'user' | 'admin';
    provider: AuthProvider;
}

export type AuthTokenResponse = { success: true; token: string; user: AuthUser } | ApiError;
export type MeResponse = { success: true; user: AuthUser } | ApiError;

/** What our JWT payload holds (decoded in the browser only to read the user id/email). */
export interface TokenPayload {
    id: Id;
    email?: string;
    role?: string;
}

// ---------- products ----------
export type ProductCategory = 'ELECTRONICS' | 'STUDY & ACADEMICS' | 'VEHICLES & MOBILITY' | 'HOSTEL & LIVING';
export type ProductCondition = 'Like New' | 'Good' | 'Fair' | 'Poor';
export type ProductStatus = 'Available' | 'Sold' | 'Draft';

export interface SellerSummary {
    _id: Id;
    name: string;
    avatar?: string;
    college?: string;
    isVerified?: boolean;
}

export interface Product {
    _id: Id;
    title: string;
    description: string;
    price: number;
    category: ProductCategory;
    subcategory?: string;
    tags: string[];
    searchKeywords: string[];
    condition: ProductCondition;
    images: string[];
    /** Populated on list/detail endpoints; null if the seller's account was deleted. */
    seller: SellerSummary | null;
    college: string;
    status: ProductStatus;
    views: number;
    createdAt: IsoDate;
    updatedAt: IsoDate;
}

/** GET /api/products/my-listings: seller is NOT populated, plus an inquiry count. */
export interface MyListing extends Omit<Product, 'seller'> {
    seller: Id;
    inquiries: number;
}

export interface Pagination {
    total: number;
    limit: number;
    page: number;
    pages: number;
}

export type ProductListResponse = { success: true; data: Product[]; pagination: Pagination } | ApiError;

export interface DashboardOverview {
    activeListings: number;
    itemsSold: number;
    totalViews: number;
    buyerInquiries: number;
    recentTransactions: Pick<Product, '_id' | 'title' | 'price' | 'status' | 'createdAt' | 'images'>[];
}

// ---------- messages ----------
export interface ChatUser {
    _id: Id;
    name: string;
    avatar?: string;
    isVerified?: boolean;
}

export type ConversationProduct = Pick<Product, '_id' | 'title' | 'price' | 'images' | 'status'>;

export interface Conversation {
    _id: Id;
    participants: ChatUser[];
    /** Populated on HTTP responses; may be missing for old threads. */
    product?: ConversationProduct | null;
    hiddenFor?: Id[];
    lastMessage: string;
    lastMessageAt: IsoDate | Date;
    unreadCounts: Record<Id, number>;
}

export type MessageType = 'text' | 'image';
export type MessageStatus = 'sent' | 'delivered' | 'read';

export interface ReplyPreview {
    _id: Id;
    sender: Id;
    text: string;
    imageUrl: string;
    type?: MessageType;
    deletedForEveryone: boolean;
}

export interface Message {
    _id: Id;
    conversation: Id;
    sender: Id;
    receiver: Id;
    type: MessageType;
    text: string;
    imageUrl: string;
    status: MessageStatus;
    /**
     * Populated (ReplyPreview) when loaded via GET /api/messages/:id,
     * but only an id string in POST /send responses and socket `new_message`.
     */
    replyTo: Id | ReplyPreview | null;
    deletedForEveryone: boolean;
    productId: Id | null;
    productName: string | null;
    createdAt: IsoDate | Date;
    /** Changes when the status changes or the message is deleted (used by polling). */
    updatedAt?: IsoDate;
}

/** GET /api/messages/:conversationId/updates?since=: messages new or changed since `since`. */
export type MessageUpdatesResponse = { success: true; data: Message[]; serverTime: IsoDate } | ApiError;

export type SendMessageResponse = { success: true; data: Message; conversation: Conversation } | ApiError;

// ---------- AI listing assistant ----------
export interface AnalyzedListing {
    validProduct: true;
    productName: string;
    category: ProductCategory;
    subcategory: string;
    tags: string[];
    searchKeywords: string[];
    brand: string;
    model: string;
    condition: string;
    conditionConfidence: string;
    estimatedAge: string;
    visibleFeatures: string[];
    includedItems: string[];
    visibleDamage: string[];
    priceRange: { min: number; max: number };
    recommendedPrice: number;
    priceReason: string;
    descriptions: { short35: string; medium55: string; detailed80: string };
}

export type AnalyzeListingResponse =
    | AnalyzedListing
    | { validProduct: false; message: string }
    | { success: false; aiUnavailable?: true; message: string };

// ---------- wanted alerts ----------
/** "Email me when someone lists <keyword> in <category> between min and max." Empty = any. */
export interface WantedAlert {
    _id: Id;
    keyword: string;
    category: string;
    minPrice: number | null;
    maxPrice: number | null;
    active: boolean;
    lastNotifiedAt: string | null;
    createdAt: string;
}

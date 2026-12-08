/**
 * Shapes of what the API sends back. These are the contract with the frontend:
 * the same shapes are pinned by the snapshot tests in tests/__snapshots__.
 * Field names must not change without a frontend change.
 */
import type { AuthProvider, UserRole } from '../models/User';

/** Generic error body. Most errors are { success: false, error }, some add a message or code. */
export interface ApiErrorBody {
    success: false;
    error?: string;
    message?: string;
    code?: string;
    /** Only on 400 validation errors from validateBody(). */
    details?: { path: string; message: string }[];
}

export interface ApiMessageBody {
    success: true;
    message: string;
}

export interface ApiDataBody<T> {
    success: true;
    data: T;
}

/** User as returned by login / google / refresh-session. */
export interface AuthUserDTO {
    id: unknown; // an ObjectId, serialised to a string by res.json
    name: string;
    email: string;
    college: string;
    department: string;
    avatar: string;
    isVerified: boolean;
    emailVerified: boolean;
    role: UserRole;
    provider: AuthProvider;
}

export interface AuthTokenBody {
    success: true;
    token: string;
    user: AuthUserDTO;
}

/** GET /api/auth/me: note it is a smaller user object than AuthUserDTO. */
export interface MeBody {
    success: true;
    user: Pick<AuthUserDTO, 'id' | 'name' | 'email' | 'role' | 'emailVerified' | 'college' | 'department' | 'provider'>;
}

export interface Pagination {
    total: number;
    limit: number;
    page: number | undefined;
    pages: number;
}

export interface PaginatedBody<T> {
    success: true;
    data: T[];
    pagination: Pagination;
}

export interface DashboardOverview {
    activeListings: number;
    itemsSold: number;
    totalViews: number;
    buyerInquiries: number;
    recentTransactions: unknown[];
}

export interface AIUnavailableBody {
    success: false;
    aiUnavailable: true;
    message: string;
}

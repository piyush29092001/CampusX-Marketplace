import { Schema, model, type Model, type HydratedDocument, type Types } from 'mongoose';
import bcrypt from 'bcrypt';

export type AuthProvider = 'local' | 'google';
export type UserRole = 'user' | 'admin';

export interface IUser {
    name: string;
    email: string;
    password?: string;
    provider: AuthProvider;
    college: string;
    department: string;
    year: string;
    isVerified: boolean;
    emailVerified: boolean;
    otpHash?: string;
    otpExpiresAt?: Date;
    /** Wrong guesses against the current OTP (reset whenever a new OTP is issued). */
    otpAttempts?: number;
    avatar: string;
    role: UserRole;
    savedProducts: Types.ObjectId[];
    createdAt: Date;
    updatedAt: Date;
}

export interface IUserMethods {
    matchPassword(enteredPassword: string): Promise<boolean>;
}

export type UserModel = Model<IUser, object, IUserMethods>;
export type UserDocument = HydratedDocument<IUser, IUserMethods>;

const userSchema = new Schema<IUser, UserModel, IUserMethods>(
    {
        name: {
            type: String,
            required: [true, 'Please add a name'],
        },
        email: {
            type: String,
            required: [true, 'Please add an email'],
            unique: true,
            match: [/^\w+([\.-]?\w+)*@\w+([\.-]?\w+)*(\.\w{2,3})+$/, 'Please add a valid email'],
        },
        password: {
            type: String,
            minlength: 6,
            select: false,
        },
        provider: {
            type: String,
            enum: ['local', 'google'],
            default: 'local',
        },
        college: {
            type: String,
            required: [true, 'Please select a college'],
        },
        department: {
            type: String,
            required: [true, 'Please add your department'],
        },
        year: {
            type: String,
            required: [true, 'Please add your year of study'],
        },
        isVerified: {
            type: Boolean,
            default: false,
        },
        emailVerified: {
            type: Boolean,
            default: false,
        },
        otpHash: {
            type: String,
            select: false,
        },
        otpExpiresAt: {
            type: Date,
            select: false,
        },
        otpAttempts: {
            type: Number,
            default: 0,
            select: false,
        },
        avatar: {
            type: String,
            default: 'default.jpg',
        },
        role: {
            type: String,
            enum: ['user', 'admin'],
            default: 'user',
        },
        savedProducts: [
            {
                type: Schema.Types.ObjectId,
                ref: 'Product',
            },
        ],
    },
    {
        timestamps: true,
    }
);

// Encrypt password using bcrypt
userSchema.pre('save', async function () {
    if (!this.isModified('password') || !this.password) {
        return;
    }
    const salt = await bcrypt.genSalt(10);
    this.password = await bcrypt.hash(this.password, salt);
});

// Match user entered password to hashed password in database
userSchema.method('matchPassword', async function (this: UserDocument, enteredPassword: string): Promise<boolean> {
    if (!this.password) return false;
    return bcrypt.compare(enteredPassword, this.password);
});

const User = model<IUser, UserModel>('User', userSchema);

export default User;

import { Schema, model, type HydratedDocument, type Types } from 'mongoose';

export type MessageType = 'text' | 'image';
export type MessageStatus = 'sent' | 'delivered' | 'read';

export interface IMessage {
    conversation: Types.ObjectId;
    sender: Types.ObjectId;
    receiver: Types.ObjectId;
    type: MessageType;
    text: string;
    imageUrl: string;
    status: MessageStatus;
    replyTo: Types.ObjectId | null;
    /** "Delete for everyone": replaces message content for BOTH users */
    deletedForEveryone: boolean;
    productId: Types.ObjectId | null;
    productName: string | null;
    deliveredAt?: Date;
    readAt?: Date;
    createdAt: Date;
    updatedAt: Date;
}

export type MessageDocument = HydratedDocument<IMessage>;

const messageSchema = new Schema<IMessage>(
    {
        conversation: {
            type: Schema.Types.ObjectId,
            ref: 'Conversation',
            required: true,
        },
        sender: {
            type: Schema.Types.ObjectId,
            ref: 'User',
            required: true,
        },
        receiver: {
            type: Schema.Types.ObjectId,
            ref: 'User',
            required: true,
        },
        type: {
            type: String,
            enum: ['text', 'image'],
            default: 'text',
        },
        text: {
            type: String,
            default: '',
        },
        imageUrl: {
            type: String,
            default: '',
        },
        status: {
            type: String,
            enum: ['sent', 'delivered', 'read'],
            default: 'sent',
        },
        replyTo: {
            type: Schema.Types.ObjectId,
            ref: 'Message',
            default: null,
        },
        deletedForEveryone: {
            type: Boolean,
            default: false,
        },
        productId: {
            type: Schema.Types.ObjectId,
            ref: 'Product',
            default: null,
        },
        productName: {
            type: String,
            default: null,
        },
        deliveredAt: Date,
        readAt: Date,
    },
    { timestamps: true }
);

// Indexes (see scripts/benchmark.js for before/after numbers).
// Chat history: one conversation, newest first. Without it every chat open read ALL messages.
messageSchema.index({ conversation: 1, createdAt: -1 });
// "Messages I received": unread/mark-as-read and dashboard inquiry counts.
messageSchema.index({ receiver: 1, status: 1 });
// Open-chat polling: "what changed in this conversation since my last check".
messageSchema.index({ conversation: 1, updatedAt: 1 });

const Message = model<IMessage>('Message', messageSchema);

export default Message;

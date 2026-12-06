import { Schema, model, type HydratedDocument, type Types } from 'mongoose';

export interface IConversation {
    participants: Types.ObjectId[];
    product?: Types.ObjectId;
    /**
     * Users who have deleted this conversation from their inbox.
     * Re-pinging the seller removes the buyer from this list again.
     */
    hiddenFor: Types.ObjectId[];
    /** userId -> time they cleared the thread; older messages are hidden from them. */
    clearedAt: Map<string, Date>;
    lastMessage: string;
    lastMessageAt: Date;
    /** userId -> unread message count */
    unreadCounts: Map<string, number>;
    createdAt: Date;
    updatedAt: Date;
}

export type ConversationDocument = HydratedDocument<IConversation>;

const conversationSchema = new Schema<IConversation>(
    {
        participants: [
            {
                type: Schema.Types.ObjectId,
                ref: 'User',
                required: true,
            },
        ],
        product: {
            type: Schema.Types.ObjectId,
            ref: 'Product',
        },
        hiddenFor: [
            {
                type: Schema.Types.ObjectId,
                ref: 'User',
            },
        ],
        clearedAt: {
            type: Map,
            of: Date,
            default: {},
        },
        lastMessage: {
            type: String,
            default: '',
        },
        lastMessageAt: {
            type: Date,
            default: Date.now,
        },
        unreadCounts: {
            type: Map,
            of: Number,
            default: {},
        },
    },
    { timestamps: true }
);

// Inbox: a user's conversations, most recent first. participants is an array, so this is a
// multikey index: one entry per participant, which is exactly the lookup we need.
conversationSchema.index({ participants: 1, lastMessageAt: -1 });

const Conversation = model<IConversation>('Conversation', conversationSchema);

export default Conversation;

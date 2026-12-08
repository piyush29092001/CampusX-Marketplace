import { Router } from 'express';
import {
    startConversation,
    sendMessage,
    getConversations,
    getMessages,
    getMessageUpdates,
    deleteConversation,
    deleteMessage,
} from '../controllers/messageController';
import { protect } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { rateLimit } from '../rateLimit/middleware';
import { RULES } from '../rateLimit/rules';
import { sendMessageBody, startConversationBody } from '../validation/schemas';

const router = Router();

// All message routes are strictly protected
router.use(protect);

router.post('/start', rateLimit(RULES.conversationUser, 'user'), validateBody(startConversationBody), startConversation);
router.post('/send', rateLimit(RULES.messageUser, 'user'), validateBody(sendMessageBody), sendMessage);
router.get('/conversations', getConversations);
router.get('/:conversationId/updates', getMessageUpdates);
router.get('/:conversationId', getMessages);
router.delete('/conversations/:conversationId', deleteConversation);
router.delete('/:messageId', deleteMessage);

export default router;

import { Router } from 'express';
import {
    startConversation,
    sendMessage,
    getConversations,
    getMessages,
    deleteConversation,
    deleteMessage,
} from '../controllers/messageController';
import { protect } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { sendMessageBody, startConversationBody } from '../validation/schemas';

const router = Router();

// All message routes are strictly protected
router.use(protect);

router.post('/start', validateBody(startConversationBody), startConversation);
router.post('/send', validateBody(sendMessageBody), sendMessage);
router.get('/conversations', getConversations);
router.get('/:conversationId', getMessages);
router.delete('/conversations/:conversationId', deleteConversation);
router.delete('/:messageId', deleteMessage);

export default router;

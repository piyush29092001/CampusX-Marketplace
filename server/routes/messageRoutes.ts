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

const router = Router();

// All message routes are strictly protected
router.use(protect);

router.post('/start', startConversation);
router.post('/send', sendMessage);
router.get('/conversations', getConversations);
router.get('/:conversationId', getMessages);
router.delete('/conversations/:conversationId', deleteConversation);
router.delete('/:messageId', deleteMessage);

export default router;

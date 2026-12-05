const express = require('express');
const { auth, validate } = require('../middlewares');
const chatbotController = require('../controllers/chatbot.controller');
const { chatMessageSchema } = require('../validators/chatbot.validator');
const { chatbotLimiter } = require('../middlewares/rateLimit.middleware');

const router = express.Router();

// Guest chat is public; a supplied bearer token must be valid before role-specific data is considered.
router.post('/messages', chatbotLimiter, (req, res, next) => {
  const authorization = req.headers.authorization;
  if (authorization) return auth(req, res, next);
  req.user = null;
  return next();
}, validate(chatMessageSchema, 'body'), chatbotController.sendMessage);

module.exports = router;

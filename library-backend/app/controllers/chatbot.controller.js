const { ok, asyncHandler } = require('../middlewares');
const chatbotService = require('../services/chatbot.service');

const sendMessage = asyncHandler(async (req, res) => {
  return ok(res, await chatbotService.answer(req.body.message, req.user || null, req.body.history));
});

module.exports = { sendMessage };

const Joi = require('joi');

const chatMessageSchema = Joi.object({
  message: Joi.string().trim().min(2).max(2000).required(),
  history: Joi.array().items(Joi.object({
    role: Joi.string().valid('user', 'assistant').required(),
    text: Joi.string().trim().min(1).max(1500).required(),
  })).max(6).default([]),
});

module.exports = { chatMessageSchema };

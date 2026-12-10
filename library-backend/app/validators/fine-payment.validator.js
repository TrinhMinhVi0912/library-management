const Joi = require('joi');

const objectId = Joi.string().pattern(/^[0-9a-fA-F]{24}$/);
const createMyFinePaymentSchema = Joi.object({ fineId: objectId.required() });
const finePaymentIdParamSchema = Joi.object({ id: objectId.required() });

module.exports = { createMyFinePaymentSchema, finePaymentIdParamSchema };

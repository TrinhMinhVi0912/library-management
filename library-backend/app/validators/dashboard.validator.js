const Joi = require('joi');

const dashboardChartsQuerySchema = Joi.object({
  range: Joi.string().valid('7d', '30d', '12m', 'month', 'quarter', 'year').default('30d'),
  year: Joi.number().integer().min(2000).max(2100).when('range', {
    is: Joi.valid('month', 'quarter', 'year'),
    then: Joi.optional(),
    otherwise: Joi.optional(),
  }),
  month: Joi.number().integer().min(1).max(12).when('range', {
    is: 'month',
    then: Joi.required().messages({ 'any.required': 'Vui lòng chọn tháng (1-12)' }),
    otherwise: Joi.optional(),
  }),
  quarter: Joi.number().integer().min(1).max(4).when('range', {
    is: 'quarter',
    then: Joi.required().messages({ 'any.required': 'Vui lòng chọn quý (1-4)' }),
    otherwise: Joi.optional(),
  }),
});

const reportDateRangeSchema = Joi.object({
  from: Joi.string().isoDate().raw(),
  to: Joi.string().isoDate().raw(),
}).custom((value, helpers) => {
  if (value.from && value.to && new Date(value.from) > new Date(value.to)) {
    return helpers.message('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc');
  }
  return value;
});

module.exports = { dashboardChartsQuerySchema, reportDateRangeSchema };

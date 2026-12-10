const express = require('express');
const { auth, requireRole, validate, uploadAvatar } = require('../middlewares');
const {
  updateProfileSchema,
  changePasswordSchema,
} = require('../validators/user.validator');
const userController = require('../controllers/user.controller');
const fineController = require('../controllers/fine.controller');
const finePaymentController = require('../controllers/fine-payment.controller');
const { myFinesQuerySchema } = require('../validators/fine.validator');
const { createMyFinePaymentSchema, finePaymentIdParamSchema } = require('../validators/fine-payment.validator');
const notificationRouter = require('./notification.route');
const { meLoanRouter } = require('./loan.route');
const renewalController = require('../controllers/renewal.controller');
const { renewalIdParamSchema, getRenewalsQuerySchema } = require('../validators/loan.validator');
const shelfRouter = require('./shelf.route');

const router = express.Router();

// Tất cả các route /me đều yêu cầu người dùng phải đăng nhập hợp lệ
router.use(auth);

/**
 * @route   GET /api/v1/me
 * @desc    Xem thông tin hồ sơ của tôi
 * @access  Đăng nhập
 */
router.get('/', userController.getProfile);

/**
 * @route   PATCH /api/v1/me
 * @desc    Cập nhật thông tin hồ sơ của tôi (họ tên, ngày sinh, giới tính, địa chỉ, sđt)
 * @access  Đăng nhập
 */
router.patch('/', validate(updateProfileSchema), userController.updateProfile);

/**
 * @route   PATCH /api/v1/me/password
 * @desc    Đổi mật khẩu người dùng hiện tại
 * @access  Đăng nhập
 */
router.patch('/password', validate(changePasswordSchema), userController.changePassword);

/**
 * @route   POST /api/v1/me/avatar
 * @desc    Tải lên và cập nhật ảnh đại diện người dùng
 * @access  Đăng nhập
 */
router.post('/avatar', uploadAvatar, userController.uploadAvatar);

router.get('/fines', validate(myFinesQuerySchema, 'query'), fineController.getMyFines);
router.post('/fine-payments', requireRole('reader'), validate(createMyFinePaymentSchema, 'body'), finePaymentController.createMyFinePayment);
router.get('/fine-payments/:id', requireRole('reader'), validate(finePaymentIdParamSchema, 'params'), finePaymentController.getMyFinePaymentStatus);
router.get('/renewals', requireRole('reader'), validate(getRenewalsQuerySchema, 'query'), renewalController.getMyRenewals);
router.post('/renewals/:id/cancel', requireRole('reader'), validate(renewalIdParamSchema, 'params'), renewalController.cancelRenewal);
router.use('/shelves', shelfRouter);

// Mount thông báo: /api/v1/me/notifications
router.use('/notifications', notificationRouter);

// Mount phiếu mượn của tôi: /api/v1/me/loans
router.use('/loans', meLoanRouter);

module.exports = router;


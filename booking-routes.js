const { randomBytes, scryptSync, timingSafeEqual } = require('node:crypto');
const express = require('express');
const bookings = require('./booking-store');
const registerScheduleImportRoutes = require('./schedule-import-routes');

const demoUsers = new Set(['demo01', 'demo02']);
const staffUsername = 'canbo_demo';
const salt = randomBytes(16);
const passwordHash = scryptSync('Demo3260!', salt, 64);
const staffPasswordHash = scryptSync('CanBo3260!', salt, 64);
const sessions = new Map();
const sessionDuration = 8 * 60 * 60 * 1000;
const cookieName = 'booking_session';
const cookieOptions = { httpOnly: true, sameSite: 'strict', path: '/' };
const recordStatuses = new Set(['', 'CHO_DUYET', 'DA_DUYET', 'TU_CHOI', 'DA_HUY']);

function sessionToken(req) {
    return req.headers.cookie?.match(/(?:^|;\s*)booking_session=([a-f0-9]{64})(?:;|$)/)?.[1];
}

function requireUser(req, res, next) {
    const token = sessionToken(req);
    const session = sessions.get(token);
    if (!session || session.expiresAt <= Date.now()) {
        sessions.delete(token);
        return res.status(401).json({ error: 'Bạn cần đăng nhập để sử dụng chức năng này.' });
    }
    req.userId = session.userId;
    req.userRole = session.role;
    next();
}

function requireStaff(req, res, next) {
    if (req.userRole !== 'staff') {
        return res.status(403).json({ error: 'Chỉ cán bộ được thực hiện chức năng này.' });
    }
    next();
}

function validateOrder(body, isValidDate) {
    const limits = { fullName: 120, phone: 25, email: 254, unit: 120, purpose: 500, roomCode: 100, date: 10, slotCode: 40 };
    const data = {};
    for (const [key, maxLength] of Object.entries(limits)) {
        const value = body?.[key];
        if (typeof value !== 'string' || !value.trim() || value.length > maxLength) {
            return { error: 'Vui lòng nhập đủ thông tin hợp lệ trên biểu mẫu.' };
        }
        data[key] = value.trim();
    }
    if (!/^\+?[\d ().-]+$/.test(data.phone) || !/^\d{7,16}$/.test(data.phone.replace(/\D/g, ''))) {
        return { error: 'Số điện thoại không hợp lệ.' };
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) {
        return { error: 'Email không hợp lệ.' };
    }
    if (!isValidDate(data.date)) {
        return { error: 'Ngày sử dụng không hợp lệ.' };
    }
    return { data };
}

function registerBookingRoutes(app, isValidDate) {
    registerScheduleImportRoutes(app, requireUser, requireStaff, isValidDate);
    app.use(express.json());
    app.use(['/api/session', '/api/booking-options', '/api/bookings', '/api/reviews', '/api/booking-records'], (_req, res, next) => {
        res.set('Cache-Control', 'no-store');
        next();
    });

    app.post('/api/session', (req, res) => {
        const { username, password } = req.body ?? {};
        const userId = typeof username === 'string' ? username.trim().toLowerCase() : '';
        const role = userId === staffUsername ? 'staff' : 'applicant';
        const expectedHash = role === 'staff' ? staffPasswordHash : passwordHash;
        if ((role !== 'staff' && !demoUsers.has(userId)) || typeof password !== 'string' || password.length > 128 ||
            !timingSafeEqual(scryptSync(password, salt, 64), expectedHash)) {
            return res.status(401).json({ error: 'Tên đăng nhập hoặc mật khẩu demo không đúng.' });
        }
        for (const [token, session] of sessions) {
            if (session.expiresAt <= Date.now()) sessions.delete(token);
        }
        sessions.delete(sessionToken(req));
        const token = randomBytes(32).toString('hex');
        sessions.set(token, { userId, role, expiresAt: Date.now() + sessionDuration });
        res.cookie(cookieName, token, { ...cookieOptions, maxAge: sessionDuration });
        return res.json({ username: userId, role });
    });

    app.get('/api/session', requireUser, (req, res) => res.json({ username: req.userId, role: req.userRole }));
    app.delete('/api/session', (req, res) => {
        sessions.delete(sessionToken(req));
        res.clearCookie(cookieName, cookieOptions);
        res.status(204).end();
    });

    app.get('/api/booking-options', requireUser, (req, res) => res.json(bookings.getOptions(req.userId)));
    app.get('/api/bookings', requireUser, (req, res) => res.json(bookings.ordersForUser.all(req.userId)));
    app.get('/api/bookings/:code', requireUser, (req, res) => {
        const order = bookings.orderForUser.get(req.userId, req.params.code);
        return order ? res.json(order) : res.status(404).json({ error: 'Không tìm thấy đơn.' });
    });
    app.post('/api/bookings', requireUser, (req, res) => {
        const { error, data } = validateOrder(req.body, isValidDate);
        if (error) return res.status(400).json({ error });
        const result = bookings.createOrder(req.userId, data);
        if (result.error) return res.status(409).json({ error: result.error });
        return res.status(201).json(result);
    });
    app.patch('/api/bookings/:code/cancel', requireUser, (req, res) => {
        const result = bookings.cancelOrder(req.userId, req.params.code);
        if (result.error) return res.status(result.status).json({ error: result.error });
        return res.json(result.order);
    });

    app.use('/api/booking-records', requireUser, requireStaff);
    app.get('/api/booking-records', (req, res) => {
        const { code = '', roomCode = '', from = '', to = '', status = '' } = req.query;
        if (![code, roomCode, from, to, status].every(value => typeof value === 'string')) {
            return res.status(400).json({ error: 'Mỗi bộ lọc chỉ nhận một giá trị.' });
        }
        if ((from && !isValidDate(from)) || (to && !isValidDate(to))) {
            return res.status(400).json({ error: 'Ngày sử dụng không hợp lệ.' });
        }
        if (from && to && from > to) {
            return res.status(400).json({ error: 'Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.' });
        }
        if (!recordStatuses.has(status)) {
            return res.status(400).json({ error: 'Trạng thái hồ sơ không hợp lệ.' });
        }
        return res.json(bookings.listBookingRecords({ code: code.trim(), roomCode: roomCode.trim(), from, to, status }));
    });
    app.get('/api/booking-records/:code', (req, res) => {
        const record = bookings.getBookingRecord(req.params.code.trim());
        return record ? res.json(record) : res.status(404).json({ error: 'Không tìm thấy hồ sơ trong phạm vi tra cứu.' });
    });

    app.use('/api/reviews', requireUser, requireStaff);
    app.get('/api/reviews', (_req, res) => res.json(bookings.reviewQueue.all()));
    app.get('/api/reviews/:code', (req, res) => {
        const review = bookings.getReview(req.params.code);
        return review ? res.json(review) : res.status(404).json({ error: 'Không tìm thấy đơn.' });
    });
    app.patch('/api/reviews/:code', (req, res) => {
        const { decision, reason } = req.body ?? {};
        if (decision !== 'approve' && decision !== 'reject') {
            return res.status(400).json({ error: 'Hãy chọn duyệt hoặc từ chối.' });
        }
        if (decision === 'reject' && (typeof reason !== 'string' || !reason.trim() || reason.length > 500)) {
            return res.status(400).json({ error: 'Hãy nhập lý do từ chối (tối đa 500 ký tự).' });
        }
        try {
            const result = bookings.reviewOrder(req.userId, req.params.code, decision, decision === 'reject' ? reason.trim() : null);
            if (result.error) return res.status(result.status).json({ error: result.error });
            return res.json(result);
        } catch (error) {
            console.error('Không xử lý được đơn đăng ký:', error.message);
            return res.status(500).json({ error: 'Không lưu được kết quả xét duyệt. Vui lòng thử lại.' });
        }
    });
}

module.exports = registerBookingRoutes;

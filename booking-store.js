const { randomUUID } = require('node:crypto');
const { mkdirSync } = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const catalog = require('./hust-room-catalog.json');

const databasePath = process.env.BOOKING_DB_PATH || path.join(__dirname, 'data', 'room-bookings.sqlite');
if (databasePath !== ':memory:') {
    mkdirSync(path.dirname(databasePath), { recursive: true });
}
const db = new DatabaseSync(databasePath);
const orderSchema = `(
    code TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    full_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    email TEXT NOT NULL,
    unit TEXT NOT NULL,
    purpose TEXT NOT NULL,
    submitted_at TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('CHO_DUYET', 'DA_DUYET', 'DA_HUY', 'TU_CHOI')),
    cancelled_by TEXT,
    cancelled_at TEXT,
    reviewed_by TEXT,
    reviewed_at TEXT,
    rejection_reason TEXT,
    approved_order_code TEXT REFERENCES DON_DANG_KY(code)
) STRICT`;
db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS PHONG (
        code TEXT PRIMARY KEY,
        active INTEGER NOT NULL CHECK (active IN (0, 1)),
        capacity INTEGER,
        room_type TEXT,
        demo INTEGER NOT NULL CHECK (demo IN (0, 1))
    ) STRICT;
    CREATE TABLE IF NOT EXISTS CA_SU_DUNG (
        code TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        start_time TEXT NOT NULL,
        end_time TEXT NOT NULL,
        CHECK (start_time < end_time)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS LICH_PHONG (
        room_code TEXT NOT NULL REFERENCES PHONG(code),
        use_date TEXT NOT NULL,
        slot_code TEXT NOT NULL REFERENCES CA_SU_DUNG(code),
        status TEXT NOT NULL CHECK (status IN ('TRONG', 'KHONG_KHA_DUNG', 'CO_LICH_CO_DINH')),
        note TEXT,
        PRIMARY KEY (room_code, use_date, slot_code)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS DON_DANG_KY ${orderSchema};
    CREATE TABLE IF NOT EXISTS CHI_TIET_DON_DANG_KY (
        order_code TEXT PRIMARY KEY REFERENCES DON_DANG_KY(code),
        room_code TEXT NOT NULL,
        use_date TEXT NOT NULL,
        slot_code TEXT NOT NULL,
        FOREIGN KEY (room_code, use_date, slot_code) REFERENCES LICH_PHONG(room_code, use_date, slot_code)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS idx_order_user ON DON_DANG_KY(user_id, submitted_at);
    CREATE INDEX IF NOT EXISTS idx_order_frame ON CHI_TIET_DON_DANG_KY(room_code, use_date, slot_code);
`);

const arrivalDate = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit'
});
const dateFromToday = offset => arrivalDate.format(new Date(Date.now() + offset * 86400000));

function transaction(operation) {
    db.exec('BEGIN IMMEDIATE');
    try {
        const result = operation();
        db.exec('COMMIT');
        return result;
    } catch (error) {
        db.exec('ROLLBACK');
        throw error;
    }
}

// SQLite cần tạo lại bảng để mở rộng CHECK trạng thái của bản đã cài.
db.exec('PRAGMA foreign_keys = OFF');
try {
    transaction(() => {
        const columns = db.prepare('PRAGMA table_info(DON_DANG_KY)').all();
        if (columns.some(column => column.name === 'reviewed_by')) return;

        const preserved = columns.map(column => column.name).join(', ');
        db.exec(`
            CREATE TABLE DON_DANG_KY_MIGRATION ${orderSchema};
            INSERT INTO DON_DANG_KY_MIGRATION (${preserved}) SELECT ${preserved} FROM DON_DANG_KY;
            DROP TABLE DON_DANG_KY;
            ALTER TABLE DON_DANG_KY_MIGRATION RENAME TO DON_DANG_KY;
            CREATE INDEX idx_order_user ON DON_DANG_KY(user_id, submitted_at);
        `);
        if (db.prepare('PRAGMA foreign_key_check').get()) throw new Error('Không thể chuyển dữ liệu đơn đăng ký.');
    });
} finally {
    db.exec('PRAGMA foreign_keys = ON');
}

db.exec(`
    CREATE TABLE IF NOT EXISTS REVIEW_EMAIL_OUTBOX (
        id INTEGER PRIMARY KEY,
        order_code TEXT NOT NULL REFERENCES DON_DANG_KY(code),
        result TEXT NOT NULL CHECK (result IN ('DA_DUYET', 'TU_CHOI')),
        recipient TEXT NOT NULL,
        subject TEXT NOT NULL,
        body TEXT NOT NULL,
        created_at TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SENDING', 'SENT', 'FAILED')),
        attempts INTEGER NOT NULL DEFAULT 0,
        claim_token TEXT,
        lease_until TEXT,
        sent_at TEXT,
        last_error TEXT,
        UNIQUE (order_code, result)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS idx_review_email_status ON REVIEW_EMAIL_OUTBOX(status, id);
`);

transaction(() => {
    if (!db.prepare('PRAGMA table_info(LICH_PHONG)').all().some(column => column.name === 'note')) {
        db.exec('ALTER TABLE LICH_PHONG ADD COLUMN note TEXT');
    }

    const addRoom = db.prepare('INSERT OR IGNORE INTO PHONG VALUES (?, ?, ?, ?, ?)');
    addRoom.run('D9-103', 1, 40, 'Phòng học', 1);
    addRoom.run('D9-104', 1, 50, 'Phòng học', 1);
    for (const group of catalog.groups) {
        if (group.name === 'Sân thể thao') continue;
        for (const { code } of group.entries) {
            addRoom.run(code, 0, null, null, 0);
        }
    }

    const addSlot = db.prepare('INSERT OR IGNORE INTO CA_SU_DUNG VALUES (?, ?, ?, ?)');
    addSlot.run('CA_SANG', 'Ca sáng', '08:00', '10:00');
    addSlot.run('CA_CHIEU', 'Ca chiều', '13:30', '15:30');
    addSlot.run('CA_TOI', 'Ca tối', '18:00', '20:00');

    const addFrame = db.prepare('INSERT OR IGNORE INTO LICH_PHONG (room_code, use_date, slot_code, status) VALUES (?, ?, ?, ?)');
    const tomorrow = dateFromToday(1);
    const nextDay = dateFromToday(2);
    addFrame.run('D9-103', tomorrow, 'CA_SANG', 'TRONG');
    addFrame.run('D9-103', tomorrow, 'CA_CHIEU', 'CO_LICH_CO_DINH');
    addFrame.run('D9-103', tomorrow, 'CA_TOI', 'KHONG_KHA_DUNG');
    addFrame.run('D9-104', tomorrow, 'CA_CHIEU', 'TRONG');
    addFrame.run('D9-103', nextDay, 'CA_SANG', 'TRONG');
    addFrame.run('D9-103', dateFromToday(-1), 'CA_SANG', 'TRONG');
});

const roomDetails = db.prepare('SELECT code, active, capacity, room_type AS roomType, demo FROM PHONG');
const slotByCode = db.prepare(`
    SELECT code, name, start_time AS startTime, end_time AS endTime FROM CA_SU_DUNG WHERE code = ?
`);
const roomByCode = db.prepare('SELECT active FROM PHONG WHERE code = ?');
const frameStatus = db.prepare(`
    SELECT status, note FROM LICH_PHONG WHERE room_code = ? AND use_date = ? AND slot_code = ?
`);
const saveFrame = db.prepare(`
    INSERT INTO LICH_PHONG (room_code, use_date, slot_code, status, note) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (room_code, use_date, slot_code) DO UPDATE SET status = excluded.status, note = excluded.note
`);
const activeOrders = db.prepare(`
    SELECT d.user_id AS userId, d.status
    FROM CHI_TIET_DON_DANG_KY c JOIN DON_DANG_KY d ON d.code = c.order_code
    WHERE c.room_code = ? AND c.use_date = ? AND c.slot_code = ? AND d.status IN ('CHO_DUYET', 'DA_DUYET')
`);
const orderJoins = `
    FROM DON_DANG_KY d JOIN CHI_TIET_DON_DANG_KY c ON d.code = c.order_code
    JOIN CA_SU_DUNG s ON s.code = c.slot_code
`;
const orderFields = `
    SELECT d.code, d.status, d.user_id AS username, d.full_name AS fullName, d.phone, d.email, d.unit, d.purpose,
        d.submitted_at AS submittedAt, d.cancelled_by AS cancelledBy, d.cancelled_at AS cancelledAt,
        d.reviewed_by AS reviewedBy, d.reviewed_at AS reviewedAt, d.rejection_reason AS rejectionReason,
        d.approved_order_code AS approvedOrderCode,
        c.room_code AS roomCode, c.use_date AS date, c.slot_code AS slotCode,
        s.name AS slotName, s.start_time AS startTime, s.end_time AS endTime
    ${orderJoins}
`;
const ordersForUser = db.prepare(orderFields + ' WHERE d.user_id = ? ORDER BY d.submitted_at DESC, d.code');
const orderForUser = db.prepare(orderFields + ' WHERE d.user_id = ? AND d.code = ?');
// Tính theo lịch Việt Nam, rồi đổi về dạng ISO UTC đang lưu trong submitted_at.
const recordWindow = `
    WHERE d.submitted_at BETWEEN
        strftime('%Y-%m-%dT%H:%M:%fZ', $now, '+07:00', '-1 year', 'floor', '-07:00') AND $now
`;
const bookingRecords = db.prepare(`
    SELECT d.code, d.full_name AS fullName, d.submitted_at AS submittedAt, d.status,
        c.room_code AS roomCode, c.use_date AS date, s.name AS slotName,
        s.start_time AS startTime, s.end_time AS endTime
    ${orderJoins}
    ${recordWindow}
        AND ($code = '' OR d.code COLLATE NOCASE = $code)
        AND ($roomCode = '' OR c.room_code COLLATE NOCASE = $roomCode)
        AND ($from = '' OR c.use_date >= $from)
        AND ($to = '' OR c.use_date <= $to)
        AND ($status = '' OR d.status = $status)
    ORDER BY d.submitted_at DESC, d.code
`);
const bookingRecordByCode = db.prepare(orderFields + recordWindow + ' AND d.code COLLATE NOCASE = $code');

function listBookingRecords(filters) {
    return bookingRecords.all({ ...filters, now: new Date().toISOString() });
}

function getBookingRecord(code) {
    return bookingRecordByCode.get({ code, now: new Date().toISOString() });
}

const addOrder = db.prepare(`
    INSERT INTO DON_DANG_KY (code, user_id, full_name, phone, email, unit, purpose, submitted_at, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'CHO_DUYET')
`);
const addDetail = db.prepare('INSERT INTO CHI_TIET_DON_DANG_KY VALUES (?, ?, ?, ?)');
const cancelPendingOrder = db.prepare(`
    UPDATE DON_DANG_KY SET status = 'DA_HUY', cancelled_by = ?, cancelled_at = ?
    WHERE user_id = ? AND code = ? AND status = 'CHO_DUYET'
`);
const frameOptions = db.prepare(`
    SELECT l.room_code AS roomCode, l.use_date AS date, l.slot_code AS slotCode, l.status
    FROM LICH_PHONG l JOIN PHONG p ON p.code = l.room_code
    WHERE p.active = 1 AND l.use_date >= ? ORDER BY l.use_date, l.room_code, l.slot_code
`);
const slots = db.prepare('SELECT code, name, start_time AS startTime, end_time AS endTime FROM CA_SU_DUNG ORDER BY start_time');
const reviewQueue = db.prepare(orderFields + " WHERE d.status = 'CHO_DUYET' ORDER BY d.submitted_at, d.code");
const orderByCode = db.prepare(orderFields + ' WHERE d.code = ?');
const otherPendingOrders = db.prepare(orderFields + `
    WHERE d.status = 'CHO_DUYET' AND d.code <> ?
    AND c.room_code = ? AND c.use_date = ? AND c.slot_code = ?
    ORDER BY d.submitted_at, d.code
`);
const setReview = db.prepare(`
    UPDATE DON_DANG_KY
    SET status = ?, reviewed_by = ?, reviewed_at = ?, rejection_reason = ?
    WHERE code = ? AND status = 'CHO_DUYET'
`);
const rejectConflicts = db.prepare(`
    UPDATE DON_DANG_KY SET status = 'TU_CHOI', reviewed_by = 'HỆ THỐNG',
        reviewed_at = ?, rejection_reason = ?, approved_order_code = ?
    WHERE status = 'CHO_DUYET' AND code <> ? AND code IN (
        SELECT order_code FROM CHI_TIET_DON_DANG_KY WHERE room_code = ? AND use_date = ? AND slot_code = ?
    )
    RETURNING code
`);
const enqueueEmail = db.prepare(`
    INSERT INTO REVIEW_EMAIL_OUTBOX (order_code, result, recipient, subject, body, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
`);
const claimEmail = db.prepare(`
    UPDATE REVIEW_EMAIL_OUTBOX
    SET status = 'SENDING', attempts = attempts + 1, claim_token = $token, lease_until = $lease
    WHERE id = (
        SELECT id FROM REVIEW_EMAIL_OUTBOX
        WHERE status = 'PENDING' OR (status = 'SENDING' AND lease_until <= $now)
        ORDER BY id LIMIT 1
    )
    RETURNING id, order_code AS orderCode, result, recipient, subject, body, claim_token AS token
`);
const finishEmail = db.prepare(`
    UPDATE REVIEW_EMAIL_OUTBOX
    SET status = $status, sent_at = $sentAt, last_error = $error, claim_token = NULL, lease_until = NULL
    WHERE id = $id AND status = 'SENDING' AND claim_token = $token
`);
const requeueFailedEmails = db.prepare("UPDATE REVIEW_EMAIL_OUTBOX SET status = 'PENDING' WHERE status = 'FAILED'");
const scheduleFrames = db.prepare(`
    SELECT l.room_code AS roomCode, l.slot_code AS slotCode, l.status,
        s.start_time AS startTime, s.end_time AS endTime,
        EXISTS (
            SELECT 1 FROM CHI_TIET_DON_DANG_KY c JOIN DON_DANG_KY d ON d.code = c.order_code
            WHERE c.room_code = l.room_code AND c.use_date = l.use_date AND c.slot_code = l.slot_code
                AND d.status = 'DA_DUYET'
        ) AS reserved
    FROM LICH_PHONG l JOIN CA_SU_DUNG s ON s.code = l.slot_code
    WHERE l.use_date = ?
`);

const pendingWarning = 'Đã có đơn của người khác đang chờ duyệt cho khung này.';

function importSchedule(rows, validationErrors) {
    return transaction(() => {
        const errors = [...validationErrors];
        const changes = [];
        const counts = { added: 0, updated: 0, unchanged: 0 };
        let hasConflict = false;
        for (const { sheet, row, roomCode, date, slotCode, status, note } of rows) {
            const roomExists = Boolean(roomByCode.get(roomCode));
            const slotExists = Boolean(slotByCode.get(slotCode));
            if (!roomExists) errors.push({ sheet, row, message: `Mã phòng ${roomCode} không tồn tại.` });
            if (!slotExists) errors.push({ sheet, row, message: `Mã ca ${slotCode} không tồn tại.` });
            if (!roomExists || !slotExists) continue;

            const key = [roomCode, date, slotCode];
            if (status !== 'TRONG' && activeOrders.all(...key).some(order => order.status === 'DA_DUYET')) {
                errors.push({ sheet, row, message: 'Khung đã có đơn được duyệt. Chỉ được nhập tình trạng TRONG.' });
                hasConflict = true;
                continue;
            }

            const existing = frameStatus.get(...key);
            const nextNote = note === undefined ? existing?.note ?? null : note;
            if (existing?.status === status && existing.note === nextNote) {
                counts.unchanged++;
                continue;
            }
            counts[existing ? 'updated' : 'added']++;
            changes.push([...key, status, nextNote]);
        }

        if (errors.length) return { errors, hasConflict };
        for (const values of changes) saveFrame.run(...values);
        return { counts };
    });
}

function getOptions(userId) {
    return {
        rooms: roomDetails.all().filter(room => room.active),
        slots: slots.all(),
        frames: frameOptions.all(dateFromToday(0)).map(frame => {
            const orders = activeOrders.all(frame.roomCode, frame.date, frame.slotCode);
            const reserved = orders.some(order => order.status === 'DA_DUYET');
            const pending = orders.some(order => order.status === 'CHO_DUYET' && order.userId !== userId);
            return { ...frame, reserved, warning: pending ? pendingWarning : null };
        })
    };
}

function unavailableFrame({ roomCode, date, slotCode }) {
    if (roomByCode.get(roomCode)?.active !== 1) return 'Phòng không hoạt động.';

    const slot = slotByCode.get(slotCode);
    if (!slot) return 'Ca sử dụng không hợp lệ.';
    if (Date.parse(`${date}T${slot.startTime}:00+07:00`) <= Date.now()) return 'Ca sử dụng đã bắt đầu.';

    const frame = frameStatus.get(roomCode, date, slotCode);
    if (!frame) return 'Khung phòng, ngày và ca này chưa mở.';
    if (frame.status === 'CO_LICH_CO_DINH') return 'Phòng đã có lịch cố định trong ca này.';
    if (frame.status !== 'TRONG') return 'Khung phòng này không khả dụng.';
    return null;
}

function createOrder(userId, data) {
    return transaction(() => {
        const { roomCode, date, slotCode, fullName, phone, email, unit, purpose } = data;
        const error = unavailableFrame(data);
        if (error) return { error };
        const orders = activeOrders.all(roomCode, date, slotCode);
        if (orders.some(order => order.status === 'DA_DUYET')) {
            return { error: 'Khung này đã có đơn được duyệt.' };
        }
        if (orders.some(order => order.userId === userId)) {
            return { error: 'Bạn đã có đơn chờ duyệt cho cùng phòng, ngày và ca.' };
        }

        const code = 'DK-' + randomUUID();
        addOrder.run(code, userId, fullName, phone, email, unit, purpose, new Date().toISOString());
        addDetail.run(code, roomCode, date, slotCode);
        return {
            order: orderForUser.get(userId, code),
            warning: orders.length ? pendingWarning : null
        };
    });
}

function cancelOrder(userId, code) {
    return transaction(() => {
        const changed = cancelPendingOrder.run(userId, new Date().toISOString(), userId, code);
        const order = orderForUser.get(userId, code);
        if (!order) return { status: 404, error: 'Không tìm thấy đơn.' };
        if (!changed.changes) return { status: 409, error: 'Chỉ hủy được đơn đang chờ duyệt.' };
        return { order };
    });
}

function getReview(code) {
    const order = orderByCode.get(code);
    if (!order) return null;
    const { roomCode, date, slotCode } = order;
    return { order, conflicts: otherPendingOrders.all(code, roomCode, date, slotCode) };
}

function queueReviewResult(order) {
    const label = order.status === 'DA_DUYET' ? 'Đã duyệt' : 'Từ chối';
    const date = order.date.split('-').reverse().join('/');
    const lines = [
        'Kết quả xét duyệt yêu cầu sử dụng phòng',
        '',
        `Mã đơn ${order.code}`,
        `Phòng ${order.roomCode}`,
        `Ngày sử dụng ${date}`,
        `${order.slotName} (${order.startTime}–${order.endTime})`,
        `Kết quả ${label}`
    ];
    if (order.rejectionReason) lines.push('', 'Lý do từ chối', order.rejectionReason);
    enqueueEmail.run(order.code, order.status, order.email, `${label} đơn ${order.code}`, lines.join('\n'), order.reviewedAt);
    return order;
}

function claimReviewEmail() {
    const now = Date.now();
    return claimEmail.get({
        token: randomUUID(), now: new Date(now).toISOString(), lease: new Date(now + 5 * 60 * 1000).toISOString()
    });
}

function settleReviewEmail(job, error = null) {
    return finishEmail.run({
        id: job.id, token: job.token, status: error ? 'FAILED' : 'SENT',
        sentAt: error ? null : new Date().toISOString(), error
    }).changes;
}

function retryFailedReviewEmails() {
    return requeueFailedEmails.run().changes;
}

function reviewOrder(staffId, code, decision, reason) {
    return transaction(() => {
        const order = orderByCode.get(code);
        if (!order) return { status: 404, error: 'Không tìm thấy đơn.' };
        if (order.status !== 'CHO_DUYET') return { status: 409, error: 'Đơn này đã kết thúc xử lý.' };
        const now = new Date().toISOString();

        if (decision === 'reject') {
            setReview.run('TU_CHOI', staffId, now, reason, code);
            return { order: queueReviewResult(orderByCode.get(code)), rejectedConflicts: 0 };
        }

        const error = unavailableFrame(order);
        if (error) return { status: 409, error };
        const { roomCode, date, slotCode } = order;
        if (activeOrders.all(roomCode, date, slotCode).some(item => item.status === 'DA_DUYET')) {
            return { status: 409, error: 'Khung này đã có đơn được duyệt.' };
        }

        setReview.run('DA_DUYET', staffId, now, null, code);
        const reasonForConflicts = `Trùng phòng, ngày và ca với đơn ${code} đã được cấp phòng.`;
        const rejected = rejectConflicts.all(now, reasonForConflicts, code, code, roomCode, date, slotCode);
        const approvedOrder = queueReviewResult(orderByCode.get(code));
        for (const conflict of rejected) queueReviewResult(orderByCode.get(conflict.code));
        return { order: approvedOrder, rejectedConflicts: rejected.length };
    });
}

module.exports = {
    roomDetails, getOptions, createOrder, ordersForUser, orderForUser, cancelOrder,
    reviewQueue, getReview, reviewOrder, slots, slotByCode, scheduleFrames, importSchedule,
    listBookingRecords, getBookingRecord, claimReviewEmail, settleReviewEmail, retryFailedReviewEmails
};

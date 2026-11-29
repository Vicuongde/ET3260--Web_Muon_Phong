const form = document.getElementById('booking-form');
const access = document.getElementById('booking-access');
const dashboard = document.getElementById('booking-dashboard');
const loginLink = document.getElementById('booking-login');
const frameList = document.getElementById('frame-list');
const frameStatus = document.getElementById('frame-status');
const history = document.getElementById('booking-history');
const historyTable = document.getElementById('history-table');
const historyStatus = document.getElementById('history-status');
const submissionStatus = document.getElementById('submission-status');
const submitButton = form.querySelector('button[type="submit"]');
const frameFields = ['roomCode', 'date', 'slotCode'];
const frameLabels = { TRONG: 'Trống (TRONG)', CO_LICH_CO_DINH: 'Có lịch cố định', KHONG_KHA_DUNG: 'Không khả dụng' };
const orderLabels = { CHO_DUYET: 'Chờ duyệt', DA_DUYET: 'Đã duyệt', DA_HUY: 'Đã hủy', TU_CHOI: 'Từ chối' };
const timeFormat = new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'short'
});
let options;

const displayDate = date => date.split('-').reverse().join('/');
const displaySlot = (name, start, end) => `${name} (${start}–${end})`;

function showLogin() {
    const next = location.hash === '#my-requests' ? '?next=orders' : '';
    access.textContent = 'Bạn cần đăng nhập để gửi hoặc xem đơn.';
    dashboard.hidden = true;
    loginLink.href = '/login.html' + next;
    loginLink.hidden = false;
}

async function api(path, config) {
    const response = await fetch(path, config);
    if (response.status === 401) showLogin();
    if (response.status === 204) return null;
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Không xử lý được yêu cầu.');
    return data;
}

function addCells(row, values) {
    for (const value of values) row.insertCell().textContent = value;
}

function frameLabel(frame) {
    return frame.reserved ? 'Đã có đơn được duyệt' : frameLabels[frame.status];
}

function updateFrameStatus() {
    const selected = frameFields.map(field => form.elements[field].value);
    if (selected.some(value => !value)) {
        frameStatus.textContent = 'Chọn phòng, ngày và ca để kiểm tra lịch nền.';
        return;
    }
    const frame = options.frames.find(item => frameFields.every((field, index) => item[field] === selected[index]));
    if (!frame) {
        frameStatus.textContent = 'Khung phòng, ngày và ca này chưa mở.';
        return;
    }
    const label = `Lịch nền: ${frameLabel(frame)}.`;
    frameStatus.textContent = frame.warning ? `${label} ${frame.warning}` : label;
}

function renderFrames() {
    const slotsByCode = new Map(options.slots.map(slot => [slot.code, slot]));
    frameList.replaceChildren();
    for (const frame of options.frames) {
        const slot = slotsByCode.get(frame.slotCode);
        const label = frameLabel(frame);
        addCells(frameList.insertRow(), [
            frame.roomCode, displayDate(frame.date), displaySlot(slot.name, slot.startTime, slot.endTime),
            frame.warning ? `${label}. ${frame.warning}` : label
        ]);
    }
    updateFrameStatus();
}

function renderHistory(orders) {
    history.replaceChildren();
    historyTable.hidden = orders.length === 0;
    historyStatus.textContent = orders.length ? '' : 'Bạn chưa có đơn.';
    for (const order of orders) {
        const row = history.insertRow();
        addCells(row, [
            order.code, `${order.roomCode} · ${displayDate(order.date)} · ${displaySlot(order.slotName, order.startTime, order.endTime)}`,
            orderLabels[order.status]
        ]);
        const action = row.insertCell();
        if (order.status === 'CHO_DUYET') {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = 'Hủy đơn';
            button.addEventListener('click', () => cancelOrder(order, button));
            action.append(button);
        }
        if (order.cancelledAt) {
            action.textContent = `${order.cancelledBy} hủy lúc ${timeFormat.format(new Date(order.cancelledAt))}`;
        }
        if (order.reviewedAt) {
            action.textContent = `${order.reviewedBy} xử lý lúc ${timeFormat.format(new Date(order.reviewedAt))}`;
        }
        if (order.rejectionReason) {
            const reason = document.createElement('p');
            reason.textContent = `Lý do: ${order.rejectionReason}`;
            row.cells[2].append(reason);
        }
    }
}

async function refresh() {
    try {
        const [nextOptions, orders] = await Promise.all([api('/api/booking-options'), api('/api/bookings')]);
        options = nextOptions;
        renderFrames();
        renderHistory(orders);
    } catch {
        historyStatus.textContent = 'Không tải được dữ liệu mới. Vui lòng tải lại trang.';
    }
}

async function cancelOrder(order, button) {
    if (!window.confirm(`Hủy đơn ${order.code}?`)) return;
    button.disabled = true;
    try {
        await api(`/api/bookings/${encodeURIComponent(order.code)}/cancel`, { method: 'PATCH' });
        await refresh();
    } catch (error) {
        historyStatus.textContent = error.message;
        button.disabled = false;
    }
}

form.addEventListener('change', event => {
    if (frameFields.includes(event.target.name)) updateFrameStatus();
});

form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submitButton.disabled) return;
    submitButton.disabled = true;
    submissionStatus.textContent = '';
    try {
        const { order, warning } = await api('/api/bookings', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(Object.fromEntries(new FormData(form)))
        });
        const message = `Đã gửi đơn ${order.code}. Trạng thái: ${orderLabels[order.status]}.`;
        submissionStatus.textContent = warning ? `${message} ${warning}` : message;
        await refresh();
    } catch (error) {
        submissionStatus.textContent = error.message;
    } finally {
        submitButton.disabled = false;
    }
});

document.getElementById('booking-logout').addEventListener('click', async () => {
    try {
        await api('/api/session', { method: 'DELETE' });
        form.reset();
        history.replaceChildren();
        submissionStatus.textContent = '';
        showLogin();
    } catch {
        submissionStatus.textContent = 'Không đăng xuất được. Vui lòng thử lại.';
    }
});

async function initialize() {
    try {
        const { username } = await api('/api/session');
        const [bookingOptions, orders] = await Promise.all([api('/api/booking-options'), api('/api/bookings')]);
        options = bookingOptions;
        document.getElementById('booking-user').textContent = `Đang dùng tài khoản ${username}`;

        const roomSelect = form.elements.roomCode;
        roomSelect.add(new Option('Chọn phòng', ''));
        for (const room of options.rooms) {
            const type = room.roomType ?? 'Chưa có dữ liệu loại phòng';
            const capacity = room.capacity === null ? 'Chưa có dữ liệu sức chứa' : `${room.capacity} người`;
            const label = `${room.code} · ${type} · ${capacity}`;
            roomSelect.add(new Option(room.demo ? `${label} (minh họa)` : label, room.code));
        }
        const slotSelect = form.elements.slotCode;
        slotSelect.add(new Option('Chọn ca', ''));
        for (const slot of options.slots) {
            slotSelect.add(new Option(displaySlot(slot.name, slot.startTime, slot.endTime), slot.code));
        }
        form.elements.date.value = options.frames[0]?.date ?? '';
        access.textContent = '';
        dashboard.hidden = false;
        renderFrames();
        renderHistory(orders);
        if (location.hash === '#my-requests') document.getElementById('my-requests').scrollIntoView();
    } catch (error) {
        if (loginLink.hidden) access.textContent = error.message;
    }
}

initialize();

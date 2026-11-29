const access = document.getElementById('review-access');
const dashboard = document.getElementById('review-dashboard');
const loginLink = document.getElementById('review-login');
const queueBody = document.getElementById('review-queue');
const detail = document.getElementById('review-detail');
const fields = document.getElementById('review-fields');
const conflictsList = document.getElementById('review-conflicts');
const form = document.getElementById('review-form');
const reasonInput = document.getElementById('review-reason');
const formStatus = document.getElementById('review-form-status');
const feedback = document.getElementById('review-feedback');
const actionButtons = form.querySelectorAll('button[type="submit"]');
let selectedCode = null;
let selection = 0;
let processing = false;

function showLogin(message) {
    access.textContent = message;
    dashboard.hidden = true;
    loginLink.hidden = false;
}

async function api(path, options) {
    const response = await fetch(path, options);
    if (response.status === 204) return null;
    const data = await response.json();
    if (!response.ok) {
        if (response.status === 401 || response.status === 403) showLogin(data.error);
        throw new Error(data.error || 'Không xử lý được yêu cầu.');
    }
    return data;
}

const formatDate = value => value.split('-').reverse().join('/');
const formatSlot = order => `${order.slotName} (${order.startTime}–${order.endTime})`;

function renderQueue(orders) {
    queueBody.replaceChildren();
    document.getElementById('review-empty').hidden = orders.length > 0;
    document.getElementById('review-table').hidden = orders.length === 0;
    for (const order of orders) {
        const row = queueBody.insertRow();
        for (const value of [order.code, order.fullName, `${order.roomCode} · ${formatDate(order.date)} · ${formatSlot(order)}`]) {
            row.insertCell().textContent = value;
        }
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = 'Mở đơn';
        button.addEventListener('click', () => openOrder(order.code));
        row.insertCell().append(button);
    }
}

function renderDetails({ order, conflicts }) {
    fields.replaceChildren();
    for (const [label, value] of [
        ['Mã đơn', order.code], ['Người đăng ký', `${order.fullName} (${order.username})`],
        ['Điện thoại', order.phone], ['Email', order.email], ['Đơn vị hoặc lớp', order.unit],
        ['Mục đích', order.purpose], ['Phòng', order.roomCode],
        ['Ngày', formatDate(order.date)], ['Ca', formatSlot(order)]
    ]) {
        const title = document.createElement('dt');
        title.textContent = label;
        const description = document.createElement('dd');
        description.textContent = value;
        fields.append(title, description);
    }
    conflictsList.replaceChildren();
    for (const conflict of conflicts) {
        const item = document.createElement('li');
        item.textContent = `${conflict.code} · ${conflict.fullName}`;
        conflictsList.append(item);
    }
    document.getElementById('review-no-conflicts').hidden = conflicts.length > 0;
    form.hidden = order.status !== 'CHO_DUYET';
}

async function openOrder(code) {
    if (processing) return;
    const version = ++selection;
    selectedCode = null;
    detail.hidden = true;
    form.reset();
    formStatus.textContent = '';
    feedback.textContent = '';
    try {
        const result = await api(`/api/reviews/${encodeURIComponent(code)}`);
        if (version !== selection) return;
        selectedCode = code;
        renderDetails(result);
        detail.hidden = false;
        if (result.order.status !== 'CHO_DUYET') feedback.textContent = 'Đơn này đã kết thúc xử lý.';
    } catch (error) {
        if (version === selection) feedback.textContent = error.message;
    }
}

form.addEventListener('submit', async event => {
    event.preventDefault();
    const decision = event.submitter?.value;
    if (!selectedCode || !decision || processing) return;
    const reason = reasonInput.value.trim();
    if (decision === 'reject' && !reason) {
        formStatus.textContent = 'Hãy nhập lý do từ chối.';
        reasonInput.focus();
        return;
    }

    processing = true;
    for (const button of actionButtons) button.disabled = true;
    formStatus.textContent = '';
    try {
        const { order, rejectedConflicts } = await api(`/api/reviews/${encodeURIComponent(selectedCode)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ decision, reason })
        });
        selectedCode = null;
        detail.hidden = true;
        const result = decision === 'approve' ? 'Đã duyệt' : 'Đã từ chối';
        feedback.textContent = `${result} đơn ${order.code}.` +
            (rejectedConflicts ? ` Đã tự động từ chối ${rejectedConflicts} đơn trùng khung.` : '');
        try {
            renderQueue(await api('/api/reviews'));
        } catch {
            feedback.textContent += ' Hãy tải lại trang để cập nhật danh sách.';
        }
    } catch (error) {
        formStatus.textContent = error.message;
    } finally {
        processing = false;
        for (const button of actionButtons) button.disabled = false;
    }
});

document.getElementById('review-logout').addEventListener('click', async () => {
    try {
        await api('/api/session', { method: 'DELETE' });
        location.assign('/login.html');
    } catch {
        feedback.textContent = 'Không đăng xuất được. Vui lòng thử lại.';
    }
});

async function initialize() {
    try {
        const { username, role } = await api('/api/session');
        if (role !== 'staff') {
            showLogin('Chỉ cán bộ được xét duyệt đơn.');
            return;
        }
        renderQueue(await api('/api/reviews'));
        access.textContent = '';
        document.getElementById('review-user').textContent = `Cán bộ ${username}`;
        dashboard.hidden = false;
    } catch (error) {
        if (loginLink.hidden) access.textContent = error.message;
    }
}

initialize();

const form = document.getElementById('records-form');
const dashboard = document.getElementById('records-dashboard');
const access = document.getElementById('records-access');
const loginLink = document.getElementById('records-login');
const resultStatus = document.getElementById('records-status');
const table = document.getElementById('records-table');
const rows = document.getElementById('records-list');
const detail = document.getElementById('record-detail');
const detailStatus = document.getElementById('record-detail-status');
const fields = document.getElementById('record-fields');
const submit = form.querySelector('button[type="submit"]');
const statuses = { CHO_DUYET: 'Chờ duyệt', DA_DUYET: 'Đã duyệt', TU_CHOI: 'Từ chối', DA_HUY: 'Đã hủy' };
const vietnamTime = new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'medium'
});
let detailRequest;

const formatDate = value => value.split('-').reverse().join('/');
const formatTime = value => vietnamTime.format(new Date(value));
const formatSlot = entry => `${entry.slotName} (${entry.startTime}–${entry.endTime})`;

async function get(path, signal) {
    const response = await fetch('/api/booking-records' + path, { signal });
    const data = await response.json();
    if (response.status === 401 || response.status === 403) {
        access.textContent = data.error;
        loginLink.hidden = false;
        dashboard.hidden = true;
    }
    if (!response.ok) throw new Error(data.error);
    return data;
}

function renderRows(records) {
    rows.replaceChildren();
    for (const record of records) {
        const row = rows.insertRow();
        const link = document.createElement('a');
        link.href = '#' + encodeURIComponent(record.code);
        link.textContent = record.code;
        row.insertCell().append(link);
        for (const value of [
            record.fullName, record.roomCode, formatDate(record.date), formatSlot(record),
            formatTime(record.submittedAt), statuses[record.status]
        ]) {
            row.insertCell().textContent = value;
        }
    }
    table.hidden = records.length === 0;
    resultStatus.textContent = records.length ? `Tìm thấy ${records.length} hồ sơ.` : 'Không tìm thấy hồ sơ phù hợp.';
}

function renderDetail(record) {
    const values = [
        ['Mã đơn', record.code], ['Người đăng ký', `${record.fullName} (${record.username})`],
        ['Điện thoại', record.phone], ['Email', record.email], ['Đơn vị hoặc lớp', record.unit],
        ['Mục đích', record.purpose], ['Phòng', record.roomCode], ['Ngày sử dụng', formatDate(record.date)],
        ['Ca', formatSlot(record)], ['Thời điểm gửi', formatTime(record.submittedAt)], ['Trạng thái', statuses[record.status]]
    ];
    if (record.reviewedBy) values.push(['Người xử lý', record.reviewedBy]);
    if (record.reviewedAt) values.push(['Thời điểm xử lý', formatTime(record.reviewedAt)]);
    if (record.rejectionReason) values.push(['Lý do từ chối', record.rejectionReason]);
    if (record.approvedOrderCode) values.push(['Mã đơn được cấp phòng', record.approvedOrderCode]);
    if (record.cancelledBy) values.push(['Người hủy', record.cancelledBy]);
    if (record.cancelledAt) values.push(['Thời điểm hủy', formatTime(record.cancelledAt)]);
    for (const [label, value] of values) {
        const term = document.createElement('dt');
        term.textContent = label;
        const description = document.createElement('dd');
        description.textContent = value;
        fields.append(term, description);
    }
    fields.hidden = false;
}

async function openDetail() {
    detailRequest?.abort();
    fields.replaceChildren();
    fields.hidden = true;
    detail.hidden = !location.hash || dashboard.hidden;
    if (detail.hidden) return;

    const request = new AbortController();
    detailRequest = request;
    detailStatus.textContent = 'Đang tải chi tiết hồ sơ…';
    detail.scrollIntoView();
    try {
        const code = decodeURIComponent(location.hash.slice(1));
        const record = await get('/' + encodeURIComponent(code), request.signal);
        if (request.signal.aborted) return;
        renderDetail(record);
        detailStatus.textContent = '';
    } catch (error) {
        if (!request.signal.aborted) {
            detailStatus.textContent = error instanceof URIError ? 'Mã hồ sơ trong đường dẫn không hợp lệ.' : error.message;
        }
    }
}

async function loadRecords() {
    const { from, to } = form.elements;
    table.hidden = true;
    if (!from.validity.valid || !to.validity.valid) {
        resultStatus.textContent = 'Ngày sử dụng không hợp lệ.';
        return;
    }
    if (from.value && to.value && from.value > to.value) {
        resultStatus.textContent = 'Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.';
        return;
    }
    submit.disabled = true;
    resultStatus.textContent = 'Đang tải hồ sơ…';
    try {
        const records = await get('?' + new URLSearchParams(new FormData(form)));
        access.textContent = '';
        dashboard.hidden = false;
        renderRows(records);
    } catch (error) {
        if (dashboard.hidden && loginLink.hidden) access.textContent = error.message;
        else resultStatus.textContent = error.message;
    } finally {
        submit.disabled = false;
    }
}

form.addEventListener('submit', event => {
    event.preventDefault();
    if (submit.disabled) return;
    history.replaceState(null, '', location.pathname + location.search);
    openDetail();
    loadRecords();
});
window.addEventListener('hashchange', openDetail);
loadRecords().then(openDetail);

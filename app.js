/* ===== «أقساطي» — تطبيق التقسيط ===== */
(function () {
  'use strict';

  var cfg = window.AQ_CONFIG || {};
  var sb = supabase.createClient(cfg.url, cfg.key, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
  });

  var S = {
    user: null,
    customers: [],
    sales: [],
    installments: [],
    docs: [],
    settings: {},
    view: 'home',
    customerId: null,
    search: '',
    busy: false
  };

  /* ---------- أدوات ---------- */
  function $(s) { return document.querySelector(s); }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(n) {
    var v = Math.round((Number(n) || 0) * 100) / 100;
    var s = (v % 1 === 0) ? String(v) : v.toFixed(2);
    return s.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + ' ج';
  }
  function cairoToday() {
    var p = {};
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(new Date()).forEach(function (x) { p[x.type] = x.value; });
    return p.year + '-' + p.month + '-' + p.day;
  }
  function fmtDate(ymd) {
    if (!ymd) return '';
    var d = new Date(ymd + 'T12:00:00Z');
    return new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', day: 'numeric', month: 'long', year: 'numeric' }).format(d);
  }
  function fmtShort(ymd) {
    if (!ymd) return '';
    var d = new Date(ymd + 'T12:00:00Z');
    return new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', day: 'numeric', month: 'short' }).format(d);
  }
  function diffDays(a, b) { // b - a بالأيام
    return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
  }
  function addMonths(ymd, n) {
    var y = +ymd.slice(0, 4), m = +ymd.slice(5, 7), d = +ymd.slice(8, 10);
    var t = new Date(Date.UTC(y, m - 1 + n, 1));
    var dim = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
    var day = Math.min(d, dim);
    return t.getUTCFullYear() + '-' + String(t.getUTCMonth() + 1).padStart(2, '0') + '-' + String(day).padStart(2, '0');
  }
  function buildSchedule(total, down, count, first) {
    var remaining = Math.round((total - down) * 100) / 100;
    if (count < 1) return [];
    var base = Math.floor((remaining / count) * 100) / 100;
    var rows = [], acc = 0;
    for (var k = 0; k < count; k++) {
      var amt = (k === count - 1) ? Math.round((remaining - acc) * 100) / 100 : base;
      acc = Math.round((acc + amt) * 100) / 100;
      rows.push({ seq: k + 1, due_date: addMonths(first, k), amount: amt });
    }
    return rows;
  }
  var toastTimer = null;
  function toast(msg) {
    var t = $('#toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.add('hidden'); }, 2600);
  }
  function sheet(html) {
    var el = $('#sheet');
    el.innerHTML = '<div class="sheet-inner">' + html + '</div>';
    el.classList.remove('hidden');
  }
  function closeSheet() { $('#sheet').classList.add('hidden'); $('#sheet').innerHTML = ''; }
  function normPhone(p) {
    var d = String(p || '').replace(/[^\d]/g, '');
    if (d.indexOf('0020') === 0) d = d.slice(4);
    if (d.indexOf('20') === 0 && d.length >= 12) d = '0' + d.slice(2);
    return d;
  }
  function waLink(phone, text) {
    var d = normPhone(phone);
    var intl = d.indexOf('0') === 0 ? '20' + d.slice(1) : d;
    return 'https://wa.me/' + intl + '?text=' + encodeURIComponent(text);
  }
  function cust(id) { return S.customers.filter(function (c) { return c.id === id; })[0] || null; }
  function saleOf(id) { return S.sales.filter(function (s) { return s.id === id; })[0] || null; }

  /* ---------- تحميل البيانات ---------- */
  async function loadAll() {
    var res = await Promise.all([
      sb.from('aq_customers').select('*').order('created_at', { ascending: false }),
      sb.from('aq_sales').select('*'),
      sb.from('aq_installments').select('*').order('due_date', { ascending: true }),
      sb.from('aq_documents').select('*').order('created_at', { ascending: true }),
      sb.rpc('aq_get_settings')
    ]);
    if (res[0].error) throw res[0].error;
    S.customers = res[0].data || [];
    S.sales = res[1].data || [];
    S.installments = res[2].data || [];
    S.docs = res[3].data || [];
    S.settings = (res[4] && res[4].data) || {};
  }

  /* ---------- التنقل ---------- */
  var TITLES = { home: 'الرئيسية', customers: 'العملاء', settings: 'الإعدادات', customer: 'العميل', sale: 'بيعة جديدة' };
  function go(view) {
    S.view = view;
    ['home', 'customers', 'customer', 'sale', 'settings'].forEach(function (v) {
      var el = $('#scr-' + v);
      if (el) el.classList.toggle('hidden', v !== view);
    });
    $('#topbar-title').textContent = TITLES[view] || '';
    $('#btn-new').classList.toggle('hidden', view === 'sale' || view === 'settings');
    document.querySelectorAll('.tab').forEach(function (t) {
      t.classList.toggle('active', t.dataset.tab === (view === 'customer' ? 'customers' : view));
    });
    window.scrollTo(0, 0);
    if (view === 'home') renderHome();
    if (view === 'customers') renderCustomers();
    if (view === 'settings') renderSettings();
  }

  /* ---------- الرئيسية ---------- */
  function chipFor(i) {
    if (i.status === 'paid') return '<span class="chip paid">مدفوع</span>';
    var late = diffDays(i.due_date, cairoToday());
    if (late > 0) return '<span class="chip late">متأخر ' + late + ' يوم</span>';
    if (late === 0) return '<span class="chip today">النهاردة</span>';
    return '<span class="chip soon">بعد ' + Math.abs(late) + ' يوم</span>';
  }
  function instItem(i, opts) {
    opts = opts || {};
    var c = cust(i.customer_id) || {};
    var s = saleOf(i.sale_id) || {};
    return '' +
      '<div class="item">' +
      '<div class="item-top">' +
      '<div>' +
      '<div class="item-name">' + esc(c.name || 'عميل') + '</div>' +
      '<div class="item-sub">' + esc(s.product || '') + ' · القسط ' + i.seq + ' من ' + (s.installments_count || '') + '</div>' +
      '<div class="item-sub">' + fmtDate(i.due_date) + ' ' + chipFor(i) + '</div>' +
      '</div>' +
      '<div class="item-amount">' + money(i.amount) + '</div>' +
      '</div>' +
      (opts.actions === false ? '' :
        '<div class="item-actions">' +
        (i.status === 'pending'
          ? '<button class="btn primary sm" data-act="pay" data-id="' + i.id + '">✅ تمام</button>'
          : '<button class="btn sm" data-act="unpay" data-id="' + i.id + '">تراجع</button>') +
        '<button class="btn ghost sm" data-act="wa" data-id="' + i.id + '">واتساب</button>' +
        '<button class="btn sm" data-act="open-cust" data-cust="' + i.customer_id + '">التفاصيل</button>' +
        '</div>') +
      '</div>';
  }
  function renderHome() {
    var today = cairoToday();
    var pending = S.installments.filter(function (i) { return i.status === 'pending'; });
    var todayList = pending.filter(function (i) { return i.due_date === today; });
    var lateList = pending.filter(function (i) { return i.due_date < today; });
    var collected = S.installments.filter(function (i) { return i.status === 'paid'; })
      .reduce(function (a, i) { return a + Number(i.paid_amount != null ? i.paid_amount : i.amount); }, 0);
    var remaining = pending.reduce(function (a, i) { return a + Number(i.amount); }, 0);

    $('#hero-date').textContent = fmtDate(today);
    $('#stat-today-count').textContent = todayList.length;
    $('#stat-today-amount').textContent = money(todayList.reduce(function (a, i) { return a + Number(i.amount); }, 0)).replace(' ج', '');
    $('#stat-late').textContent = lateList.length;
    $('#stat-collected').textContent = money(collected).replace(' ج', '');
    $('#stat-remaining').textContent = money(remaining).replace(' ج', '');

    $('#list-today').innerHTML = todayList.length
      ? todayList.map(function (i) { return instItem(i); }).join('')
      : '<div class="empty">مفيش أقساط مستحقة النهاردة</div>';
    $('#list-late').innerHTML = lateList.length
      ? lateList.map(function (i) { return instItem(i); }).join('')
      : '<div class="empty">مفيش حد متأخر</div>';
  }

  /* ---------- العملاء ---------- */
  function customerStats(id) {
    var list = S.installments.filter(function (i) { return i.customer_id === id; });
    var pending = list.filter(function (i) { return i.status === 'pending'; });
    var paid = list.filter(function (i) { return i.status === 'paid'; });
    var remaining = pending.reduce(function (a, i) { return a + Number(i.amount); }, 0);
    var collected = paid.reduce(function (a, i) { return a + Number(i.paid_amount != null ? i.paid_amount : i.amount); }, 0);
    var late = pending.filter(function (i) { return i.due_date < cairoToday(); });
    var next = pending.slice().sort(function (a, b) { return a.due_date < b.due_date ? -1 : 1; })[0] || null;
    return { remaining: remaining, collected: collected, lateCount: late.length, next: next, count: list.length, pendingCount: pending.length };
  }
  function renderCustomers() {
    var q = S.search.trim().toLowerCase();
    var list = S.customers.filter(function (c) {
      if (!q) return true;
      return (c.name || '').toLowerCase().indexOf(q) >= 0 || normPhone(c.phone).indexOf(normPhone(q)) >= 0 && normPhone(q).length > 2;
    });
    if (!list.length) {
      $('#list-customers').innerHTML = '<div class="empty">' + (q ? 'مفيش نتايج للبحث' : 'لسه مفيش عملاء — اضغط «بيعة جديدة»') + '</div>';
      return;
    }
    $('#list-customers').innerHTML = list.map(function (c) {
      var st = customerStats(c.id);
      var sub = st.count
        ? (st.pendingCount ? 'الباقي ' + money(st.remaining) : 'خلص كل الأقساط') +
          (st.lateCount ? ' · <span class="chip late">متأخر ' + st.lateCount + '</span>' : '') +
          (st.next ? ' · الجاي ' + fmtShort(st.next.due_date) : '')
        : 'مفيش بيعات';
      return '<div class="item" data-act="open-cust" data-cust="' + c.id + '">' +
        '<div class="item-top"><div>' +
        '<div class="item-name">' + esc(c.name) + '</div>' +
        '<div class="item-sub">' + (c.phone ? esc(c.phone) : 'بدون رقم') + '</div>' +
        '<div class="item-sub">' + sub + '</div>' +
        '</div>' +
        '<div class="item-amount">' + (st.remaining ? money(st.remaining) : '—') + '</div>' +
        '</div></div>';
    }).join('');
  }

  /* ---------- شاشة العميل ---------- */
  function docsOf(customerId, kind) {
    return S.docs.filter(function (d) { return d.customer_id === customerId && d.kind === kind; });
  }
  function docSlot(customerId, kind, label) {
    var list = docsOf(customerId, kind);
    var html = '';
    list.forEach(function (d) {
      html += '<div class="doc" data-act="view-doc" data-id="' + d.id + '">' +
        '<img data-doc-thumb="' + d.id + '" alt="' + label + '">' +
        '<button class="doc-del" data-act="del-doc" data-id="' + d.id + '">✕</button>' +
        '</div>';
    });
    if (kind === 'receipt' || list.length === 0) {
      html += '<div class="doc-add" data-act="add-doc" data-cust="' + customerId + '" data-kind="' + kind + '">' +
        '<span>📷</span><span>' + (list.length ? 'إضافة صورة' : 'صوّر ' + label) + '</span></div>';
    }
    return html;
  }
  function renderCustomer() {
    var c = cust(S.customerId);
    if (!c) { go('customers'); return; }
    var st = customerStats(c.id);
    var sales = S.sales.filter(function (s) { return s.customer_id === c.id; });

    var salesHtml = sales.length ? sales.map(function (s) {
      var list = S.installments.filter(function (i) { return i.sale_id === s.id; })
        .sort(function (a, b) { return a.seq - b.seq; });
      var paid = list.filter(function (i) { return i.status === 'paid'; });
      var remain = list.filter(function (i) { return i.status === 'pending'; })
        .reduce(function (a, i) { return a + Number(i.amount); }, 0);
      return '<div class="card">' +
        '<div class="card-title"><span>' + esc(s.product) + '</span>' +
        '<button class="btn sm danger" data-act="del-sale" data-id="' + s.id + '">حذف</button></div>' +
        '<div class="kv"><span class="k">السعر الكلي</span><span class="v">' + money(s.total) + '</span></div>' +
        (s.cost != null ? '<div class="kv"><span class="k">تكلفتك</span><span class="v">' + money(s.cost) + '</span></div>' : '') +
        (s.cost != null ? '<div class="kv"><span class="k">مكسبك</span><span class="v" style="color:var(--green)">' + money(Number(s.total) - Number(s.cost)) + '</span></div>' : '') +
        '<div class="kv"><span class="k">المقدم</span><span class="v">' + money(s.down_payment) + '</span></div>' +
        '<div class="kv"><span class="k">اتدفع من الأقساط</span><span class="v">' +
        money(paid.reduce(function (a, i) { return a + Number(i.paid_amount != null ? i.paid_amount : i.amount); }, 0)) + '</span></div>' +
        '<div class="kv"><span class="k">الباقي</span><span class="v" style="color:var(--red)">' + money(remain) + '</span></div>' +
        '<div style="margin-top:12px">' + list.map(function (i) {
          return '<div class="inst">' +
            '<div class="inst-right"><span class="inst-seq">القسط ' + i.seq + '</span>' +
            '<span class="inst-date">' + fmtDate(i.due_date) + ' ' + chipFor(i) + '</span></div>' +
            '<div class="inst-left"><span class="inst-amt">' + money(i.amount) + '</span>' +
            (i.status === 'pending'
              ? '<button class="btn primary sm" data-act="pay" data-id="' + i.id + '">تمام</button>'
              : '<button class="btn sm" data-act="unpay" data-id="' + i.id + '">تراجع</button>') +
            '</div></div>';
        }).join('') + '</div>' +
        (s.cost != null ? '<div class="hint">التكلفة والمكسب بيظهروا لك بس — مش بيتبعتوا للعميل في أي رسالة.</div>' : '') +
        (s.notes ? '<div class="hint">' + esc(s.notes) + '</div>' : '') +
        '</div>';
    }).join('') : '<div class="empty">مفيش بيعات للعميل ده</div>';

    $('#scr-customer').innerHTML =
      '<div class="card">' +
      '<div class="card-title"><span>بيانات العميل</span>' +
      '<button class="btn sm ghost" data-act="edit-cust" data-cust="' + c.id + '">تعديل</button></div>' +
      '<div class="kv"><span class="k">الاسم</span><span class="v">' + esc(c.name) + '</span></div>' +
      '<div class="kv"><span class="k">الموبايل</span><span class="v" dir="ltr">' + esc(c.phone || '—') + '</span></div>' +
      '<div class="kv"><span class="k">العنوان</span><span class="v">' + esc(c.address || '—') + '</span></div>' +
      '<div class="kv"><span class="k">الباقي عليه</span><span class="v" style="color:var(--red)">' + money(st.remaining) + '</span></div>' +
      '<div class="kv"><span class="k">اتحصّل منه</span><span class="v" style="color:var(--green)">' + money(st.collected) + '</span></div>' +
      (c.note ? '<div class="hint">' + esc(c.note) + '</div>' : '') +
      '<div class="item-actions">' +
      '<button class="btn primary sm" data-act="new-sale-cust" data-cust="' + c.id + '">بيعة جديدة</button>' +
      (c.phone ? '<button class="btn ghost sm" data-act="wa-cust" data-cust="' + c.id + '">واتساب</button>' : '') +
      '</div>' +
      '</div>' +

      '<div class="card">' +
      '<div class="card-title"><span>صورة البطاقة</span></div>' +
      '<div class="doc-label">وش البطاقة</div>' +
      '<div class="docs">' + docSlot(c.id, 'id_front', 'وش البطاقة') + '</div>' +
      '<div class="doc-label" style="margin-top:12px">ضهر البطاقة</div>' +
      '<div class="docs">' + docSlot(c.id, 'id_back', 'ضهر البطاقة') + '</div>' +
      '<div class="hint">الصور محفوظة في مساحة خاصة مقفولة، ومحدش يقدر يشوفها من بره التطبيق.</div>' +
      '</div>' +

      '<div class="card">' +
      '<div class="card-title"><span>إيصال الأمانة</span></div>' +
      '<div class="docs">' + docSlot(c.id, 'receipt', 'الإيصال') + '</div>' +
      '<div class="hint">صوّر الإيصال اللي العميل مضّاه — تقدر تضيف أكتر من صورة.</div>' +
      '</div>' +

      '<div class="section-head">جدول الأقساط</div>' +
      salesHtml;

    // تحميل الصور المصغّرة
    S.docs.filter(function (d) { return d.customer_id === c.id; }).forEach(function (d) {
      loadThumb(d);
    });
  }
  async function loadThumb(d) {
    var el = document.querySelector('[data-doc-thumb="' + d.id + '"]');
    if (!el) return;
    var r = await sb.storage.from('aq-docs').createSignedUrl(d.path, 600);
    if (r.data && r.data.signedUrl) el.src = r.data.signedUrl;
  }

  /* ---------- فورم بيعة جديدة ---------- */
  function nextMonthFirst() { return addMonths(cairoToday(), 1); }
  function saleTotal() {
    var manual = ($('#sale-total').value || '').trim();
    var cost = Number($('#sale-cost').value) || 0;
    var pct = Number($('#sale-pct').value) || 0;
    if (manual !== '') return Number(manual) || 0;
    if (cost > 0 && pct > 0) return Math.round(cost * (1 + pct / 100) * 100) / 100;
    if (cost > 0) return cost;
    return 0;
  }
  function renderSale(preCustomerId) {
    var options = S.customers.map(function (c) {
      return '<option value="' + c.id + '"' + (preCustomerId === c.id ? ' selected' : '') + '>' + esc(c.name) + (c.phone ? ' — ' + esc(c.phone) : '') + '</option>';
    }).join('');
    $('#scr-sale').innerHTML =
      '<div class="card">' +
      '<label>العميل' +
      '<select id="sale-cust"><option value="">— عميل جديد —</option>' + options + '</select></label>' +
      '<div id="new-cust-fields">' +
      '<label>اسم العميل<input id="sale-name" placeholder="مثال: أحمد محمد"></label>' +
      '<label>الموبايل<input id="sale-phone" inputmode="tel" dir="ltr" placeholder="01xxxxxxxxx"></label>' +
      '<label>العنوان (اختياري)<input id="sale-address" placeholder="العنوان"></label>' +
      '</div>' +
      '</div>' +

      '<div class="card">' +
      '<label>المنتج<input id="sale-product" placeholder="مثال: بوتاجاز 5 شعله"></label>' +
      '<div class="row2">' +
      '<label>سعر المنتج (تكلفتك)<input id="sale-cost" inputmode="decimal" placeholder="0"></label>' +
      '<label>نسبة مكسبك %<input id="sale-pct" inputmode="decimal" placeholder="مثال: 25"></label>' +
      '</div>' +
      '<div class="total-box">' +
      '<div class="total-cap">الإجمالي اللي هيتباع بيه</div>' +
      '<div class="total-num" id="sale-total-view">0 ج</div>' +
      '<div class="total-sub" id="sale-profit-view">اكتب التكلفة والنسبة وبيتحسب لوحده</div>' +
      '</div>' +
      '<label>تعديل الإجمالي بنفسك (اختياري)<input id="sale-total" inputmode="decimal" placeholder="سيبها فاضية وبيتحسب لوحده"></label>' +
      '<label class="big-field">المقدمة اللي دفعها كاش<input id="sale-down" inputmode="decimal" placeholder="0" value="0"></label>' +
      '<div class="row2">' +
      '<label>عدد الأقساط<input id="sale-count" inputmode="numeric" value="6"></label>' +
      '<label>تاريخ أول قسط<input id="sale-first" type="date" value="' + nextMonthFirst() + '"></label>' +
      '</div>' +
      '<div class="hint">أول قسط افتراضيًا الشهر اللي جاي، وبعد كده كل شهر في نفس اليوم.</div>' +
      '<label>ملاحظات (اختياري)<textarea id="sale-notes" placeholder="أي تفاصيل"></textarea></label>' +
      '<div class="card-title" style="margin:14px 0 4px">معاينة الأقساط</div>' +
      '<div id="sale-preview" class="preview"></div>' +
      '<button class="btn primary" id="sale-save" style="margin-top:16px">احفظ البيعة</button>' +
      '</div>';

    var custSel = $('#sale-cust');
    function toggleNew() { $('#new-cust-fields').style.display = custSel.value ? 'none' : 'block'; }
    custSel.addEventListener('change', toggleNew);
    toggleNew();

    ['sale-cost', 'sale-pct'].forEach(function (id) {
      $('#' + id).addEventListener('input', function () {
        $('#sale-total').value = '';
        updatePreview();
      });
    });
    ['sale-total', 'sale-down', 'sale-count', 'sale-first'].forEach(function (id) {
      $('#' + id).addEventListener('input', updatePreview);
    });
    updatePreview();
    $('#sale-save').addEventListener('click', saveSale);
  }
  function updatePreview() {
    var total = saleTotal();
    var cost = Number($('#sale-cost').value) || 0;
    var down = Number($('#sale-down').value) || 0;
    var count = parseInt($('#sale-count').value, 10) || 0;
    var first = $('#sale-first').value || nextMonthFirst();

    $('#sale-total-view').textContent = money(total);
    if (cost > 0 && total > 0) {
      $('#sale-profit-view').textContent = 'التكلفة ' + money(cost) + ' + مكسبك ' + money(total - cost);
    } else {
      $('#sale-profit-view').textContent = 'اكتب التكلفة والنسبة وبيتحسب لوحده';
    }

    var box = $('#sale-preview');
    if (!total || count < 1) { box.innerHTML = '<div class="preview-row">اكتب سعر المنتج وعدد الأقساط</div>'; return; }
    if (down > total) { box.innerHTML = '<div class="preview-row" style="color:var(--red)">المقدمة أكبر من الإجمالي</div>'; return; }
    var rows = buildSchedule(total, down, count, first);
    box.innerHTML =
      (cost > 0 ? '<div class="preview-row"><span>تكلفتك</span><b>' + money(cost) + '</b></div>' +
        '<div class="preview-row"><span>مكسبك</span><b style="color:var(--green)">' + money(total - cost) + '</b></div>' : '') +
      '<div class="preview-row"><span>الإجمالي</span><b>' + money(total) + '</b></div>' +
      '<div class="preview-row"><span>المقدمة</span><b>' + money(down) + '</b></div>' +
      rows.slice(0, 12).map(function (r) {
        return '<div class="preview-row"><span>' + fmtDate(r.due_date) + '</span><b>' + money(r.amount) + '</b></div>';
      }).join('') +
      (rows.length > 12 ? '<div class="preview-row">و' + (rows.length - 12) + ' قسط كمان…</div>' : '') +
      '<div class="preview-row" style="border-top:1px solid var(--line);margin-top:6px;padding-top:6px">' +
      '<span>إجمالي المتبقي على العميل</span><b>' + money(total - down) + '</b></div>';
  }
  async function saveSale() {
    if (S.busy) return;
    var custId = $('#sale-cust').value || null;
    var name = $('#sale-name').value.trim();
    var phone = $('#sale-phone').value.trim();
    var address = $('#sale-address').value.trim();
    var product = $('#sale-product').value.trim();
    var total = saleTotal();
    var cost = Number($('#sale-cost').value) || null;
    var pct = Number($('#sale-pct').value) || null;
    var down = Number($('#sale-down').value) || 0;
    var count = parseInt($('#sale-count').value, 10);
    var first = $('#sale-first').value;
    var notes = $('#sale-notes').value.trim();

    if (!custId && !name) return toast('اكتب اسم العميل');
    if (!product) return toast('اكتب اسم المنتج');
    if (!total || total <= 0) return toast('اكتب سعر المنتج أو الإجمالي');
    if (!count || count < 1) return toast('عدد الأقساط غلط');
    if (down > total) return toast('المقدمة أكبر من الإجمالي');
    if (!first) return toast('اختار تاريخ أول قسط');

    var rows = buildSchedule(total, down, count, first);
    S.busy = true;
    $('#sale-save').textContent = 'بيحفظ…';
    var r = await sb.rpc('aq_create_sale', {
      p_name: name || null, p_phone: phone || null, p_address: address || null,
      p_product: product, p_total: total, p_down: down, p_count: count,
      p_first: first, p_notes: notes || null, p_installments: rows,
      p_customer_id: custId, p_cost: cost, p_margin_pct: pct
    });
    S.busy = false;
    $('#sale-save').textContent = 'احفظ البيعة';
    if (r.error) { toast('مش قدرت أحفظ: ' + r.error.message); return; }
    var newSaleId = r.data;
    await loadAll();
    toast('اتحفظت البيعة ✅');
    var cid = custId;
    if (!cid && newSaleId) {
      var made = S.sales.filter(function (x) { return x.id === newSaleId; })[0];
      cid = made ? made.customer_id : null;
    }
    if (cid) { S.customerId = cid; renderCustomer(); go('customer'); } else { go('home'); }
  }

  /* ---------- دفع / تراجع ---------- */
  async function markPaid(id) {
    var i = S.installments.filter(function (x) { return x.id === id; })[0];
    var c = i ? cust(i.customer_id) : null;
    sheet(
      '<h3>تسجيل قسط مدفوع</h3>' +
      '<p style="font-size:14px;color:var(--muted);margin:0 0 14px">' +
      esc(c ? c.name : '') + ' — ' + money(i ? i.amount : 0) + ' — ' + (i ? fmtDate(i.due_date) : '') + '</p>' +
      '<label>المبلغ اللي اتدفع<input id="pay-amount" inputmode="decimal" value="' + (i ? i.amount : '') + '"></label>' +
      '<button class="btn primary" id="pay-confirm">تأكيد الدفع</button>' +
      '<button class="btn" style="margin-top:8px" data-act="close-sheet">إلغاء</button>'
    );
    $('#pay-confirm').onclick = async function () {
      var amount = Number($('#pay-amount').value) || (i ? i.amount : 0);
      closeSheet();
      var r = await sb.rpc('aq_mark_paid', { p_id: id, p_amount: amount, p_at: new Date().toISOString() });
      if (r.error) return toast('مش قدرت أسجل: ' + r.error.message);
      await loadAll();
      toast('اتسجل مدفوع ✅');
      if (S.view === 'customer') renderCustomer(); else renderHome();
    };
  }
  async function markUnpaid(id) {
    var r = await sb.rpc('aq_mark_unpaid', { p_id: id });
    if (r.error) return toast('مش قدرت: ' + r.error.message);
    await loadAll();
    toast('رجعت القسط لسه');
    if (S.view === 'customer') renderCustomer(); else renderHome();
  }

  /* ---------- واتساب ---------- */
  function waMessageFor(inst) {
    var c = cust(inst.customer_id) || {};
    var s = saleOf(inst.sale_id) || {};
    var late = diffDays(inst.due_date, cairoToday());
    var lines = [
      'أهلاً ' + (c.name || '') + ' 👋',
      'تذكير بخصوص ' + (s.product || 'القسط') + ':',
      'المبلغ: ' + money(inst.amount),
      'الميعاد: ' + fmtDate(inst.due_date)
    ];
    if (late > 0) lines.push('(متأخر ' + late + ' يوم)');
    lines.push('', 'لو دفعت خلاص، ابعتلي صورة الإيصال 🙏');
    return lines.join('\n');
  }
  function openWhatsApp(inst) {
    var c = cust(inst.customer_id) || {};
    if (!c.phone) return toast('مفيش رقم موبايل للعميل');
    window.open(waLink(c.phone, waMessageFor(inst)), '_blank');
  }

  /* ---------- الصور ---------- */
  function pickImage(kind, customerId, saleId) {
    var inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'image/*';
    inp.capture = 'environment';
    inp.onchange = async function () {
      var f = inp.files && inp.files[0];
      if (!f) return;
      toast('بضغط الصورة…');
      try {
        var blob = await compressImage(f);
        await uploadDoc(blob, kind, customerId, saleId);
      } catch (e) {
        toast('مش قدرت أرفع الصورة: ' + (e.message || e));
      }
    };
    inp.click();
  }
  async function compressImage(file, maxDim, quality) {
    maxDim = maxDim || 1400; quality = quality || 0.72;
    var bmp;
    try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch (e) { bmp = await createImageBitmap(file); }
    var scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
    var w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
    var cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    cv.getContext('2d').drawImage(bmp, 0, 0, w, h);
    return await new Promise(function (res) { cv.toBlob(res, 'image/jpeg', quality); });
  }
  async function uploadDoc(blob, kind, customerId, saleId) {
    var path = S.user.id + '/' + customerId + '/' + kind + '-' + Date.now() + '.jpg';
    var up = await sb.storage.from('aq-docs').upload(path, blob, { contentType: 'image/jpeg', upsert: false });
    if (up.error) { toast('الرفع فشل: ' + up.error.message); return; }
    // لو صورة بطاقة (وش/ضهر) بنستبدل القديمة
    if (kind === 'id_front' || kind === 'id_back') {
      var olds = docsOf(customerId, kind);
      for (var k = 0; k < olds.length; k++) {
        await sb.storage.from('aq-docs').remove([olds[k].path]);
        await sb.from('aq_documents').delete().eq('id', olds[k].id);
      }
    }
    var ins = await sb.from('aq_documents').insert({
      customer_id: customerId, sale_id: saleId || null, kind: kind, path: path
    });
    if (ins.error) { toast('مش قدرت أسجل الصورة: ' + ins.error.message); return; }
    await loadAll();
    toast('اتحفظت الصورة ✅');
    renderCustomer();
  }
  async function viewDoc(id) {
    var d = S.docs.filter(function (x) { return x.id === id; })[0];
    if (!d) return;
    var r = await sb.storage.from('aq-docs').createSignedUrl(d.path, 600);
    if (!r.data) return toast('مش قدرت أفتح الصورة');
    $('#viewer-img').src = r.data.signedUrl;
    $('#viewer').classList.remove('hidden');
    $('#viewer .viewer-body').classList.remove('zoomed');
  }
  async function delDoc(id) {
    var d = S.docs.filter(function (x) { return x.id === id; })[0];
    if (!d) return;
    sheet('<h3>تحذف الصورة؟</h3><p style="color:var(--muted);font-size:14px">مش هينفع ترجعها تاني.</p>' +
      '<button class="btn danger" id="del-yes">امسحها</button>' +
      '<button class="btn" style="margin-top:8px" data-act="close-sheet">إلغاء</button>');
    $('#del-yes').onclick = async function () {
      closeSheet();
      await sb.storage.from('aq-docs').remove([d.path]);
      await sb.from('aq_documents').delete().eq('id', d.id);
      await loadAll();
      toast('اتمسحت');
      renderCustomer();
    };
  }

  /* ---------- تعديل عميل ---------- */
  function editCustomer(id) {
    var c = cust(id);
    sheet('<h3>تعديل بيانات العميل</h3>' +
      '<label>الاسم<input id="e-name" value="' + esc(c.name) + '"></label>' +
      '<label>الموبايل<input id="e-phone" dir="ltr" inputmode="tel" value="' + esc(c.phone || '') + '"></label>' +
      '<label>العنوان<input id="e-address" value="' + esc(c.address || '') + '"></label>' +
      '<label>ملاحظات<textarea id="e-note">' + esc(c.note || '') + '</textarea></label>' +
      '<button class="btn primary" id="e-save">حفظ</button>' +
      '<button class="btn danger" style="margin-top:8px" id="e-del">حذف العميل وكل بياناته</button>' +
      '<button class="btn" style="margin-top:8px" data-act="close-sheet">إلغاء</button>');
    $('#e-save').onclick = async function () {
      var r = await sb.from('aq_customers').update({
        name: $('#e-name').value.trim() || c.name,
        phone: $('#e-phone').value.trim() || null,
        address: $('#e-address').value.trim() || null,
        note: $('#e-note').value.trim() || null
      }).eq('id', id);
      if (r.error) return toast('مش قدرت أحفظ');
      closeSheet(); await loadAll(); renderCustomer(); toast('اتحفظ ✅');
    };
    $('#e-del').onclick = async function () {
      sheet('<h3>تحذف العميل؟</h3><p style="color:var(--muted);font-size:14px">هيتشال معاه كل الأقساط والصور. مش هينفع ترجع.</p>' +
        '<button class="btn danger" id="dc-yes">امسح</button><button class="btn" style="margin-top:8px" data-act="close-sheet">إلغاء</button>');
      $('#dc-yes').onclick = async function () {
        closeSheet();
        var files = S.docs.filter(function (d) { return d.customer_id === id; }).map(function (d) { return d.path; });
        if (files.length) await sb.storage.from('aq-docs').remove(files);
        var r = await sb.from('aq_customers').delete().eq('id', id);
        if (r.error) return toast('مش قدرت أمسح: ' + r.error.message);
        await loadAll(); go('customers'); toast('اتمسح');
      };
    };
  }

  /* ---------- الإعدادات ---------- */
  function renderSettings() {
    var st = S.settings || {};
    var hours = '';
    for (var h = 6; h <= 23; h++) {
      hours += '<option value="' + h + '"' + (Number(st.remind_hour) === h ? ' selected' : '') + '>' + h + ':00</option>';
    }
    $('#scr-settings').innerHTML =
      '<div class="card">' +
      '<div class="card-title"><span>تنبيهات تيليجرام</span><span class="chip ' + (st.has_token ? 'paid' : 'late') + '">' +
      (st.has_token ? (st.chat_id ? 'متظبط ✅' : 'ناقص الشات') : 'مش متظبط') + '</span></div>' +
      '<label>توكن البوت<input id="set-token" dir="ltr" placeholder="' + (st.has_token ? 'محفوظ — الصق توكن جديد للتغيير' : '123456:ABC...') + '"></label>' +
      '<div class="hint">لو حبيت بوت مخصوص للأقساط: اعمله من BotFather والصق التوكن هنا. لو سايبه فاضي، التنبيهات بتيجي على البوت المحفوظ.</div>' +
      '<div class="row2" style="margin-top:12px">' +
      '<button class="btn ghost sm" id="set-save-token">حفظ التوكن</button>' +
      '<button class="btn ghost sm" id="set-find-chat">دور على شاتي</button>' +
      '</div>' +
      '<button class="btn primary" style="margin-top:10px" id="set-test">جرّب تنبيه</button>' +
      '<div class="hint" id="tg-status">' + (st.chat_id ? 'الشات مربوط: ' + st.chat_id : 'ابعت /start للبوت الأول بعد ما تحفظ التوكن') + '</div>' +
      '<label style="margin-top:14px">ميعاد التنبيه اليومي<select id="set-hour">' + hours + '</select></label>' +
      '</div>' +

      '<div class="card">' +
      '<div class="card-title"><span>الحساب</span></div>' +
      '<label>تغيير كلمة السر<input id="set-pass" type="password" dir="ltr" placeholder="كلمة سر جديدة"></label>' +
      '<button class="btn ghost" id="set-pass-save">حفظ كلمة السر</button>' +
      '<div class="hint">الإيميل: ' + esc(S.user ? S.user.email : '') + '</div>' +
      '</div>' +

      '<div class="card">' +
      '<div class="card-title"><span>التطبيق</span></div>' +
      '<button class="btn ghost" id="set-install">ثبّت التطبيق على الشاشة</button>' +
      '<button class="btn" style="margin-top:8px" id="set-logout">خروج</button>' +
      '<div class="hint">«أقساطي» — كل البيانات على حسابك، ومفيش أي مصاريف شهرية.</div>' +
      '</div>';

    $('#set-save-token').onclick = saveToken;
    $('#set-find-chat').onclick = findChat;
    $('#set-test').onclick = testAlert;
    $('#set-hour').onchange = async function () {
      var r = await sb.rpc('aq_save_settings', { p: { remind_hour: Number(this.value) } });
      if (r.error) return toast('مش قدرت أحفظ');
      toast('اتحفظ الميعاد');
    };
    $('#set-pass-save').onclick = async function () {
      var p = $('#set-pass').value;
      if (p.length < 6) return toast('كلمة السر قصيرة');
      var r = await sb.auth.updateUser({ password: p });
      if (r.error) return toast('مش قدرت: ' + r.error.message);
      $('#set-pass').value = '';
      toast('اتغيرت كلمة السر ✅');
    };
    $('#set-install').onclick = installApp;
    $('#set-logout').onclick = async function () { await sb.auth.signOut(); location.reload(); };
  }
  async function botToken() {
    var typed = ($('#set-token') || {}).value || '';
    if (typed.trim()) return typed.trim();
    var r = await sb.rpc('aq_get_bot_token');
    return (r && r.data) || '';
  }
  async function saveToken() {
    var t = ($('#set-token').value || '').trim();
    if (!t) return toast('الصق التوكن الأول');
    var me = await tgFetch(t, 'getMe', {});
    if (!me.ok) return toast('التوكن مش شغال: ' + (me.description || ''));
    var r = await sb.rpc('aq_save_settings', { p: { bot_token: t } });
    if (r.error) return toast('مش قدرت أحفظ التوكن');
    $('#set-token').value = '';
    await loadAll();
    toast('اتحفظ توكن @' + (me.result && me.result.username ? me.result.username : '') + ' ✅');
    renderSettings();
  }
  async function findChat() {
    var t = await botToken();
    if (!t) return toast('حط التوكن الأول');
    var up = await tgFetch(t, 'getUpdates', { limit: 20, timeout: 0 });
    if (!up.ok) return toast('مش قدرت أقرأ الرسائل: ' + (up.description || ''));
    var list = (up.result || []).slice().reverse();
    var chat = null;
    for (var i = 0; i < list.length; i++) {
      var m = list[i].message || list[i].edited_message || (list[i].callback_query && list[i].callback_query.message);
      if (m && m.chat && m.chat.id) { chat = m.chat; break; }
    }
    if (!chat) return toast('مفيش رسائل — افتح البوت وابعت /start الأول');
    var r = await sb.rpc('aq_save_settings', { p: { chat_id: chat.id } });
    if (r.error) return toast('مش قدرت أحفظ الشات');
    await loadAll();
    toast('تم ربط الشات ✅');
    renderSettings();
  }
  async function testAlert() {
    var t = await botToken();
    if (!t) return toast('حط التوكن الأول');
    var chatId = (S.settings && S.settings.chat_id) || null;
    if (!chatId) return toast('اربط الشات الأول (دور على شاتي)');
    var r = await tgFetch(t, 'sendMessage', {
      chat_id: chatId,
      text: '🔔 تجربة من «أقساطي»\nكده التنبيه هيوصلك في ميعاد كل قسط، وكل يوم لحد ما تدوس «تمام».',
      reply_markup: { inline_keyboard: [[{ text: '✅ تمام', callback_data: 'test:ok' }, { text: '⏳ لسه', callback_data: 'test:later' }]] }
    });
    toast(r.ok ? 'وصلت رسالة تجربة على تيليجرام ✅' : 'مش وصلت: ' + (r.description || ''));
  }
  async function tgFetch(token, method, payload) {
    try {
      var r = await fetch('https://api.telegram.org/bot' + token + '/' + method, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload || {})
      });
      return await r.json();
    } catch (e) { return { ok: false, description: 'مشكلة نت' }; }
  }
  var deferredPrompt = null;
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); deferredPrompt = e; });
  async function installApp() {
    if (deferredPrompt) { deferredPrompt.prompt(); deferredPrompt = null; return; }
    sheet('<h3>تثبيت التطبيق</h3>' +
      '<p style="font-size:14px;line-height:1.9;color:#333">' +
      '• <b>أندرويد (كروم):</b> من قائمة ⋮ اختار «إضافة إلى الشاشة الرئيسية».<br>' +
      '• <b>آيفون (سفاري):</b> اضغط زر المشاركة ⬆️ ثم «إضافة إلى الشاشة الرئيسية».' +
      '</p><button class="btn" data-act="close-sheet">تمام</button>');
  }

  /* ---------- أحداث ---------- */
  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]');
    if (!el) return;
    var act = el.dataset.act;
    if (act === 'pay') { markPaid(el.dataset.id); }
    else if (act === 'unpay') { markUnpaid(el.dataset.id); }
    else if (act === 'wa') {
      var inst = S.installments.filter(function (x) { return x.id === el.dataset.id; })[0];
      if (inst) openWhatsApp(inst);
    }
    else if (act === 'open-cust') { S.customerId = el.dataset.cust; renderCustomer(); go('customer'); }
    else if (act === 'new-sale-cust') { renderSale(el.dataset.cust); go('sale'); }
    else if (act === 'add-doc') { pickImage(el.dataset.kind, el.dataset.cust, null); }
    else if (act === 'view-doc') { viewDoc(el.dataset.id); }
    else if (act === 'del-doc') { e.stopPropagation(); delDoc(el.dataset.id); }
    else if (act === 'edit-cust') { editCustomer(el.dataset.cust); }
    else if (act === 'wa-cust') {
      var c = cust(el.dataset.cust);
      if (c && c.phone) window.open(waLink(c.phone, 'أهلاً ' + c.name + ' 👋'), '_blank');
    }
    else if (act === 'close-sheet') { closeSheet(); }
    else if (act === 'del-sale') {
      var sid = el.dataset.id;
      sheet('<h3>تحذف البيعة؟</h3><p style="color:var(--muted);font-size:14px">هتتشال معاها أقساطها.</p>' +
        '<button class="btn danger" id="ds-yes">امسح</button><button class="btn" style="margin-top:8px" data-act="close-sheet">إلغاء</button>');
      $('#ds-yes').onclick = async function () {
        closeSheet();
        var r = await sb.from('aq_sales').delete().eq('id', sid);
        if (r.error) return toast('مش قدرت أمسح');
        await loadAll(); renderCustomer(); toast('اتمسحت');
      };
    }
  });

  document.querySelectorAll('.tab').forEach(function (t) {
    t.addEventListener('click', function () { go(t.dataset.tab); });
  });
  $('#btn-new').addEventListener('click', function () { renderSale(null); go('sale'); });
  $('#btn-settings').addEventListener('click', function () { go('settings'); });
  $('#search').addEventListener('input', function () { S.search = this.value; renderCustomers(); });

  $('#viewer-close').addEventListener('click', function () {
    $('#viewer').classList.add('hidden');
    $('#viewer-img').src = '';
  });
  $('#viewer-zoom').addEventListener('click', function () {
    $('#viewer .viewer-body').classList.toggle('zoomed');
  });
  $('#sheet').addEventListener('click', function (e) { if (e.target.id === 'sheet') closeSheet(); });

  /* ---------- الدخول ---------- */
  async function boot() {
    var sess = await sb.auth.getSession();
    if (sess.data && sess.data.session) {
      S.user = sess.data.session.user;
      await startApp();
    } else {
      $('#login').classList.remove('hidden');
      $('#app').classList.add('hidden');
    }
  }
  async function startApp() {
    $('#login').classList.add('hidden');
    $('#app').classList.remove('hidden');
    try {
      await loadAll();
    } catch (e) {
      toast('مشكلة في تحميل البيانات: ' + (e.message || e));
    }
    go('home');
    handleDeepLink();
  }
  async function handleDeepLink() {
    var h = (location.hash || '').replace('#', '');
    var mPay = h.match(/pay=([0-9a-f-]{36})/i);
    var mLater = h.match(/later=([0-9a-f-]{36})/i);
    if (mPay) {
      location.hash = '';
      var id = mPay[1];
      var inst = S.installments.filter(function (x) { return x.id === id; })[0];
      if (inst && inst.status === 'pending') markPaid(id);
      else if (inst) toast('القسط ده متسجل مدفوع بالفعل');
      else toast('القسط مش موجود');
    } else if (mLater) {
      location.hash = '';
      var id2 = mLater[1];
      var inst2 = S.installments.filter(function (x) { return x.id === id2; })[0];
      if (!inst2) return toast('القسط مش موجود');
      if (inst2.status === 'paid') return toast('القسط ده متسجل مدفوع بالفعل');
      var r = await sb.rpc('aq_snooze', { p_id: id2, p_days: 1 });
      if (r.error) return toast('مش قدرت: ' + r.error.message);
      await loadAll();
      toast('تمام، هنبهك تاني بكرة ⏳');
      if (S.view === 'home') renderHome();
    }
  }
  $('#login-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var email = $('#login-email').value.trim();
    var pass = $('#login-pass').value;
    $('#login-err').textContent = '';
    var r = await sb.auth.signInWithPassword({ email: email, password: pass });
    if (r.error) { $('#login-err').textContent = 'الإيميل أو كلمة السر غلط'; return; }
    S.user = r.data.user;
    await startApp();
  });

  window.addEventListener('hashchange', handleDeepLink);

  boot();
})();

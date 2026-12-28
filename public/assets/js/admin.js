(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const SVG_NS = "http://www.w3.org/2000/svg";
  const SPRITE = "../assets/img/icons.svg";
  const API_BASE = String(window.EXAM_CONFIG?.apiBase || "").replace(/\/+$/, "");
  const apiUrl = (path) => `${API_BASE}${path}`;
  const TOKEN_KEY = "rashid_exam_admin_token";

  const dateFormatter = new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Riyadh",
  });
  const clockFormatter = new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Riyadh",
  });
  const dateTimeFormatter = new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Riyadh",
  });
  const isoDateFormatter = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: "Asia/Riyadh",
  });

  const state = {
    token: null,
    overview: null,
    filtered: [],
    order: new Map(),
    loadingOverview: false,
    loginBusy: false,
    filters: { search: "", status: "all", classNumber: "all" },
    modal: null,
    toastTimer: null,
  };

  const els = {
    boot: $("#boot-screen"),
    loginScreen: $("#login-screen"),
    loginForm: $("#login-form"),
    password: $("#admin-password"),
    togglePassword: $("#toggle-password"),
    passwordEye: $("#password-eye"),
    loginBtn: $("#login-btn"),
    loginBtnLabel: $("#login-btn .login-btn-label"),
    loginMessage: $("#login-message"),

    dashboard: $("#dashboard"),
    dashLoading: $("#dash-loading"),
    dashError: $("#dash-error"),
    dashErrorText: $("#dash-error-text"),
    dashContent: $("#dash-content"),
    retryOverview: $("#retry-overview"),
    lastUpdated: $("#last-updated"),
    refreshBtn: $("#refresh-btn"),
    sidebarRefresh: $("#sidebar-refresh"),
    mobileRefresh: $("#mobile-refresh"),
    exportBtn: $("#export-btn"),
    logoutBtn: $("#logout-btn"),
    mobileLogout: $("#mobile-logout"),

    statTotal: $("#stat-total"),
    statCompleted: $("#stat-completed"),
    statPending: $("#stat-pending"),
    statRate: $("#stat-rate"),
    statTotalFoot: $("#stat-total-foot"),
    countAll: $("#count-all"),
    countPending: $("#count-pending"),
    countCompleted: $("#count-completed"),
    legendDone: $("#legend-done"),
    legendPending: $("#legend-pending"),
    donut: $("#donut"),
    donutValue: $("#donut-value"),
    progressText: $("#progress-text"),
    progressNoteText: $("#progress-note span"),
    classProgressList: $("#class-progress-list"),
    classesCount: $("#classes-count"),

    studentsCount: $("#students-count"),
    studentSearch: $("#student-search"),
    filterClass: $("#filter-class"),
    statusTabs: $("#status-tabs"),
    studentsTable: $("#students-table"),
    studentsBody: $("#students-body"),
    tableScroll: $("#table-scroll"),
    emptyState: $("#empty-state"),
    clearFilters: $("#clear-filters"),
    studentsShown: $("#students-shown"),
    studentsTotalFoot: $("#students-total-foot"),

    modal: $("#evidence-modal"),
    backdrop: $("#modal-backdrop"),
    evidenceTitle: $("#evidence-title"),
    evidenceMeta: $("#evidence-meta"),
    evidenceImage: $("#evidence-image"),
    evidenceLoading: $("#evidence-loading"),
    evidenceError: $("#evidence-error"),
    evidenceErrorText: $("#evidence-error-text"),
    retryEvidence: $("#retry-evidence"),
    closeEvidence: $("#close-evidence"),
    closeEvidenceFoot: $("#close-evidence-foot"),
    evidenceTime: $("#evidence-time"),
    evidenceSize: $("#evidence-size"),
    downloadEvidence: $("#download-evidence"),
    revokeBtn: $("#revoke-btn"),
    toast: $("#toast"),
  };

  function makeEl(tag, className = "", text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function icon(name) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "icon");
    svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS(SVG_NS, "use");
    use.setAttribute("href", `${SPRITE}#icon-${name}`);
    svg.append(use);
    return svg;
  }

  function formatPercent(value) {
    const number = Number(value) || 0;
    return `${Number.isInteger(number) ? number : number.toFixed(1)}%`;
  }

  function formatBytes(bytes) {
    const number = Number(bytes) || 0;
    if (number < 1024) return `${number} بايت`;
    if (number < 1024 * 1024) return `${Math.round(number / 1024)} كيلوبايت`;
    return `${(number / (1024 * 1024)).toFixed(1)} ميجابايت`;
  }

  function normalizeArabic(value) {
    return String(value || "")
      .normalize("NFKD")
      .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
      .replace(/[أإآٱ]/g, "ا")
      .replace(/ى/g, "ي")
      .replace(/ة/g, "ه")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  function hideBoot() {
    els.boot.hidden = true;
  }

  function setLoginMessage(message, tone = "error") {
    els.loginMessage.textContent = message;
    els.loginMessage.dataset.tone = tone;
    els.loginMessage.hidden = false;
    els.password.setAttribute("aria-invalid", tone === "error" ? "true" : "false");
  }

  function clearLoginMessage() {
    els.loginMessage.hidden = true;
    els.loginMessage.textContent = "";
    delete els.loginMessage.dataset.tone;
    els.password.removeAttribute("aria-invalid");
  }

  function setLoginBusy(busy) {
    state.loginBusy = busy;
    els.loginBtn.disabled = busy;
    els.loginBtn.classList.toggle("is-loading", busy);
    els.loginBtnLabel.textContent = busy ? "جارٍ التحقق…" : "دخول لوحة الإدارة";
    els.loginBtn.setAttribute("aria-busy", busy ? "true" : "false");
    els.password.disabled = busy;
    els.togglePassword.disabled = busy;
  }

  function setPasswordVisibility(show) {
    els.password.type = show ? "text" : "password";
    els.passwordEye.setAttribute("href", `${SPRITE}#icon-${show ? "eye-off" : "eye"}`);
    els.togglePassword.setAttribute("aria-label", show ? "إخفاء الرقم السري" : "إظهار الرقم السري");
  }

  function showLogin(message = "", tone = "error") {
    hideBoot();
    els.dashboard.hidden = true;
    els.loginScreen.hidden = false;
    document.body.classList.remove("modal-open");
    setLoginBusy(false);
    if (message) setLoginMessage(message, tone);
    else clearLoginMessage();
    window.setTimeout(() => {
      if (!els.loginScreen.hidden) els.password.focus({ preventScroll: true });
    }, 40);
  }

  function showDashState(name) {
    els.dashLoading.hidden = name !== "loading";
    els.dashError.hidden = name !== "error";
    els.dashContent.hidden = name !== "content";
  }

  function showDashboard() {
    hideBoot();
    els.loginScreen.hidden = true;
    els.dashboard.hidden = false;
    if (!state.overview) showDashState("loading");
    else showDashState("content");
  }

  function setRefreshBusy(busy) {
    for (const button of [els.refreshBtn, els.sidebarRefresh, els.mobileRefresh]) {
      button.classList.toggle("is-spinning", busy);
      button.disabled = busy;
      button.setAttribute("aria-busy", busy ? "true" : "false");
    }
  }

  function showToast(message, tone = "success") {
    window.clearTimeout(state.toastTimer);
    els.toast.textContent = message;
    els.toast.dataset.tone = tone;
    els.toast.hidden = false;
    state.toastTimer = window.setTimeout(() => {
      els.toast.hidden = true;
    }, tone === "error" ? 5200 : 3600);
  }

  function updateLastUpdated(iso) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return;
    els.lastUpdated.dateTime = date.toISOString();
    els.lastUpdated.textContent = clockFormatter.format(date);
    els.lastUpdated.title = dateTimeFormatter.format(date);
  }

  function ensureClassFilter(byClass) {
    if (els.filterClass.options.length <= 1) {
      for (const item of byClass) {
        els.filterClass.add(new Option(item.className, String(item.classNumber)));
      }
    }
    if (
      state.filters.classNumber !== "all" &&
      !byClass.some((item) => String(item.classNumber) === state.filters.classNumber)
    ) {
      state.filters.classNumber = "all";
      els.filterClass.value = "all";
    }
  }

  function renderOverview() {
    if (!state.overview) return;
    const { stats, byClass, students } = state.overview;
    els.statTotal.textContent = String(stats.total);
    els.statCompleted.textContent = String(stats.completed);
    els.statPending.textContent = String(stats.pending);
    els.statRate.textContent = formatPercent(stats.rate);
    els.statTotalFoot.textContent = `موزعون على ${byClass.length} صفوف`;
    els.countAll.textContent = String(stats.total);
    els.countPending.textContent = String(stats.pending);
    els.countCompleted.textContent = String(stats.completed);
    els.legendDone.textContent = String(stats.completed);
    els.legendPending.textContent = String(stats.pending);
    els.donutValue.textContent = formatPercent(stats.rate);
    const safeRate = Math.max(0, Math.min(100, Number(stats.rate) || 0));
    els.donut.style.setProperty("--rate", `${safeRate}%`);
    els.donut.setAttribute("aria-label", `نسبة الإنجاز ${formatPercent(stats.rate)}: ${stats.completed} من ${stats.total} طالبًا`);
    els.progressText.textContent = `تم توثيق إنجاز ${stats.completed} من أصل ${stats.total} طالبًا، ويتبقى ${stats.pending} طالبًا.`;
    let note;
    if (stats.pending === 0) note = "تم توثيق جميع الطلاب. إنجاز يستحق التقدير!";
    else if (stats.rate >= 80) note = "وصلتم إلى نسبة متقدمة؛ بقي القليل لإكمال المتابعة.";
    else if (stats.rate >= 50) note = "تجاوزتم منتصف الطريق؛ واصلوا المتابعة والتذكير.";
    else if (stats.completed > 0) note = "المتابعة المستمرة تصنع الفرق؛ ذكّروا الطلاب المتبقين.";
    else note = "ابدأ المتابعة؛ لم يُوثِّق أي طالب إتمام اختباره بعد.";
    els.progressNoteText.textContent = note;
    els.classesCount.textContent = `${byClass.length} صفوف`;
    els.studentsTotalFoot.textContent = String(stats.total);
    els.studentsCount.textContent = `${stats.total} طالبًا في ${byClass.length} صفوف`;

    renderClassProgress(byClass);
    ensureClassFilter(byClass);
    applyFilters();
  }

  function renderClassProgress(byClass) {
    const fragment = document.createDocumentFragment();
    for (const item of byClass) {
      const complete = item.completed === item.total;
      const row = makeEl("div", `class-row${complete ? " is-complete" : ""}`);
      const head = makeEl("div", "class-row-head");
      head.append(
        makeEl("span", "class-badge", String(item.classNumber)),
        makeEl("span", "class-name", item.className),
        makeEl("span", "class-fraction", `${item.completed} من ${item.total}`),
        makeEl("span", "class-percent", formatPercent(item.rate)),
      );
      const bar = makeEl("div", "class-bar");
      bar.setAttribute("role", "progressbar");
      bar.setAttribute("aria-label", `نسبة الإنجاز في ${item.className}`);
      bar.setAttribute("aria-valuemin", "0");
      bar.setAttribute("aria-valuemax", "100");
      bar.setAttribute("aria-valuenow", String(item.rate));
      bar.setAttribute("aria-valuetext", `${item.completed} من ${item.total} طالبًا`);
      const fill = makeEl("span", "class-bar-fill");
      fill.style.width = `${Math.max(0, Math.min(100, Number(item.rate) || 0))}%`;
      bar.append(fill);
      row.append(head, bar);
      fragment.append(row);
    }
    els.classProgressList.replaceChildren(fragment);
  }

  function applyFilters() {
    if (!state.overview) return;
    const filters = state.filters;
    const query = normalizeArabic(filters.search);
    const classNumber = filters.classNumber === "all" ? "all" : Number(filters.classNumber);
    const rows = state.overview.students.filter((student) => {
      if (filters.status === "completed" && !student.submitted) return false;
      if (filters.status === "pending" && student.submitted) return false;
      if (classNumber !== "all" && student.classNumber !== classNumber) return false;
      if (query && !normalizeArabic(student.name).includes(query)) return false;
      return true;
    });
    state.filtered = rows;
    renderTable(rows);
    els.studentsShown.textContent = String(rows.length);
    const hasActiveFilter = Boolean(query) || filters.status !== "all" || filters.classNumber !== "all";
    els.studentsCount.textContent = hasActiveFilter
      ? `عرض ${rows.length} من أصل ${state.overview.stats.total} طالبًا`
      : `${state.overview.stats.total} طالبًا في ${state.overview.byClass.length} صفوف`;
  }

  function renderTable(rows) {
    if (rows.length === 0) {
      els.studentsBody.replaceChildren();
      els.studentsTable.hidden = true;
      els.emptyState.hidden = false;
      return;
    }
    els.emptyState.hidden = true;
    els.studentsTable.hidden = false;
    const fragment = document.createDocumentFragment();
    for (const student of rows) {
      const tr = makeEl("tr");

      const indexCell = makeEl("td", "cell-index", String(state.order.get(student.id) || ""));
      indexCell.dataset.label = "م";

      const studentCell = makeEl("td", "cell-student");
      studentCell.dataset.label = "الطالب";
      const studentWrap = makeEl("div", "student-cell");
      const avatar = makeEl("span", "student-avatar", Array.from(student.name.trim())[0] || "•");
      avatar.setAttribute("aria-hidden", "true");
      const name = makeEl("strong", "", student.name);
      name.dir = "auto";
      studentWrap.append(avatar, name);
      studentCell.append(studentWrap);

      const classCell = makeEl("td", "cell-class");
      classCell.dataset.label = "الصف";
      classCell.append(makeEl("span", "class-pill", student.className));

      const statusCell = makeEl("td", "cell-status");
      statusCell.dataset.label = "الحالة";
      const status = makeEl(
        "span",
        `status-pill ${student.submitted ? "status-done" : "status-pending"}`,
      );
      status.append(icon(student.submitted ? "check-circle" : "clock"));
      status.append(document.createTextNode(student.submitted ? "أدى الاختبار" : "لم يختبر بعد"));
      statusCell.append(status);

      const timeCell = makeEl("td", "cell-time");
      timeCell.dataset.label = "وقت التسليم";
      if (student.submitted && student.submission) {
        const date = new Date(student.submission.submittedAt);
        const wrap = makeEl("div", "submission-time");
        const datePart = makeEl("span", "time-date", dateFormatter.format(date));
        const clockPart = makeEl("span", "time-clock", clockFormatter.format(date));
        datePart.title = dateTimeFormatter.format(date);
        wrap.append(datePart, clockPart);
        timeCell.append(wrap);
      } else {
        timeCell.append(makeEl("span", "no-value", "—"));
      }

      const evidenceCell = makeEl("td", "cell-evidence");
      evidenceCell.dataset.label = "الشاهد";
      if (student.submitted && student.submission) {
        const button = makeEl("button", "evidence-btn");
        button.type = "button";
        button.dataset.evidenceId = student.id;
        button.append(icon("eye"), document.createTextNode("معاينة الشاهد"));
        evidenceCell.append(button);
      } else {
        evidenceCell.append(makeEl("span", "no-value", "لم يُرفع بعد"));
      }

      tr.append(indexCell, studentCell, classCell, statusCell, timeCell, evidenceCell);
      fragment.append(tr);
    }
    els.studentsBody.replaceChildren(fragment);
  }

  function setStatusFilter(status) {
    state.filters.status = status;
    els.statusTabs.querySelectorAll(".status-tab").forEach((button) => {
      const active = button.dataset.status === status;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
    });
  }

  function resetFilters() {
    state.filters = { search: "", status: "all", classNumber: "all" };
    els.studentSearch.value = "";
    els.filterClass.value = "all";
    setStatusFilter("all");
  }

  function bindFilters() {
    els.studentSearch.addEventListener("input", () => {
      state.filters.search = els.studentSearch.value;
      applyFilters();
    });
    els.filterClass.addEventListener("change", () => {
      state.filters.classNumber = els.filterClass.value;
      applyFilters();
    });
    els.statusTabs.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-status]");
      if (!button) return;
      setStatusFilter(button.dataset.status);
      applyFilters();
    });
    els.clearFilters.addEventListener("click", () => {
      resetFilters();
      applyFilters();
      els.studentSearch.focus();
    });
  }

  function csvCell(value) {
    let text = String(value ?? "");
    if (/^\s*[=+\-@]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  }

  function exportCsv() {
    if (!state.overview) return;
    const rows = state.filtered;
    if (!rows.length) {
      showToast("لا توجد صفوف مطابقة لتصديرها. عدّل البحث أو الفلاتر أولًا.", "error");
      return;
    }
    const headers = [
      "م",
      "اسم الطالب",
      "الصف",
      "الحالة",
      "وقت التسليم (بتوقيت الرياض)",
      "اسم ملف الشاهد",
      "حجم الشاهد (بايت)",
      "بصمة الشاهد SHA-256",
    ];
    const lines = [headers.map(csvCell).join(",")];
    for (const student of rows) {
      const submission = student.submission;
      lines.push(
        [
          state.order.get(student.id) || "",
          student.name,
          student.className,
          student.submitted ? "أدى الاختبار" : "لم يختبر بعد",
          submission ? dateTimeFormatter.format(new Date(submission.submittedAt)) : "",
          submission?.originalName || "",
          submission?.size ?? "",
          submission?.sha256 || "",
        ]
          .map(csvCell)
          .join(","),
      );
    }
    const blob = new Blob(["\uFEFF", lines.join("\r\n"), "\r\n"], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `نتائج-الاختبار-المعياري-${isoDateFormatter.format(new Date())}.csv`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1200);
    showToast(`تم تجهيز ملف CSV يحتوي ${rows.length} صفًا.`);
  }

  function handleSessionExpired() {
    state.token = null;
    try {
      sessionStorage.removeItem(TOKEN_KEY);
    } catch {
      // التخزين قد يكون معطلًا في المتصفح.
    }
    state.overview = null;
    state.filtered = [];
    state.loadingOverview = false;
    if (state.modal) closeEvidence({ restoreFocus: false });
    resetFilters();
    setRefreshBusy(false);
    els.loginForm.reset();
    setPasswordVisibility(false);
    showLogin("انتهت جلسة الإدارة. سجّل الدخول مرة أخرى للمتابعة.", "error");
  }

  async function loadOverview({ silent = false, notify = false } = {}) {
    if (!state.token || state.loadingOverview) return false;
    state.loadingOverview = true;
    if (!silent || !state.overview) showDashState("loading");
    setRefreshBusy(true);
    try {
      const response = await fetch(apiUrl("/api/admin/overview"), {
        headers: { Authorization: `Bearer ${state.token}` },
        cache: "no-store",
        signal: AbortSignal.timeout(25000),
      });
      if (response.status === 401) {
        handleSessionExpired();
        return false;
      }
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (!response.ok) throw new Error(payload?.message || `HTTP ${response.status}`);
      if (!payload?.stats || !payload?.byClass || !Array.isArray(payload.students)) {
        throw new Error("invalid data");
      }
      state.overview = payload;
      state.order = new Map(payload.students.map((student, index) => [student.id, index + 1]));
      renderOverview();
      showDashState("content");
      updateLastUpdated(payload.generatedAt);
      if (notify) showToast("تم تحديث البيانات بنجاح.");
      return true;
    } catch (error) {
      if (!state.token) return false;
      if (state.overview) {
        if (!silent) {
          showToast("تعذر تحديث البيانات. تحقق من اتصالك ثم حاول مرة أخرى.", "error");
        }
      } else {
        els.dashErrorText.textContent =
          error?.name === "TimeoutError" || error?.name === "AbortError"
            ? "انتهت مهلة الاتصال بخدمة التوثيق. تحقق من الشبكة ثم أعد المحاولة."
            : "تعذر الاتصال بخدمة التوثيق. تحقق من اتصالك بالإنترنت ثم أعد المحاولة.";
        showDashState("error");
      }
      return false;
    } finally {
      state.loadingOverview = false;
      setRefreshBusy(false);
    }
  }

  async function manualRefresh() {
    if (!state.token || state.loadingOverview) return;
    const hadData = Boolean(state.overview);
    const ok = await loadOverview({ silent: hadData });
    if (ok) showToast("تم تحديث البيانات بنجاح.");
  }

  function recomputeOverviewFromStudents() {
    const overview = state.overview;
    if (!overview) return;
    const total = overview.students.length;
    const completed = overview.students.filter((student) => student.submitted).length;
    overview.stats = {
      total,
      completed,
      pending: total - completed,
      rate: total ? Math.round((completed / total) * 1000) / 10 : 0,
    };
    overview.byClass = overview.byClass.map((item) => {
      const classRows = overview.students.filter((student) => student.classNumber === item.classNumber);
      const classCompleted = classRows.filter((student) => student.submitted).length;
      return {
        ...item,
        total: classRows.length,
        completed: classCompleted,
        pending: classRows.length - classCompleted,
        rate: classRows.length ? Math.round((classCompleted / classRows.length) * 1000) / 10 : 0,
      };
    });
    overview.generatedAt = new Date().toISOString();
  }

  async function logout(message = "", tone = "info") {
    const previousToken = state.token;
    state.token = null;
    try {
      sessionStorage.removeItem(TOKEN_KEY);
    } catch {
      // التخزين قد يكون معطلًا.
    }
    state.overview = null;
    state.filtered = [];
    state.loadingOverview = false;
    if (state.modal) closeEvidence({ restoreFocus: false });
    resetFilters();
    setRefreshBusy(false);
    els.loginForm.reset();
    setPasswordVisibility(false);
    showLogin(message, tone);
    if (previousToken) {
      try {
        await fetch(apiUrl("/api/admin/logout"), {
          method: "POST",
          headers: { Authorization: `Bearer ${previousToken}` },
          signal: AbortSignal.timeout(5000),
        });
      } catch {
        // الخروج محليًا يكفي إذا تعذر الوصول للخادم.
      }
    }
  }

  function cleanupModalResources() {
    if (state.modal?.controller) state.modal.controller.abort();
    if (state.modal?.blobUrl) URL.revokeObjectURL(state.modal.blobUrl);
  }

  async function loadEvidence(modal, studentId) {
    modal.controller?.abort();
    const controller = new AbortController();
    modal.controller = controller;
    els.evidenceLoading.hidden = false;
    els.evidenceError.hidden = true;
    els.evidenceImage.hidden = true;
    els.evidenceImage.removeAttribute("src");
    els.downloadEvidence.disabled = true;
    try {
      const response = await fetch(
        apiUrl(`/api/admin/submissions/${encodeURIComponent(studentId)}/evidence`),
        {
          headers: { Authorization: `Bearer ${state.token}` },
          cache: "no-store",
          signal: controller.signal,
        },
      );
      if (response.status === 401) {
        handleSessionExpired();
        return;
      }
      if (!response.ok) {
        let message = null;
        try {
          const payload = await response.json();
          message = payload?.message || null;
        } catch {
          message = null;
        }
        const error = new Error(message || "تعذر تحميل صورة الشاهد.");
        error.userMessage = message || "تعذر تحميل صورة الشاهد.";
        throw error;
      }
      const blob = await response.blob();
      if (controller.signal.aborted || state.modal !== modal) return;
      const objectUrl = URL.createObjectURL(blob);
      if (modal.blobUrl) URL.revokeObjectURL(modal.blobUrl);
      modal.blobUrl = objectUrl;
      await new Promise((resolve, reject) => {
        const onLoad = () => {
          cleanup();
          resolve();
        };
        const onError = () => {
          cleanup();
          reject(new Error("image decode failed"));
        };
        const onAbort = () => {
          cleanup();
          reject(new DOMException("Aborted", "AbortError"));
        };
        const cleanup = () => {
          els.evidenceImage.removeEventListener("load", onLoad);
          els.evidenceImage.removeEventListener("error", onError);
          controller.signal.removeEventListener("abort", onAbort);
          els.evidenceImage.onload = null;
          els.evidenceImage.onerror = null;
        };
        els.evidenceImage.addEventListener("load", onLoad, { once: true });
        els.evidenceImage.addEventListener("error", onError, { once: true });
        controller.signal.addEventListener("abort", onAbort, { once: true });
        els.evidenceImage.src = objectUrl;
      });
      if (controller.signal.aborted || state.modal !== modal) return;
      els.evidenceImage.hidden = false;
      els.evidenceLoading.hidden = true;
      els.evidenceError.hidden = true;
      els.downloadEvidence.disabled = false;
    } catch (error) {
      if (error?.name === "AbortError" || controller.signal.aborted || state.modal !== modal) return;
      els.evidenceLoading.hidden = true;
      els.evidenceImage.hidden = true;
      els.evidenceErrorText.textContent =
        error?.userMessage || "تعذر تحميل صورة الشاهد. تحقق من اتصالك ثم أعد المحاولة.";
      els.evidenceError.hidden = false;
      els.downloadEvidence.disabled = true;
    }
  }

  function openEvidence(studentId, trigger) {
    const student = state.overview?.students.find((item) => item.id === studentId);
    if (!student?.submission) {
      showToast("لا يوجد شاهد مسجّل لهذا الطالب.", "error");
      return;
    }
    cleanupModalResources();
    state.modal = { student, trigger, blobUrl: null, controller: null };
    const submittedDate = new Date(student.submission.submittedAt);
    els.evidenceTitle.textContent = student.name;
    els.evidenceMeta.textContent = student.className;
    els.evidenceTime.textContent = dateTimeFormatter.format(submittedDate);
    els.evidenceTime.dateTime = student.submission.submittedAt;
    els.evidenceSize.textContent = formatBytes(student.submission.size);
    els.evidenceImage.alt = `شاهد إتمام الاختبار للطالب ${student.name}`;
    els.evidenceLoading.hidden = false;
    els.evidenceError.hidden = true;
    els.evidenceImage.hidden = true;
    els.downloadEvidence.disabled = true;
    els.revokeBtn.disabled = false;
    els.modal.hidden = false;
    els.modal.setAttribute("aria-hidden", "false");
    document.body.classList.add("modal-open");
    window.requestAnimationFrame(() => els.closeEvidence.focus({ preventScroll: true }));
    loadEvidence(state.modal, student.id);
  }

  function closeEvidence({ restoreFocus = true } = {}) {
    if (els.modal.hidden && !state.modal) return;
    const trigger = state.modal?.trigger;
    const modal = state.modal;
    cleanupModalResources();
    state.modal = null;
    modal?.controller?.abort();
    els.modal.hidden = true;
    els.modal.setAttribute("aria-hidden", "true");
    document.body.classList.remove("modal-open");
    els.evidenceImage.onload = null;
    els.evidenceImage.onerror = null;
    els.evidenceImage.removeAttribute("src");
    els.evidenceImage.hidden = true;
    els.evidenceLoading.hidden = true;
    els.evidenceError.hidden = true;
    els.downloadEvidence.disabled = true;
    els.revokeBtn.disabled = false;
    if (restoreFocus) {
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
      else if (!els.studentSearch.disabled) els.studentSearch.focus({ preventScroll: true });
    }
  }

  function downloadEvidence() {
    if (!state.modal?.blobUrl) return;
    const student = state.modal.student;
    const link = document.createElement("a");
    link.href = state.modal.blobUrl;
    link.download = student.submission.originalName || `شاهد-${student.name}.png`;
    document.body.append(link);
    link.click();
    link.remove();
    showToast("بدأ تنزيل صورة الشاهد.");
  }

  async function revokeEvidence() {
    if (!state.modal || els.revokeBtn.disabled) return;
    const student = state.modal.student;
    const confirmed = window.confirm(
      `هل تريد إلغاء تسليم شاهد «${student.name}»؟\n\nسيُحذف الشاهد من الخادم، ويمكن للطالب رفع شاهد جديد.`,
    );
    if (!confirmed) return;
    els.revokeBtn.disabled = true;
    try {
      const response = await fetch(
        apiUrl(`/api/admin/submissions/${encodeURIComponent(student.id)}`),
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${state.token}` },
          signal: AbortSignal.timeout(20000),
        },
      );
      if (response.status === 401) {
        handleSessionExpired();
        return;
      }
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (!response.ok) throw new Error(payload?.message || "تعذر إلغاء التسليم. حاول مرة أخرى.");
      closeEvidence({ restoreFocus: false });
      if (state.overview) {
        for (const item of state.overview.students) {
          if (item.id === student.id) {
            item.submitted = false;
            item.submission = null;
          }
        }
        recomputeOverviewFromStudents();
        renderOverview();
        updateLastUpdated(state.overview.generatedAt);
      }
      showToast(`تم إلغاء تسليم شاهد «${student.name}»، ويمكنه الآن إعادة الإرسال.`);
      await loadOverview({ silent: true });
      if (state.token) els.studentSearch.focus({ preventScroll: true });
    } catch (error) {
      if (!state.token) return;
      els.revokeBtn.disabled = false;
      showToast(error?.message || "تعذر إلغاء التسليم. تحقق من الاتصال ثم حاول مرة أخرى.", "error");
    }
  }

  function bindModalEvents() {
    els.studentsBody.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-evidence-id]");
      if (!button) return;
      openEvidence(button.dataset.evidenceId, button);
    });
    els.closeEvidence.addEventListener("click", () => closeEvidence());
    els.closeEvidenceFoot.addEventListener("click", () => closeEvidence());
    els.backdrop.addEventListener("click", () => closeEvidence());
    els.retryEvidence.addEventListener("click", () => {
      if (state.modal) loadEvidence(state.modal, state.modal.student.id);
    });
    els.downloadEvidence.addEventListener("click", downloadEvidence);
    els.revokeBtn.addEventListener("click", revokeEvidence);

    document.addEventListener("keydown", (event) => {
      if (els.modal.hidden) return;
      if (event.key === "Escape") {
        event.preventDefault();
        closeEvidence();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = [...els.modal.querySelectorAll("button:not([disabled]), [href], [tabindex]:not([tabindex='-1'])")].filter(
        (element) => !element.hidden && element.getClientRects().length > 0,
      );
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !els.modal.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !els.modal.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    });
  }

  function bindLogin() {
    els.loginForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (state.loginBusy) return;
      const password = els.password.value;
      if (!password) {
        setLoginMessage("أدخل الرقم السري للإدارة أولًا.");
        els.password.focus();
        return;
      }
      clearLoginMessage();
      setLoginBusy(true);
      try {
        const response = await fetch(apiUrl("/api/admin/login"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ password }),
          signal: AbortSignal.timeout(20000),
        });
        let payload = null;
        try {
          payload = await response.json();
        } catch {
          payload = null;
        }
        if (!response.ok) {
          setLoginMessage(payload?.message || "تعذر تسجيل الدخول. حاول مرة أخرى.");
          els.password.focus();
          els.password.select();
          return;
        }
        if (!payload?.token) throw new Error("missing session token");
        state.token = payload.token;
        try {
          sessionStorage.setItem(TOKEN_KEY, state.token);
        } catch {
          // تبقى الجلسة في الذاكرة خلال هذه الصفحة.
        }
        els.loginForm.reset();
        setPasswordVisibility(false);
        clearLoginMessage();
        showDashboard();
        await loadOverview();
      } catch (error) {
        setLoginMessage(
          error?.name === "TimeoutError" || error?.name === "AbortError"
            ? "استغرق الاتصال وقتًا أطول من المتوقع. تحقق من الشبكة ثم حاول مرة أخرى."
            : "تعذر الاتصال بخدمة التوثيق. تحقق من اتصالك بالإنترنت ثم حاول مرة أخرى.",
        );
      } finally {
        setLoginBusy(false);
        if (!state.token && !els.loginScreen.hidden) els.password.focus({ preventScroll: true });
      }
    });
    els.password.addEventListener("input", () => {
      if (!els.loginMessage.hidden) clearLoginMessage();
    });
    els.togglePassword.addEventListener("click", () => {
      setPasswordVisibility(els.password.type === "password");
    });
  }

  function bindDashboard() {
    bindFilters();
    bindModalEvents();
    els.refreshBtn.addEventListener("click", manualRefresh);
    els.sidebarRefresh.addEventListener("click", manualRefresh);
    els.mobileRefresh.addEventListener("click", manualRefresh);
    els.retryOverview.addEventListener("click", () => loadOverview());
    els.exportBtn.addEventListener("click", exportCsv);
    els.logoutBtn.addEventListener("click", () => logout("تم تسجيل الخروج بنجاح.", "info"));
    els.mobileLogout.addEventListener("click", () => logout("تم تسجيل الخروج بنجاح.", "info"));
    document.querySelectorAll(".side-nav a").forEach((link) => {
      link.addEventListener("click", () => {
        document.querySelectorAll(".side-nav a").forEach((item) => item.classList.toggle("is-active", item === link));
      });
    });
  }

  async function init() {
    bindLogin();
    bindDashboard();
    window.setInterval(() => {
      if (!document.hidden && state.token && state.overview) {
        loadOverview({ silent: true });
      }
    }, 30000);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && state.token && state.overview && !state.loadingOverview) {
        loadOverview({ silent: true });
      }
    });

    let savedToken = null;
    try {
      savedToken = sessionStorage.getItem(TOKEN_KEY);
    } catch {
      savedToken = null;
    }
    if (savedToken) {
      state.token = savedToken;
      showDashboard();
      await loadOverview();
    } else {
      showLogin();
    }
  }

  init();
})();

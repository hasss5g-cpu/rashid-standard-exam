(() => {
  "use strict";

  document.documentElement.classList.add("js");

  const $ = (selector, root = document) => root.querySelector(selector);
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const API_BASE = String(window.EXAM_CONFIG?.apiBase || "").replace(/\/+$/, "");
  const apiUrl = (path) => `${API_BASE}${path}`;

  const MAX_FILE_BYTES = 10 * 1024 * 1024;
  const ALLOWED_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
  const TYPE_NAMES = { "image/png": "PNG", "image/jpeg": "JPG", "image/webp": "WebP" };

  const dateFormatter = new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Riyadh",
  });

  const state = {
    data: null,
    selectedStudent: null,
    selectedFile: null,
    previewUrl: null,
    submitting: false,
  };

  const els = {
    form: $("#submission-form"),
    formPanel: $("#form-panel"),
    formCard: $("#form-card"),
    formMessage: $("#form-message"),
    formMessageText: $("#form-message-text"),
    classSelect: $("#class-select"),
    studentSelect: $("#student-select"),
    studentHint: $("#student-hint"),
    selectionSummary: $("#selection-summary"),
    selectionName: $("#selection-name"),
    evidenceInput: $("#evidence-input"),
    dropzone: $("#dropzone"),
    filePreview: $("#file-preview"),
    previewImage: $("#preview-image"),
    fileName: $("#file-name"),
    fileMeta: $("#file-meta"),
    fileError: $("#file-error"),
    changeFile: $("#change-file"),
    removeFile: $("#remove-file"),
    acknowledgment: $("#acknowledgment"),
    submitBtn: $("#submit-btn"),
    submitLabel: $("#submit-btn .submit-btn-label"),
    successPanel: $("#success-panel"),
    successName: $("#success-name"),
    successStudent: $("#success-student"),
    successClass: $("#success-class"),
    successTime: $("#success-time"),
    resetForm: $("#reset-form"),
    toTop: $("#to-top"),
  };

  function scrollToElement(element, block = "start") {
    element.scrollIntoView({
      behavior: reduceMotion.matches ? "auto" : "smooth",
      block,
    });
  }

  function showMessage(text, tone = "error") {
    els.formMessageText.textContent = text;
    els.formMessage.dataset.tone = tone;
    els.formMessage.hidden = false;
  }

  function hideMessage() {
    els.formMessage.hidden = true;
    els.formMessageText.textContent = "";
    delete els.formMessage.dataset.tone;
  }

  function showFileError(text) {
    els.fileError.textContent = text;
    els.fileError.hidden = false;
  }

  function hideFileError() {
    els.fileError.hidden = true;
    els.fileError.textContent = "";
  }

  function updateSubmitState() {
    const ready =
      Boolean(state.selectedStudent) &&
      Boolean(state.selectedFile) &&
      els.acknowledgment.checked &&
      !state.submitting;
    els.submitBtn.disabled = !ready;
  }

  function resetStudentSelection() {
    state.selectedStudent = null;
    els.selectionSummary.hidden = true;
    els.selectionName.textContent = "";
  }

  function populateClasses(data) {
    const classNumbers = [...new Set(data.students.map((student) => student.classNumber))].sort((a, b) => a - b);
    for (const classNumber of classNumbers) {
      els.classSelect.add(new Option(`ثاني متوسط - ${classNumber}`, String(classNumber)));
    }
    els.classSelect.disabled = false;
    document.querySelectorAll("[data-student-count]").forEach((element) => {
      element.textContent = String(data.count);
    });
  }

  async function loadStudents() {
    els.classSelect.disabled = true;
    try {
      const response = await fetch("data/students.json", { cache: "no-store" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (!Array.isArray(data.students) || data.students.length === 0) {
        throw new Error("invalid student list");
      }
      state.data = data;
      populateClasses(data);
    } catch {
      els.studentHint.textContent = "تعذر تحميل قائمة الطلاب. حدّث الصفحة ثم حاول مرة أخرى.";
      showMessage("تعذر تحميل قائمة الطلاب الآن. تحقق من اتصالك بالإنترنت ثم أعد تحديث الصفحة.", "error");
    }
  }

  function onClassChange() {
    resetStudentSelection();
    els.studentSelect.replaceChildren(new Option("اختر الصف أولًا", ""));
    els.studentSelect.disabled = true;
    els.studentHint.textContent = "اختر صفك أولًا لتظهر أسماء الطلاب.";
    const classNumber = Number(els.classSelect.value);
    if (!classNumber || !state.data) {
      updateSubmitState();
      return;
    }
    const students = state.data.students.filter((student) => student.classNumber === classNumber);
    els.studentSelect.replaceChildren(new Option(`اختر اسمك (${students.length} طالبًا)`, ""));
    for (const student of students) {
      els.studentSelect.add(new Option(student.name, student.id));
    }
    els.studentSelect.disabled = false;
    els.studentHint.textContent = `اختر اسمك من بين ${students.length} طالبًا في هذا الصف.`;
    updateSubmitState();
  }

  function onStudentChange() {
    const student = state.data?.students.find((item) => item.id === els.studentSelect.value) || null;
    state.selectedStudent = student;
    if (student) {
      els.selectionName.textContent = student.name;
      els.selectionSummary.hidden = false;
    } else {
      els.selectionSummary.hidden = true;
      els.selectionName.textContent = "";
    }
    updateSubmitState();
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} بايت`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} كيلوبايت`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} ميجابايت`;
  }

  function revokePreview() {
    if (state.previewUrl) {
      URL.revokeObjectURL(state.previewUrl);
      state.previewUrl = null;
    }
  }

  function removeFile({ clearInput = true } = {}) {
    revokePreview();
    state.selectedFile = null;
    els.previewImage.removeAttribute("src");
    els.filePreview.hidden = true;
    els.dropzone.hidden = false;
    if (clearInput) els.evidenceInput.value = "";
    hideFileError();
    updateSubmitState();
  }

  function acceptFile(file) {
    if (!file) return;
    hideFileError();
    const hadFile = Boolean(state.selectedFile);
    if (!ALLOWED_TYPES.has(file.type)) {
      showFileError(
        hadFile
          ? "لم يتم استبدال الصورة: الصيغة غير مدعومة. اختر صورة PNG أو JPG أو WebP."
          : "صيغة الصورة غير مدعومة. اختر صورة PNG أو JPG أو WebP.",
      );
      if (hadFile) els.evidenceInput.value = "";
      return;
    }
    if (file.size === 0) {
      showFileError("الملف المختار فارغ. اختر لقطة شاشة أخرى.");
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      showFileError("حجم الصورة أكبر من 10 ميجابايت. اختر صورة أصغر ثم أعد المحاولة.");
      return;
    }
    revokePreview();
    state.selectedFile = file;
    state.previewUrl = URL.createObjectURL(file);
    els.previewImage.src = state.previewUrl;
    els.previewImage.alt = `معاينة لقطة الشاشة: ${file.name}`;
    els.fileName.textContent = file.name || "شاهد-الشاشة";
    els.fileMeta.textContent = `${formatBytes(file.size)} • ${TYPE_NAMES[file.type] || "صورة"}`;
    els.dropzone.hidden = true;
    els.filePreview.hidden = false;
    updateSubmitState();
  }

  function openFilePicker() {
    els.evidenceInput.value = "";
    els.evidenceInput.click();
  }

  function resetAll() {
    els.form.reset();
    els.classSelect.value = "";
    onClassChange();
    removeFile();
    hideMessage();
    state.submitting = false;
    els.submitBtn.classList.remove("is-loading");
    els.submitBtn.removeAttribute("aria-busy");
    els.submitLabel.textContent = "تأكيد إتمام الاختبار";
    els.successPanel.hidden = true;
    els.formPanel.hidden = false;
    updateSubmitState();
  }

  function shortName(fullName) {
    const words = String(fullName || "").trim().split(/\s+/).filter(Boolean);
    if (words[0] === "عبد" && words[1]) return `${words[0]} ${words[1]}`;
    return words[0] || fullName;
  }

  function showSuccess(payload) {
    const student = payload.student;
    const submission = payload.submission;
    els.successName.textContent = shortName(student.name);
    els.successStudent.textContent = student.name;
    els.successClass.textContent = student.className;
    const submittedDate = new Date(submission.submittedAt);
    els.successTime.dateTime = submission.submittedAt;
    els.successTime.textContent = dateFormatter.format(submittedDate);
    els.formPanel.hidden = true;
    els.successPanel.hidden = false;
    els.successPanel.setAttribute("tabindex", "-1");
    scrollToElement(els.formCard, "center");
    els.successPanel.focus({ preventScroll: true });
  }

  async function onSubmit(event) {
    event.preventDefault();
    if (state.submitting) return;
    if (!state.selectedStudent || !state.selectedFile || !els.acknowledgment.checked) {
      showMessage("أكمل اختيار الصف والاسم، وأرفق صورة الشاشة، ثم وافق على الإقرار.", "warning");
      return;
    }
    hideMessage();
    state.submitting = true;
    els.submitBtn.disabled = true;
    els.submitBtn.classList.add("is-loading");
    els.submitBtn.setAttribute("aria-busy", "true");
    els.submitLabel.textContent = "جارٍ رفع الشاهد…";

    const formData = new FormData();
    formData.append("studentId", state.selectedStudent.id);
    formData.append("acknowledgment", "true");
    formData.append("evidence", state.selectedFile, state.selectedFile.name || "شاهد-الشاشة.png");

    try {
      const response = await fetch(apiUrl("/api/submissions"), {
        method: "POST",
        body: formData,
        signal: AbortSignal.timeout(120000),
      });
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (!response.ok) {
        const message = payload?.message || "تعذر إرسال الشاهد الآن. حاول مرة أخرى.";
        const tone = payload?.error === "already_submitted" ? "warning" : "error";
        showMessage(message, tone);
        scrollToElement(els.formMessage, "nearest");
        return;
      }
      if (!payload?.student || !payload?.submission) {
        throw new Error("unexpected response");
      }
      showSuccess(payload);
    } catch (error) {
      const timedOut = error?.name === "TimeoutError" || error?.name === "AbortError";
      showMessage(
        timedOut
          ? "استغرق رفع الشاهد وقتًا أطول من المتوقع. تحقق من اتصالك ثم أعد المحاولة."
          : "تعذر الاتصال بخدمة التسليم. تأكد من اتصالك بالإنترنت ثم أعد المحاولة.",
        "error",
      );
      scrollToElement(els.formMessage, "nearest");
    } finally {
      state.submitting = false;
      els.submitBtn.classList.remove("is-loading");
      els.submitBtn.removeAttribute("aria-busy");
      els.submitLabel.textContent = "تأكيد إتمام الاختبار";
      updateSubmitState();
    }
  }

  function setupReveal() {
    const elements = [...document.querySelectorAll(".reveal")];
    if (!("IntersectionObserver" in window) || reduceMotion.matches) {
      elements.forEach((element) => element.classList.add("is-visible"));
      return;
    }
    const positions = new Map();
    for (const element of elements) {
      const siblings = element.parentElement ? [...element.parentElement.children].filter((child) => child.classList.contains("reveal")) : [];
      const index = siblings.indexOf(element);
      positions.set(element, Math.max(0, index));
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const delay = Math.min(positions.get(entry.target) * 75, 300);
          entry.target.style.transitionDelay = `${delay}ms`;
          entry.target.classList.add("is-visible");
          observer.unobserve(entry.target);
        }
      },
      { threshold: 0.08, rootMargin: "0px 0px -28px 0px" },
    );
    elements.forEach((element) => observer.observe(element));
  }

  function setupToTop() {
    const onScroll = () => {
      els.toTop.classList.toggle("is-visible", window.scrollY > 650);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    els.toTop.addEventListener("click", () => {
      window.scrollTo({ top: 0, behavior: reduceMotion.matches ? "auto" : "smooth" });
    });
  }

  function bindEvents() {
    els.classSelect.addEventListener("change", onClassChange);
    els.studentSelect.addEventListener("change", onStudentChange);
    els.acknowledgment.addEventListener("change", updateSubmitState);
    els.form.addEventListener("submit", onSubmit);

    els.dropzone.addEventListener("click", openFilePicker);
    els.dropzone.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openFilePicker();
      }
    });
    els.evidenceInput.addEventListener("change", () => {
      acceptFile(els.evidenceInput.files?.[0]);
      els.evidenceInput.value = "";
    });
    els.changeFile.addEventListener("click", openFilePicker);
    els.removeFile.addEventListener("click", () => removeFile());

    let dragDepth = 0;
    els.dropzone.addEventListener("dragenter", (event) => {
      event.preventDefault();
      dragDepth += 1;
      els.dropzone.classList.add("is-dragging");
    });
    els.dropzone.addEventListener("dragover", (event) => {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    });
    els.dropzone.addEventListener("dragleave", (event) => {
      event.preventDefault();
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) els.dropzone.classList.remove("is-dragging");
    });
    els.dropzone.addEventListener("drop", (event) => {
      event.preventDefault();
      dragDepth = 0;
      els.dropzone.classList.remove("is-dragging");
      acceptFile(event.dataTransfer?.files?.[0]);
    });

    els.resetForm.addEventListener("click", () => {
      resetAll();
      scrollToElement(els.formCard, "start");
      els.classSelect.focus({ preventScroll: true });
    });

    window.addEventListener("beforeunload", revokePreview);
  }

  bindEvents();
  setupReveal();
  setupToTop();
  updateSubmitState();
  loadStudents();
})();

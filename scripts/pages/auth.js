let authMode = 'login';

function initEyeButtons() {
  document.querySelectorAll('.auth-eye-btn').forEach((btn) => {
    btn.innerHTML = window.S25.ICONS.eye;
  });
}

window.togglePwdEye = (inputId, btn) => {
  const inp = document.getElementById(inputId);
  if (!inp) return;
  const show = inp.type === 'password';
  inp.type = show ? 'text' : 'password';
  btn.innerHTML = show ? window.S25.ICONS.eyeOff : window.S25.ICONS.eye;
};

window.setAuthMode = (mode) => {
  authMode = mode === 'register' ? 'register' : 'login';
  const isReg = authMode === 'register';
  document.getElementById('modeLoginLabel').classList.toggle('active', !isReg);
  document.getElementById('modeRegLabel').classList.toggle('active', isReg);
  document.getElementById('authHeadline').textContent = isReg ? 'Đăng ký tài khoản mới' : 'Đăng nhập tài khoản';
  document.getElementById('authSubmitBtn').textContent = isReg ? 'Tạo tài khoản mới' : 'Đăng nhập';
  document.getElementById('authEmailLabel').textContent = isReg ? 'Địa chỉ Email *' : 'Tên đăng nhập hoặc Email *';
  document.getElementById('authEmail').type = isReg ? 'email' : 'text';
  document.getElementById('regNameGroup').style.display = isReg ? 'block' : 'none';
  document.getElementById('regConfirmEmailGroup').style.display = isReg ? 'block' : 'none';
  document.getElementById('regExtras').style.display = isReg ? 'block' : 'none';
  document.getElementById('loginOptionsRow').style.display = isReg ? 'none' : 'flex';
  document.getElementById('authName').required = isReg;
  document.getElementById('authPhone').required = isReg;
  document.getElementById('authEmailConfirm').required = isReg;
  document.getElementById('authPasswordConfirm').required = isReg;
  const msg = document.getElementById('authMsgBox');
  msg.className = 'auth-msg-box';
  msg.textContent = '';
};

window.checkPwdRules = () => {
  const v = document.getElementById('authPassword').value || '';
  document.getElementById('ruleLen').classList.toggle('ok', v.length >= 6);
  document.getElementById('ruleCase').classList.toggle('ok', /[a-z]/.test(v) && /[A-Z]/.test(v));
  document.getElementById('ruleNum').classList.toggle('ok', /\d/.test(v));
};

let fpState = {
  step: 1,
  requestId: '',
  resetToken: '',
  identifier: '',
  maskedTarget: '',
  accountLabel: '',
  expiresAt: 0,
  resendAt: 0,
  timerId: null
};

function showFpMsg(type, text) {
  const box = document.getElementById('fpMsgBox');
  if (!box) return;
  if (!type || !text) {
    box.className = 'auth-msg-box';
    box.textContent = '';
    return;
  }
  box.className = 'auth-msg-box ' + type;
  box.textContent = text;
}

function stopFpTimer() {
  if (fpState.timerId) {
    clearInterval(fpState.timerId);
    fpState.timerId = null;
  }
}

function updateFpStepper(step) {
  fpState.step = step;
  [1, 2, 3].forEach((n) => {
    const el = document.getElementById(`fpStepInd${n}`);
    if (!el) return;
    el.classList.toggle('active', n === step);
    el.classList.toggle('done', n < step);
  });
  const f1 = document.getElementById('fpStep1Form');
  const f2 = document.getElementById('fpStep2Form');
  const f3 = document.getElementById('fpStep3Form');
  if (f1) f1.style.display = step === 1 ? 'block' : 'none';
  if (f2) f2.style.display = step === 2 ? 'block' : 'none';
  if (f3) f3.style.display = step === 3 ? 'block' : 'none';
}

function tickFpCountdown() {
  const cdEl = document.getElementById('fpCountdown');
  const resendBtn = document.getElementById('fpResendOtpBtn');
  const now = Date.now();
  const remSec = Math.max(0, Math.ceil((fpState.expiresAt - now) / 1000));
  const mm = String(Math.floor(remSec / 60)).padStart(2, '0');
  const ss = String(remSec % 60).padStart(2, '0');
  if (cdEl) {
    cdEl.textContent = `${mm}:${ss}`;
    cdEl.classList.toggle('is-expired', remSec === 0);
  }
  if (resendBtn) {
    const waitResend = Math.max(0, Math.ceil((fpState.resendAt - now) / 1000));
    if (waitResend > 0 && remSec > 0) {
      resendBtn.disabled = true;
      resendBtn.textContent = `Gửi lại mã (${waitResend}s)`;
    } else {
      resendBtn.disabled = false;
      resendBtn.textContent = 'Gửi lại mã';
    }
  }
  if (remSec === 0 && fpState.step === 2) {
    stopFpTimer();
  }
}

function startFpTimer(expiresInSec = 300) {
  stopFpTimer();
  const now = Date.now();
  fpState.expiresAt = now + Math.max(30, Number(expiresInSec || 300)) * 1000;
  fpState.resendAt = now + 15 * 1000;
  tickFpCountdown();
  fpState.timerId = setInterval(tickFpCountdown, 1000);
}

window.checkFpPwdRules = () => {
  const v = document.getElementById('fpNewPassword')?.value || '';
  document.getElementById('fpRuleLen')?.classList.toggle('ok', v.length >= 6);
  document.getElementById('fpRuleCase')?.classList.toggle('ok', /[a-z]/.test(v) && /[A-Z]/.test(v));
  document.getElementById('fpRuleNum')?.classList.toggle('ok', /\d/.test(v));
};

window.resetForgotToStep1 = () => {
  stopFpTimer();
  fpState.requestId = '';
  fpState.resetToken = '';
  showFpMsg('', '');
  const otpInp = document.getElementById('fpOtpInput');
  if (otpInp) otpInp.value = '';
  const demoBox = document.getElementById('fpDemoBox');
  if (demoBox) demoBox.style.display = 'none';
  updateFpStepper(1);
  document.getElementById('fpIdentifier')?.focus();
};

window.openForgotView = () => {
  const signedCard = document.getElementById('signedInCard');
  const guestCard = document.getElementById('guestAuthCard');
  if (signedCard && !window.S25.getUser()) signedCard.style.display = 'none';
  if (guestCard && !window.S25.getUser()) guestCard.style.display = 'block';
  const mainView = document.getElementById('authMainView');
  const fpView = document.getElementById('forgotPwdView');
  if (mainView) mainView.style.display = 'none';
  if (fpView) fpView.style.display = 'flex';
  const curId = document.getElementById('authEmail')?.value.trim() || '';
  const fpInp = document.getElementById('fpIdentifier');
  if (fpInp && curId && !fpInp.value) fpInp.value = curId;
  window.resetForgotToStep1();
};

window.closeForgotView = () => {
  stopFpTimer();
  const mainView = document.getElementById('authMainView');
  const fpView = document.getElementById('forgotPwdView');
  if (fpView) fpView.style.display = 'none';
  if (mainView) mainView.style.display = 'block';
  showFpMsg('', '');
};

window.toggleForgotBox = (forceOpen) => {
  const fpView = document.getElementById('forgotPwdView');
  const isOpen = fpView && fpView.style.display !== 'none';
  const open = typeof forceOpen === 'boolean' ? forceOpen : !isOpen;
  if (open) window.openForgotView();
  else window.closeForgotView();
};

function applyOtpChallengePayload(data, identifier) {
  fpState.requestId = data.request_id || '';
  fpState.identifier = identifier;
  fpState.maskedTarget = data.masked_target || '';
  fpState.accountLabel = data.account_label || '';
  fpState.resetToken = '';

  const targetEl = document.getElementById('fpTargetInfo');
  if (targetEl) {
    const targetPrefix = data.delivery_mode === 'SMTP_EMAIL' ? 'Email nhận OTP' : 'Đích nhận';
    targetEl.innerHTML = `Tài khoản: <b>${window.S25.esc(fpState.accountLabel)}</b><br/>${targetPrefix}: <b>${window.S25.esc(fpState.maskedTarget)}</b>`;
  }

  const demoBox = document.getElementById('fpDemoBox');
  const demoCode = document.getElementById('fpDemoOtpCode');
  const autofillBtn = document.getElementById('fpAutofillOtpBtn');
  if (demoBox && demoCode && data.demo_otp) {
    demoCode.textContent = data.demo_otp;
    demoBox.style.display = 'flex';
    if (autofillBtn) {
      autofillBtn.onclick = () => {
        const otpInp = document.getElementById('fpOtpInput');
        if (otpInp) {
          otpInp.value = data.demo_otp;
          otpInp.focus();
        }
      };
    }
  } else if (demoBox) {
    demoBox.style.display = 'none';
  }

  const otpInp = document.getElementById('fpOtpInput');
  if (otpInp) otpInp.value = '';
  updateFpStepper(2);
  startFpTimer(data.expires_in_seconds || 300);
  showFpMsg('ok', data.message || 'Đã tạo mã OTP 6 chữ số.');
  otpInp?.focus();
}

window.handleFpRequestOtp = async (e) => {
  e.preventDefault();
  const identifier = document.getElementById('fpIdentifier')?.value.trim() || '';
  if (identifier.length < 2) {
    showFpMsg('err', 'Vui lòng nhập Email, Số điện thoại hoặc Tên đăng nhập.');
    return false;
  }
  const btn = document.getElementById('fpSendOtpBtn');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Đang tìm tài khoản & tạo OTP...';
  }
  showFpMsg('', '');
  try {
    const resp = await fetch('/api/auth/forgot-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier })
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || 'Không thể gửi mã OTP.');
    applyOtpChallengePayload(data, identifier);
  } catch (err) {
    showFpMsg('err', err.message || 'Lỗi kết nối máy chủ.');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Gửi mã xác thực OTP';
    }
  }
  return false;
};

window.handleFpResendOtp = async () => {
  if (!fpState.identifier) {
    window.resetForgotToStep1();
    return;
  }
  const resendBtn = document.getElementById('fpResendOtpBtn');
  if (resendBtn) {
    resendBtn.disabled = true;
    resendBtn.textContent = 'Đang gửi lại...';
  }
  try {
    const resp = await fetch('/api/auth/forgot-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: fpState.identifier })
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || 'Không thể gửi lại mã OTP.');
    applyOtpChallengePayload(data, fpState.identifier);
  } catch (err) {
    showFpMsg('err', err.message || 'Không thể gửi lại mã OTP.');
    tickFpCountdown();
  }
};

window.handleFpVerifyOtp = async (e) => {
  e.preventDefault();
  const otpInp = document.getElementById('fpOtpInput');
  const otp = (otpInp?.value || '').replace(/\D/g, '').slice(0, 6);
  if (!/^\d{6}$/.test(otp)) {
    showFpMsg('err', 'Mã OTP phải gồm đúng 6 chữ số.');
    otpInp?.focus();
    return false;
  }
  const btn = document.getElementById('fpVerifyOtpBtn');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Đang xác thực OTP...';
  }
  try {
    const resp = await fetch('/api/auth/verify-reset-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ request_id: fpState.requestId, otp })
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || 'Mã OTP không chính xác.');
    stopFpTimer();
    fpState.resetToken = data.reset_token || '';
    const newInp = document.getElementById('fpNewPassword');
    const cfmInp = document.getElementById('fpConfirmPassword');
    if (newInp) newInp.value = '';
    if (cfmInp) cfmInp.value = '';
    window.checkFpPwdRules();
    updateFpStepper(3);
    showFpMsg('ok', data.message || 'Xác thực OTP thành công. Hãy nhập mật khẩu mới.');
    newInp?.focus();
  } catch (err) {
    showFpMsg('err', err.message || 'Lỗi xác thực mã OTP.');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Xác nhận mã OTP';
    }
  }
  return false;
};

window.handleFpResetPassword = async (e) => {
  e.preventDefault();
  const newPwd = document.getElementById('fpNewPassword')?.value || '';
  const confirmPwd = document.getElementById('fpConfirmPassword')?.value || '';
  if (newPwd.length < 6) {
    showFpMsg('err', 'Mật khẩu mới cần tối thiểu 6 ký tự.');
    document.getElementById('fpNewPassword')?.focus();
    return false;
  }
  if (newPwd !== confirmPwd) {
    showFpMsg('err', 'Mật khẩu xác nhận không khớp.');
    document.getElementById('fpConfirmPassword')?.focus();
    return false;
  }
  const btn = document.getElementById('fpResetSubmitBtn');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Đang cập nhật mật khẩu...';
  }
  try {
    const resp = await fetch('/api/auth/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        request_id: fpState.requestId,
        reset_token: fpState.resetToken,
        new_password: newPwd,
        confirm_password: confirmPwd
      })
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || 'Không thể đặt lại mật khẩu.');

    const resolvedIdentifier = data.identifier || fpState.identifier;
    window.closeForgotView();
    window.setAuthMode('login');
    const emailInp = document.getElementById('authEmail');
    const pwdInp = document.getElementById('authPassword');
    if (emailInp && resolvedIdentifier) emailInp.value = resolvedIdentifier;
    if (pwdInp) pwdInp.value = '';
    showAuthMsg('ok', data.message || 'Đặt lại mật khẩu thành công! Vui lòng đăng nhập bằng mật khẩu mới.');
    pwdInp?.focus();
  } catch (err) {
    showFpMsg('err', err.message || 'Lỗi cập nhật mật khẩu.');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Cập nhật mật khẩu mới';
    }
  }
  return false;
};

function showAuthMsg(type, text) {
  const box = document.getElementById('authMsgBox');
  box.className = 'auth-msg-box ' + type;
  box.textContent = text;
}

function maybeRedirectAfterLogin(user) {
  const params = new URLSearchParams(window.location.search);
  const next = params.get('next');
  if (next && /^[a-z0-9._-]+(\.html)?$/i.test(next)) {
    window.location.href = `./${next}`;
    return true;
  }
  return false;
}

window.handleAuthSubmit = async (e) => {
  e.preventDefault();
  const identifier = document.getElementById('authEmail').value.trim();
  const pwd = document.getElementById('authPassword').value;
  const btn = document.getElementById('authSubmitBtn');

  if (authMode === 'register') {
    const name = document.getElementById('authName').value.trim();
    const phone = document.getElementById('authPhone').value.trim();
    const email2 = document.getElementById('authEmailConfirm').value.trim();
    const pwd2 = document.getElementById('authPasswordConfirm').value;
    const region = document.getElementById('authRegion').value || 'Miền Bắc';

    if (name.length < 2) { showAuthMsg('err', 'Họ và tên cần tối thiểu 2 ký tự.'); return false; }
    if (!/^0\d{8,10}$/.test(phone.replace(/[\s.-]/g, ''))) {
      showAuthMsg('err', 'Số điện thoại không hợp lệ (bắt đầu bằng 0, 9–11 số).');
      return false;
    }
    if (identifier.toLowerCase() !== email2.toLowerCase()) {
      showAuthMsg('err', 'Email xác nhận không trùng khớp.');
      return false;
    }
    if (pwd.length < 6) {
      showAuthMsg('err', 'Mật khẩu cần tối thiểu 6 ký tự.');
      return false;
    }
    if (pwd !== pwd2) {
      showAuthMsg('err', 'Mật khẩu xác nhận không khớp.');
      return false;
    }

    btn.disabled = true;
    btn.textContent = 'Đang tạo tài khoản...';
    try {
      const resp = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          full_name: name,
          email: identifier,
          phone,
          password: pwd,
          region,
          address: document.getElementById('authCompany')?.value.trim() || ''
        })
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Đăng ký không thành công.');
      window.S25.setSession(data.token, data.user);
      if (!maybeRedirectAfterLogin(data.user)) renderAuthView();
    } catch (err) {
      showAuthMsg('err', err.message || 'Lỗi kết nối máy chủ.');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Tạo tài khoản mới';
    }
  } else {
    if (!identifier || !pwd) {
      showAuthMsg('err', 'Vui lòng nhập đầy đủ Tên đăng nhập / Email và Mật khẩu.');
      return false;
    }
    btn.disabled = true;
    btn.textContent = 'Đang xác thực...';
    try {
      const resp = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier, password: pwd })
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Đăng nhập không thành công.');
      window.S25.setSession(data.token, data.user);
      if (!maybeRedirectAfterLogin(data.user)) renderAuthView();
    } catch (err) {
      showAuthMsg('err', err.message || 'Lỗi xác thực máy chủ.');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Đăng nhập';
    }
  }
  return false;
};

window.quickApiDemoLogin = async (identifier, password, autoRedirectToAdmin = false) => {
  showAuthMsg('ok', `Đang đăng nhập (${identifier})...`);
  try {
    const resp = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier, password })
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || 'Đăng nhập không thành công.');
    window.S25.setSession(data.token, data.user);
    if (maybeRedirectAfterLogin(data.user)) return;
    renderAuthView();
  } catch (err) {
    showAuthMsg('err', err.message || 'Lỗi kết nối máy chủ. Vui lòng thử lại.');
  }
};

window.quickDemoLogin = (email, name, isB2B) => {
  if (isB2B) window.S25.registerUser({ name, email, b2b: true, company: 'TechLab Studio VAT', newsletter: true });
  else window.S25.loginUser({ email, name, remember: true });
  renderAuthView();
};

const FULFILLMENT_LABELS = {
  PROCESSING: 'Đang xử lý & Stress-Test 24h tại Lab',
  DELIVERED: 'Đang giao vận chuyển liên vùng',
  COMPLETED: 'Đã giao hàng & hoàn tất đơn'
};

window.handleTrackOrder = async (e) => {
  e.preventDefault();
  const code = document.getElementById('trackCodeInp').value.trim();
  const contact = document.getElementById('trackEmailInp').value.trim();
  const out = document.getElementById('trackResultBox');

  try {
    const qs = new URLSearchParams();
    if (code) qs.set('code', code);
    else if (contact) qs.set('phone', contact);
    const resp = await fetch(`/api/storefront/orders/track?${qs.toString()}`);
    if (resp.ok) {
      const data = await resp.json();
      const ord = data.order;
      out.innerHTML = `
        <div class="auth-order-result">
          <div style="font-weight:800;color:var(--accent);">Đơn ${window.S25.esc(ord.invoice_code)} • ${window.S25.vnd(ord.total_amount)}</div>
          <div><b>Khách hàng:</b> ${window.S25.esc(ord.customer_name)} (${window.S25.esc(ord.customer_phone)})</div>
          <div><b>Kho điều phối:</b> ${window.S25.esc(ord.warehouse_name)} • Kênh ${window.S25.esc(ord.sales_channel)}</div>
          <div><b>Trạng thái:</b> ${window.S25.esc(FULFILLMENT_LABELS[ord.fulfillment_status] || ord.fulfillment_status)}</div>
          <div><b>Thanh toán:</b> ${ord.payment_status === 'PAID' ? 'Đã thanh toán đủ' : ord.payment_status === 'PARTIAL' ? `Đã trả ${window.S25.vnd(ord.paid_amount)} / Còn nợ ${window.S25.vnd(ord.debt_amount)}` : 'Chưa thanh toán (COD / Công nợ)'}</div>
        </div>`;
      return false;
    }
  } catch (_) {}

  // Fallback localStorage lookup
  const found = window.S25.findOrder(code, contact);
  if (!found) {
    out.innerHTML = `<div class="auth-order-result" style="border-color:#fb7185;color:#be123c;">Không tìm thấy đơn hàng với mã <b>${window.S25.esc(code)}</b>. Vui lòng kiểm tra lại mã đơn hàng.</div>`;
    return false;
  }
  out.innerHTML = `
    <div class="auth-order-result">
      <div style="font-weight:800;color:var(--accent);">Đơn ${window.S25.esc(found.code)} • ${window.S25.vnd(found.total)}</div>
      <div><b>Khách hàng:</b> ${window.S25.esc(found.customerName)} (${window.S25.esc(found.email)})</div>
      <div><b>Trạng thái:</b> ${window.S25.esc(found.status)}</div>
      <div><b>Thời gian dự kiến:</b> ${window.S25.esc(found.eta)}</div>
    </div>`;
  return false;
};

async function renderAuthView() {
  const user = window.S25.getUser();
  const signed = document.getElementById('signedInCard');
  const guest = document.getElementById('guestAuthCard');
  if (user) {
    signed.style.display = 'block';
    guest.style.display = 'none';
    const staff = window.S25.isStaff(user);
    document.getElementById('dashWelcome').textContent = `Xin chào, ${user.full_name || user.name}${user.b2b ? ' (B2B VAT)' : ''}`;
    document.getElementById('dashEmail').textContent = `${user.email || user.username}${user.role_name ? ' • ' + user.role_name : ''}${staff && user.warehouse_name ? ' • ' + user.warehouse_name : ''}`;
    document.getElementById('dashAdminCtaWrap').style.display = staff ? 'block' : 'none';
    document.getElementById('dashWishCount').textContent = window.S25.getWishlist().length;
    document.getElementById('dashCartCount').textContent = window.S25.computeSummary().itemCount;

    const listEl = document.getElementById('dashOrdersList');
    const token = window.S25.getToken();
    let renderedFromApi = false;
    if (token) {
      try {
        const resp = await fetch('/api/storefront/orders/my', {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (resp.ok) {
          const data = await resp.json();
          if (Array.isArray(data.items) && data.items.length) {
            listEl.innerHTML = data.items.slice(0, 4).map((o) => `
              <div style="padding:10px 12px;border-radius:12px;background:rgba(240,249,255,0.85);border:1px solid rgba(2,132,199,0.16);font-size:0.78rem;">
                <b>${window.S25.esc(o.invoice_code)}</b> — ${window.S25.vnd(o.total_amount)} <span style="color:#0369a1;font-weight:700;">(${window.S25.esc(o.sales_channel)})</span><br/>
                <span style="color:var(--text-muted);">${window.S25.esc(FULFILLMENT_LABELS[o.fulfillment_status] || o.fulfillment_status)} • ${window.S25.esc(o.warehouse_name)}</span>
              </div>`).join('');
            renderedFromApi = true;
          }
        }
      } catch (_) {}
    }

    if (!renderedFromApi) {
      const orders = window.S25.getOrders();
      listEl.innerHTML = orders.slice(0, 4).map((o) => `
        <div style="padding:10px 12px;border-radius:12px;background:rgba(240,249,255,0.85);border:1px solid rgba(2,132,199,0.16);font-size:0.78rem;">
          <b>${window.S25.esc(o.code)}</b> — ${window.S25.vnd(o.total)}<br/>
          <span style="color:var(--text-muted);">${window.S25.esc(o.status)}</span>
        </div>`).join('');
    }
  } else {
    signed.style.display = 'none';
    guest.style.display = 'block';
  }
  window.S25.syncHeaderAuthAndWish();
}

window.S25.renderUspStrip(document.getElementById('authUspHost'));
window.S25.renderFooter(document.getElementById('s25FooterHost'));
initEyeButtons();
renderAuthView();

document.getElementById('fpOtpInput')?.addEventListener('input', (e) => {
  e.target.value = String(e.target.value || '').replace(/\D/g, '').slice(0, 6);
});

function syncForgotHashRoute() {
  if (window.location.hash === '#forgot' && !window.S25.getUser()) {
    window.openForgotView();
  }
}
syncForgotHashRoute();
window.addEventListener('hashchange', syncForgotHashRoute);

window.addEventListener('s25:sync', () => {
  const signedCard = document.getElementById('signedInCard');
  const u = window.S25.getUser();
  if (!u && signedCard && signedCard.style.display !== 'none') {
    renderAuthView();
    return;
  }
  const wishEl = document.getElementById('dashWishCount');
  const cartEl = document.getElementById('dashCartCount');
  if (wishEl) wishEl.textContent = window.S25.getWishlist().length;
  if (cartEl) cartEl.textContent = window.S25.computeSummary().itemCount;
});

window.renderAuthView = renderAuthView;

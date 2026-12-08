import {
  AiGatewayClient,
  clearSession,
  getLoginUrl,
  loadSession,
  saveWorkspaceToken,
  STUDIO_GATEWAY_PROXY,
  STUDIO_STANDALONE,
  StudioHistoryClient,
  studioWorkspaceToken
} from './aiGatewayClient.js';
import { safeSameOriginRedirect } from './studio/authRedirect.js';
import { createTranslator, loadStudioLanguage } from './studio/i18n.js';
import '../packages/theme/web.css';
import './styles/studio.foundation.css';
import './ui/primitives.css';
import './styles/studio.login.css';

const studioLanguage = loadStudioLanguage();
const t = createTranslator(studioLanguage);
if (typeof document !== 'undefined') {
  document.documentElement.lang = studioLanguage;
  let storedTheme = '';
  try {
    storedTheme = localStorage.getItem('image-sub2api-studio:theme:v1') || localStorage.getItem('image-agent-studio:theme:v1') || '';
  } catch {
    storedTheme = '';
  }
  const initialTheme = storedTheme === 'dark' || storedTheme === 'light'
    ? storedTheme
    : (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  document.documentElement.dataset.iasTheme = initialTheme;
  document.title = t('login.pageTitle', '登录 | Image Agent Studio');
  const subtitle = document.querySelector('.studioLoginBrand p');
  if (subtitle) subtitle.textContent = t('login.subtitle', '独立创作工作台');
  const intro = document.querySelector('.studioLoginIntro strong');
  if (intro) intro.textContent = t('login.introTitle', '登录你的创作工作区。');
  const modeTabsEl = document.querySelector('#studio-login-mode-tabs');
  if (modeTabsEl) modeTabsEl.setAttribute('aria-label', t('login.tabAria', '账号操作'));
  const loginTab = document.querySelector('#studio-login-mode-login');
  if (loginTab) loginTab.textContent = t('login.tabLogin', '登录');
  const regTab = document.querySelector('#studio-login-mode-register');
  if (regTab) regTab.textContent = t('login.tabRegister', '创建账号');
  const recTitle = document.querySelector('#studio-login-recovery-heading h2');
  if (recTitle) recTitle.textContent = t('login.recoveryTitle', '找回你的账号');
  const recHint = document.querySelector('#studio-login-recovery-heading p');
  if (recHint) recHint.textContent = t('login.recoveryHint', '向管理员获取一次性重置码，在这里设置新密码。');
  const bootTitle = document.querySelector('#studio-login-bootstrap-heading h2');
  if (bootTitle) bootTitle.textContent = t('login.bootstrapTitle', '初始化管理员账号');
  const bootHint = document.querySelector('#studio-login-bootstrap-heading p');
  if (bootHint) bootHint.textContent = t('login.bootstrapHint', '这是首次启动，创建首个管理员后即可配置供应商与管理用户。');
  const bootTokenSpan = document.querySelector('#studio-login-bootstrap-token-field > span');
  if (bootTokenSpan) bootTokenSpan.textContent = t('login.bootstrapTokenLabel', '初始化令牌（STUDIO_BOOTSTRAP_TOKEN）');
  const emailSpan = document.querySelector('#studio-login-email-field > span');
  if (emailSpan) emailSpan.textContent = t('login.emailLabel', '邮箱');
  const userSpan = document.querySelector('#studio-login-username-field > span');
  if (userSpan) userSpan.textContent = t('login.usernameLabel', '用户名');
  const resetSpan = document.querySelector('#studio-login-reset-token-field > span');
  if (resetSpan) resetSpan.textContent = t('login.resetTokenLabel', '一次性重置码');
  const confirmSpan = document.querySelector('#studio-login-password-confirm-field > span');
  if (confirmSpan) confirmSpan.textContent = t('login.passwordConfirmLabel', '确认新密码');
  const rewardEl = document.querySelector('#studio-login-reward > span:last-child');
  const rewardAmt = document.querySelector('#studio-login-reward-amount');
  if (rewardEl && rewardAmt) {
    rewardEl.replaceChildren(rewardAmt, document.createTextNode(` ${t('login.rewardSuffix', '积分注册即到账')}`));
  }
  const guestLink = document.querySelector('#studio-login-guest-link');
  if (guestLink) guestLink.textContent = t('login.guestBackLink', '跳过登录，使用自有 API Key 进入工作台 →');
  const setPlaceholder = (selector, text) => {
    const el = document.querySelector(selector);
    if (el) el.setAttribute('placeholder', text);
  };
  setPlaceholder('#studio-login-identifier', t('auth.identifierPlaceholder', '邮箱或用户名'));
  setPlaceholder('#studio-login-username', t('auth.usernamePlaceholder', '用于工作台显示的名称'));
  setPlaceholder('#studio-login-reset-token', t('auth.resetTokenPlaceholder', '输入管理员提供的一次性重置码'));
  setPlaceholder('#studio-login-bootstrap-token', t('auth.bootstrapTokenPlaceholder', '输入环境变量中的初始化令牌'));
  setPlaceholder('#studio-login-password', t('auth.passwordPlaceholder', '请输入登录密码'));
  setPlaceholder('#studio-login-password-confirm', t('auth.passwordConfirmPlaceholder', '再次输入新密码'));
}

const form = document.querySelector('#studio-login-form');
const identifierField = document.querySelector('#studio-login-identifier-field');
const identifierInput = document.querySelector('#studio-login-identifier');
const identifierLabel = document.querySelector('#studio-login-identifier-label');
const emailField = document.querySelector('#studio-login-email-field');
const emailInput = document.querySelector('#studio-login-email');
const usernameField = document.querySelector('#studio-login-username-field');
const usernameInput = document.querySelector('#studio-login-username');
const resetTokenField = document.querySelector('#studio-login-reset-token-field');
const resetTokenInput = document.querySelector('#studio-login-reset-token');
const bootstrapHeading = document.querySelector('#studio-login-bootstrap-heading');
const bootstrapTokenField = document.querySelector('#studio-login-bootstrap-token-field');
const bootstrapTokenInput = document.querySelector('#studio-login-bootstrap-token');
const passwordInput = document.querySelector('#studio-login-password');
const passwordLabel = document.querySelector('#studio-login-password-label');
const passwordConfirmField = document.querySelector('#studio-login-password-confirm-field');
const passwordConfirmInput = document.querySelector('#studio-login-password-confirm');
const passwordToggle = document.querySelector('#studio-login-password-toggle');
const passwordHint = document.querySelector('#studio-login-password-hint');
const submitButton = document.querySelector('#studio-login-submit');
const status = document.querySelector('#studio-login-status');
const reward = document.querySelector('#studio-login-reward');
const rewardAmount = document.querySelector('#studio-login-reward-amount');
const modeTabs = document.querySelector('#studio-login-mode-tabs');
const recoveryHeading = document.querySelector('#studio-login-recovery-heading');
const recoveryLink = document.querySelector('#studio-login-recovery-link');
const registerModeButton = document.querySelector('#studio-login-mode-register');
const modeButtons = [...document.querySelectorAll('.studioLoginMode [data-mode]')];
const appBase = new URL(import.meta.env.BASE_URL || '/', window.location.origin);
const defaultRedirect = new URL('studio.html', appBase).pathname;
const redirect = safeSameOriginRedirect(new URLSearchParams(window.location.search).get('redirect'), {
  origin: window.location.origin,
  fallback: defaultRedirect
});
let mode = 'login';
let registrationEnabled = true;
let registrationPasswordMinLength = 8;
let registrationBonusCredits = 0;
let bootstrapNeeded = false;
let bootstrapTokenRequired = false;

function setStatus(message, state = '') {
  status.textContent = message;
  status.dataset.state = state;
}

function clearFieldErrors() {
  for (const input of [identifierInput, emailInput, usernameInput, resetTokenInput, bootstrapTokenInput, passwordInput, passwordConfirmInput]) {
    if (input) input.removeAttribute('aria-invalid');
  }
}

function rejectField(input, message) {
  input.setAttribute('aria-invalid', 'true');
  setStatus(message, 'error');
  input.focus();
  return false;
}

function openStudio() {
  window.location.replace(redirect);
}

function setFieldActive(field, input, active) {
  field.hidden = !active;
  input.required = active;
  input.disabled = !active;
}

function setMode(nextMode) {
  mode = nextMode === 'bootstrap' && bootstrapNeeded
    ? 'bootstrap'
    : nextMode === 'reset'
      ? 'reset'
      : nextMode === 'register' && registrationEnabled
        ? 'register'
        : 'login';
  const isBootstrap = mode === 'bootstrap';
  const isRegister = mode === 'register' || isBootstrap;
  const isReset = mode === 'reset';
  setFieldActive(identifierField, identifierInput, !isRegister);
  setFieldActive(emailField, emailInput, isRegister);
  setFieldActive(usernameField, usernameInput, isRegister);
  setFieldActive(resetTokenField, resetTokenInput, isReset);
  if (bootstrapTokenField && bootstrapTokenInput) {
    setFieldActive(bootstrapTokenField, bootstrapTokenInput, isBootstrap && bootstrapTokenRequired);
  }
  setFieldActive(passwordConfirmField, passwordConfirmInput, isReset);
  identifierLabel.textContent = isReset ? t('login.identifierResetLabel', '邮箱或用户名') : t('login.identifierLabel', '账号');
  passwordLabel.textContent = isReset ? t('login.passwordNewLabel', '新密码') : t('login.passwordLabel', '密码');
  passwordInput.autocomplete = isRegister || isReset ? 'new-password' : 'current-password';
  passwordInput.minLength = isRegister || isReset ? registrationPasswordMinLength : 0;
  submitButton.textContent = isBootstrap
    ? t('login.submitBootstrap', '创建管理员并进入')
    : isRegister
      ? t('login.submitRegister', '创建并进入')
      : isReset
        ? t('login.submitReset', '更新密码')
        : t('login.submitLogin', '登录');
  modeTabs.hidden = isReset || isBootstrap;
  recoveryHeading.hidden = !isReset;
  if (bootstrapHeading) bootstrapHeading.hidden = !isBootstrap;
  recoveryLink.hidden = isRegister;
  recoveryLink.textContent = isReset ? t('login.backToLogin', '返回登录') : t('login.forgotPassword', '忘记密码？');
  reward.hidden = isReset || isBootstrap || !registrationEnabled || registrationBonusCredits <= 0;
  passwordHint.textContent = isRegister
    ? t('login.passwordHintRegister', '创建账号时，密码至少 {min} 位。', { min: registrationPasswordMinLength })
    : isReset
      ? t('login.passwordHintReset', '密码至少 {min} 位，重置后旧会话会退出。', { min: registrationPasswordMinLength })
      : '';
  passwordHint.hidden = !passwordHint.textContent;
  setStatus('');
  clearFieldErrors();
  for (const button of modeButtons) {
    const active = button.dataset.mode === mode;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-selected', String(active));
  }
  window.requestAnimationFrame(() => {
    (isRegister ? emailInput : isReset ? resetTokenInput : identifierInput).focus();
  });
}

function errorMessage(error) {
  const code = error?.payload?.error || error?.code || error?.message || '';
  if (error?.status === 429 || code === 'LOGIN_RATE_LIMITED' || code === 'LOGIN_BUSY') {
    return t('login.rateLimited', '尝试次数过多，请稍后再试。');
  }
  if (code === 'BOOTSTRAP_TOKEN_REQUIRED') return t('login.bootstrapTokenRequired', '初始化令牌无效，或公网部署尚未配置 STUDIO_BOOTSTRAP_TOKEN。');
  if (code === 'BOOTSTRAP_ALREADY_DONE') return t('login.bootstrapAlreadyDone', '管理员已初始化，请直接登录或联系管理员。');
  if (code === 'USER_EXISTS') return t('login.userExists', '这个邮箱或用户名已经被使用。');
  if (code === 'REGISTRATION_DISABLED') return t('login.registrationDisabled', '当前部署没有开放自助注册。');
  if (code === 'INVALID_EMAIL') return t('login.invalidEmail', '请输入有效的邮箱地址。');
  if (code === 'INVALID_USERNAME') return t('login.invalidUsername', '请输入有效的用户名。');
  if (code === 'INVALID_PASSWORD') return t('login.invalidPassword', '密码至少需要 {min} 位。', { min: registrationPasswordMinLength });
  if (code === 'ACCOUNT_DISABLED') return t('login.accountDisabled', '这个账号已被禁用，请联系管理员。');
  if (code === 'RESET_TOKEN_INVALID') return t('login.resetTokenInvalid', '重置码无效或已过期，请联系管理员重新生成。');
  return mode === 'bootstrap'
    ? t('login.registerFailed', '创建失败，请检查信息后再试。')
    : mode === 'register'
      ? t('login.registerFailed', '创建失败，请检查信息后再试。')
      : mode === 'reset'
        ? t('login.resetFailed', '密码更新失败，请检查重置码后再试。')
        : t('login.loginFailed', '账号或密码不正确。');
}

function applyRegistrationConfig(config) {
  bootstrapNeeded = config?.bootstrap?.needed === true;
  bootstrapTokenRequired = config?.bootstrap?.tokenRequired === true;
  registrationEnabled = config?.registration?.enabled !== false;
  const configuredMinimum = Number(config?.registration?.passwordMinLength);
  if (Number.isInteger(configuredMinimum) && configuredMinimum > 0 && configuredMinimum <= 4096) {
    registrationPasswordMinLength = configuredMinimum;
  }
  registrationBonusCredits = Number(config?.registration?.bonusCredits || 0);
  if (bootstrapNeeded) {
    setMode('bootstrap');
    return;
  }
  passwordInput.minLength = mode === 'register' || mode === 'reset' ? registrationPasswordMinLength : 0;
  passwordHint.textContent = mode === 'register'
    ? t('login.passwordHintRegister', '创建账号时，密码至少 {min} 位。', { min: registrationPasswordMinLength })
    : mode === 'reset'
      ? t('login.passwordHintReset', '密码至少 {min} 位，重置后旧会话会退出。', { min: registrationPasswordMinLength })
      : '';
  passwordHint.hidden = !passwordHint.textContent;
  registerModeButton.hidden = !registrationEnabled;
  reward.hidden = !registrationEnabled || registrationBonusCredits <= 0 || mode === 'reset';
  if (!reward.hidden) {
    rewardAmount.textContent = Number(config.registration.bonusCredits).toLocaleString(studioLanguage === 'en' ? 'en-US' : 'zh-CN');
  }
  if (!registrationEnabled && mode === 'register') setMode('login');
}

async function submitLogin() {
  clearFieldErrors();
  const identifier = identifierInput.value.trim();
  const password = passwordInput.value;
  if (!identifier) return rejectField(identifierInput, t('login.requireIdentifier', '请输入账号。'));
  if (!password) return rejectField(passwordInput, t('login.requirePassword', '请输入密码。'));
  const client = new AiGatewayClient({ session: null });
  await client.login({ identifier, password });
}

async function submitRegister() {
  clearFieldErrors();
  const email = emailInput.value.trim();
  const username = usernameInput.value.trim();
  const password = passwordInput.value;
  if (!email) return rejectField(emailInput, t('login.requireEmail', '请输入邮箱。'));
  if (!emailInput.checkValidity()) return rejectField(emailInput, t('login.invalidEmail', '请输入有效的邮箱地址。'));
  if (!username) return rejectField(usernameInput, t('login.requireUsername', '请输入用户名。'));
  if (!password) return rejectField(passwordInput, t('login.requirePassword', '请输入密码。'));
  if (password.length < registrationPasswordMinLength) {
    return rejectField(passwordInput, t('login.invalidPassword', '密码至少需要 {min} 位。', { min: registrationPasswordMinLength }));
  }
  const client = new AiGatewayClient({ session: null });
  await client.register({ email, username, password });
}

async function submitBootstrap() {
  clearFieldErrors();
  const email = emailInput.value.trim();
  const username = usernameInput.value.trim();
  const password = passwordInput.value;
  const bootstrapToken = bootstrapTokenInput?.value?.trim() || '';
  if (!email) return rejectField(emailInput, t('login.requireEmail', '请输入邮箱。'));
  if (!emailInput.checkValidity()) return rejectField(emailInput, t('login.invalidEmail', '请输入有效的邮箱地址。'));
  if (!username) return rejectField(usernameInput, t('login.requireUsername', '请输入用户名。'));
  if (!password) return rejectField(passwordInput, t('login.requirePassword', '请输入密码。'));
  if (password.length < registrationPasswordMinLength) {
    return rejectField(passwordInput, t('login.invalidPassword', '密码至少需要 {min} 位。', { min: registrationPasswordMinLength }));
  }
  if (bootstrapTokenRequired && !bootstrapToken) {
    return rejectField(bootstrapTokenInput, t('login.requireBootstrapToken', '当前部署要求填写初始化令牌，请检查环境变量配置。'));
  }
  const client = new AiGatewayClient({ session: null });
  await client.bootstrapAdmin({ email, username, password, bootstrapToken });
}

async function submitResetPassword() {
  clearFieldErrors();
  const identifier = identifierInput.value.trim();
  const token = resetTokenInput.value.trim();
  const password = passwordInput.value;
  const passwordConfirm = passwordConfirmInput.value;
  if (!identifier) return rejectField(identifierInput, t('login.requireIdentifierOrEmail', '请输入邮箱或用户名。'));
  if (!token) return rejectField(resetTokenInput, t('login.requireResetToken', '请输入管理员提供的重置码。'));
  if (!password) return rejectField(passwordInput, t('login.requireNewPassword', '请输入新密码。'));
  if (password.length < registrationPasswordMinLength) {
    return rejectField(passwordInput, t('login.invalidPassword', '密码至少需要 {min} 位。', { min: registrationPasswordMinLength }));
  }
  if (password !== passwordConfirm) return rejectField(passwordConfirmInput, t('login.passwordMismatch', '两次输入的新密码不一致。'));
  const client = new AiGatewayClient({ session: null });
  await client.resetPassword({ identifier, token, password });
}

const rawInitialHash = typeof window !== 'undefined' ? String(window.location.hash || '') : '';
const initialHashParams = new URLSearchParams(rawInitialHash.replace(/^#/, ''));
const hadWorkspaceTokenParam = initialHashParams.has('workspace_token');
const hasNonEmptyWorkspaceTokenHash = Boolean(String(initialHashParams.get('workspace_token') || '').trim());
if (hadWorkspaceTokenParam && typeof window !== 'undefined') {
  if (!STUDIO_STANDALONE && !STUDIO_GATEWAY_PROXY) {
    studioWorkspaceToken();
  }
  try {
    const cleanParams = new URLSearchParams(String(window.location.hash || '').replace(/^#/, ''));
    if (cleanParams.has('workspace_token')) {
      cleanParams.delete('workspace_token');
      const nextHash = cleanParams.toString();
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${nextHash ? `#${nextHash}` : ''}`);
    }
  } catch {
    // Ignore history API restrictions cleanly.
  }
}

if (STUDIO_GATEWAY_PROXY) {
  const { mountGatewayLogin } = await import('./studio/auth/gatewayLogin.js');
  await mountGatewayLogin({ redirect });
} else if (!STUDIO_STANDALONE) {
  const targetLoginUrl = getLoginUrl();
  let externalLogin = false;
  try {
    const parsedTarget = new URL(targetLoginUrl, window.location.origin);
    externalLogin = parsedTarget.origin !== window.location.origin
      || (!parsedTarget.pathname.endsWith('/login') && !parsedTarget.pathname.endsWith('/login.html'));
  } catch {
    externalLogin = false;
  }
  if (externalLogin && !(window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost')) {
    window.location.replace(targetLoginUrl);
  } else {
    const historyClient = new StudioHistoryClient({ session: null });
    const reasonParam = new URLSearchParams(window.location.search).get('reason');
    let workspaceTokenLocked = reasonParam === 'workspace_token';
    let redirectedToStudio = false;
    if (!workspaceTokenLocked || hasNonEmptyWorkspaceTokenHash) {
      try {
        await historyClient.listRecords({ limit: 1 });
        workspaceTokenLocked = false;
        if (hasNonEmptyWorkspaceTokenHash) {
          openStudio();
          redirectedToStudio = true;
        }
      } catch (probeError) {
        if (probeError?.status === 401) workspaceTokenLocked = true;
      }
    }
    if (!redirectedToStudio) {
      const hideIds = ['studio-login-mode-tabs', 'studio-login-recovery-link', 'studio-login-reward', 'studio-login-identifier-field', 'studio-login-email-field', 'studio-login-username-field', 'studio-login-reset-token-field', 'studio-login-bootstrap-token-field', 'studio-login-password-confirm-field'];
    for (const id of hideIds) {
      const el = document.getElementById(id);
      if (el) el.hidden = true;
    }
    for (const input of [identifierInput, emailInput, usernameInput, resetTokenInput, bootstrapTokenInput, passwordConfirmInput]) {
      if (input) {
        input.required = false;
        input.disabled = true;
      }
    }
    const passwordField = passwordInput?.closest('.studioLoginField');
    if (workspaceTokenLocked) {
      if (passwordField) passwordField.hidden = false;
      passwordInput.required = true;
      passwordInput.disabled = false;
      passwordInput.autocomplete = 'one-time-code';
      passwordLabel.textContent = t('login.workspaceTokenLabel', '工作区令牌（STUDIO_LOCAL_WORKSPACE_TOKEN）');
      passwordHint.textContent = t(
        'login.workspaceTokenHint',
        '当前单人部署启用了访问令牌保护（环境变量 STUDIO_LOCAL_WORKSPACE_TOKEN，或容器中 docker exec <容器名> cat /data/.local-workspace-token 查看）。'
      );
      passwordHint.hidden = false;
      const introTitle = document.querySelector('.studioLoginIntro strong');
      if (introTitle) introTitle.textContent = t('login.workspaceTokenTitle', '输入工作区访问令牌');
      submitButton.textContent = t('login.workspaceTokenSubmit', '验证并进入工作台');
      passwordToggle?.addEventListener('click', () => {
        const visible = passwordInput.type === 'text';
        passwordInput.type = visible ? 'password' : 'text';
        passwordToggle.textContent = visible ? t('login.showPassword', '显示') : t('login.hidePassword', '隐藏');
      });
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (submitButton.disabled) return;
        const candidate = passwordInput.value.trim();
        if (!candidate) return rejectField(passwordInput, t('login.workspaceTokenInvalid', '工作区访问令牌无效，请检查后重试。'));
        submitButton.disabled = true;
        try {
          const probeRes = await fetch(`${historyClient.baseUrl}/studio-api/history?limit=1`, {
            headers: { Authorization: `Bearer ${candidate}` }
          });
          if (!probeRes.ok) {
            return rejectField(passwordInput, t('login.workspaceTokenInvalid', '工作区访问令牌无效，请检查后重试。'));
          }
          saveWorkspaceToken(candidate);
          openStudio();
        } catch {
          setStatus(t('login.workspaceTokenInvalid', '工作区访问令牌无效，请检查后重试。'), 'error');
        } finally {
          submitButton.disabled = false;
        }
      });
    } else {
      document.querySelector('.studioLoginShell')?.classList.add('isLocalLaunch');
      if (passwordField) passwordField.hidden = true;
      if (passwordInput) {
        passwordInput.required = false;
        passwordInput.disabled = true;
      }
      const introTitle = document.querySelector('.studioLoginIntro strong');
      if (introTitle) introTitle.textContent = t('login.localReadyTitle', '工作台已就绪。');
      submitButton.textContent = t('login.localSubmit', '直接进入创作工作台');
      setStatus(t('login.localReadyStatus', '当前环境未开启独立账号拦截，可直接在工作台内配置模型与接口。'), 'success');
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        openStudio();
      });
    }
    }
  }
} else {
  setMode('login');
  const configClient = new AiGatewayClient({ session: null });
  configClient.getStandaloneConfig().then(applyRegistrationConfig).catch(() => {});
  const existingSession = loadSession();
  if (existingSession?.accessToken) {
    const existingClient = new AiGatewayClient({ session: existingSession });
    existingClient.me().then(openStudio).catch(() => clearSession());
  }

  for (const button of modeButtons) {
    button.addEventListener('click', () => setMode(button.dataset.mode));
  }

  passwordToggle.addEventListener('click', () => {
    const visible = passwordInput.type === 'text';
    passwordInput.type = visible ? 'password' : 'text';
    passwordToggle.textContent = visible ? t('login.showPassword', '显示') : t('login.hidePassword', '隐藏');
    passwordToggle.setAttribute('aria-label', visible ? t('login.showPasswordAria', '显示密码') : t('login.hidePasswordAria', '隐藏密码'));
  });

  recoveryLink.addEventListener('click', () => setMode(mode === 'reset' ? 'login' : 'reset'));

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submitButton.disabled) return;

    submitButton.disabled = true;
    setStatus(
      mode === 'bootstrap'
        ? t('login.statusBootstrapping', '正在初始化管理员账号...')
        : mode === 'register'
          ? t('login.statusRegistering', '正在创建账号...')
          : mode === 'reset'
            ? t('login.statusResetting', '正在更新密码...')
            : t('login.statusLoggingIn', '正在登录...'),
      'loading'
    );
    try {
      const submitted = await (
        mode === 'bootstrap'
          ? submitBootstrap()
          : mode === 'register'
            ? submitRegister()
            : mode === 'reset'
              ? submitResetPassword()
              : submitLogin()
      );
      if (submitted === false) return;
      if (mode === 'reset') {
        const resetIdentifier = identifierInput.value.trim();
        passwordInput.value = '';
        passwordConfirmInput.value = '';
        resetTokenInput.value = '';
        setMode('login');
        identifierInput.value = resetIdentifier;
        setStatus(t('login.statusPasswordUpdated', '密码已更新，请使用新密码登录。'), 'success');
        return;
      }
      passwordInput.value = '';
      setStatus(
        mode === 'register'
          ? t('login.statusRegistered', '账号已创建，正在进入工作站。')
          : t('login.statusLoggedIn', '登录成功，正在进入工作站。'),
        'success'
      );
      openStudio();
    } catch (error) {
      passwordInput.focus();
      setStatus(errorMessage(error), 'error');
    } finally {
      submitButton.disabled = false;
    }
  });
}

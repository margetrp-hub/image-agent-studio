import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, KeyRound, Sparkles, WandSparkles, X } from 'lucide-react';
import { AiGatewayClient } from '../../aiGatewayClient.js';
import { StudioModal } from './studioModal.jsx';
import '../../styles/studio.auth-dialog.css';

function mapAuthErrorMessage(error, mode, minPasswordLength, t) {
  const code = error?.payload?.error || error?.code || error?.message || '';
  if (error?.status === 429 || code === 'LOGIN_RATE_LIMITED' || code === 'LOGIN_BUSY') {
    return t('login.rateLimited', '尝试次数过多，请稍后再试。');
  }
  if (code === 'BOOTSTRAP_TOKEN_REQUIRED') {
    return t('login.bootstrapTokenRequired', '初始化令牌无效，或公网部署尚未配置 STUDIO_BOOTSTRAP_TOKEN。');
  }
  if (code === 'BOOTSTRAP_ALREADY_DONE') {
    return t('login.bootstrapAlreadyDone', '管理员已初始化，请直接登录或联系管理员。');
  }
  if (code === 'USER_EXISTS') return t('login.userExists', '这个邮箱或用户名已经被使用。');
  if (code === 'REGISTRATION_DISABLED') return t('login.registrationDisabled', '当前部署没有开放自助注册。');
  if (code === 'INVALID_EMAIL') return t('login.invalidEmail', '请输入有效的邮箱地址。');
  if (code === 'INVALID_USERNAME') return t('login.invalidUsername', '请输入有效的用户名。');
  if (code === 'INVALID_PASSWORD') {
    return t('login.invalidPassword', '密码至少需要 {min} 位。', { min: minPasswordLength });
  }
  if (code === 'ACCOUNT_DISABLED') return t('login.accountDisabled', '这个账号已被禁用，请联系管理员。');
  if (code === 'RESET_TOKEN_INVALID') {
    return t('login.resetTokenInvalid', '重置码无效或已过期，请联系管理员重新生成。');
  }
  if (mode === 'bootstrap' || mode === 'register') {
    return t('login.registerFailed', '创建失败，请检查信息后再试。');
  }
  if (mode === 'reset') {
    return t('login.resetFailed', '密码更新失败，请检查重置码后再试。');
  }
  return t('login.loginFailed', '账号或密码不正确。');
}

export function StudioAuthDialog({
  open,
  initialMode = 'login',
  reason = '',
  onClose,
  onSuccess,
  onUseOwnKey,
  language = 'zh-CN',
  t
}) {
  const [mode, setMode] = useState(initialMode);
  const [registrationEnabled, setRegistrationEnabled] = useState(true);
  const [minPasswordLength, setMinPasswordLength] = useState(8);
  const [bonusCredits, setBonusCredits] = useState(0);
  const [bootstrapNeeded, setBootstrapNeeded] = useState(false);
  const [bootstrapTokenRequired, setBootstrapTokenRequired] = useState(false);

  const [identifier, setIdentifier] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [bootstrapToken, setBootstrapToken] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [statusKind, setStatusKind] = useState('');
  const firstInputRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    let active = true;
    setMode(initialMode === 'register' || initialMode === 'reset' ? initialMode : 'login');
    setStatusMessage('');
    setStatusKind('');
    setPassword('');
    setPasswordConfirm('');
    setShowPassword(false);

    const client = new AiGatewayClient({ session: null });
    client.getStandaloneConfig().then((config) => {
      if (!active || !config) return;
      const needsBoot = config?.bootstrap?.needed === true;
      const regEnabled = config?.registration?.enabled !== false;
      const minLen = Number(config?.registration?.passwordMinLength);
      setBootstrapNeeded(needsBoot);
      setBootstrapTokenRequired(config?.bootstrap?.tokenRequired === true);
      setRegistrationEnabled(regEnabled);
      if (Number.isInteger(minLen) && minLen > 0 && minLen <= 4096) {
        setMinPasswordLength(minLen);
      }
      setBonusCredits(Number(config?.registration?.bonusCredits || 0));
      if (needsBoot) {
        setMode('bootstrap');
      } else if (!regEnabled && initialMode === 'register') {
        setMode('login');
      }
    }).catch(() => {});

    const frame = window.requestAnimationFrame(() => {
      firstInputRef.current?.focus?.();
    });
    return () => {
      active = false;
      window.cancelAnimationFrame(frame);
    };
  }, [open, initialMode]);

  const isBootstrap = mode === 'bootstrap';
  const isRegister = mode === 'register' || isBootstrap;
  const isReset = mode === 'reset';

  const dialogTitle = isBootstrap
    ? t('login.bootstrapTitle', '初始化管理员账号')
    : isReset
      ? t('login.recoveryTitle', '找回你的账号')
      : isRegister
        ? t('login.tabRegister', '创建账号')
        : t('auth.dialogTitle', '登录账号');

  const switchMode = (nextMode) => {
    if (submitting) return;
    setMode(nextMode);
    setStatusMessage('');
    setStatusKind('');
    window.requestAnimationFrame(() => firstInputRef.current?.focus?.());
  };

  async function handleSubmit(event) {
    event.preventDefault();
    if (submitting) return;
    setStatusMessage('');
    setStatusKind('');

    const trimmedIdentifier = identifier.trim();
    const trimmedEmail = email.trim();
    const trimmedUsername = username.trim();
    const trimmedResetToken = resetToken.trim();
    const trimmedBootstrapToken = bootstrapToken.trim();

    if (isBootstrap || isRegister) {
      if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
        setStatusKind('error');
        setStatusMessage(trimmedEmail
          ? t('login.invalidEmail', '请输入有效的邮箱地址。')
          : t('login.requireEmail', '请输入邮箱。'));
        return;
      }
      if (!trimmedUsername) {
        setStatusKind('error');
        setStatusMessage(t('login.requireUsername', '请输入用户名。'));
        return;
      }
      if (!password || password.length < minPasswordLength) {
        setStatusKind('error');
        setStatusMessage(!password
          ? t('login.requirePassword', '请输入密码。')
          : t('login.invalidPassword', '密码至少需要 {min} 位。', { min: minPasswordLength }));
        return;
      }
      if (isBootstrap && bootstrapTokenRequired && !trimmedBootstrapToken) {
        setStatusKind('error');
        setStatusMessage(t('login.requireBootstrapToken', '当前部署要求填写初始化令牌，请检查环境变量配置。'));
        return;
      }
    } else if (isReset) {
      if (!trimmedIdentifier) {
        setStatusKind('error');
        setStatusMessage(t('login.requireIdentifierOrEmail', '请输入邮箱或用户名。'));
        return;
      }
      if (!trimmedResetToken) {
        setStatusKind('error');
        setStatusMessage(t('login.requireResetToken', '请输入管理员提供的重置码。'));
        return;
      }
      if (!password || password.length < minPasswordLength) {
        setStatusKind('error');
        setStatusMessage(!password
          ? t('login.requireNewPassword', '请输入新密码。')
          : t('login.invalidPassword', '密码至少需要 {min} 位。', { min: minPasswordLength }));
        return;
      }
      if (password !== passwordConfirm) {
        setStatusKind('error');
        setStatusMessage(t('login.passwordMismatch', '两次输入的新密码不一致。'));
        return;
      }
    } else {
      if (!trimmedIdentifier) {
        setStatusKind('error');
        setStatusMessage(t('login.requireIdentifier', '请输入账号。'));
        return;
      }
      if (!password) {
        setStatusKind('error');
        setStatusMessage(t('login.requirePassword', '请输入密码。'));
        return;
      }
    }

    setSubmitting(true);
    try {
      const client = new AiGatewayClient({ session: null });
      let nextSession = null;
      if (isBootstrap) {
        nextSession = await client.bootstrapAdmin({
          email: trimmedEmail,
          username: trimmedUsername,
          password,
          bootstrapToken: trimmedBootstrapToken
        });
      } else if (isRegister) {
        nextSession = await client.register({
          email: trimmedEmail,
          username: trimmedUsername,
          password
        });
      } else if (isReset) {
        await client.resetPassword({
          identifier: trimmedIdentifier,
          token: trimmedResetToken,
          password
        });
        setStatusKind('success');
        setStatusMessage(t('login.resetSuccess', '密码已更新，请使用新密码登录。'));
        setPassword('');
        setPasswordConfirm('');
        setResetToken('');
        setMode('login');
        return;
      } else {
        nextSession = await client.login({
          identifier: trimmedIdentifier,
          password
        });
      }
      await onSuccess?.(nextSession);
    } catch (error) {
      setStatusKind('error');
      setStatusMessage(mapAuthErrorMessage(error, mode, minPasswordLength, t));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <StudioModal
      open={open}
      onClose={() => { if (!submitting) onClose?.(); }}
      title={dialogTitle}
      overlayClassName="studioAuthOverlay"
      className="studioAuthDialog"
    >
      <div className="studioAuthHeader">
        <div className="studioAuthBrand">
          <span className="studioAuthMark" aria-hidden="true"><WandSparkles size={17} /></span>
          <div>
            <h2>{dialogTitle}</h2>
            <p>{t('auth.dialogSubtitle', '登录后可同步云端历史、使用平台供应商与社区灵感')}</p>
          </div>
        </div>
        <button
          type="button"
          className="studioModalClose"
          onClick={() => { if (!submitting) onClose?.(); }}
          aria-label={t('settings.close', '关闭')}
          title={t('settings.close', '关闭')}
        >
          <X size={16} />
        </button>
      </div>

      {reason ? (
        <div className="studioAuthReason" role="status">
          <Sparkles size={14} aria-hidden="true" />
          <span>{reason}</span>
        </div>
      ) : null}

      {!isReset && !isBootstrap ? (
        <div className="studioAuthTabs" role="tablist" aria-label={t('login.tabAria', '账号操作')}>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            className={mode === 'login' ? 'isActive' : ''}
            onClick={() => switchMode('login')}
          >
            {t('login.tabLogin', '登录')}
          </button>
          {registrationEnabled ? (
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              className={mode === 'register' ? 'isActive' : ''}
              onClick={() => switchMode('register')}
            >
              {t('login.tabRegister', '创建账号')}
            </button>
          ) : null}
        </div>
      ) : null}

      {isBootstrap ? (
        <p className="studioAuthModeHint">{t('login.bootstrapHint', '这是首次启动，创建首个管理员后即可配置供应商与管理用户。')}</p>
      ) : isReset ? (
        <p className="studioAuthModeHint">{t('login.recoveryHint', '向管理员获取一次性重置码，在这里设置新密码。')}</p>
      ) : null}

      {!isReset && !isBootstrap && registrationEnabled && bonusCredits > 0 ? (
        <div className="studioAuthReward">
          <span className="studioAuthRewardDot" aria-hidden="true">+</span>
          <span>
            <strong>{bonusCredits.toLocaleString(language === 'en' ? 'en-US' : 'zh-CN')}</strong>{' '}
            {t('login.rewardSuffix', '积分注册即到账')}
          </span>
        </div>
      ) : null}

      <form className="studioAuthForm" onSubmit={handleSubmit} noValidate>
        {!isRegister ? (
          <label className="studioAuthField">
            <span>{isReset ? t('login.identifierResetLabel', '邮箱或用户名') : t('login.identifierLabel', '账号')}</span>
            <input
              ref={!isRegister && !isReset ? firstInputRef : undefined}
              type="text"
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
              autoComplete="username"
              placeholder={t('auth.identifierPlaceholder', '邮箱或用户名')}
              disabled={submitting}
            />
          </label>
        ) : null}

        {isRegister ? (
          <>
            <label className="studioAuthField">
              <span>{t('login.emailLabel', '邮箱')}</span>
              <input
                ref={isRegister ? firstInputRef : undefined}
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                autoComplete="email"
                placeholder="name@example.com"
                disabled={submitting}
              />
            </label>
            <label className="studioAuthField">
              <span>{t('login.usernameLabel', '用户名')}</span>
              <input
                type="text"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                autoComplete="username"
                placeholder={t('auth.usernamePlaceholder', '用于工作台显示的名称')}
                disabled={submitting}
              />
            </label>
          </>
        ) : null}

        {isReset ? (
          <label className="studioAuthField">
            <span>{t('login.resetTokenLabel', '一次性重置码')}</span>
            <input
              ref={isReset ? firstInputRef : undefined}
              type="text"
              value={resetToken}
              onChange={(event) => setResetToken(event.target.value)}
              autoComplete="one-time-code"
              placeholder={t('auth.resetTokenPlaceholder', '输入管理员提供的一次性重置码')}
              disabled={submitting}
            />
          </label>
        ) : null}

        {isBootstrap && bootstrapTokenRequired ? (
          <label className="studioAuthField">
            <span>{t('login.bootstrapTokenLabel', '初始化令牌（STUDIO_BOOTSTRAP_TOKEN）')}</span>
            <input
              type="password"
              value={bootstrapToken}
              onChange={(event) => setBootstrapToken(event.target.value)}
              autoComplete="one-time-code"
              placeholder={t('auth.bootstrapTokenPlaceholder', '输入环境变量中的初始化令牌')}
              disabled={submitting}
            />
          </label>
        ) : null}

        <label className="studioAuthField">
          <span>{isReset ? t('login.passwordNewLabel', '新密码') : t('login.passwordLabel', '密码')}</span>
          <div className="studioAuthPasswordWrap">
            <input
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete={isRegister || isReset ? 'new-password' : 'current-password'}
              placeholder={isRegister || isReset
                ? t('auth.passwordNewPlaceholder', '至少 {min} 位字符', { min: minPasswordLength })
                : t('auth.passwordPlaceholder', '请输入登录密码')}
              disabled={submitting}
            />
            <button
              type="button"
              className="studioAuthPasswordToggle"
              onClick={() => setShowPassword((value) => !value)}
              aria-label={showPassword ? t('login.hidePassword', '隐藏') : t('login.showPassword', '显示')}
              title={showPassword ? t('login.hidePassword', '隐藏') : t('login.showPassword', '显示')}
            >
              {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          </div>
          {isRegister ? (
            <small className="studioAuthFieldHint">
              {t('login.passwordHintRegister', '创建账号时，密码至少 {min} 位。', { min: minPasswordLength })}
            </small>
          ) : isReset ? (
            <small className="studioAuthFieldHint">
              {t('login.passwordHintReset', '密码至少 {min} 位，重置后旧会话会退出。', { min: minPasswordLength })}
            </small>
          ) : null}
        </label>

        {isReset ? (
          <label className="studioAuthField">
            <span>{t('login.passwordConfirmLabel', '确认新密码')}</span>
            <input
              type="password"
              value={passwordConfirm}
              onChange={(event) => setPasswordConfirm(event.target.value)}
              autoComplete="new-password"
              placeholder={t('auth.passwordConfirmPlaceholder', '再次输入新密码')}
              disabled={submitting}
            />
          </label>
        ) : null}

        {!isRegister ? (
          <div className="studioAuthAuxRow">
            <button
              type="button"
              className="studioAuthLinkButton"
              onClick={() => switchMode(isReset ? 'login' : 'reset')}
            >
              {isReset ? t('login.backToLogin', '返回登录') : t('login.forgotPassword', '忘记密码？')}
            </button>
          </div>
        ) : null}

        {statusMessage ? (
          <p className="studioAuthStatus" data-state={statusKind} role="alert">
            {statusMessage}
          </p>
        ) : null}

        <button type="submit" className="studioAuthSubmit" disabled={submitting}>
          {submitting
            ? t('auth.submitting', '处理中...')
            : isBootstrap
              ? t('login.submitBootstrap', '创建管理员并进入')
              : isRegister
                ? t('login.submitRegister', '创建并进入')
                : isReset
                  ? t('login.submitReset', '更新密码')
                  : t('login.submitLogin', '登录')}
        </button>
      </form>

      {!isBootstrap && onUseOwnKey ? (
        <div className="studioAuthByokFooter">
          <div className="studioAuthByokCopy">
            <strong>{t('auth.byokTitle', '使用自己的 API Key（免注册）')}</strong>
            <span>{t('auth.byokHint', '填入自己的接口地址与密钥，无需注册登录即可生图、编辑与同步模型。')}</span>
          </div>
          <button
            type="button"
            className="studioAuthByokButton"
            onClick={() => {
              if (submitting) return;
              onClose?.();
              onUseOwnKey();
            }}
          >
            <KeyRound size={14} />
            {t('auth.byokAction', '配置自己的 Key')}
          </button>
        </div>
      ) : null}
    </StudioModal>
  );
}

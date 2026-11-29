import { useState } from 'react';
import { ExternalLink, Gift, WalletCards, X } from 'lucide-react';
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  IconButton,
  Input
} from '../../ui/index.js';
import '../../styles/studio.account-billing.css';

export function AccountBillingDialog({ open, onClose, client, credits, recharge, onRedeemed, t = (_k, f) => f }) {
  const [code, setCode] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  async function redeem(event) {
    event.preventDefault();
    if (!code.trim() || !client) return;
    setSaving(true);
    setError('');
    setStatus('');
    try {
      const nextCredits = await client.redeemCreditCode(code.trim());
      setCode('');
      setStatus(t('accountBilling.redeemSuccess', '兑换成功，到账 {amount} 积分。', {
        amount: Number(nextCredits?.amount || 0).toLocaleString()
      }));
      onRedeemed?.(nextCredits);
    } catch (redeemError) {
      const messages = {
        CREDIT_CODE_INVALID: t('accountBilling.errInvalid', 'CDK 不正确。'),
        CREDIT_CODE_USED: t('accountBilling.errUsed', 'CDK 已使用或已停用。'),
        CREDIT_CODE_EXPIRED: t('accountBilling.errExpired', 'CDK 已过期。'),
        RECHARGE_DISABLED: t('accountBilling.errDisabled', '充值暂未开放。')
      };
      setError(messages[redeemError?.payload?.error] || t('accountBilling.errFailed', '兑换失败，请稍后重试。'));
    } finally {
      setSaving(false);
    }
  }

  const enabled = recharge?.enabled && recharge?.creditCodeEnabled;

  return (
    <Dialog open onOpenChange={(nextOpen) => { if (!nextOpen) onClose?.(); }}>
      <DialogContent className="iasBillingDialog">
        <div className="iasBillingHeader">
          <div>
            <span className="iasBillingKicker">{t('accountBilling.kicker', 'ACCOUNT')}</span>
            <DialogTitle>{t('accountBilling.title', '账户与积分')}</DialogTitle>
          </div>
          <DialogClose asChild>
            <IconButton aria-label={t('accountBilling.close', '关闭')}><X size={17} /></IconButton>
          </DialogClose>
        </div>
        <DialogDescription className="iasBillingDescription">
          {t('accountBilling.description', '当前余额用于独立扣费，生成失败会自动退回。')}
        </DialogDescription>
        <div className="iasCreditBalance">
          <WalletCards size={18} />
          <span>
            <small>{t('accountBilling.availableCredits', '可用积分')}</small>
            <strong>{Number(credits?.balance || 0).toLocaleString()}</strong>
          </span>
        </div>
        {enabled ? <>
          <form className="iasBillingForm" onSubmit={redeem}>
            <label>
              <span>{t('accountBilling.redeemLabel', 'CDK 兑换')}</span>
              <Input value={code} onChange={(event) => setCode(event.target.value)} placeholder={t('accountBilling.redeemPlaceholder', '输入兑换码')} autoComplete="off" />
            </label>
            <Button variant="primary" type="submit" disabled={saving || !code.trim()}>
              <Gift size={15} /> {saving ? t('accountBilling.redeeming', '兑换中...') : t('accountBilling.redeemButton', '兑换积分')}
            </Button>
          </form>
          {recharge.shopUrl ? <a className="iasBillingShopLink" href={recharge.shopUrl} target="_blank" rel="noreferrer"><ExternalLink size={14} /> {t('accountBilling.buyLink', '购买 CDK')}</a> : null}
        </> : <div className="iasBillingDisabled">{t('accountBilling.disabled', '充值暂未开放。')}</div>}
        {status ? <p className="iasBillingStatus isSuccess">{status}</p> : null}
        {error ? <p className="iasBillingStatus isError">{error}</p> : null}
      </DialogContent>
    </Dialog>
  );
}

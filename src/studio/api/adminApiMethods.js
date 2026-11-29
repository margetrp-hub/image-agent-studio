export const adminApiMethods = {
  async getAdminBillingSettings() {
    const payload = await this.request('/auth/admin/billing/settings');
    return payload.settings || {};
  },

  async listAdminProviders() {
    const payload = await this.request('/auth/admin/providers');
    return Array.isArray(payload.providers) ? payload.providers : [];
  },

  async saveAdminProvider(id, settings) {
    const payload = await this.request(`/auth/admin/providers${id ? `/${encodeURIComponent(id)}` : ''}`, {
      method: 'POST',
      body: JSON.stringify(settings)
    });
    return payload.provider;
  },

  async deleteAdminProvider(id) {
    return this.request(`/auth/admin/providers/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  async syncAdminProviderModels(id) {
    const payload = await this.request(`/auth/admin/providers/${encodeURIComponent(id)}/models`, { method: 'POST' });
    return payload.provider;
  },

  async listPlatformModels({ signal } = {}) {
    return this.request('/auth/platform-models', { signal });
  },

  async updateAdminBillingSettings(settings) {
    const payload = await this.request('/auth/admin/billing/settings', {
      method: 'POST',
      body: JSON.stringify(settings)
    });
    return payload.settings || {};
  },

  async getAdminBillingStats() {
    const payload = await this.request('/auth/admin/billing/stats');
    return payload.stats || {};
  },

  async getAdminUpdateStatus() {
    const payload = await this.request('/auth/admin/update/status');
    return payload.update || {};
  },

  async requestAdminUpdate() {
    const payload = await this.request('/auth/admin/update', { method: 'POST' });
    return payload.update || {};
  },

  async listAdminCreditCodes(limit = 200) {
    const payload = await this.request(`/auth/admin/billing/codes?limit=${encodeURIComponent(limit)}`);
    return Array.isArray(payload.codes) ? payload.codes : [];
  },

  async createAdminCreditCode({ amount, code, expiresAt, note } = {}) {
    const payload = await this.request('/auth/admin/billing/codes', {
      method: 'POST',
      body: JSON.stringify({ amount, code, expiresAt, note })
    });
    return payload.code || null;
  },

  async disableAdminCreditCode(codeId) {
    const payload = await this.request(`/auth/admin/billing/codes/${encodeURIComponent(codeId)}/disable`, {
      method: 'POST'
    });
    return payload.code || null;
  },

  async listAdminUsers() {
    const payload = await this.request('/auth/admin/users');
    return Array.isArray(payload.users) ? payload.users : [];
  },

  async adjustAdminUserCredits(userId, { amount, reason, referenceId } = {}) {
    const payload = await this.request(`/auth/admin/users/${encodeURIComponent(userId)}/credits`, {
      method: 'POST',
      body: JSON.stringify({ amount, reason, referenceId })
    });
    return { user: payload.user || null, credits: payload.credits || null };
  },

  async disableAdminUser(userId) {
    const payload = await this.request(`/auth/admin/users/${encodeURIComponent(userId)}/disable`, {
      method: 'POST'
    });
    return payload.user || null;
  },

  async createAdminPasswordReset(userId) {
    const payload = await this.request(`/auth/admin/users/${encodeURIComponent(userId)}/password-reset`, {
      method: 'POST'
    });
    return {
      token: payload.token || '',
      expiresAt: payload.expiresAt || '',
      user: payload.user || null
    };
  }
};

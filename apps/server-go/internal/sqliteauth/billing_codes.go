package sqliteauth

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

type BillingSettings struct {
	CreditsEnabled           bool   `json:"creditsEnabled"`
	RegistrationEnabled      bool   `json:"registrationEnabled"`
	RegistrationBonusCredits int64  `json:"registrationBonusCredits"`
	ImageGenerationCost      int64  `json:"imageGenerationCost"`
	ImageEditCost            int64  `json:"imageEditCost"`
	VideoGenerationCost      int64  `json:"videoGenerationCost"`
	RechargeEnabled          bool   `json:"rechargeEnabled"`
	CreditCodeEnabled        bool   `json:"creditCodeEnabled"`
	ProviderBindingEnabled   bool   `json:"providerBindingEnabled"`
	RechargeShopURL          string `json:"rechargeShopUrl"`
}

func DefaultBillingSettings() BillingSettings {
	return BillingSettings{
		CreditsEnabled:           false,
		RegistrationEnabled:      true,
		RegistrationBonusCredits: 200,
		ImageGenerationCost:      10,
		ImageEditCost:            15,
		VideoGenerationCost:      50,
		RechargeEnabled:          true,
		CreditCodeEnabled:        true,
		ProviderBindingEnabled:   true,
		RechargeShopURL:          strings.TrimSpace(os.Getenv("STUDIO_RECHARGE_SHOP_URL")),
	}
}

func mergeBillingDefaults(override BillingSettings) BillingSettings {
	def := DefaultBillingSettings()
	def.CreditsEnabled = override.CreditsEnabled
	if override.RegistrationBonusCredits > 0 || override.ImageGenerationCost > 0 || override.RechargeShopURL != "" {
		// Keep explicit non-zero overrides if provided.
		if override.RegistrationBonusCredits > 0 {
			def.RegistrationBonusCredits = override.RegistrationBonusCredits
		}
		if override.ImageGenerationCost > 0 {
			def.ImageGenerationCost = override.ImageGenerationCost
		}
		if override.ImageEditCost > 0 {
			def.ImageEditCost = override.ImageEditCost
		}
		if override.VideoGenerationCost > 0 {
			def.VideoGenerationCost = override.VideoGenerationCost
		}
		if override.RechargeShopURL != "" {
			def.RechargeShopURL = override.RechargeShopURL
		}
	}
	return def
}

func normalizeBillingSettings(in BillingSettings) BillingSettings {
	if in.RegistrationBonusCredits < 0 || in.RegistrationBonusCredits > maxCredits {
		in.RegistrationBonusCredits = 200
	}
	if in.ImageGenerationCost < 0 || in.ImageGenerationCost > maxCredits {
		in.ImageGenerationCost = 10
	}
	if in.ImageEditCost < 0 || in.ImageEditCost > maxCredits {
		in.ImageEditCost = 15
	}
	if in.VideoGenerationCost < 0 || in.VideoGenerationCost > maxCredits {
		in.VideoGenerationCost = 50
	}
	if u, err := normalizeShopURL(in.RechargeShopURL); err == nil {
		in.RechargeShopURL = u
	} else {
		in.RechargeShopURL = DefaultBillingSettings().RechargeShopURL
	}
	return in
}

func billingDefaultsMap(s BillingSettings) map[string]string {
	encode := func(v any) string {
		b, _ := json.Marshal(v)
		return string(b)
	}
	return map[string]string{
		"creditsEnabled":           encode(s.CreditsEnabled),
		"registrationEnabled":      encode(s.RegistrationEnabled),
		"registrationBonusCredits": encode(s.RegistrationBonusCredits),
		"imageGenerationCost":      encode(s.ImageGenerationCost),
		"imageEditCost":            encode(s.ImageEditCost),
		"videoGenerationCost":      encode(s.VideoGenerationCost),
		"rechargeEnabled":          encode(s.RechargeEnabled),
		"creditCodeEnabled":        encode(s.CreditCodeEnabled),
		"providerBindingEnabled":   encode(s.ProviderBindingEnabled),
		"rechargeShopUrl":          encode(s.RechargeShopURL),
	}
}

type CreditCode struct {
	ID         string  `json:"id"`
	Code       string  `json:"code,omitempty"`
	CodeMask   string  `json:"codeMask"`
	Amount     int64   `json:"amount"`
	Note       string  `json:"note"`
	Active     bool    `json:"active"`
	Redeemed   bool    `json:"redeemed"`
	RedeemedBy *string `json:"redeemedBy"`
	RedeemedAt *string `json:"redeemedAt"`
	ExpiresAt  *string `json:"expiresAt"`
	CreatedAt  string  `json:"createdAt"`
}

type BillingStats struct {
	Users        int64           `json:"users"`
	ActiveUsers  int64           `json:"activeUsers"`
	Balance      int64           `json:"balance"`
	Spent        int64           `json:"spent"`
	Transactions int64           `json:"transactions"`
	Settings     BillingSettings `json:"settings"`
}

func (s *Store) GetBillingSettings() BillingSettings {
	if err := s.lockRead(); err != nil {
		return s.billingDefaults
	}
	defer s.unlockRead()
	return s.getBillingSettingsFromDB(s.reader())
}

func (s *Store) getBillingSettingsLocked() BillingSettings {
	return s.getBillingSettingsFromDB(s.db)
}

func (s *Store) getBillingSettingsFromDB(q *sql.DB) BillingSettings {
	settings := s.billingDefaults
	rows, err := q.Query(`SELECT key, value FROM studio_settings`)
	if err != nil {
		slog.Warn("failed to query studio_settings; using billing defaults", "error", err)
		return settings
	}
	defer rows.Close()
	for rows.Next() {
		var k, raw string
		if err := rows.Scan(&k, &raw); err != nil {
			slog.Warn("failed to scan studio_settings row", "error", err)
			continue
		}
		switch k {
		case "creditsEnabled":
			_ = json.Unmarshal([]byte(raw), &settings.CreditsEnabled)
		case "registrationEnabled":
			_ = json.Unmarshal([]byte(raw), &settings.RegistrationEnabled)
		case "registrationBonusCredits":
			_ = json.Unmarshal([]byte(raw), &settings.RegistrationBonusCredits)
		case "imageGenerationCost":
			_ = json.Unmarshal([]byte(raw), &settings.ImageGenerationCost)
		case "imageEditCost":
			_ = json.Unmarshal([]byte(raw), &settings.ImageEditCost)
		case "videoGenerationCost":
			_ = json.Unmarshal([]byte(raw), &settings.VideoGenerationCost)
		case "rechargeEnabled":
			_ = json.Unmarshal([]byte(raw), &settings.RechargeEnabled)
		case "creditCodeEnabled":
			_ = json.Unmarshal([]byte(raw), &settings.CreditCodeEnabled)
		case "providerBindingEnabled":
			_ = json.Unmarshal([]byte(raw), &settings.ProviderBindingEnabled)
		case "rechargeShopUrl":
			_ = json.Unmarshal([]byte(raw), &settings.RechargeShopURL)
		}
	}
	if err := rows.Err(); err != nil {
		slog.Warn("failed iterating studio_settings rows", "error", err)
	}
	return normalizeBillingSettings(settings)
}

func (s *Store) UpdateBillingSettings(patch map[string]any, actorUserID string) (BillingSettings, error) {
	if err := s.lockWrite(); err != nil {
		return BillingSettings{}, err
	}
	defer s.unlockWrite()
	current := s.getBillingSettingsLocked()
	next := current
	if v, ok := patch["creditsEnabled"].(bool); ok {
		next.CreditsEnabled = v
	}
	if v, ok := patch["registrationEnabled"].(bool); ok {
		next.RegistrationEnabled = v
	}
	if v, ok := asInt64(patch["registrationBonusCredits"]); ok {
		if v < 0 || v > maxCredits {
			return BillingSettings{}, newAuthError("INVALID_BILLING_SETTING", "registrationBonusCredits out of range.", http.StatusBadRequest)
		}
		next.RegistrationBonusCredits = v
	}
	if v, ok := asInt64(patch["imageGenerationCost"]); ok {
		if v < 0 || v > maxCredits {
			return BillingSettings{}, newAuthError("INVALID_BILLING_SETTING", "imageGenerationCost out of range.", http.StatusBadRequest)
		}
		next.ImageGenerationCost = v
	}
	if v, ok := asInt64(patch["imageEditCost"]); ok {
		if v < 0 || v > maxCredits {
			return BillingSettings{}, newAuthError("INVALID_BILLING_SETTING", "imageEditCost out of range.", http.StatusBadRequest)
		}
		next.ImageEditCost = v
	}
	if v, ok := asInt64(patch["videoGenerationCost"]); ok {
		if v < 0 || v > maxCredits {
			return BillingSettings{}, newAuthError("INVALID_BILLING_SETTING", "videoGenerationCost out of range.", http.StatusBadRequest)
		}
		next.VideoGenerationCost = v
	}
	if v, ok := patch["rechargeEnabled"].(bool); ok {
		next.RechargeEnabled = v
	}
	if v, ok := patch["creditCodeEnabled"].(bool); ok {
		next.CreditCodeEnabled = v
	}
	if v, ok := patch["providerBindingEnabled"].(bool); ok {
		next.ProviderBindingEnabled = v
	}
	if v, ok := patch["rechargeShopUrl"].(string); ok {
		normURL, err := normalizeShopURL(v)
		if err != nil {
			return BillingSettings{}, err
		}
		next.RechargeShopURL = normURL
	}

	nowTS := s.now()
	encoded := billingDefaultsMap(next)
	tx, err := s.db.Begin()
	if err != nil {
		return BillingSettings{}, err
	}
	for k, val := range encoded {
		if _, exists := patch[k]; !exists {
			continue
		}
		if _, err := tx.Exec(
			`INSERT INTO studio_settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at, updated_by=excluded.updated_by`,
			k, val, nowTS, nullableString(actorUserID),
		); err != nil {
			_ = tx.Rollback()
			return BillingSettings{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return BillingSettings{}, err
	}
	return next, nil
}

func (s *Store) CreateCreditCode(amount int64, code, expiresAt, note, actorUserID string) (CreditCode, error) {
	if amount < 1 || amount > maxCredits {
		return CreditCode{}, newAuthError("INVALID_CREDIT_AMOUNT", "amount must be a positive integer.", http.StatusBadRequest)
	}
	rawCode := strings.TrimSpace(code)
	if rawCode == "" {
		prefix := strings.ToUpper(strings.TrimSpace(os.Getenv("STUDIO_CREDIT_CODE_PREFIX")))
		if prefix == "" || !creditCodePrefixPattern(prefix) {
			prefix = "STUDIO"
		}
		rawCode = prefix + strings.ToUpper(hex.EncodeToString(randomBytes(10)))
	}
	normCode, err := normalizeCreditCode(rawCode)
	if err != nil {
		return CreditCode{}, err
	}
	expiryMS, err := normalizeExpiry(expiresAt)
	if err != nil {
		return CreditCode{}, err
	}
	cleanNote := strings.TrimSpace(note)
	if len(cleanNote) > 240 {
		cleanNote = cleanNote[:240]
	}
	id := newUUID()
	nowTS := s.now()
	mask := maskCreditCode(normCode)

	if err := s.lockWrite(); err != nil {
		return CreditCode{}, err
	}
	defer s.unlockWrite()
	var expVal any
	if expiryMS != nil {
		expVal = *expiryMS
	}
	_, err = s.db.Exec(`
		INSERT INTO credit_codes (id, code_hash, code_mask, amount, note, active, expires_at, created_by, created_at)
		VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
	`, id, hashCreditCode(normCode), mask, amount, cleanNote, expVal, nullableString(actorUserID), nowTS)
	if err != nil {
		if strings.Contains(err.Error(), "UNIQUE constraint failed") {
			return CreditCode{}, newAuthError("CREDIT_CODE_EXISTS", "That CDK already exists.", http.StatusConflict)
		}
		return CreditCode{}, err
	}
	var expISO *string
	if expiryMS != nil {
		v := toISO(*expiryMS)
		expISO = &v
	}
	return CreditCode{
		ID:        id,
		Code:      normCode,
		CodeMask:  mask,
		Amount:    amount,
		Note:      cleanNote,
		Active:    true,
		ExpiresAt: expISO,
		CreatedAt: toISO(nowTS),
	}, nil
}

func (s *Store) ListCreditCodes(limit int) ([]CreditCode, error) {
	if limit < 1 {
		limit = 200
	}
	if limit > 500 {
		limit = 500
	}
	if err := s.lockRead(); err != nil {
		return nil, err
	}
	defer s.unlockRead()
	rows, err := s.reader().Query(`
		SELECT id, code_mask, amount, note, active, expires_at, redeemed_by, redeemed_at, created_at
		FROM credit_codes
		ORDER BY created_at DESC, id DESC
		LIMIT ?
	`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []CreditCode{}
	for rows.Next() {
		var c CreditCode
		var activeInt int
		var expAt, redeemedAt sql.NullInt64
		var redeemedBy sql.NullString
		var createdAt int64
		if err := rows.Scan(&c.ID, &c.CodeMask, &c.Amount, &c.Note, &activeInt, &expAt, &redeemedBy, &redeemedAt, &createdAt); err != nil {
			return nil, err
		}
		c.Active = activeInt != 0
		c.Redeemed = redeemedAt.Valid
		if redeemedBy.Valid {
			v := redeemedBy.String
			c.RedeemedBy = &v
		}
		if redeemedAt.Valid {
			v := toISO(redeemedAt.Int64)
			c.RedeemedAt = &v
		}
		if expAt.Valid {
			v := toISO(expAt.Int64)
			c.ExpiresAt = &v
		}
		c.CreatedAt = toISO(createdAt)
		out = append(out, c)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return out, nil
}

func (s *Store) DisableCreditCode(codeID string) (*CreditCode, error) {
	id := strings.TrimSpace(codeID)
	if id == "" {
		return nil, newAuthError("CREDIT_CODE_REQUIRED", "A CDK id is required.", http.StatusBadRequest)
	}
	if err := s.lockWrite(); err != nil {
		return nil, err
	}
	res, err := s.db.Exec(`UPDATE credit_codes SET active = 0 WHERE id = ? AND redeemed_at IS NULL`, id)
	s.unlockWrite()
	if err != nil {
		return nil, err
	}
	affected, _ := res.RowsAffected()
	if affected == 0 {
		return nil, newAuthError("CREDIT_CODE_NOT_FOUND", "CDK not found or already redeemed.", http.StatusNotFound)
	}
	codes, err := s.ListCreditCodes(500)
	if err != nil {
		return nil, err
	}
	for i := range codes {
		if codes[i].ID == id {
			return &codes[i], nil
		}
	}
	return nil, nil
}

func (s *Store) RedeemCreditCode(userID, code string) (map[string]any, error) {
	settings := s.GetBillingSettings()
	if !settings.CreditsEnabled || !settings.RechargeEnabled || !settings.CreditCodeEnabled {
		return nil, newAuthError("RECHARGE_DISABLED", "Credit recharge is currently disabled.", http.StatusForbidden)
	}
	id, err := normalizeUserID(userID)
	if err != nil {
		return nil, err
	}
	normCode, err := normalizeCreditCode(code)
	if err != nil {
		return nil, err
	}
	if err := s.lockWrite(); err != nil {
		return nil, err
	}
	defer s.unlockWrite()
	if err := s.ensureAccountLocked(id); err != nil {
		return nil, err
	}
	nowTS := s.now()
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	var codeID string
	var amount int64
	var activeInt int
	var expAt, redeemedAt sql.NullInt64
	err = tx.QueryRow(`SELECT id, amount, active, expires_at, redeemed_at FROM credit_codes WHERE code_hash = ?`, hashCreditCode(normCode)).
		Scan(&codeID, &amount, &activeInt, &expAt, &redeemedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, newAuthError("CREDIT_CODE_INVALID", "Invalid CDK.", http.StatusBadRequest)
	}
	if err != nil {
		return nil, err
	}
	if activeInt == 0 || redeemedAt.Valid {
		return nil, newAuthError("CREDIT_CODE_USED", "This CDK has already been used or disabled.", http.StatusConflict)
	}
	if expAt.Valid && expAt.Int64 <= nowTS {
		return nil, newAuthError("CREDIT_CODE_EXPIRED", "This CDK has expired.", http.StatusGone)
	}

	var curBalance, curEarned int64
	if err := tx.QueryRow(`SELECT balance, lifetime_earned FROM credit_accounts WHERE user_id = ?`, id).Scan(&curBalance, &curEarned); err != nil {
		return nil, err
	}
	nextBalance := curBalance + amount
	if _, err := tx.Exec(`UPDATE credit_accounts SET balance = ?, lifetime_earned = ?, updated_at = ? WHERE user_id = ?`,
		nextBalance, curEarned+amount, nowTS, id); err != nil {
		return nil, err
	}
	metaJSON, _ := json.Marshal(map[string]any{"amount": amount, "codeId": codeID, "source": "credit_code"})
	if _, err := tx.Exec(`
		INSERT INTO credit_transactions (id, user_id, delta, balance_after, kind, reference_id, metadata_json, created_at)
		VALUES (?, ?, ?, ?, 'credit_code_redeem', ?, ?, ?)
	`, newUUID(), id, amount, nextBalance, fmt.Sprintf("%s:credit-code:%s", id, codeID), string(metaJSON), nowTS); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(`UPDATE credit_codes SET active = 0, redeemed_by = ?, redeemed_at = ? WHERE id = ?`, id, nowTS, codeID); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	summary, err := s.getCreditSummaryLocked(id)
	if err != nil {
		return nil, err
	}
	return map[string]any{
		"amount":         amount,
		"codeId":         codeID,
		"balance":        summary.Balance,
		"lifetimeEarned": summary.LifetimeEarned,
		"lifetimeSpent":  summary.LifetimeSpent,
		"updatedAt":      summary.UpdatedAt,
	}, nil
}

func (s *Store) GetBillingStats() (BillingStats, error) {
	if err := s.lockRead(); err != nil {
		return BillingStats{}, err
	}
	defer s.unlockRead()
	var stats BillingStats
	reader := s.reader()
	_ = reader.QueryRow(`SELECT COUNT(*) FROM users`).Scan(&stats.Users)
	_ = reader.QueryRow(`SELECT COUNT(*) FROM users WHERE active = 1`).Scan(&stats.ActiveUsers)
	_ = reader.QueryRow(`SELECT COALESCE(SUM(balance), 0), COALESCE(SUM(lifetime_spent), 0) FROM credit_accounts`).Scan(&stats.Balance, &stats.Spent)
	_ = reader.QueryRow(`SELECT COUNT(*) FROM credit_transactions`).Scan(&stats.Transactions)
	stats.Settings = s.getBillingSettingsFromDB(reader)
	return stats, nil
}

func normalizeCreditCode(v string) (string, error) {
	code := strings.ToUpper(strings.ReplaceAll(strings.ReplaceAll(strings.TrimSpace(v), " ", ""), "-", ""))
	if !creditCodePattern.MatchString(code) {
		return "", newAuthError("INVALID_CREDIT_CODE", "CDK must contain 8 to 64 letters or numbers.", http.StatusBadRequest)
	}
	return code, nil
}

func hashCreditCode(code string) string {
	sum := sha256.Sum256([]byte(code))
	return hex.EncodeToString(sum[:])
}

func maskCreditCode(code string) string {
	stars := len(code) - 8
	if stars < 4 {
		stars = 4
	}
	return code[:4] + "-" + code[4:8] + "-" + strings.Repeat("*", stars)
}

func normalizeExpiry(v string) (*int64, error) {
	trimmed := strings.TrimSpace(v)
	if trimmed == "" {
		return nil, nil
	}
	var ts int64
	if num, err := strconv.ParseInt(trimmed, 10, 64); err == nil {
		ts = num
	} else {
		parsed, err := time.Parse(time.RFC3339, trimmed)
		if err != nil {
			return nil, newAuthError("INVALID_CREDIT_CODE_EXPIRY", "CDK expiry must be a future date.", http.StatusBadRequest)
		}
		ts = parsed.UnixMilli()
	}
	if ts <= time.Now().UnixMilli() {
		return nil, newAuthError("INVALID_CREDIT_CODE_EXPIRY", "CDK expiry must be a future date.", http.StatusBadRequest)
	}
	return &ts, nil
}

func creditCodePrefixPattern(s string) bool {
	if len(s) < 2 || len(s) > 12 {
		return false
	}
	for _, ch := range s {
		if (ch < 'A' || ch > 'Z') && (ch < '0' || ch > '9') {
			return false
		}
	}
	return true
}

func normalizeShopURL(v string) (string, error) {
	raw := strings.TrimSpace(v)
	if raw == "" {
		return DefaultBillingSettings().RechargeShopURL, nil
	}
	parsed, err := url.Parse(raw)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return "", newAuthError("INVALID_RECHARGE_URL", "Recharge shop URL must be an http(s) URL.", http.StatusBadRequest)
	}
	return parsed.String(), nil
}

package sqliteauth

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const maxCredits = 1_000_000_000

var creditCodePattern = regexp.MustCompile(`^[A-Z0-9]{8,64}$`)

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

type CreditSummary struct {
	Balance        int64  `json:"balance"`
	LifetimeEarned int64  `json:"lifetimeEarned"`
	LifetimeSpent  int64  `json:"lifetimeSpent"`
	UpdatedAt      string `json:"updatedAt"`
}

type CreditTransaction struct {
	ID           string         `json:"id"`
	Delta        int64          `json:"delta"`
	BalanceAfter int64          `json:"balanceAfter"`
	Kind         string         `json:"kind"`
	ReferenceID  string         `json:"referenceId"`
	Metadata     map[string]any `json:"metadata"`
	CreatedAt    string         `json:"createdAt"`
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

type DeltaResult struct {
	CreditSummary
	Charged     int64  `json:"charged"`
	Delta       int64  `json:"delta,omitempty"`
	ReferenceID string `json:"referenceId"`
	Duplicate   bool   `json:"duplicate,omitempty"`
}

func (s *Store) GetBillingSettings() BillingSettings {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.getBillingSettingsLocked()
}

func (s *Store) getBillingSettingsLocked() BillingSettings {
	settings := s.billingDefaults
	rows, err := s.db.Query(`SELECT key, value FROM studio_settings`)
	if err != nil {
		return settings
	}
	defer rows.Close()
	for rows.Next() {
		var k, raw string
		if err := rows.Scan(&k, &raw); err != nil {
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
	return normalizeBillingSettings(settings)
}

func (s *Store) UpdateBillingSettings(patch map[string]any, actorUserID string) (BillingSettings, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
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

func (s *Store) ensureAccountLocked(userID string) error {
	_, err := s.db.Exec(
		`INSERT INTO credit_accounts (user_id, balance, lifetime_earned, lifetime_spent, updated_at) VALUES (?, 0, 0, 0, ?) ON CONFLICT(user_id) DO NOTHING`,
		userID, s.now(),
	)
	return err
}

func (s *Store) GetCreditSummary(userID string) (CreditSummary, error) {
	id, err := normalizeUserID(userID)
	if err != nil {
		return CreditSummary{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.getCreditSummaryLocked(id)
}

func (s *Store) getCreditSummaryLocked(userID string) (CreditSummary, error) {
	if err := s.ensureAccountLocked(userID); err != nil {
		return CreditSummary{}, err
	}
	var balance, earned, spent, updatedAt int64
	err := s.db.QueryRow(`SELECT balance, lifetime_earned, lifetime_spent, updated_at FROM credit_accounts WHERE user_id = ?`, userID).
		Scan(&balance, &earned, &spent, &updatedAt)
	if err != nil {
		return CreditSummary{}, err
	}
	return CreditSummary{
		Balance:        balance,
		LifetimeEarned: earned,
		LifetimeSpent:  spent,
		UpdatedAt:      toISO(updatedAt),
	}, nil
}

func (s *Store) GrantRegistrationBonus(userID string) (CreditSummary, error) {
	id, err := normalizeUserID(userID)
	if err != nil {
		return CreditSummary{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureAccountLocked(id); err != nil {
		return CreditSummary{}, err
	}
	settings := s.getBillingSettingsLocked()
	amount := int64(0)
	if settings.CreditsEnabled {
		amount = settings.RegistrationBonusCredits
	}
	if amount <= 0 {
		return s.getCreditSummaryLocked(id)
	}
	res, err := s.applyDeltaLocked(id, amount, "registration_bonus", "registration:"+id, map[string]any{
		"amount": amount,
		"source": "registration",
	})
	if err != nil {
		return CreditSummary{}, err
	}
	return res.CreditSummary, nil
}

func (s *Store) ListCreditTransactions(userID string, limit int) ([]CreditTransaction, error) {
	id, err := normalizeUserID(userID)
	if err != nil {
		return nil, err
	}
	if limit < 1 {
		limit = 50
	}
	if limit > 200 {
		limit = 200
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureAccountLocked(id); err != nil {
		return nil, err
	}
	rows, err := s.db.Query(`
		SELECT id, delta, balance_after, kind, reference_id, metadata_json, created_at
		FROM credit_transactions
		WHERE user_id = ?
		ORDER BY created_at DESC, id DESC
		LIMIT ?
	`, id, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []CreditTransaction{}
	prefix := id + ":"
	for rows.Next() {
		var tx CreditTransaction
		var ref sql.NullString
		var metaRaw string
		var createdAt int64
		if err := rows.Scan(&tx.ID, &tx.Delta, &tx.BalanceAfter, &tx.Kind, &ref, &metaRaw, &createdAt); err != nil {
			return nil, err
		}
		tx.ReferenceID = strings.TrimPrefix(ref.String, prefix)
		tx.Metadata = map[string]any{}
		_ = json.Unmarshal([]byte(metaRaw), &tx.Metadata)
		tx.CreatedAt = toISO(createdAt)
		out = append(out, tx)
	}
	return out, nil
}

func (s *Store) CalculateJobCost(mode, route string, count int) (int64, int64, int, BillingSettings) {
	settings := s.GetBillingSettings()
	if !settings.CreditsEnabled {
		return 0, 0, 1, settings
	}
	normMode := "image"
	if mode == "video" {
		normMode = "video"
	}
	unit := settings.ImageGenerationCost
	quantity := count
	if normMode == "video" {
		unit = settings.VideoGenerationCost
		quantity = 1
	} else {
		if route == "edits" {
			unit = settings.ImageEditCost
		}
		if quantity < 1 {
			quantity = 1
		}
		if quantity > 4 {
			quantity = 4
		}
	}
	return unit * int64(quantity), unit, quantity, settings
}

func (s *Store) ReserveCredits(userID string, amount int64, referenceID string, metadata map[string]any, recordZero bool) (DeltaResult, error) {
	id, err := normalizeUserID(userID)
	if err != nil {
		return DeltaResult{}, err
	}
	if amount < 0 || amount > maxCredits {
		return DeltaResult{}, newAuthError("INVALID_CREDIT_AMOUNT", "amount must be a non-negative integer.", http.StatusBadRequest)
	}
	ref, err := normalizeReference(referenceID)
	if err != nil {
		return DeltaResult{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if amount == 0 && !recordZero {
		summary, err := s.getCreditSummaryLocked(id)
		if err != nil {
			return DeltaResult{}, err
		}
		return DeltaResult{CreditSummary: summary, Charged: 0, ReferenceID: ref}, nil
	}
	return s.applyDeltaLocked(id, -amount, "generation_charge", ref, metadata)
}

func (s *Store) RefundCredits(userID string, amount int64, referenceID, chargeReferenceID string, metadata map[string]any) (CreditSummary, error) {
	id, err := normalizeUserID(userID)
	if err != nil {
		return CreditSummary{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	refundAmount := amount
	if chargeReferenceID != "" {
		cRef, err := normalizeReference(chargeReferenceID)
		if err != nil {
			return CreditSummary{}, err
		}
		var delta int64
		var metaRaw string
		err = s.db.QueryRow(`SELECT delta, metadata_json FROM credit_transactions WHERE user_id = ? AND kind = 'generation_charge' AND reference_id IN (?, ?)`,
			id, id+":"+cRef, cRef).Scan(&delta, &metaRaw)
		if err == sql.ErrNoRows {
			refundAmount = 0
		} else if err != nil {
			return CreditSummary{}, err
		} else {
			refundAmount = -delta
			if refundAmount < 0 {
				refundAmount = 0
			}
			meta := map[string]any{}
			_ = json.Unmarshal([]byte(metaRaw), &meta)
			if meta["source"] == "platform" {
				if meta["settlement"] == "settled" {
					refundAmount = 0
				} else {
					delivered := 0
					if arr, ok := meta["deliveredOutputs"].([]any); ok {
						delivered = len(arr)
					}
					unit, _ := asInt64(meta["unit"])
					refundAmount -= int64(delivered) * unit
					if refundAmount < 0 {
						refundAmount = 0
					}
				}
			}
		}
	}
	if refundAmount <= 0 {
		return s.getCreditSummaryLocked(id)
	}
	ref, err := normalizeReference(referenceID)
	if err != nil {
		return CreditSummary{}, err
	}
	res, err := s.applyDeltaLocked(id, refundAmount, "generation_refund", ref, metadata)
	if err != nil {
		return CreditSummary{}, err
	}
	return res.CreditSummary, nil
}

func (s *Store) SettleGenerationCharge(userID, jobID string) error {
	id, err := normalizeUserID(userID)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	ref := id + ":generation:" + jobID
	var metaRaw string
	if err := tx.QueryRow(`SELECT metadata_json FROM credit_transactions WHERE user_id = ? AND reference_id = ?`, id, ref).Scan(&metaRaw); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		return err
	}
	meta := map[string]any{}
	_ = json.Unmarshal([]byte(metaRaw), &meta)
	if meta["source"] != "platform" {
		return nil
	}
	meta["settlement"] = "settled"
	encoded, _ := json.Marshal(meta)
	if _, err := tx.Exec(`UPDATE credit_transactions SET metadata_json = ? WHERE user_id = ? AND reference_id = ?`, string(encoded), id, ref); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Store) AttachGenerationTask(userID, jobID, taskID string) error {
	id, err := normalizeUserID(userID)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	ref := id + ":generation:" + jobID
	var metaRaw string
	if err := tx.QueryRow(`SELECT metadata_json FROM credit_transactions WHERE user_id = ? AND reference_id = ?`, id, ref).Scan(&metaRaw); err != nil {
		return newAuthError("PLATFORM_RESERVATION_INVALID", "Platform generation reservation is invalid.", http.StatusConflict)
	}
	meta := map[string]any{}
	_ = json.Unmarshal([]byte(metaRaw), &meta)
	if meta["source"] != "platform" || meta["settlement"] == "settled" {
		return newAuthError("PLATFORM_RESERVATION_INVALID", "Platform generation reservation is invalid.", http.StatusConflict)
	}
	meta["upstreamTaskId"] = taskID
	encoded, _ := json.Marshal(meta)
	if _, err := tx.Exec(`UPDATE credit_transactions SET metadata_json = ? WHERE user_id = ? AND reference_id = ?`, string(encoded), id, ref); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Store) RecordGenerationOutput(userID, jobID, output string) error {
	id, err := normalizeUserID(userID)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	ref := id + ":generation:" + jobID
	var metaRaw string
	if err := tx.QueryRow(`SELECT metadata_json FROM credit_transactions WHERE user_id = ? AND reference_id = ?`, id, ref).Scan(&metaRaw); err != nil {
		return newAuthError("PLATFORM_RESERVATION_INVALID", "Platform generation reservation is invalid.", http.StatusConflict)
	}
	meta := map[string]any{}
	_ = json.Unmarshal([]byte(metaRaw), &meta)
	if meta["source"] != "platform" || meta["settlement"] == "settled" {
		return newAuthError("PLATFORM_RESERVATION_INVALID", "Platform generation reservation is invalid.", http.StatusConflict)
	}
	seen := map[string]bool{}
	var delivered []string
	if arr, ok := meta["deliveredOutputs"].([]any); ok {
		for _, v := range arr {
			if s, ok := v.(string); ok && !seen[s] {
				seen[s] = true
				delivered = append(delivered, s)
			}
		}
	}
	if !seen[output] {
		delivered = append(delivered, output)
	}
	meta["deliveredOutputs"] = delivered
	encoded, _ := json.Marshal(meta)
	if _, err := tx.Exec(`UPDATE credit_transactions SET metadata_json = ? WHERE user_id = ? AND reference_id = ?`, string(encoded), id, ref); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Store) AdjustCredits(userID string, amount int64, reason, referenceID string) (CreditSummary, error) {
	id, err := normalizeUserID(userID)
	if err != nil {
		return CreditSummary{}, err
	}
	if amount == 0 || amount > maxCredits || amount < -maxCredits {
		return CreditSummary{}, newAuthError("INVALID_CREDIT_AMOUNT", "Credit adjustment must be a non-zero integer.", http.StatusBadRequest)
	}
	note := strings.TrimSpace(reason)
	if len(note) > 240 {
		note = note[:240]
	}
	if note == "" {
		return CreditSummary{}, newAuthError("CREDIT_REASON_REQUIRED", "A credit adjustment reason is required.", http.StatusBadRequest)
	}
	ref := referenceID
	if strings.TrimSpace(ref) == "" {
		ref = "admin:" + newUUID()
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	res, err := s.applyDeltaLocked(id, amount, "admin_adjustment", ref, map[string]any{"reason": note})
	if err != nil {
		return CreditSummary{}, err
	}
	return res.CreditSummary, nil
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

	s.mu.Lock()
	defer s.mu.Unlock()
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
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.Query(`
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
	return out, nil
}

func (s *Store) DisableCreditCode(codeID string) (*CreditCode, error) {
	id := strings.TrimSpace(codeID)
	if id == "" {
		return nil, newAuthError("CREDIT_CODE_REQUIRED", "A CDK id is required.", http.StatusBadRequest)
	}
	s.mu.Lock()
	res, err := s.db.Exec(`UPDATE credit_codes SET active = 0 WHERE id = ? AND redeemed_at IS NULL`, id)
	s.mu.Unlock()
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
	s.mu.Lock()
	defer s.mu.Unlock()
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
	s.mu.Lock()
	defer s.mu.Unlock()
	var stats BillingStats
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM users`).Scan(&stats.Users)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM users WHERE active = 1`).Scan(&stats.ActiveUsers)
	_ = s.db.QueryRow(`SELECT COALESCE(SUM(balance), 0), COALESCE(SUM(lifetime_spent), 0) FROM credit_accounts`).Scan(&stats.Balance, &stats.Spent)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM credit_transactions`).Scan(&stats.Transactions)
	stats.Settings = s.getBillingSettingsLocked()
	return stats, nil
}

func (s *Store) applyDeltaTxLocked(tx *sql.Tx, userID string, delta int64, kind, referenceID string, metadata map[string]any, nowTS int64) (deltaTxOutcome, error) {
	ref, err := normalizeReference(referenceID)
	if err != nil {
		return deltaTxOutcome{}, err
	}
	storedRef := userID + ":" + ref

	var existingDelta int64
	var existingAfter int64
	err = tx.QueryRow(`
		SELECT delta, balance_after FROM credit_transactions
		WHERE user_id = ? AND reference_id IN (?, ?)
		ORDER BY created_at DESC LIMIT 1
	`, userID, storedRef, ref).Scan(&existingDelta, &existingAfter)
	if err == nil {
		charged := -existingDelta
		if charged < 0 {
			charged = 0
		}
		return deltaTxOutcome{charged: charged, ref: ref, duplicate: true}, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return deltaTxOutcome{}, err
	}

	var curBalance, curEarned, curSpent int64
	if err := tx.QueryRow(`SELECT balance, lifetime_earned, lifetime_spent FROM credit_accounts WHERE user_id = ?`, userID).
		Scan(&curBalance, &curEarned, &curSpent); err != nil {
		return deltaTxOutcome{}, err
	}
	nextBalance := curBalance + delta
	if nextBalance < 0 {
		ae := newAuthError("INSUFFICIENT_CREDITS", "Not enough credits for this generation.", http.StatusPaymentRequired)
		ae.Details = map[string]any{"required": -delta, "available": curBalance}
		return deltaTxOutcome{}, ae
	}

	var earnedDelta, spentDelta int64
	switch kind {
	case "generation_charge":
		if delta < 0 {
			spentDelta = -delta
		}
	case "generation_refund":
		if delta > 0 {
			spentDelta = -delta
		}
	case "registration_bonus", "credit_code_redeem":
		if delta > 0 {
			earnedDelta = delta
		}
	case "admin_adjustment":
		if delta > 0 {
			earnedDelta = delta
		}
	}
	nextEarned := curEarned + earnedDelta
	nextSpent := curSpent + spentDelta
	if nextSpent < 0 {
		nextSpent = 0
	}

	if _, err := tx.Exec(`UPDATE credit_accounts SET balance = ?, lifetime_earned = ?, lifetime_spent = ?, updated_at = ? WHERE user_id = ?`,
		nextBalance, nextEarned, nextSpent, nowTS, userID); err != nil {
		return deltaTxOutcome{}, err
	}
	if metadata == nil {
		metadata = map[string]any{}
	}
	metaJSON, _ := json.Marshal(metadata)
	if _, err := tx.Exec(`
		INSERT INTO credit_transactions (id, user_id, delta, balance_after, kind, reference_id, metadata_json, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)
	`, newUUID(), userID, delta, nextBalance, kind, storedRef, string(metaJSON), nowTS); err != nil {
		return deltaTxOutcome{}, err
	}
	charged := int64(0)
	if delta < 0 {
		charged = -delta
	}
	return deltaTxOutcome{charged: charged, delta: delta, ref: ref}, nil
}

type deltaTxOutcome struct {
	charged   int64
	delta     int64
	ref       string
	duplicate bool
}

func (s *Store) applyDeltaLocked(userID string, delta int64, kind, referenceID string, metadata map[string]any) (DeltaResult, error) {
	if err := s.ensureAccountLocked(userID); err != nil {
		return DeltaResult{}, err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return DeltaResult{}, err
	}
	defer func() { _ = tx.Rollback() }()

	outcome, err := s.applyDeltaTxLocked(tx, userID, delta, kind, referenceID, metadata, s.now())
	if err != nil {
		return DeltaResult{}, err
	}
	if err := tx.Commit(); err != nil {
		return DeltaResult{}, err
	}
	summary, err := s.getCreditSummaryLocked(userID)
	if err != nil {
		return DeltaResult{}, err
	}
	return DeltaResult{
		CreditSummary: summary,
		Charged:       outcome.charged,
		Delta:         outcome.delta,
		ReferenceID:   outcome.ref,
		Duplicate:     outcome.duplicate,
	}, nil
}

func normalizeUserID(v string) (string, error) {
	id := strings.TrimSpace(v)
	if id == "" || len(id) > 255 {
		return "", newAuthError("INVALID_USER_ID", "A user id is required.", http.StatusBadRequest)
	}
	return id, nil
}

func normalizeReference(v string) (string, error) {
	ref := strings.TrimSpace(v)
	if ref == "" || len(ref) > 255 {
		return "", newAuthError("INVALID_CREDIT_REFERENCE", "A credit reference is required.", http.StatusBadRequest)
	}
	return ref, nil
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

func asInt64(v any) (int64, bool) {
	switch x := v.(type) {
	case int:
		return int64(x), true
	case int64:
		return x, true
	case float64:
		if math.IsNaN(x) || math.IsInf(x, 0) || math.Trunc(x) != x {
			return 0, false
		}
		return int64(x), true
	case json.Number:
		n, err := x.Int64()
		return n, err == nil
	default:
		return 0, false
	}
}

func nullableString(v string) any {
	if strings.TrimSpace(v) == "" {
		return nil
	}
	return v
}

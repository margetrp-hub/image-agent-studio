package sqliteauth

import (
	"database/sql"
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"regexp"
	"strings"
)

const maxCredits = 1_000_000_000

var creditCodePattern = regexp.MustCompile(`^[A-Z0-9]{8,64}$`)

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

type DeltaResult struct {
	CreditSummary
	Charged     int64  `json:"charged"`
	Delta       int64  `json:"delta,omitempty"`
	ReferenceID string `json:"referenceId"`
	Duplicate   bool   `json:"duplicate,omitempty"`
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
	if err := s.lockRead(); err != nil {
		return CreditSummary{}, err
	}
	defer s.unlockRead()
	var balance, earned, spent, updatedAt int64
	err = s.reader().QueryRow(`SELECT balance, lifetime_earned, lifetime_spent, updated_at FROM credit_accounts WHERE user_id = ?`, id).
		Scan(&balance, &earned, &spent, &updatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return CreditSummary{
			Balance:        0,
			LifetimeEarned: 0,
			LifetimeSpent:  0,
			UpdatedAt:      toISO(s.now()),
		}, nil
	}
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
	if err := s.lockWrite(); err != nil {
		return CreditSummary{}, err
	}
	defer s.unlockWrite()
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
	if err := s.lockRead(); err != nil {
		return nil, err
	}
	defer s.unlockRead()
	rows, err := s.reader().Query(`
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
	if err := rows.Err(); err != nil {
		return nil, err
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
	if err := s.lockWrite(); err != nil {
		return DeltaResult{}, err
	}
	defer s.unlockWrite()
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
	if err := s.lockWrite(); err != nil {
		return CreditSummary{}, err
	}
	defer s.unlockWrite()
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
	if err := s.lockWrite(); err != nil {
		return err
	}
	defer s.unlockWrite()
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
	if err := s.lockWrite(); err != nil {
		return err
	}
	defer s.unlockWrite()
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
	if err := s.lockWrite(); err != nil {
		return err
	}
	defer s.unlockWrite()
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
	if err := s.lockWrite(); err != nil {
		return CreditSummary{}, err
	}
	defer s.unlockWrite()
	res, err := s.applyDeltaLocked(id, amount, "admin_adjustment", ref, map[string]any{"reason": note})
	if err != nil {
		return CreditSummary{}, err
	}
	return res.CreditSummary, nil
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

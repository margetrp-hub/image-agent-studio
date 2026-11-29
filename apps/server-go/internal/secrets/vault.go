package secrets

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"regexp"
	"strings"
)

const KeySize = 32

var hex64Pattern = regexp.MustCompile(`^[0-9a-fA-F]{64}$`)

var (
	ErrInvalidKeySize       = errors.New("secrets: key must be 32 bytes")
	ErrInvalidKeyVersion    = errors.New("secrets: key version is required")
	ErrInvalidVault         = errors.New("secrets: vault is not initialized")
	ErrEmptyPlaintext       = errors.New("secrets: plaintext is empty")
	ErrInvalidEnvelope      = errors.New("secrets: invalid encrypted envelope")
	ErrKeyVersionMismatch   = errors.New("secrets: key version mismatch")
	ErrAuthenticationFailed = errors.New("secrets: authentication failed")
)

type Envelope struct {
	KeyVersion string `json:"keyVersion"`
	Nonce      []byte `json:"nonce"`
	Ciphertext []byte `json:"ciphertext"`
}

type Vault struct {
	keyVersion string
	key        []byte
}

func New(key []byte, keyVersion string) (*Vault, error) {
	if len(key) != KeySize {
		return nil, ErrInvalidKeySize
	}
	keyVersion = strings.TrimSpace(keyVersion)
	if keyVersion == "" {
		return nil, ErrInvalidKeyVersion
	}

	return &Vault{
		keyVersion: keyVersion,
		key:        append([]byte(nil), key...),
	}, nil
}

func (v *Vault) Encrypt(plaintext []byte) (Envelope, error) {
	if len(plaintext) == 0 {
		return Envelope{}, ErrEmptyPlaintext
	}

	gcm, err := v.gcm()
	if err != nil {
		return Envelope{}, err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return Envelope{}, fmt.Errorf("secrets: generate nonce: %w", err)
	}

	return Envelope{
		KeyVersion: v.keyVersion,
		Nonce:      nonce,
		Ciphertext: gcm.Seal(nil, nonce, plaintext, []byte(v.keyVersion)),
	}, nil
}

func (v *Vault) Decrypt(envelope Envelope) ([]byte, error) {
	if strings.TrimSpace(envelope.KeyVersion) == "" || len(envelope.Nonce) == 0 || len(envelope.Ciphertext) == 0 {
		return nil, ErrInvalidEnvelope
	}

	gcm, err := v.gcm()
	if err != nil {
		return nil, err
	}
	if envelope.KeyVersion != v.keyVersion {
		return nil, ErrKeyVersionMismatch
	}
	if len(envelope.Nonce) != gcm.NonceSize() || len(envelope.Ciphertext) < gcm.Overhead() {
		return nil, ErrInvalidEnvelope
	}

	plaintext, err := gcm.Open(nil, envelope.Nonce, envelope.Ciphertext, []byte(envelope.KeyVersion))
	if err != nil {
		return nil, ErrAuthenticationFailed
	}
	return plaintext, nil
}

func (v *Vault) gcm() (cipher.AEAD, error) {
	if v == nil || len(v.key) != KeySize || v.keyVersion == "" {
		return nil, ErrInvalidVault
	}
	block, err := aes.NewCipher(v.key)
	if err != nil {
		return nil, fmt.Errorf("secrets: initialize cipher: %w", err)
	}
	return cipher.NewGCM(block)
}

// ParseMasterKey parses a 32-byte encryption key encoded as 64 hex chars or base64.
func ParseMasterKey(raw string) ([]byte, bool) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil, false
	}
	if hex64Pattern.MatchString(trimmed) {
		decoded, err := hex.DecodeString(trimmed)
		if err == nil && len(decoded) == KeySize {
			return decoded, true
		}
	}
	for _, enc := range []*base64.Encoding{base64.StdEncoding, base64.RawStdEncoding, base64.URLEncoding, base64.RawURLEncoding} {
		if decoded, err := enc.DecodeString(trimmed); err == nil && len(decoded) == KeySize {
			return decoded, true
		}
	}
	return nil, false
}

// EncryptDetachedGCM encrypts plaintext with AES-256-GCM and AAD, returning detached ciphertext, IV, and auth tag.
func EncryptDetachedGCM(key, plaintext, aad []byte) (ciphertext, iv, tag []byte, err error) {
	if len(key) != KeySize {
		return nil, nil, nil, ErrInvalidKeySize
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, nil, nil, fmt.Errorf("secrets: initialize cipher: %w", err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, nil, nil, fmt.Errorf("secrets: create gcm: %w", err)
	}
	iv = make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, iv); err != nil {
		return nil, nil, nil, fmt.Errorf("secrets: generate nonce: %w", err)
	}
	sealed := gcm.Seal(nil, iv, plaintext, aad)
	overhead := gcm.Overhead()
	return sealed[:len(sealed)-overhead], iv, sealed[len(sealed)-overhead:], nil
}

// DecryptDetachedGCM decrypts AES-256-GCM payloads stored with detached IV and auth tag.
func DecryptDetachedGCM(key, ciphertext, iv, tag, aad []byte) ([]byte, error) {
	if len(key) != KeySize {
		return nil, ErrInvalidKeySize
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, ErrAuthenticationFailed
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil || len(iv) != gcm.NonceSize() || len(tag) != gcm.Overhead() {
		return nil, ErrInvalidEnvelope
	}
	combined := make([]byte, 0, len(ciphertext)+len(tag))
	combined = append(combined, ciphertext...)
	combined = append(combined, tag...)
	plain, err := gcm.Open(nil, iv, combined, aad)
	if err != nil {
		return nil, ErrAuthenticationFailed
	}
	return plain, nil
}

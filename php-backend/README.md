# Tiruchirappalli City Municipal Corporation — Pet Registration PHP & SQL Backend

Production-ready **PHP 8.1+ (PDO) & MySQL 8.0 / MariaDB 10.6+** backend and database for the Pet Registration & Official Licence Portal, prepared for deployment on **`https://www.smarttrichy.in/`**.

---

## 1. Architecture & Security Controls

| Layer | Implementation |
| --- | --- |
| **Database** | InnoDB (`utf8mb4`), 100% PDO prepared statements (`ATTR_EMULATE_PREPARES => false`), strict foreign keys, duplicate-pet `UNIQUE` constraint (`owner_id`, `pet_name_norm`, `breed_norm`), and MySQL `BEFORE UPDATE` / `BEFORE DELETE` triggers enforcing append-only `licence_versions` and `audit_events`. |
| **Least-Privilege SQL** | `sql/03_permissions.sql` creates `tcmc_pet_app` (`SELECT, INSERT` only on `licence_versions` and `audit_events` — no `UPDATE`/`DELETE`) and `tcmc_audit_reader` (read-only). |
| **Authentication** | Argon2id (Bcrypt fallback) PIN hashing, HS256 JWT (`alg`, `typ`, `iss`, `aud`, `exp`, `nbf`) with dual-secret rotation (`AUTH_JWT_PREVIOUS_SECRET`), `HttpOnly; SameSite=Strict; Secure` cookie, server-side revocable `user_sessions`, and immediate lockout when `users.active = 0`. |
| **CSRF & Headers** | Same-origin `Origin` / `Sec-Fetch-Site` check on all state-changing routes, strict `application/json` body parsing, HSTS, `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`. |
| **RBAC & IDOR** | 3 roles (`Pet Owner`, Zone-scoped `Official` with `can_approve_licences`, City-wide `Admin` with `can_manage_approvers`). Every pet, attachment, and licence endpoint enforces owner/zone/admin scope server-side. Client-supplied actor/role fields are ignored. |
| **Officer Approval Licences** | Authorised Officer Approval model (no PAdES digital-signature claims, no physical security foil). Displays Officer Name, Designation, Authority, Approval Date, and Approval Reference (`APR-YYYY-...`). Preserves immutable snapshots even if an officer leaves. |
| **Write-Once Storage & Audit** | Exclusive `fopen(..., 'xb')` file creation outside web root, `finfo` magic-byte MIME validation (JPEG/PNG/WebP/PDF, max 5 MB), SHA-256 verification before every download, and SHA-256 hash-chained `audit_events` mirrored to write-once vault backups. |
| **Public QR & PDF Verification** | `/api/verify/{token}` returns zero owner PII; `/api/verify/pdf` verifies exact SHA-256 match against stored original PDFs; both protected by MySQL sliding-window rate limiting. |

---

## 2. Deployment Steps for `https://www.smarttrichy.in/`

### Step 1: Create Database & Import SQL (in exact order)
```bash
mysql -u root -p -e "CREATE DATABASE tcmc_pet_registration CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
mysql -u root -p tcmc_pet_registration < sql/01_schema.sql
mysql -u root -p tcmc_pet_registration < sql/02_seed_trichy_data.sql
# Edit sql/03_permissions.sql first to set strong passwords for tcmc_pet_app and tcmc_audit_reader
mysql -u root -p tcmc_pet_registration < sql/03_permissions.sql
```

### Step 2: Configure Private Directories & `.env`
Place `php-backend/src/`, `php-backend/cli/`, `php-backend/.env`, `PRIVATE_STORAGE_DIR`, and `AUDIT_VAULT_DIR` **outside** `public_html/`:
```bash
mkdir -p /var/tcmc-pet-data/storage /var/tcmc-pet-data/audit-vault
chown -R www-data:www-data /var/tcmc-pet-data
chmod 750 /var/tcmc-pet-data /var/tcmc-pet-data/storage /var/tcmc-pet-data/audit-vault

cp .env.example .env
chmod 600 .env
# Generate a 64-char random JWT secret:
openssl rand -hex 32
```

### Step 3: Bootstrap Initial Admin & Zone Officers (CLI only)
```bash
php cli/bootstrap_admin.php \
  --role=Admin \
  --mobile=9842400001 \
  --pin="REPLACE_PIN" \
  --name="Dr. M. Selvakumar" \
  --designation="City Health Officer"

php cli/bootstrap_admin.php \
  --role=Official \
  --zone="Zone 1" --ward=1 \
  --mobile=9842400011 \
  --pin="REPLACE_PIN" \
  --name="Dr. R. Kavitha" \
  --designation="Veterinary Officer - Zone 1"
```

### Step 4: Deploy Frontend Build & Verify PHP Syntax
```bash
# In pet-portal root:
npm run build
# Copy dist/* and php-backend/public/{index.php,.htaccess} to your Apache web root (e.g. /var/www/smarttrichy.in/public/)
# Verify PHP syntax across all files on the server:
find php-backend/src php-backend/public php-backend/cli -name "*.php" -exec php -l {} \;
```

### Optional: Embedded SVG QR in PHP-Rendered PDFs
`CertificateRenderer.php` works with zero external Composer dependencies and prints the verification URL block. To embed a crisp vector QR directly inside PHP-rendered PDFs, install `chillerlan/php-qrcode` via Composer and inject `<img src="...">` into the `.qr` box in `src/CertificateRenderer.php`.

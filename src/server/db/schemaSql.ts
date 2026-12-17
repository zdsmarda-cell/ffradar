// Embedded MariaDB DDL Schema for standalone server.mjs deployments (mirrors src/server/db/schema.sql)
export const MARIADB_SCHEMA_SQL = `-- MariaDB DDL Schema for FulfillRadar EU
-- Configure connection in .env (DB_HOST, DB_USER, DB_PASSWORD, DB_NAME, PORT)

CREATE TABLE IF NOT EXISTS archives (
  id VARCHAR(64) PRIMARY KEY,
  source_url TEXT NOT NULL,
  title VARCHAR(500) NOT NULL,
  content_type VARCHAR(120) NOT NULL DEFAULT 'text/plain',
  http_status INT NOT NULL DEFAULT 200,
  sha256 CHAR(64) NOT NULL,
  byte_size INT NOT NULL DEFAULT 0,
  file_name VARCHAR(255) NOT NULL,
  excerpt TEXT NOT NULL,
  original_language VARCHAR(16) NOT NULL DEFAULT 'EN',
  variants_json JSON NULL,
  fetched_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS providers (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  country VARCHAR(80) NOT NULL,
  hq_city VARCHAR(120) NOT NULL,
  website_url TEXT NOT NULL,
  countries_served_json JSON NOT NULL,
  warehouse_count INT NOT NULL DEFAULT 1,
  total_area_sqm INT NOT NULL DEFAULT 0,
  min_orders_monthly INT NOT NULL DEFAULT 0,
  sla_same_day_cutoff VARCHAR(80) NOT NULL,
  integrations_json JSON NOT NULL,
  summary TEXT NOT NULL,
  source_url TEXT NOT NULL,
  source_name VARCHAR(255) NOT NULL,
  archive_id VARCHAR(64) NULL,
  updated_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS service_prices (
  id VARCHAR(64) PRIMARY KEY,
  provider_id VARCHAR(64) NOT NULL,
  service_type VARCHAR(64) NOT NULL,
  service_label VARCHAR(255) NOT NULL,
  unit VARCHAR(80) NOT NULL,
  price_eur DECIMAL(10, 2) NOT NULL,
  notes TEXT NOT NULL,
  source_url TEXT NOT NULL,
  source_name VARCHAR(255) NOT NULL,
  archive_id VARCHAR(64) NULL,
  updated_at DATETIME NOT NULL,
  INDEX idx_prices_provider (provider_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS shipping_rates (
  id VARCHAR(64) PRIMARY KEY,
  provider_id VARCHAR(64) NOT NULL,
  destination_country VARCHAR(12) NOT NULL,
  destination_label VARCHAR(80) NOT NULL,
  carrier VARCHAR(120) NOT NULL,
  delivery_type VARCHAR(16) NOT NULL DEFAULT 'home',
  price_up_to_1kg_eur DECIMAL(10, 2) NOT NULL,
  price_up_to_2kg_eur DECIMAL(10, 2) NOT NULL,
  price_up_to_5kg_eur DECIMAL(10, 2) NOT NULL,
  price_up_to_10kg_eur DECIMAL(10, 2) NOT NULL,
  cod_fee_eur DECIMAL(10, 2) NULL,
  fuel_surcharge_pct DECIMAL(5, 2) NOT NULL DEFAULT 0,
  transit_days VARCHAR(32) NOT NULL,
  notes TEXT NOT NULL,
  source_name VARCHAR(255) NOT NULL,
  source_url TEXT NOT NULL,
  archive_id VARCHAR(64) NULL,
  updated_at DATETIME NOT NULL,
  INDEX idx_shipping_country (destination_country),
  INDEX idx_shipping_provider (provider_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS hidden_fees (
  id VARCHAR(64) PRIMARY KEY,
  provider_id VARCHAR(64) NOT NULL,
  fee_name VARCHAR(255) NOT NULL,
  category VARCHAR(120) NOT NULL,
  estimated_eur VARCHAR(120) NOT NULL,
  billing_trigger VARCHAR(255) NOT NULL,
  severity VARCHAR(16) NOT NULL,
  notes TEXT NOT NULL,
  source_url TEXT NOT NULL,
  source_name VARCHAR(255) NOT NULL,
  archive_id VARCHAR(64) NULL,
  updated_at DATETIME NOT NULL,
  INDEX idx_fees_provider (provider_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS reviews (
  id VARCHAR(64) PRIMARY KEY,
  provider_id VARCHAR(64) NOT NULL,
  platform VARCHAR(120) NOT NULL,
  rating DECIMAL(3, 2) NOT NULL,
  review_count INT NOT NULL DEFAULT 0,
  summary TEXT NOT NULL,
  pros TEXT NOT NULL,
  cons TEXT NOT NULL,
  sentiment VARCHAR(24) NOT NULL,
  published_date VARCHAR(32) NOT NULL,
  source_url TEXT NOT NULL,
  archive_id VARCHAR(64) NULL,
  updated_at DATETIME NOT NULL,
  INDEX idx_reviews_provider (provider_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS news_items (
  id VARCHAR(64) PRIMARY KEY,
  provider_id VARCHAR(64) NULL,
  provider_name VARCHAR(255) NOT NULL,
  title VARCHAR(500) NOT NULL,
  title_en VARCHAR(500) NULL,
  title_original VARCHAR(500) NULL,
  category VARCHAR(32) NOT NULL,
  language VARCHAR(16) NOT NULL DEFAULT 'EN',
  summary TEXT NOT NULL,
  summary_en TEXT NULL,
  summary_original TEXT NULL,
  key_facts_json JSON NOT NULL,
  key_facts_en_json JSON NULL,
  published_date VARCHAR(32) NOT NULL,
  source_name VARCHAR(255) NOT NULL,
  source_url TEXT NOT NULL,
  archive_id VARCHAR(64) NULL,
  updated_at DATETIME NOT NULL,
  INDEX idx_news_category (category),
  INDEX idx_news_provider (provider_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS contacts (
  id VARCHAR(64) PRIMARY KEY,
  provider_id VARCHAR(64) NOT NULL,
  full_name VARCHAR(255) NOT NULL,
  position VARCHAR(255) NOT NULL,
  department VARCHAR(120) NOT NULL,
  email VARCHAR(255) NOT NULL,
  phone VARCHAR(80) NOT NULL,
  linkedin_url TEXT NOT NULL,
  location VARCHAR(120) NOT NULL,
  source_url TEXT NOT NULL,
  source_name VARCHAR(255) NOT NULL,
  archive_id VARCHAR(64) NULL,
  updated_at DATETIME NOT NULL,
  INDEX idx_contacts_provider (provider_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS financials (
  id VARCHAR(64) PRIMARY KEY,
  provider_id VARCHAR(64) NOT NULL,
  fiscal_year INT NOT NULL,
  revenue_eur_m DECIMAL(12, 2) NOT NULL,
  ebitda_eur_m DECIMAL(12, 2) NULL,
  net_profit_eur_m DECIMAL(12, 2) NULL,
  yoy_growth_pct DECIMAL(6, 2) NULL,
  employees INT NULL,
  annual_parcels_m DECIMAL(10, 2) NULL,
  report_title VARCHAR(350) NOT NULL,
  source_name VARCHAR(255) NOT NULL,
  source_url TEXT NOT NULL,
  archive_id VARCHAR(64) NULL,
  updated_at DATETIME NOT NULL,
  INDEX idx_financials_provider (provider_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS clients (
  id VARCHAR(64) PRIMARY KEY,
  provider_id VARCHAR(64) NOT NULL,
  client_name VARCHAR(255) NOT NULL,
  industry VARCHAR(120) NOT NULL,
  country VARCHAR(80) NOT NULL,
  since_date VARCHAR(32) NOT NULL,
  until_date VARCHAR(32) NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'active',
  verification_note TEXT NOT NULL,
  last_verified_at DATETIME NULL,
  services_json JSON NOT NULL,
  client_revenue_eur_m DECIMAL(12, 2) NULL,
  annual_parcels INT NULL,
  annual_units INT NULL,
  sku_count INT NULL,
  notes TEXT NOT NULL,
  source_name VARCHAR(255) NOT NULL,
  source_url TEXT NOT NULL,
  archive_id VARCHAR(64) NULL,
  updated_at DATETIME NOT NULL,
  INDEX idx_clients_provider (provider_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS monitored_sources (
  id VARCHAR(64) PRIMARY KEY,
  provider_id VARCHAR(64) NULL,
  provider_name VARCHAR(255) NOT NULL,
  name VARCHAR(255) NOT NULL,
  url TEXT NOT NULL,
  source_type VARCHAR(32) NOT NULL,
  language VARCHAR(16) NOT NULL DEFAULT 'EN',
  region VARCHAR(64) NOT NULL DEFAULT 'EU',
  check_frequency VARCHAR(16) NOT NULL DEFAULT 'daily',
  active TINYINT(1) NOT NULL DEFAULT 1,
  last_checked_at DATETIME NULL,
  last_status VARCHAR(24) NOT NULL DEFAULT 'pending',
  last_http_code INT NULL,
  last_archive_id VARCHAR(64) NULL,
  items_extracted INT NOT NULL DEFAULT 0,
  notes TEXT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS search_queries (
  id VARCHAR(64) PRIMARY KEY,
  query VARCHAR(500) NOT NULL,
  language VARCHAR(16) NOT NULL DEFAULT 'EN',
  region VARCHAR(64) NOT NULL DEFAULT 'Global / EU',
  scope VARCHAR(32) NOT NULL DEFAULT 'discover_providers',
  auto_add_providers TINYINT(1) NOT NULL DEFAULT 1,
  active TINYINT(1) NOT NULL DEFAULT 1,
  last_run_at DATETIME NULL,
  last_status VARCHAR(24) NOT NULL DEFAULT 'pending',
  providers_discovered INT NOT NULL DEFAULT 0,
  sources_discovered INT NOT NULL DEFAULT 0,
  news_discovered INT NOT NULL DEFAULT 0,
  contacts_discovered INT NOT NULL DEFAULT 0,
  notes TEXT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS change_history (
  id VARCHAR(64) PRIMARY KEY,
  entity_type VARCHAR(32) NOT NULL,
  entity_id VARCHAR(64) NOT NULL,
  provider_id VARCHAR(64) NULL,
  provider_name VARCHAR(255) NOT NULL,
  action VARCHAR(24) NOT NULL,
  field_name VARCHAR(120) NOT NULL,
  old_value TEXT NOT NULL,
  new_value TEXT NOT NULL,
  summary TEXT NOT NULL,
  source_url TEXT NOT NULL,
  archive_id VARCHAR(64) NULL,
  changed_at DATETIME NOT NULL,
  INDEX idx_history_changed (changed_at),
  INDEX idx_history_entity (entity_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS weekly_reports (
  id VARCHAR(64) PRIMARY KEY,
  week_label VARCHAR(64) NOT NULL,
  period_start VARCHAR(32) NOT NULL,
  period_end VARCHAR(32) NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  byte_size INT NOT NULL DEFAULT 0,
  summary_highlights_json JSON NOT NULL,
  generated_by VARCHAR(24) NOT NULL DEFAULT 'manual',
  created_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS app_users (
  id VARCHAR(64) PRIMARY KEY,
  username VARCHAR(120) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role VARCHAR(32) NOT NULL DEFAULT 'admin',
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS auth_sessions (
  id VARCHAR(64) PRIMARY KEY,
  user_id VARCHAR(64) NOT NULL,
  refresh_token_hash CHAR(64) NOT NULL,
  last_activity_at DATETIME NOT NULL,
  expires_at DATETIME NOT NULL,
  revoked TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL,
  INDEX idx_sessions_user (user_id),
  INDEX idx_sessions_token (refresh_token_hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS app_meta (
  meta_key VARCHAR(64) PRIMARY KEY,
  meta_value VARCHAR(255) NOT NULL,
  updated_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS price_list_versions (
  id VARCHAR(64) PRIMARY KEY,
  provider_id VARCHAR(64) NOT NULL,
  version_number INT NOT NULL,
  version_label VARCHAR(120) NOT NULL,
  effective_date VARCHAR(32) NOT NULL,
  source_url TEXT NOT NULL,
  source_name VARCHAR(255) NOT NULL,
  archive_id VARCHAR(64) NULL,
  items_json JSON NOT NULL,
  diffs_json JSON NOT NULL,
  change_summary TEXT NOT NULL,
  created_at DATETIME NOT NULL,
  INDEX idx_plv_provider (provider_id, version_number)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;

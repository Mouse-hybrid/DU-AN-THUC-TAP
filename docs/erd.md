# ERD — POS System (Release 1)

> File sinh tự động bởi `scripts/generate_erd.py` từ `app/db/models.py`. Không sửa tay — sửa model rồi chạy lại script.

```mermaid
erDiagram
    "outlet" ||--o{ "table_area" : "outlet_id"
    "outlet" ||--o{ "restaurant_table" : "outlet_id"
    "table_area" ||--o{ "restaurant_table" : "area_id"
    "restaurant_table" ||--o{ "restaurant_table" : "merged_into_table_id"
    "restaurant_table" ||--o{ "table_session" : "table_id"
    "staff" ||--o{ "table_session" : "opened_by_staff_id"
    "outlet" ||--o{ "kitchen_station" : "outlet_id"
    "outlet" ||--o{ "menu_category" : "outlet_id"
    "outlet" ||--o{ "menu_item" : "outlet_id"
    "kitchen_station" ||--o{ "menu_item" : "station_id"
    "menu_category" ||--o{ "menu_item" : "category_id"
    "menu_item" ||--o{ "modifier_group" : "menu_item_id"
    "modifier_group" ||--o{ "modifier_option" : "group_id"
    "table_session" ||--o{ "order" : "table_session_id"
    "staff" ||--o{ "order" : "created_by_staff_id"
    "customer" ||--o{ "order" : "customer_id"
    "order" ||--o{ "order_item" : "order_id"
    "menu_item" ||--o{ "order_item" : "menu_item_id"
    "order_item" ||--o{ "order_item_modifier" : "order_item_id"
    "modifier_option" ||--o{ "order_item_modifier" : "option_id"
    "order" ||--o{ "order_version" : "order_id"
    "staff" ||--o{ "order_version" : "created_by_staff_id"
    "order_item" ||--o{ "kitchen_queue" : "order_item_id"
    "kitchen_station" ||--o{ "kitchen_queue" : "station_id"
    "outlet" ||--o{ "customer" : "outlet_id"
    "outlet" ||--o{ "loyalty_rule" : "outlet_id"
    "staff" ||--o{ "loyalty_rule" : "created_by_staff_id"
    "customer" ||--o{ "points_ledger" : "customer_id"
    "order" ||--o{ "points_ledger" : "order_id"
    "staff" ||--o{ "points_ledger" : "staff_id"
    "outlet" ||--o{ "reward" : "outlet_id"
    "order" ||--o{ "order_reward" : "order_id"
    "reward" ||--o{ "order_reward" : "reward_id"
    "customer" ||--o{ "order_reward" : "customer_id"
    "staff" ||--o{ "order_reward" : "applied_by_staff_id"
    "order" ||--o{ "payment" : "order_id"
    "outlet" ||--o{ "payment" : "outlet_id"
    "staff" ||--o{ "payment" : "created_by_staff_id"
    "staff" ||--o{ "payment" : "cancelled_by_staff_id"
    "payment" ||--o{ "payment_refund" : "payment_id"
    "order" ||--o{ "payment_refund" : "order_id"
    "staff" ||--o{ "payment_refund" : "created_by_staff_id"
    "outlet" ||--o{ "staff" : "outlet_id"
    "outlet" ||--o{ "role_permission_override" : "outlet_id"
    "staff" ||--o{ "role_permission_override" : "updated_by_staff_id"
    "order" ||--o{ "e_invoice" : "order_id"
    "outlet" ||--o{ "e_invoice" : "outlet_id"
    "outlet" ||--o{ "approval_grant" : "outlet_id"
    "staff" ||--o{ "approval_grant" : "requested_by"
    "staff" ||--o{ "approval_grant" : "approved_by"
    "outlet" {
        uuid id PK
        str name
        str address
        bool is_active
        str qr_send_mode
        text vat_rate
        bool prices_include_vat
        text service_charge_rate
        datetime created_at
        datetime updated_at
    }
    "table_area" {
        uuid id PK
        uuid outlet_id FK
        str name
        int sort_order
        bool is_active
        str decor
        int cols
        int rows
    }
    "restaurant_table" {
        uuid id PK
        uuid outlet_id FK
        str code
        int seats
        str status
        uuid area_id FK
        uuid merged_into_table_id FK
        int pos_x
        int pos_y
        bool rotated
        str shape
        bool is_active
        datetime created_at
        datetime updated_at
    }
    "table_session" {
        uuid id PK
        uuid table_id FK
        str status
        int guest_count
        uuid opened_by_staff_id FK
        datetime opened_at
        datetime closed_at
        str qr_session_token
        datetime qr_expires_at
        str pending_member_phone
        int qr_member_attempts
    }
    "kitchen_station" {
        uuid id PK
        uuid outlet_id FK
        str name
        bool is_active
    }
    "menu_category" {
        uuid id PK
        uuid outlet_id FK
        str name
        int sort_order
        bool is_active
    }
    "menu_item" {
        uuid id PK
        uuid outlet_id FK
        uuid station_id FK
        uuid category_id FK
        str name
        numeric price
        bool is_available
        str image_url
        str description
        int prep_minutes
        str course
        datetime created_at
        datetime updated_at
    }
    "modifier_group" {
        uuid id PK
        uuid menu_item_id FK
        str name
        int min_select
        int max_select
        int sort_order
        bool is_active
    }
    "modifier_option" {
        uuid id PK
        uuid group_id FK
        str name
        numeric price_delta
        bool is_available
        int sort_order
    }
    "order" {
        uuid id PK
        uuid table_session_id FK
        str status
        int current_version
        uuid created_by_staff_id FK
        uuid customer_id FK
        text vat_rate_applied
        bool prices_include_vat_applied
        text service_charge_rate_applied
        text service_charge
        text tax_total
        datetime paid_at
        datetime created_at
        datetime updated_at
    }
    "order_item" {
        uuid id PK
        uuid order_id FK
        uuid menu_item_id FK
        str status
        int quantity
        numeric unit_price
        str note
        str source
        str priority
        datetime created_at
        datetime updated_at
    }
    "order_item_modifier" {
        uuid id PK
        uuid order_item_id FK
        uuid option_id FK
        str group_name
        str option_name
        numeric price_delta
    }
    "order_version" {
        uuid id PK
        uuid order_id FK
        int version_number
        str snapshot
        uuid created_by_staff_id FK
        str device_id
        datetime created_at
    }
    "kitchen_queue" {
        uuid id PK
        uuid order_item_id FK
        uuid station_id FK
        str status
        datetime queued_at
        datetime started_at
        datetime done_at
        int prep_minutes
    }
    "customer" {
        uuid id PK
        uuid outlet_id FK
        str phone
        str full_name
        str member_code
        int points_balance
        bool is_active
        datetime consent_at
        datetime created_at
        datetime updated_at
    }
    "loyalty_rule" {
        uuid id PK
        uuid outlet_id FK
        int version
        numeric earn_amount_per_point
        numeric redeem_value_per_point
        int max_redeem_percent
        int points_expire_days
        uuid created_by_staff_id FK
        datetime created_at
    }
    "points_ledger" {
        uuid id PK
        uuid customer_id FK
        str entry_type
        int points
        int balance_after
        uuid order_id FK
        int rule_version
        str reason
        uuid staff_id FK
        datetime expires_at
        datetime created_at
    }
    "reward" {
        uuid id PK
        uuid outlet_id FK
        str name
        str reward_type
        numeric value
        numeric min_order_amount
        numeric max_discount
        datetime valid_from
        datetime valid_to
        int max_uses
        int used_count
        bool is_active
        datetime created_at
        datetime updated_at
    }
    "order_reward" {
        uuid id PK
        uuid order_id FK
        uuid reward_id FK
        uuid customer_id FK
        str reward_name
        str reward_type
        int points_requested
        int rule_version
        str override_reason
        numeric discount_amount
        int points_used
        str status
        uuid applied_by_staff_id FK
        datetime created_at
        datetime updated_at
    }
    "payment" {
        uuid id PK
        uuid order_id FK
        uuid outlet_id FK
        str method
        numeric amount
        str status
        numeric refunded_amount
        numeric cash_received
        numeric change_due
        str provider_ref
        str note
        uuid created_by_staff_id FK
        uuid cancelled_by_staff_id FK
        str cancel_reason
        str payment_url
        datetime expires_at
        str vnp_create_date
        str provider_txn_no
        str provider_code
        datetime provider_paid_at
        datetime last_checked_at
        datetime created_at
        datetime updated_at
    }
    "payment_refund" {
        uuid id PK
        uuid payment_id FK
        uuid order_id FK
        numeric amount
        str reason
        uuid created_by_staff_id FK
        datetime created_at
    }
    "staff" {
        uuid id PK
        uuid outlet_id FK
        str username
        str password_hash
        str full_name
        str role
        bool is_active
        str pin_hash
        int failed_login_count
        datetime login_locked_until
        int failed_pin_count
        datetime pin_locked_until
        int token_version
        datetime created_at
        datetime updated_at
    }
    "role_permission_override" {
        uuid id PK
        uuid outlet_id FK
        str permission
        str role
        bool allowed
        uuid updated_by_staff_id FK
        datetime updated_at
    }
    "audit_log" {
        uuid id PK
        uuid outlet_id
        uuid staff_id
        str action
        str entity_type
        str entity_id
        str payload
        datetime created_at
    }
    "idempotency_key" {
        uuid id PK
        str key
        str endpoint
        str request_hash
        int response_status
        str response_body
        datetime created_at
    }
    "e_invoice" {
        uuid id PK
        uuid order_id FK
        uuid outlet_id FK
        str status
        str buyer_tax_code
        str buyer_name
        str buyer_address
        str buyer_email
        int attempts
        datetime next_attempt_at
        str last_error
        str provider
        str provider_invoice_no
        str provider_lookup_code
        datetime issued_at
        datetime created_at
        datetime updated_at
    }
    "approval_grant" {
        uuid id PK
        uuid outlet_id FK
        str token_hash
        str action
        uuid entity_id
        uuid requested_by FK
        uuid approved_by FK
        datetime expires_at
        datetime used_at
        datetime created_at
    }
```

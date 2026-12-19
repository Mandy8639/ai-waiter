/**
 * Hand-written database types, matching supabase/migrations/ exactly.
 *
 * Normally these come from `supabase gen types typescript --linked`, run
 * against a live project. That command needs a linked Supabase project
 * (network access to it), which isn't available while developing this
 * batch — so this file is maintained by hand instead, mirroring the actual
 * migrations table-for-table. Once a project is linked, regenerate this
 * file with the real command and this comment (and the hand-maintenance
 * burden) goes away.
 *
 * Shape matches `supabase gen types` output so a future codegen run is a
 * drop-in replacement, not a rewrite of every call site.
 */

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export interface Database {
  public: {
    Tables: {
      restaurants: {
        Row: {
          id: string;
          name: string;
          slug: string;
          description: string | null;
          logo_url: string | null;
          cover_image_url: string | null;
          phone: string | null;
          address: string | null;
          city: string | null;
          state: string | null;
          postal_code: string | null;
          country: string | null;
          timezone: string;
          currency: string;
          tax_rate: number;
          service_charge: number;
          gstin: string | null;
          gst_inclusive: boolean;
          basic_mode: boolean;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          slug: string;
          description?: string | null;
          logo_url?: string | null;
          cover_image_url?: string | null;
          phone?: string | null;
          address?: string | null;
          city?: string | null;
          state?: string | null;
          postal_code?: string | null;
          country?: string | null;
          timezone?: string;
          currency?: string;
          tax_rate?: number;
          service_charge?: number;
          gstin?: string | null;
          gst_inclusive?: boolean;
          basic_mode?: boolean;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["restaurants"]["Insert"]>;
        Relationships: [];
      };
      restaurant_users: {
        Row: {
          id: string;
          restaurant_id: string;
          user_id: string;
          role: "owner" | "manager" | "kitchen" | "staff";
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          restaurant_id: string;
          user_id: string;
          role: "owner" | "manager" | "kitchen" | "staff";
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["restaurant_users"]["Insert"]
        >;
        Relationships: [];
      };
      restaurant_settings: {
        Row: {
          id: string;
          restaurant_id: string;
          accepting_orders: boolean;
          allow_customer_notes: boolean;
          allow_ai_recommendations: boolean;
          allow_upselling: boolean;
          max_order_items: number;
          payment_timing: "at_order" | "at_end";
          accept_card: boolean;
          accept_cash: boolean;
          accept_card_terminal: boolean;
          orders_paused_until: string | null;
          busy_extra_minutes: number;
          busy_until: string | null;
          tipping_enabled: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          restaurant_id: string;
          accepting_orders?: boolean;
          allow_customer_notes?: boolean;
          allow_ai_recommendations?: boolean;
          allow_upselling?: boolean;
          max_order_items?: number;
          payment_timing?: "at_order" | "at_end";
          accept_card?: boolean;
          accept_cash?: boolean;
          accept_card_terminal?: boolean;
          orders_paused_until?: string | null;
          busy_extra_minutes?: number;
          busy_until?: string | null;
          tipping_enabled?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["restaurant_settings"]["Insert"]
        >;
        Relationships: [];
      };
      tables: {
        Row: {
          id: string;
          restaurant_id: string;
          table_number: string;
          display_name: string | null;
          is_active: boolean;
          public_token: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          restaurant_id: string;
          table_number: string;
          display_name?: string | null;
          is_active?: boolean;
          public_token?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["tables"]["Insert"]>;
        Relationships: [];
      };
      categories: {
        Row: {
          id: string;
          restaurant_id: string;
          name: string;
          description: string | null;
          display_order: number;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          restaurant_id: string;
          name: string;
          description?: string | null;
          display_order?: number;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["categories"]["Insert"]>;
        Relationships: [];
      };
      menu_imports: {
        Row: {
          id: string;
          restaurant_id: string;
          created_by: string | null;
          status: "uploaded" | "extracting" | "review" | "committed" | "failed";
          source_paths: string[];
          extraction_model: string | null;
          error: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          restaurant_id: string;
          created_by?: string | null;
          status?:
            "uploaded" | "extracting" | "review" | "committed" | "failed";
          source_paths?: string[];
          extraction_model?: string | null;
          error?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["menu_imports"]["Insert"]>;
        Relationships: [];
      };
      menu_import_items: {
        Row: {
          id: string;
          import_id: string;
          restaurant_id: string;
          category_name: string;
          name: string;
          /** null means the menu stated no price — never coerce this to 0. */
          price: number | null;
          include: boolean;
          display_order: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          import_id: string;
          restaurant_id: string;
          category_name: string;
          name: string;
          price?: number | null;
          include?: boolean;
          display_order?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["menu_import_items"]["Insert"]
        >;
        Relationships: [];
      };
      menu_items: {
        Row: {
          id: string;
          restaurant_id: string;
          category_id: string;
          name: string;
          slug: string;
          description: string | null;
          price: number;
          image_url: string | null;
          is_available: boolean;
          is_vegetarian: boolean;
          is_vegan: boolean;
          is_spicy: boolean;
          spice_level: "none" | "mild" | "medium" | "hot" | "very_hot" | null;
          contains_nuts: boolean;
          contains_dairy: boolean;
          contains_gluten: boolean;
          preparation_time: number | null;
          /** Plain-language "how many people does this feed?", or null. Free text, not a number, on purpose. */
          portion_note: string | null;
          /** 'ai_draft' means spice_level was guessed from the dish name and nobody has confirmed it. */
          spice_level_source: "restaurant" | "ai_draft";
          /** What the restaurant's POS calls this item, or null. */
          external_id: string | null;
          /** 'ai_draft' means the description/prep time were generated and not yet reviewed. */
          details_source: "restaurant" | "ai_draft";
          display_order: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          restaurant_id: string;
          category_id: string;
          name: string;
          slug: string;
          description?: string | null;
          price: number;
          image_url?: string | null;
          is_available?: boolean;
          is_vegetarian?: boolean;
          is_vegan?: boolean;
          is_spicy?: boolean;
          spice_level?: "none" | "mild" | "medium" | "hot" | "very_hot" | null;
          contains_nuts?: boolean;
          contains_dairy?: boolean;
          contains_gluten?: boolean;
          preparation_time?: number | null;
          portion_note?: string | null;
          spice_level_source?: "restaurant" | "ai_draft";
          external_id?: string | null;
          details_source?: "restaurant" | "ai_draft";
          display_order?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["menu_items"]["Insert"]>;
        Relationships: [];
      };
      restaurant_pos_integrations: {
        Row: {
          id: string;
          restaurant_id: string;
          provider: string;
          external_location_id: string | null;
          /** The NAME of a secret, never a secret. */
          credentials_ref: string | null;
          is_enabled: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          restaurant_id: string;
          provider: string;
          external_location_id?: string | null;
          credentials_ref?: string | null;
          is_enabled?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["restaurant_pos_integrations"]["Insert"]
        >;
        Relationships: [];
      };
      pos_outbox: {
        Row: {
          id: string;
          restaurant_id: string;
          order_id: string;
          event_type: "order.created";
          status: "pending" | "delivered" | "failed" | "abandoned";
          attempts: number;
          last_error: string | null;
          next_attempt_at: string;
          delivered_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          restaurant_id: string;
          order_id: string;
          event_type: "order.created";
          status?: "pending" | "delivered" | "failed" | "abandoned";
          attempts?: number;
          last_error?: string | null;
          next_attempt_at?: string;
          delivered_at?: string | null;
          created_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["pos_outbox"]["Insert"]>;
        Relationships: [];
      };
      menu_item_modifiers: {
        Row: {
          id: string;
          restaurant_id: string;
          menu_item_id: string;
          name: string;
          description: string | null;
          is_required: boolean;
          min_selections: number;
          max_selections: number;
          display_order: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          restaurant_id: string;
          menu_item_id: string;
          name: string;
          description?: string | null;
          is_required?: boolean;
          min_selections?: number;
          max_selections?: number;
          display_order?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["menu_item_modifiers"]["Insert"]
        >;
        Relationships: [];
      };
      modifier_options: {
        Row: {
          id: string;
          modifier_id: string;
          name: string;
          price_adjustment: number;
          is_available: boolean;
          display_order: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          modifier_id: string;
          name: string;
          price_adjustment?: number;
          is_available?: boolean;
          display_order?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["modifier_options"]["Insert"]
        >;
        Relationships: [];
      };
      ingredients: {
        Row: {
          id: string;
          restaurant_id: string;
          name: string;
          description: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          restaurant_id: string;
          name: string;
          description?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["ingredients"]["Insert"]>;
        Relationships: [];
      };
      menu_item_ingredients: {
        Row: {
          id: string;
          restaurant_id: string;
          menu_item_id: string;
          ingredient_id: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          restaurant_id: string;
          menu_item_id: string;
          ingredient_id: string;
          created_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["menu_item_ingredients"]["Insert"]
        >;
        Relationships: [];
      };
      allergens: {
        Row: {
          id: string;
          restaurant_id: string;
          name: string;
          description: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          restaurant_id: string;
          name: string;
          description?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["allergens"]["Insert"]>;
        Relationships: [];
      };
      menu_item_allergens: {
        Row: {
          id: string;
          restaurant_id: string;
          menu_item_id: string;
          allergen_id: string;
          /** NULL means an unconfirmed suggestion — never show it to a diner. */
          confirmed_at: string | null;
          confirmed_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          restaurant_id: string;
          confirmed_at?: string | null;
          confirmed_by?: string | null;
          menu_item_id: string;
          allergen_id: string;
          created_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["menu_item_allergens"]["Insert"]
        >;
        Relationships: [];
      };
      customer_sessions: {
        Row: {
          id: string;
          restaurant_id: string;
          table_id: string;
          user_id: string;
          session_token: string;
          status: "active" | "expired" | "closed";
          started_at: string;
          last_active_at: string;
          expires_at: string;
        };
        Insert: {
          id?: string;
          restaurant_id: string;
          table_id: string;
          user_id: string;
          session_token?: string;
          status?: "active" | "expired" | "closed";
          started_at?: string;
          last_active_at?: string;
          expires_at: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["customer_sessions"]["Insert"]
        >;
        Relationships: [];
      };
      carts: {
        Row: {
          id: string;
          customer_session_id: string;
          restaurant_id: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          customer_session_id: string;
          restaurant_id: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["carts"]["Insert"]>;
        Relationships: [];
      };
      cart_items: {
        Row: {
          id: string;
          cart_id: string;
          restaurant_id: string;
          menu_item_id: string;
          quantity: number;
          unit_price: number;
          modifiers_price: number;
          line_total: number;
          /** How this diner wants THIS line cooked. Not the dish's own spice_level. */
          spice_preference:
            "none" | "mild" | "medium" | "hot" | "very_hot" | null;
          /** Free-text request for this line, e.g. "no onions". Max 200 chars. */
          notes: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          cart_id: string;
          restaurant_id: string;
          menu_item_id: string;
          quantity: number;
          unit_price: number;
          modifiers_price?: number;
          line_total: number;
          spice_preference?:
            "none" | "mild" | "medium" | "hot" | "very_hot" | null;
          notes?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["cart_items"]["Insert"]>;
        Relationships: [];
      };
      cart_item_modifiers: {
        Row: {
          id: string;
          cart_item_id: string;
          restaurant_id: string;
          modifier_id: string;
          modifier_option_id: string;
          name: string;
          price_adjustment: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          cart_item_id: string;
          restaurant_id: string;
          modifier_id: string;
          modifier_option_id: string;
          name: string;
          price_adjustment: number;
          created_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["cart_item_modifiers"]["Insert"]
        >;
        Relationships: [];
      };
      order_number_counters: {
        Row: {
          restaurant_id: string;
          last_number: number;
        };
        Insert: {
          restaurant_id: string;
          last_number?: number;
        };
        Update: Partial<
          Database["public"]["Tables"]["order_number_counters"]["Insert"]
        >;
        Relationships: [];
      };
      orders: {
        Row: {
          id: string;
          restaurant_id: string;
          table_id: string;
          customer_session_id: string;
          order_number: number;
          status:
            | "pending"
            | "confirmed"
            | "preparing"
            | "ready"
            | "served"
            | "cancelled";
          subtotal: number;
          tax: number;
          service_charge: number;
          total: number;
          currency: string;
          customer_note: string | null;
          idempotency_key: string;
          created_at: string;
          updated_at: string;
          confirmed_at: string | null;
          cancelled_at: string | null;
        };
        Insert: {
          id?: string;
          restaurant_id: string;
          table_id: string;
          customer_session_id: string;
          order_number: number;
          status?:
            | "pending"
            | "confirmed"
            | "preparing"
            | "ready"
            | "served"
            | "cancelled";
          subtotal?: number;
          tax?: number;
          service_charge?: number;
          total?: number;
          currency: string;
          customer_note?: string | null;
          idempotency_key: string;
          created_at?: string;
          updated_at?: string;
          confirmed_at?: string | null;
          cancelled_at?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["orders"]["Insert"]>;
        Relationships: [];
      };
      order_items: {
        Row: {
          id: string;
          restaurant_id: string;
          order_id: string;
          menu_item_id: string | null;
          item_name: string;
          quantity: number;
          unit_price: number;
          modifier_total: number;
          line_total: number;
          notes: string | null;
          /** The heat this diner asked for, captured at submission. */
          spice_preference:
            "none" | "mild" | "medium" | "hot" | "very_hot" | null;
          ticket_group_id: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          restaurant_id: string;
          order_id: string;
          menu_item_id?: string | null;
          item_name: string;
          quantity: number;
          unit_price: number;
          modifier_total?: number;
          line_total: number;
          notes?: string | null;
          ticket_group_id?: string | null;
          created_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["order_items"]["Insert"]>;
        Relationships: [];
      };
      order_ticket_groups: {
        Row: {
          id: string;
          restaurant_id: string;
          label: string | null;
          status: "pending" | "confirmed" | "preparing" | "ready" | "served";
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          restaurant_id: string;
          label?: string | null;
          status?: "pending" | "confirmed" | "preparing" | "ready" | "served";
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["order_ticket_groups"]["Insert"]
        >;
        Relationships: [];
      };
      platform_plans: {
        Row: {
          id: string;
          slug: string;
          name: string;
          monthly_price_cents: number;
          currency: string;
          fee_bps: number;
          is_default: boolean;
          /** Null for a free plan, and until setup-stripe-prices.ts has run. */
          stripe_price_id: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          slug: string;
          name: string;
          monthly_price_cents: number;
          currency?: string;
          fee_bps: number;
          is_default?: boolean;
          stripe_price_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["platform_plans"]["Insert"]
        >;
        Relationships: [];
      };
      restaurant_subscriptions: {
        Row: {
          restaurant_id: string;
          plan_id: string;
          stripe_customer_id: string;
          stripe_subscription_id: string;
          status: string;
          current_period_end: string | null;
          cancel_at_period_end: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          restaurant_id: string;
          plan_id: string;
          stripe_customer_id: string;
          stripe_subscription_id: string;
          status: string;
          current_period_end?: string | null;
          cancel_at_period_end?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["restaurant_subscriptions"]["Insert"]
        >;
        Relationships: [];
      };
      restaurant_plans: {
        Row: {
          restaurant_id: string;
          plan_id: string;
          assigned_at: string;
          updated_at: string;
        };
        Insert: {
          restaurant_id: string;
          plan_id: string;
          assigned_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["restaurant_plans"]["Insert"]
        >;
        Relationships: [];
      };
      reservations: {
        Row: {
          id: string;
          restaurant_id: string;
          /** Null only for a pending customer request nobody has accepted yet. */
          table_id: string | null;
          customer_name: string;
          customer_phone: string;
          customer_email: string | null;
          party_size: number;
          reservation_time: string;
          status:
            | "pending"
            | "confirmed"
            | "seated"
            | "completed"
            | "cancelled"
            | "no_show";
          notes: string | null;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          restaurant_id: string;
          /** Null only for a pending customer request nobody has accepted yet. */
          table_id: string | null;
          customer_name: string;
          customer_phone: string;
          customer_email?: string | null;
          party_size: number;
          reservation_time: string;
          status?:
            | "pending"
            | "confirmed"
            | "seated"
            | "completed"
            | "cancelled"
            | "no_show";
          notes?: string | null;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["reservations"]["Insert"]>;
        Relationships: [];
      };
      restaurant_payment_accounts: {
        Row: {
          id: string;
          restaurant_id: string;
          stripe_account_id: string;
          charges_enabled: boolean;
          payouts_enabled: boolean;
          details_submitted: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          restaurant_id: string;
          stripe_account_id: string;
          charges_enabled?: boolean;
          payouts_enabled?: boolean;
          details_submitted?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["restaurant_payment_accounts"]["Insert"]
        >;
        Relationships: [];
      };
      payment_orders: {
        Row: {
          payment_id: string;
          order_id: string;
          restaurant_id: string;
          amount: string;
        };
        Insert: {
          payment_id: string;
          order_id: string;
          restaurant_id: string;
          amount: string | number;
        };
        Update: Partial<
          Database["public"]["Tables"]["payment_orders"]["Insert"]
        >;
        Relationships: [];
      };
      order_payments: {
        Row: {
          id: string;
          restaurant_id: string;
          status: string;
          method: string;
          amount: string;
          tip_amount: string;
          /** Generated column (amount + tip_amount) — never written directly. */
          total_amount: string;
          currency: string;
          stripe_checkout_session_id: string | null;
          stripe_payment_intent_id: string | null;
          created_at: string;
          updated_at: string;
          paid_at: string | null;
          /** Added by 20260902100000_cash_payments.sql. A reversal keeps the row's amount and paid_at — it is a correction with an audit trail, not a deletion. */
          reversed_at: string | null;
          reversed_by: string | null;
          reversal_reason: string | null;
          /** The staff member who recorded a cash payment. Null for card, where Stripe is the actor rather than a person. */
          recorded_by: string | null;
        };
        Insert: {
          id?: string;
          restaurant_id: string;
          status?: string;
          method?: string;
          amount: string | number;
          tip_amount?: string | number;
          currency: string;
          stripe_checkout_session_id?: string | null;
          stripe_payment_intent_id?: string | null;
          created_at?: string;
          updated_at?: string;
          paid_at?: string | null;
          reversed_at?: string | null;
          reversed_by?: string | null;
          reversal_reason?: string | null;
          recorded_by?: string | null;
        };
        Update: Partial<
          Database["public"]["Tables"]["order_payments"]["Insert"]
        >;
        Relationships: [];
      };
      stripe_webhook_events: {
        Row: {
          stripe_event_id: string;
          event_type: string;
          received_at: string;
          processed_at: string | null;
        };
        Insert: {
          stripe_event_id: string;
          event_type: string;
          received_at?: string;
          processed_at?: string | null;
        };
        Update: Partial<
          Database["public"]["Tables"]["stripe_webhook_events"]["Insert"]
        >;
        Relationships: [];
      };
      order_item_modifiers: {
        Row: {
          id: string;
          restaurant_id: string;
          order_item_id: string;
          modifier_option_id: string | null;
          modifier_group_name: string;
          modifier_option_name: string;
          price_adjustment: number;
          quantity: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          restaurant_id: string;
          order_item_id: string;
          modifier_option_id?: string | null;
          modifier_group_name: string;
          modifier_option_name: string;
          price_adjustment: number;
          quantity?: number;
          created_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["order_item_modifiers"]["Insert"]
        >;
        Relationships: [];
      };
      order_status_history: {
        Row: {
          id: string;
          restaurant_id: string;
          order_id: string;
          previous_status:
            | "pending"
            | "confirmed"
            | "preparing"
            | "ready"
            | "served"
            | "cancelled"
            | null;
          status:
            | "pending"
            | "confirmed"
            | "preparing"
            | "ready"
            | "served"
            | "cancelled";
          actor_type:
            "customer" | "owner" | "manager" | "kitchen" | "staff" | "system";
          actor_id: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          restaurant_id: string;
          order_id: string;
          previous_status?:
            | "pending"
            | "confirmed"
            | "preparing"
            | "ready"
            | "served"
            | "cancelled"
            | null;
          status:
            | "pending"
            | "confirmed"
            | "preparing"
            | "ready"
            | "served"
            | "cancelled";
          actor_type:
            "customer" | "owner" | "manager" | "kitchen" | "staff" | "system";
          actor_id?: string | null;
          created_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["order_status_history"]["Insert"]
        >;
        Relationships: [];
      };
      ai_conversation_messages: {
        Row: {
          id: string;
          restaurant_id: string;
          customer_session_id: string;
          role: "user" | "assistant" | "tool";
          content: string;
          tool_name: string | null;
          tool_success: boolean | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          restaurant_id: string;
          customer_session_id: string;
          role: "user" | "assistant" | "tool";
          content: string;
          tool_name?: string | null;
          tool_success?: boolean | null;
          created_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["ai_conversation_messages"]["Insert"]
        >;
        Relationships: [];
      };
      audit_log: {
        Row: {
          id: string;
          seq: number;
          restaurant_id: string;
          table_name: string;
          row_id: string;
          operation: "INSERT" | "UPDATE" | "DELETE";
          actor_id: string | null;
          actor_role: string | null;
          old_data: Json | null;
          new_data: Json | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          seq?: number;
          restaurant_id: string;
          table_name: string;
          row_id: string;
          operation: "INSERT" | "UPDATE" | "DELETE";
          actor_id?: string | null;
          actor_role?: string | null;
          old_data?: Json | null;
          new_data?: Json | null;
          created_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["audit_log"]["Insert"]>;
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      confirm_menu_item_allergens: {
        Args: { p_menu_item_id: string; p_allergen_names: string[] };
        Returns: number;
      };
      confirmed_allergen_ids: {
        Args: { target_menu_item_id: string };
        Returns: string[];
      };
      commit_menu_import: {
        Args: { p_import_id: string };
        Returns: {
          categories_created: number;
          items_created: number;
        }[];
      };
      get_table_by_token: {
        Args: { p_public_token: string };
        Returns: {
          table_id: string;
          restaurant_id: string;
          restaurant_slug: string;
          table_number: string;
          display_name: string | null;
        }[];
      };
      submit_order: {
        Args: { p_idempotency_key: string; p_customer_note?: string | null };
        Returns: Database["public"]["Tables"]["orders"]["Row"];
      };
      transition_order_status: {
        Args: { p_order_id: string; p_target_status: string };
        Returns: Database["public"]["Tables"]["orders"]["Row"];
      };
      is_valid_order_status_transition: {
        Args: { from_status: string; to_status: string };
        Returns: boolean;
      };
      role_can_transition_order: {
        Args: { actor_role: string; from_status: string; to_status: string };
        Returns: boolean;
      };
      /** One order's table number and name, only to its own diner or the restaurant's staff. */
      get_order_table: {
        Args: { p_order_id: string };
        Returns: {
          table_number: string;
          display_name: string | null;
        }[];
      };
      get_public_order_settings: {
        Args: { target_restaurant_id: string };
        Returns: {
          accepting_orders: boolean;
          allow_customer_notes: boolean;
          allow_ai_recommendations: boolean;
          allow_upselling: boolean;
        }[];
      };
      /** Aggregate kitchen load ahead of one order — two integers, never a row. */
      get_kitchen_queue_ahead: {
        Args: { target_restaurant_id: string; placed_before: string };
        Returns: {
          orders_ahead: number;
          prep_minutes_ahead: number;
        }[];
      };
      order_belongs_to_caller: {
        Args: { target_order_id: string };
        Returns: boolean;
      };
      create_restaurant: {
        Args: {
          p_name: string;
          p_slug: string;
          p_description?: string | null;
          p_timezone?: string | null;
          p_currency?: string | null;
          p_country?: string | null;
        };
        Returns: Database["public"]["Tables"]["restaurants"]["Row"];
      };
      set_basic_mode: {
        Args: {
          p_restaurant_id: string;
          p_basic_mode: boolean;
        };
        Returns: undefined;
      };
      current_restaurant_role: {
        Args: { target_restaurant_id: string };
        Returns: string | null;
      };
      is_restaurant_member: {
        Args: { target_restaurant_id: string };
        Returns: boolean;
      };
      is_restaurant_manager_or_owner: {
        Args: { target_restaurant_id: string };
        Returns: boolean;
      };
      count_recent_sessions_for_table: {
        Args: { p_table_id: string; p_window_seconds: number };
        Returns: number;
      };
      count_recent_orders_for_session: {
        Args: { p_customer_session_id: string; p_window_seconds: number };
        Returns: number;
      };
      get_restaurant_staff: {
        Args: { target_restaurant_id: string };
        Returns: {
          id: string;
          user_id: string;
          email: string;
          role: "owner" | "manager" | "kitchen" | "staff";
          created_at: string;
        }[];
      };
      add_restaurant_staff_by_email: {
        Args: {
          target_restaurant_id: string;
          p_email: string;
          p_role: string;
        };
        Returns: string;
      };
      order_status_rank: {
        Args: { p_status: string };
        Returns: number | null;
      };
      recompute_order_status_from_groups: {
        Args: { p_order_id: string };
        Returns: undefined;
      };
      transition_ticket_group_status: {
        Args: { p_ticket_group_id: string; p_target_status: string };
        Returns: Database["public"]["Tables"]["order_ticket_groups"]["Row"];
      };
      split_order_into_tickets: {
        Args: { p_order_id: string; p_groups: Json };
        Returns: Database["public"]["Tables"]["order_ticket_groups"]["Row"][];
      };
      merge_orders_into_ticket: {
        Args: { p_order_ids: string[]; p_label: string | null };
        Returns: Database["public"]["Tables"]["order_ticket_groups"]["Row"];
      };
      is_valid_reservation_status_transition: {
        Args: { from_status: string; to_status: string };
        Returns: boolean;
      };
      create_reservation: {
        Args: {
          p_restaurant_id: string;
          p_table_id: string;
          p_customer_name: string;
          p_customer_phone: string;
          p_customer_email: string | null;
          p_party_size: number;
          p_reservation_time: string;
          p_notes: string | null;
        };
        Returns: Database["public"]["Tables"]["reservations"]["Row"];
      };
      request_reservation: {
        Args: {
          p_restaurant_id: string;
          p_customer_name: string;
          p_customer_phone: string;
          p_customer_email: string | null;
          p_party_size: number;
          p_reservation_time: string;
          p_notes: string | null;
        };
        /** A pending request with no table assigned. */
        Returns: Database["public"]["Tables"]["reservations"]["Row"];
      };
      confirm_reservation_request: {
        Args: {
          p_reservation_id: string;
          p_table_id: string;
        };
        Returns: Database["public"]["Tables"]["reservations"]["Row"];
      };
      count_recent_reservation_requests: {
        Args: {
          target_restaurant_id: string;
          window_minutes?: number;
        };
        Returns: number;
      };
      update_reservation_details: {
        Args: {
          p_reservation_id: string;
          p_customer_name: string;
          p_customer_phone: string;
          p_customer_email: string | null;
          p_party_size: number;
          p_notes: string | null;
        };
        Returns: Database["public"]["Tables"]["reservations"]["Row"];
      };
      transition_reservation_status: {
        Args: { p_reservation_id: string; p_target_status: string };
        Returns: Database["public"]["Tables"]["reservations"]["Row"];
      };
      link_restaurant_payment_account: {
        Args: { p_restaurant_id: string; p_stripe_account_id: string };
        Returns: Database["public"]["Tables"]["restaurant_payment_accounts"]["Row"];
      };
      sync_restaurant_payment_account_status: {
        Args: {
          p_restaurant_id: string;
          p_charges_enabled: boolean;
          p_payouts_enabled: boolean;
          p_details_submitted: boolean;
        };
        Returns: Database["public"]["Tables"]["restaurant_payment_accounts"]["Row"];
      };
      get_takings_summary: {
        Args: {
          target_restaurant_id: string;
          p_from: string;
          p_to: string;
        };
        Returns: {
          gross: string;
          refunded: string;
          refunds_pending: string;
          net: string;
          tips: string;
          payment_count: number;
          order_count: number;
          average_order_value: string;
        }[];
      };
      get_takings_by_method: {
        Args: {
          target_restaurant_id: string;
          p_from: string;
          p_to: string;
        };
        Returns: {
          method: string;
          payment_count: number;
          gross: string;
          refunded: string;
          net: string;
        }[];
      };
      get_payment_history: {
        Args: {
          target_restaurant_id: string;
          p_from: string;
          p_to: string;
          p_limit?: number;
          p_offset?: number;
        };
        Returns: {
          payment_id: string;
          created_at: string;
          paid_at: string | null;
          status: string;
          method: string;
          amount: string;
          tip_amount: string;
          total_amount: string;
          refunded: string;
          currency: string;
          order_numbers: number[];
          stripe_payment_intent_id: string | null;
          reversed_at: string | null;
        }[];
      };
      get_best_selling_items: {
        Args: {
          target_restaurant_id: string;
          p_from: string;
          p_to: string;
          p_limit?: number;
        };
        Returns: {
          item_name: string;
          quantity_sold: string;
          revenue: string;
          order_count: number;
        }[];
      };
      get_public_payment_settings: {
        Args: { target_restaurant_id: string };
        Returns: {
          can_take_card: boolean;
          tipping_enabled: boolean;
          provider: string;
        }[];
      };
      start_order_payment: {
        Args: {
          p_order_id: string;
          p_tip_amount?: number;
        };
        Returns: {
          payment_id: string;
          amount: string;
          tip_amount: string;
          total_amount: string;
          currency: string;
          stripe_account_id: string;
          provider: string;
        }[];
      };
      start_tab_payment: {
        Args: {
          p_tip_amount?: number;
        };
        Returns: {
          payment_id: string;
          amount: string;
          tip_amount: string;
          total_amount: string;
          currency: string;
          stripe_account_id: string;
          order_count: number;
          provider: string;
        }[];
      };
      attach_payment_checkout_session: {
        Args: {
          p_payment_id: string;
          p_checkout_session_id: string;
        };
        Returns: undefined;
      };
      mark_order_payment_succeeded: {
        Args: {
          p_checkout_session_id: string;
          p_payment_intent_id: string | null;
        };
        Returns: boolean;
      };
      payment_refunded_total: {
        Args: { p_payment_id: string };
        Returns: number;
      };
      start_refund: {
        Args: {
          p_payment_id: string;
          p_amount: number | null;
          p_reason: string;
        };
        Returns: {
          refund_id: string;
          amount: string;
          currency: string;
          provider: string;
          stripe_payment_intent_id: string;
          stripe_account_id: string;
          square_payment_id: string;
          restaurant_id: string;
          payment_total: string;
          razorpay_payment_id: string;
        }[];
      };
      get_razorpay_connection: {
        Args: { p_restaurant_id: string };
        Returns: {
          key_id: string;
          key_mode: string;
          created_at: string;
          updated_at: string;
        }[];
      };
      link_restaurant_razorpay_account: {
        Args: {
          p_restaurant_id: string;
          p_key_id: string;
          p_key_secret_enc: string;
          p_webhook_secret_enc: string;
        };
        Returns: {
          key_id: string;
          created_at: string;
          updated_at: string;
        }[];
      };
      unlink_restaurant_razorpay_account: {
        Args: { p_restaurant_id: string };
        Returns: boolean;
      };
      attach_refund_razorpay_id: {
        Args: {
          p_refund_id: string;
          p_razorpay_refund_id: string;
          p_status: string;
        };
        Returns: string;
      };
      mark_razorpay_refund_settled: {
        Args: { p_razorpay_refund_id: string; p_status: string };
        Returns: boolean;
      };
      attach_refund_stripe_id: {
        Args: {
          p_refund_id: string;
          p_stripe_refund_id: string;
          p_succeeded: boolean;
        };
        Returns: undefined;
      };
      mark_refund_settled: {
        Args: { p_stripe_refund_id: string; p_status: string };
        Returns: boolean;
      };
      cancel_pending_refund: {
        Args: { p_refund_id: string };
        Returns: boolean;
      };
      mark_order_payment_failed: {
        Args: {
          p_checkout_session_id: string;
          p_status: string;
        };
        Returns: boolean;
      };
      record_restaurant_subscription: {
        Args: {
          p_restaurant_id: string;
          p_plan_id: string;
          p_stripe_customer_id: string;
          p_stripe_subscription_id: string;
          p_status: string;
          p_current_period_end: string | null;
          p_cancel_at_period_end: boolean;
        };
        Returns: undefined;
      };
      platform_fee_minor_units: {
        Args: {
          p_restaurant_id: string;
          p_total_minor_units: number;
        };
        Returns: number;
      };
      platform_fee_for_payment: {
        Args: {
          p_payment_id: string;
          p_amount_minor_units: number;
        };
        /** Minor units. 0 for an unknown payment or an unpriced plan. */
        Returns: number;
      };
      pause_new_orders: {
        Args: { p_restaurant_id: string; p_minutes?: number | null };
        /** When the pause ends ('infinity' when until resumed). */
        Returns: string;
      };
      resume_new_orders: {
        Args: { p_restaurant_id: string };
        Returns: undefined;
      };
      set_kitchen_busy: {
        Args: {
          p_restaurant_id: string;
          p_extra_minutes: number;
          p_for_minutes?: number;
        };
        Returns: undefined;
      };
      get_kitchen_status: {
        Args: { target_restaurant_id: string };
        Returns: {
          orders_paused_until: string | null;
          busy_extra_minutes: number;
        }[];
      };
      set_menu_item_availability: {
        Args: { p_menu_item_id: string; p_available: boolean };
        Returns: undefined;
      };
      set_modifier_option_availability: {
        Args: { p_option_id: string; p_available: boolean };
        Returns: undefined;
      };
      record_in_person_payment: {
        Args: {
          p_order_ids: string[];
          p_method: "cash" | "card_terminal";
          p_tip_amount?: number;
        };
        /** The new payment's id. The amount is summed from the orders, never supplied by the caller. */
        Returns: string;
      };
      record_cash_payment: {
        Args: {
          p_order_ids: string[];
          p_tip_amount?: number;
        };
        /** The new payment's id. The amount is summed from the orders, never supplied by the caller. */
        Returns: string;
      };
      reverse_cash_payment: {
        Args: {
          p_payment_id: string;
          p_reason: string;
        };
        Returns: undefined;
      };
    };
    Enums: Record<string, never>;
  };
}

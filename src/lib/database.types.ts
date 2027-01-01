export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

type StylistClientRow = {
  id: string;
  business_id: string;
  name: string;
  email: string | null;
  phone: string | null;
  contact_preference: "none" | "email" | "phone" | "whatsapp";
  private_notes: string;
  booking_customer_id: string | null;
  created_at: string;
};

type ManualAppointmentRow = {
  id: string;
  business_id: string;
  client_id: string;
  service_id: string | null;
  service_name: string;
  starts_at: string;
  ends_at: string;
  timezone: string;
  buffer_minutes: number;
  occupied: unknown;
  status: "scheduled" | "cancelled" | "completed" | "no_show";
  price_cents: number;
  deposit_cents: number;
  external_paid_cents: number;
  created_at: string;
};

type StylistReminderRow = {
  business_id: string;
  enabled: boolean;
  preparation: string;
  washed_hair: boolean;
  dropoff_hours: number | null;
  cancellation_hours: number | null;
  late_minutes: number | null;
  balance_reminder: boolean;
};

export type Database = {
  public: {
    Tables: {
      stylist_reminder_settings: {
        Row: StylistReminderRow;
        Insert: StylistReminderRow;
        Update: Partial<Omit<StylistReminderRow, "business_id">>;
        ComputedFields: never;
        Relationships: [];
      };
      booking_windows: {
        Row: { business_id: string; advance_minutes: number; horizon_days: number };
        Insert: { business_id: string; advance_minutes: number; horizon_days: number };
        Update: { advance_minutes?: number; horizon_days?: number };
        ComputedFields: never;
        Relationships: [];
      };
      stylist_clients: {
        Row: StylistClientRow;
        Insert: Omit<StylistClientRow, "id" | "created_at" | "booking_customer_id">;
        Update: Partial<Omit<StylistClientRow, "id" | "business_id" | "created_at" | "booking_customer_id">>;
        ComputedFields: never;
        Relationships: [];
      };
      manual_appointments: {
        Row: ManualAppointmentRow;
        Insert: never;
        Update: never;
        ComputedFields: never;
        Relationships: [{
          foreignKeyName: "manual_appointments_business_id_client_id_fkey";
          columns: ["business_id", "client_id"];
          isOneToOne: false;
          referencedRelation: "stylist_clients";
          referencedColumns: ["business_id", "id"];
        }];
      };
      availability_exceptions: {
        Row: {
          business_id: string;
          closed: boolean;
          closes: number;
          id: string;
          local_date: string;
          opens: number;
        };
        ComputedFields: never;
        Insert: {
          business_id: string;
          closed: boolean;
          closes?: number;
          id?: string;
          local_date: string;
          opens?: number;
        };
        Update: {
          business_id?: string;
          closed?: boolean;
          closes?: number;
          id?: string;
          local_date?: string;
          opens?: number;
        };
        Relationships: [
          {
            foreignKeyName: "availability_exceptions_business_id_fkey";
            columns: ["business_id"];
            isOneToOne: false;
            referencedRelation: "businesses";
            referencedColumns: ["id"];
          },
        ];
      };
      availability_rules: {
        Row: {
          business_id: string;
          closes: number;
          id: string;
          opens: number;
          weekday: number;
        };
        ComputedFields: never;
        Insert: {
          business_id: string;
          closes: number;
          id?: string;
          opens: number;
          weekday: number;
        };
        Update: {
          business_id?: string;
          closes?: number;
          id?: string;
          opens?: number;
          weekday?: number;
        };
        Relationships: [
          {
            foreignKeyName: "availability_rules_business_id_fkey";
            columns: ["business_id"];
            isOneToOne: false;
            referencedRelation: "businesses";
            referencedColumns: ["id"];
          },
        ];
      };
      booking_addresses: {
        Row: {
          booking_id: string;
          exact_address: string;
        };
        ComputedFields: never;
        Insert: {
          booking_id: string;
          exact_address: string;
        };
        Update: {
          booking_id?: string;
          exact_address?: string;
        };
        Relationships: [
          {
            foreignKeyName: "booking_addresses_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: true;
            referencedRelation: "bookings";
            referencedColumns: ["id"];
          },
        ];
      };
      booking_events: {
        Row: {
          actor_id: string | null;
          created_at: string;
          id: string;
          kind: string;
          new_status: Database["public"]["Enums"]["booking_status"];
          old_status: Database["public"]["Enums"]["booking_status"] | null;
          quote_id: string | null;
          reason: string;
          request_id: string;
        };
        ComputedFields: never;
        Insert: {
          actor_id?: string | null;
          created_at?: string;
          id?: string;
          kind: string;
          new_status: Database["public"]["Enums"]["booking_status"];
          old_status?: Database["public"]["Enums"]["booking_status"] | null;
          quote_id?: string | null;
          reason?: string;
          request_id: string;
        };
        Update: {
          actor_id?: string | null;
          created_at?: string;
          id?: string;
          kind?: string;
          new_status?: Database["public"]["Enums"]["booking_status"];
          old_status?: Database["public"]["Enums"]["booking_status"] | null;
          quote_id?: string | null;
          reason?: string;
          request_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "booking_events_request_id_fkey";
            columns: ["request_id"];
            isOneToOne: false;
            referencedRelation: "booking_requests";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_events_request_id_quote_id_fkey";
            columns: ["request_id", "quote_id"];
            isOneToOne: false;
            referencedRelation: "booking_quotes";
            referencedColumns: ["request_id", "id"];
          },
        ];
      };
      booking_invites: {
        Row: {
          business_id: string;
          created_at: string;
          expires_at: string;
          id: string;
          redeemed_at: string | null;
          redeemed_by: string | null;
          revoked_at: string | null;
          token_hash: string;
        };
        ComputedFields: never;
        Insert: {
          business_id: string;
          created_at?: string;
          expires_at: string;
          id?: string;
          redeemed_at?: string | null;
          redeemed_by?: string | null;
          revoked_at?: string | null;
          token_hash: string;
        };
        Update: {
          business_id?: string;
          created_at?: string;
          expires_at?: string;
          id?: string;
          redeemed_at?: string | null;
          redeemed_by?: string | null;
          revoked_at?: string | null;
          token_hash?: string;
        };
        Relationships: [
          {
            foreignKeyName: "booking_invites_business_id_fkey";
            columns: ["business_id"];
            isOneToOne: false;
            referencedRelation: "businesses";
            referencedColumns: ["id"];
          },
        ];
      };
      booking_quotes: {
        Row: {
          buffer_minutes: number;
          cancellation_terms: string;
          created_at: string;
          currency: string;
          duration_minutes: number;
          expires_at: string;
          id: string;
          labor_cents: number;
          materials_cents: number;
          operation_id: string;
          request_id: string;
          selected_add_ons: Json;
          share_address: boolean;
          starts_at: string;
          timezone: string;
          total_cents: number | null;
          version: number;
        };
        ComputedFields: never;
        Insert: {
          buffer_minutes: number;
          cancellation_terms: string;
          created_at?: string;
          currency: string;
          duration_minutes: number;
          expires_at: string;
          id?: string;
          labor_cents: number;
          materials_cents: number;
          operation_id: string;
          request_id: string;
          share_address?: boolean;
          starts_at: string;
          timezone: string;
          total_cents?: never;
          version: number;
        };
        Update: {
          buffer_minutes?: number;
          cancellation_terms?: string;
          created_at?: string;
          currency?: string;
          duration_minutes?: number;
          expires_at?: string;
          id?: string;
          labor_cents?: number;
          materials_cents?: number;
          operation_id?: string;
          request_id?: string;
          share_address?: boolean;
          starts_at?: string;
          timezone?: string;
          total_cents?: never;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "booking_quotes_request_id_fkey";
            columns: ["request_id"];
            isOneToOne: false;
            referencedRelation: "booking_requests";
            referencedColumns: ["id"];
          },
        ];
      };
      booking_requests: {
        Row: {
          buffer_minutes: number;
          business_id: string;
          business_name: string;
          created_at: string;
          currency: string;
          customer_id: string;
          duration_minutes: number;
          id: string;
          intake: string;
          invite_id: string | null;
          labor_cents: number;
          materials_cents: number;
          pending_quote_id: string | null;
          request_expires_at: string;
          instant_checkout: boolean;
          requested_start: string;
          service_id: string | null;
          service_name: string;
          status: Database["public"]["Enums"]["booking_status"];
          timezone: string;
        };
        ComputedFields: never;
        Insert: {
          buffer_minutes: number;
          business_id: string;
          business_name: string;
          created_at?: string;
          currency: string;
          customer_id: string;
          duration_minutes: number;
          id: string;
          intake?: string;
          invite_id?: string | null;
          labor_cents: number;
          materials_cents: number;
          pending_quote_id?: string | null;
          request_expires_at: string;
          requested_start: string;
          service_id?: string | null;
          service_name: string;
          status?: Database["public"]["Enums"]["booking_status"];
          timezone: string;
        };
        Update: {
          buffer_minutes?: number;
          business_id?: string;
          business_name?: string;
          created_at?: string;
          currency?: string;
          customer_id?: string;
          duration_minutes?: number;
          id?: string;
          intake?: string;
          invite_id?: string | null;
          labor_cents?: number;
          materials_cents?: number;
          pending_quote_id?: string | null;
          request_expires_at?: string;
          requested_start?: string;
          service_id?: string | null;
          service_name?: string;
          status?: Database["public"]["Enums"]["booking_status"];
          timezone?: string;
        };
        Relationships: [
          {
            foreignKeyName: "booking_requests_business_id_fkey";
            columns: ["business_id"];
            isOneToOne: false;
            referencedRelation: "businesses";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_requests_invite_id_fkey";
            columns: ["invite_id"];
            isOneToOne: true;
            referencedRelation: "booking_invites";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "booking_requests_pending_quote_fk";
            columns: ["id", "pending_quote_id"];
            isOneToOne: false;
            referencedRelation: "booking_quotes";
            referencedColumns: ["request_id", "id"];
          },
          {
            foreignKeyName: "booking_requests_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["id"];
          },
        ];
      };
      booking_reservations: {
        Row: {
          business_id: string;
          expires_at: string | null;
          id: string;
          occupied: unknown;
          quote_id: string;
          request_id: string;
          status: Database["public"]["Enums"]["reservation_status"];
        };
        ComputedFields: never;
        Insert: {
          business_id: string;
          expires_at?: string | null;
          id?: string;
          occupied: unknown;
          quote_id: string;
          request_id: string;
          status: Database["public"]["Enums"]["reservation_status"];
        };
        Update: {
          business_id?: string;
          expires_at?: string | null;
          id?: string;
          occupied?: unknown;
          quote_id?: string;
          request_id?: string;
          status?: Database["public"]["Enums"]["reservation_status"];
        };
        Relationships: [
          {
            foreignKeyName: "booking_reservations_business_id_request_id_fkey";
            columns: ["business_id", "request_id"];
            isOneToOne: false;
            referencedRelation: "booking_requests";
            referencedColumns: ["business_id", "id"];
          },
          {
            foreignKeyName: "booking_reservations_request_id_quote_id_fkey";
            columns: ["request_id", "quote_id"];
            isOneToOne: false;
            referencedRelation: "booking_quotes";
            referencedColumns: ["request_id", "id"];
          },
        ];
      };
      booking_settings: {
        Row: {
          balance_methods: string[];
          business_id: string;
          cancellation_terms: string;
          hold_minutes: number;
        };
        ComputedFields: never;
        Insert: {
          balance_methods?: string[];
          business_id: string;
          cancellation_terms?: string;
          hold_minutes?: number;
        };
        Update: {
          balance_methods?: string[];
          business_id?: string;
          cancellation_terms?: string;
          hold_minutes?: number;
        };
        Relationships: [
          {
            foreignKeyName: "booking_settings_business_id_fkey";
            columns: ["business_id"];
            isOneToOne: true;
            referencedRelation: "businesses";
            referencedColumns: ["id"];
          },
        ];
      };
      bookings: {
        Row: {
          active_quote_id: string;
          ends_at: string;
          first_confirmed_at: string;
          id: string;
          starts_at: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          active_quote_id: string;
          ends_at: string;
          first_confirmed_at?: string;
          id: string;
          starts_at: string;
          updated_at?: string;
        };
        Update: {
          active_quote_id?: string;
          ends_at?: string;
          first_confirmed_at?: string;
          id?: string;
          starts_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "bookings_id_active_quote_id_fkey";
            columns: ["id", "active_quote_id"];
            isOneToOne: false;
            referencedRelation: "booking_quotes";
            referencedColumns: ["request_id", "id"];
          },
          {
            foreignKeyName: "bookings_id_fkey";
            columns: ["id"];
            isOneToOne: true;
            referencedRelation: "booking_requests";
            referencedColumns: ["id"];
          },
        ];
      };
      business_private_details: {
        Row: {
          business_id: string;
          exact_address: string;
        };
        ComputedFields: never;
        Insert: {
          business_id: string;
          exact_address?: string;
        };
        Update: {
          business_id?: string;
          exact_address?: string;
        };
        Relationships: [
          {
            foreignKeyName: "business_private_details_business_id_fkey";
            columns: ["business_id"];
            isOneToOne: true;
            referencedRelation: "businesses";
            referencedColumns: ["id"];
          },
        ];
      };
      businesses: {
        Row: {
          bio: string;
          city: string;
          created_at: string;
          id: string;
          is_demo: boolean;
          name: string;
          owner_id: string;
          professional_name: string;
          public_salon_address: string | null;
          region: string;
          slug: string;
          setup_step: number | null;
          specialty: string | null;
          status: Database["public"]["Enums"]["profile_status"];
          timezone: string;
          visibility: Database["public"]["Enums"]["profile_visibility"];
          work_location_type: string | null;
        };
        ComputedFields: never;
        Insert: {
          bio?: string;
          city: string;
          created_at?: string;
          id?: string;
          is_demo?: boolean;
          name: string;
          owner_id?: string;
          professional_name: string;
          public_salon_address?: string | null;
          region: string;
          slug: string;
          setup_step?: number | null;
          specialty?: string | null;
          status?: Database["public"]["Enums"]["profile_status"];
          timezone: string;
          visibility?: Database["public"]["Enums"]["profile_visibility"];
          work_location_type?: string | null;
        };
        Update: {
          bio?: string;
          city?: string;
          created_at?: string;
          id?: string;
          is_demo?: boolean;
          name?: string;
          owner_id?: string;
          professional_name?: string;
          public_salon_address?: string | null;
          region?: string;
          slug?: string;
          setup_step?: number | null;
          specialty?: string | null;
          status?: Database["public"]["Enums"]["profile_status"];
          timezone?: string;
          visibility?: Database["public"]["Enums"]["profile_visibility"];
          work_location_type?: string | null;
        };
        Relationships: [];
      };
      service_add_ons: {
        Row: { id: string; business_id: string; name: string; price_cents: number; duration_minutes: number };
        Insert: { business_id: string; name: string; price_cents: number; duration_minutes: number };
        Update: { name?: string; price_cents?: number; duration_minutes?: number };
        Relationships: [];
      };
      services: {
        Row: {
          active: boolean;
          booking_mode: Database["public"]["Enums"]["booking_mode"];
          buffer_minutes: number;
          business_id: string;
          created_at: string;
          currency: string;
          description: string;
          duration_minutes: number;
          display_order: number | null;
          id: string;
          labor_cents: number;
          materials_cents: number;
          menu_details: Json | null;
          name: string;
        };
        ComputedFields: never;
        Insert: {
          active?: boolean;
          booking_mode?: Database["public"]["Enums"]["booking_mode"];
          buffer_minutes?: number;
          business_id: string;
          created_at?: string;
          currency?: string;
          description?: string;
          duration_minutes: number;
          display_order?: number | null;
          id?: string;
          labor_cents: number;
          materials_cents?: number;
          menu_details?: Json | null;
          name: string;
        };
        Update: {
          active?: boolean;
          booking_mode?: Database["public"]["Enums"]["booking_mode"];
          buffer_minutes?: number;
          business_id?: string;
          created_at?: string;
          currency?: string;
          description?: string;
          duration_minutes?: number;
          display_order?: number | null;
          id?: string;
          labor_cents?: number;
          materials_cents?: number;
          menu_details?: Json | null;
          name?: string;
        };
        Relationships: [
          {
            foreignKeyName: "services_business_id_fkey";
            columns: ["business_id"];
            isOneToOne: false;
            referencedRelation: "businesses";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      favored_v1_privacy_request: { Args: { wanted: string; command: string; reason?: string }; Returns: Json }
      favored_v1_retention_preview: { Args: Record<string, never>; Returns: { eligible_batch: number } }
      favored_v1_group_participation: { Args: { wanted: string; place: string; reason: string }; Returns: boolean }
      favored_v1_guardian_available: { Args: { wanted_slug: string; private_link: boolean }; Returns: boolean }
      favored_v1_guardian_intake: { Args: { wanted: string }; Returns: { name: string; age_band: string } | null }
      favored_v1_guardian_request: { Args: { request_key: string; wanted_slug: string; wanted_service: string; starts: string; intake_notes: string; private_link: boolean; add_ons: string[]; appointment_name: string; age_band: string; guardian_attested: boolean }; Returns: string }
      favored_v1_refund: { Args: { wanted: string; charge_ref?: string; operation?: string; reason?: string }; Returns: Json }
      favored_v1_dispute: { Args: { command: string; wanted: string; payload?: Json }; Returns: Json }
      favored_v1_recovery_preference: { Args: { wanted: string; enabled: boolean }; Returns: undefined }
      favored_opening_available: { Args: { wanted: string; service: string; starts: string; extras: string[] }; Returns: boolean }
      favored_release_financial_decision: { Args: { wanted: string; operation?: string; classification?: string; note?: string; principal?: number }; Returns: Json }
      favored_customer_waitlist: { Args: Record<PropertyKey, never>; Returns: Json }
      favored_waitlist_update: { Args: { wanted_service: string; command: string; extras?: string[];
        from_date?: string; to_date?: string; from_minute?: number; to_minute?: number; subscribed?: boolean }; Returns: undefined }
      favored_studio_recovery: { Args: { studio_id: string; enabled_now?: boolean }; Returns: Json }
      favored_amended_slots: { Args: { wanted: string; local_day: string; addon: string }; Returns: { starts_at: string }[] }
      favored_reschedule_amendment: { Args: { wanted: string; booking_quote?: string; operation?: string; starts?: string; addition?: string }; Returns: Json }
      favored_reschedule_options: { Args: { wanted: string; local_day: string }; Returns: Json }
      favored_approve_reschedule: { Args: { wanted: string; request_id: string }; Returns: undefined }
      favored_v1_reschedule: { Args: { wanted: string; starts: string; operation: string }; Returns: string }
      favored_v1_reschedule_requests: { Args: { wanted: string }; Returns: Json }
      favored_v1_decline_reschedule: { Args: { wanted: string; request_id: string }; Returns: undefined }
      favored_v1_attest_adult: { Args: { attested: boolean }; Returns: undefined }
      favored_v1_governance: { Args: { command: string; payload?: Json }; Returns: Json }
      favored_v1_appointment: { Args: { wanted?: string; command: string; payload?: Json }; Returns: Json }
      favored_reliability_status: { Args: Record<string, never>; Returns: Json }
      favored_no_show_appeal: { Args: { wanted: string; command: string; note?: string }; Returns: Json }
      favored_professional_case_warning: { Args: { wanted: string; operation?: string; reason?: string }; Returns: Json }
      favored_balance_methods: { Args: { wanted_slug: string; private_link?: boolean }; Returns: string[] }
      favored_booking_balance_methods: { Args: { wanted: string; wanted_quote: string }; Returns: string[] }
      favored_invoice_totals: { Args: { studio?: string; days?: number }; Returns: Json }
      favored_invoice_receipts: { Args: { wanted: string }; Returns: Json }
      favored_review_invoice_line: { Args: { wanted_case: string; line_id: string; decision: string; explanation: string; operation: string }; Returns: undefined }
      favored_save_balance_methods: { Args: { methods: string[] }; Returns: undefined }
      favored_individual_invoice: { Args: { wanted: string }; Returns: Json }
      favored_update_invoice: { Args: { wanted: string; command: string; operation: string; payload?: Json }; Returns: undefined }
      favored_v1_completion: { Args: { wanted: string; command: string; method?: string }; Returns: Json }
      favored_v1_legal_contact: { Args: Record<never, never>; Returns: Json }
      favored_request_account_deletion: { Args: Record<never, never>; Returns: undefined }
      favored_legal_public: { Args: { scope?: string }; Returns: Json }
      favored_legal_accept: { Args: { scope: string; subject: string; versions: string[]; place?: string; authority?: string }; Returns: undefined }
      favored_legal_staff: { Args: { command: string; payload?: Json }; Returns: Json }
      issue_group_email_invite: { Args: { payload: Json }; Returns: Json };
      group_accepted_policy_history: { Args: { wanted: string }; Returns: Json };
      report_appointment_late_fee: { Args: { wanted: string; operation: string; explanation: string }; Returns: string };
      export_chargeback_evidence: { Args: { reference: string }; Returns: Json };
      favored_hq_operations: { Args: { scope: string; search?: string; platform_account?: string }; Returns: Json };
      favored_hq_case_work: { Args: { wanted: string; operation: string; command: string; value: string }; Returns: Json };
      customer_reward_history: { Args: Record<string, never>; Returns: { id: string; booking: string; status: string; activity_at: string }[] };
      appointment_notification_history: { Args: Record<never, never>; Returns: {
        id: string; purpose: string; status: string; activity_at: string; booking_id: string | null; group_id: string | null;
      }[] };
      import_service_menu: { Args: { menu: Json }; Returns: number };
      favored_hq_lookup: { Args: { scope: string; lookup: string }; Returns: Json };
      favored_hq_overview: { Args: { days: number }; Returns: Json };
      today_preparation: { Args: { wanted_business: string; local_day: string }; Returns: { booking_id: string; service_name: string; starts_at: string; policy: Json }[] };
      link_stylist_client: { Args: { appointment: string; wanted_client: string }; Returns: string };
      read_booking_evidence: { Args: { wanted: string }; Returns: Json };
      read_quote_guidance: { Args: { wanted: string }; Returns: { quote_id: string; policy: Json }[] };
      write_manual_appointment: { Args: { operation: string; wanted: string; details: Json }; Returns: string };
      group_payment_read: { Args: { wanted: string }; Returns: Json }
      group_payment_configure: { Args: { wanted: string; selected: string }; Returns: Json }
      group_payment_cover: { Args: { wanted: string; place: string; enabled: boolean }; Returns: Json }
      group_payment_attest: { Args: { wanted: string; place: string; authority: string }; Returns: boolean }
      group_cancel_represented_place: { Args: { wanted: string; place: string }; Returns: boolean }
      group_read_request_draft: { Args: { profile_slug: string; private_link: boolean }; Returns: Json }
      group_write_request_draft: { Args: { profile_slug: string; private_link: boolean; operation: string; expected: number; details: Json; submit: boolean }; Returns: Json }
      group_read_sponsorship_intent: { Args: { wanted: string }; Returns: string[] }
      group_schedule_quote: { Args: { wanted: string; operation: string; expected_revision: number; details: Json; terms: string; publish: boolean }; Returns: Json }
      group_save_service_intake: { Args: { wanted: string; place: string; service_id: string; operation: string; extras: string[]; notes: string }; Returns: boolean }
      group_write_reference: { Args: { wanted: string; place: string; media: string | null; encoded: string | null }; Returns: boolean }
      group_reference_options: { Args: { wanted: string }; Returns: Json }
      group_read_reference: { Args: { wanted: string }; Returns: Json }
      group_read_paid_amendments: { Args: { wanted: string }; Returns: Json }
      group_propose_paid_amendment: { Args: { wanted: string; place: string; operation: string; cents: number; minutes: number; proposed_start: string; which_occurrence: string; explanation: string }; Returns: string }
      group_decide_paid_amendment: { Args: { wanted: string; proposal: string; accept: boolean }; Returns: boolean }
      group_payment_consent: { Args: { wanted: string; quote: string; place: string }; Returns: boolean }
      group_payment_sponsor: { Args: { wanted: string; place: string; principal: number | null; cover_fee: boolean; cover_balance: boolean }; Returns: boolean }
      group_payment_balance_sponsor: { Args: { wanted: string; place: string; cents: number; enabled: boolean }; Returns: boolean }
      group_guest_service_menu: { Args: { wanted: string }; Returns: Json }
      group_select_service: { Args: { wanted: string; place: string; selected: string; operation: string }; Returns: boolean }
      group_payment_complete: { Args: { wanted: string; place: string }; Returns: Json }
      group_payment_prepare: { Args: { wanted: string; installment: string }; Returns: Json }
      group_payment_external: { Args: { wanted: string; place: string; action: string }; Returns: Json }
      stripe_sandbox_register_seller: { Args: { wanted_account: string }; Returns: boolean }
      stripe_sandbox_set_seller_status: { Args: { wanted_account: string; ready: boolean; reason: string }; Returns: boolean }
      group_read: { Args: { scope: string; target?: string; private_link?: boolean }; Returns: Json }
      group_write: { Args: { command: string; payload: Json }; Returns: Json }
      booking_menu_policy: {
        Args: { wanted_slug: string; wanted_service: string; private_link: boolean };
        Returns: Json;
      };
      booking_menu_option_groups: {
        Args: { wanted_slug: string; wanted_service: string; private_link: boolean };
        Returns: Json;
      };
      booking_menu_add_ons: {
        Args: { wanted_slug: string; wanted_service: string; private_link: boolean };
        Returns: { id: string; name: string; price_cents: number; duration_minutes: number }[];
      };
      replace_weekly_hours: {
        Args: { windows: Json; previous: Json; expected_timezone: string };
        Returns: undefined;
      };
      record_time_off: {
        Args: { first_day: string; last_day: string; expected_timezone: string };
        Returns: undefined;
      };
      stylist_example_slots: {
        Args: { wanted_service: string; local_day: string };
        Returns: { starts_at: string }[];
      };
      trust_read: { Args: { scope: string; target?: string }; Returns: Json }
      trust_write: { Args: { command: string; payload: Json }; Returns: string }
      finance_review_queue: { Args: Record<string, never>; Returns: Json }
      set_notification_preferences: { Args: { email_allowed: boolean; sms_allowed: boolean; phone: string; consent_sms: boolean; opt_out_sms: boolean }; Returns: Json }
      finance_review_decide: { Args: { wanted: string; approve: boolean; note: string }; Returns: string }
      finance_execution_queue: { Args: { wanted: string }; Returns: string }
      pilot_booking_status: { Args: { wanted_slug: string; cap: number; regions: string[] }; Returns: Json }
      attachment_read: { Args: { wanted: string }; Returns: Json }
      booking_invite_create: { Args: { valid_hours: number }; Returns: string };
      booking_invite_redeem: { Args: { token: string }; Returns: string };
      booking_invite_revoke: { Args: { wanted: string }; Returns: undefined };
      booking_menu: {
        Args: { private_link: boolean; wanted_slug: string };
        Returns: {
          buffer_minutes: number;
          city: string;
          currency: string;
          description: string;
          duration_minutes: number;
          is_demo: boolean;
          labor_cents: number;
          materials_cents: number;
          name: string;
          professional_name: string;
          region: string;
          service_id: string;
          service_name: string;
          timezone: string;
        }[];
      };
      booking_owner_slots: {
        Args: { local_day: string; minutes: number; wanted_request: string };
        Returns: {
          starts_at: string;
        }[];
      };
      booking_quote_accept: {
        Args: { version_id: string; wanted: string };
        Returns: string;
      };
      booking_quote_offer: {
        Args: {
          disclose_address: boolean;
          labor: number;
          materials: number;
          minutes: number;
          operation: string;
          starts: string;
          wanted: string;
        };
        Returns: string;
      };
      booking_request_create_priced: {
        Args: { request_key: string; wanted_slug: string; wanted_service: string; private_link: boolean; starts: string; intake_notes: string; add_ons: string[] };
        Returns: string;
      };
      booking_request_create: {
        Args: {
          intake_notes: string;
          private_link: boolean;
          request_key: string;
          starts: string;
          wanted_service: string;
          wanted_slug: string;
        };
        Returns: string;
      };
      booking_schedule_change: {
        Args: {
          closes: number;
          hold_minutes: number;
          local_day: string;
          opens: number;
          operation: string;
          row_id: string;
          terms: string;
          weekday: number;
        };
        Returns: undefined;
      };
      get_visit_followups: { Args: Record<string,never>; Returns: boolean };
      set_visit_followups: { Args: {enabled:boolean}; Returns: boolean };
      welcome_reward_summary: { Args: Record<string,never>; Returns: Json };
      customer_favorite_stylists: { Args: Record<string,never>; Returns: {slug:string;name:string}[] };
      set_favorite_stylist: { Args: { profile_slug:string; favorite:boolean }; Returns: boolean };
      customer_rebook_options: { Args: Record<string,never>; Returns: {booking:string;slug:string;service:string;addons:string[]}[] };
      group_policy_evidence: { Args: { wanted: string }; Returns: Json };
      booking_policy_evidence: { Args: { wanted: string }; Returns: Json };
      stylist_policy_workspace: { Args: { service: string | null }; Returns: Json };
      save_stylist_policy: { Args: { service: string | null; terms: Json; expected: number; publish: boolean }; Returns: string | null };
      published_stylist_policy: { Args: { profile_slug: string; service: string | null }; Returns: Json };
      booking_service_modes: {
        Args: { wanted_slug: string; private_link: boolean };
        Returns: { id: string; mode: "request" | "instant" }[];
      };
      booking_slots_priced: {
        Args: { wanted_slug: string; wanted_service: string; local_day: string; private_link: boolean; add_ons: string[] };
        Returns: { starts_at: string }[];
      };
      booking_slots: {
        Args: {
          local_day: string;
          private_link: boolean;
          wanted_service: string;
          wanted_slug: string;
        };
        Returns: {
          starts_at: string;
        }[];
      };
      booking_transition: {
        Args: {
          operation: string;
          reason: string;
          version_id: string;
          wanted: string;
        };
        Returns: Database["public"]["Enums"]["booking_status"];
      };
      search_marketplace_directory: {
        Args: { search_name: string; search_service: string; search_location: string }
        Returns: {
          slug: string
          name: string
          professional_name: string
          city: string
          region: string
          is_demo: boolean
        }[]
      }
      exact_name_lookup: {
        Args: { full_name: string };
        Returns: {
          city: string;
          is_demo: boolean;
          name: string;
          professional_name: string;
          region: string;
          slug: string;
        }[];
      };
      public_salon_location: {
        Args: { profile_slug: string };
        Returns: string | null;
      };
      public_profile: {
        Args: { profile_slug: string };
        Returns: {
          bio: string;
          city: string;
          is_demo: boolean;
          name: string;
          professional_name: string;
          region: string;
          slug: string;
        }[];
      };
      public_profile_services: {
        Args: { profile_slug: string };
        Returns: {
          booking_mode: Database["public"]["Enums"]["booking_mode"];
          currency: string;
          description: string;
          duration_minutes: number;
          id: string;
          labor_cents: number;
          materials_cents: number;
          name: string;
        }[];
      };
      set_business_address: {
        Args: { address: string; for_business: string };
        Returns: undefined;
      };
    };
    Enums: {
      booking_mode: "request" | "instant";
      booking_status:
        | "requested"
        | "awaiting_confirmation"
        | "confirmed"
        | "in_progress"
        | "completed"
        | "declined"
        | "expired"
        | "cancelled_customer"
        | "cancelled_professional"
        | "no_show";
      profile_status: "draft" | "published" | "suspended";
      profile_visibility: "invite_only" | "public" | "marketplace_opt_in";
      reservation_status: "held" | "confirmed" | "released";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<
  keyof Database,
  "public"
>];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {
      booking_mode: ["request", "instant"],
      booking_status: [
        "requested",
        "awaiting_confirmation",
        "confirmed",
        "in_progress",
        "completed",
        "declined",
        "expired",
        "cancelled_customer",
        "cancelled_professional",
        "no_show",
      ],
      profile_status: ["draft", "published", "suspended"],
      profile_visibility: ["invite_only", "public", "marketplace_opt_in"],
      reservation_status: ["held", "confirmed", "released"],
    },
  },
} as const;

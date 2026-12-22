export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  public: {
    Tables: {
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
          region: string;
          slug: string;
          status: Database["public"]["Enums"]["profile_status"];
          timezone: string;
          visibility: Database["public"]["Enums"]["profile_visibility"];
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
          region: string;
          slug: string;
          status?: Database["public"]["Enums"]["profile_status"];
          timezone: string;
          visibility?: Database["public"]["Enums"]["profile_visibility"];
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
          region?: string;
          slug?: string;
          status?: Database["public"]["Enums"]["profile_status"];
          timezone?: string;
          visibility?: Database["public"]["Enums"]["profile_visibility"];
        };
        Relationships: [];
      };
      services: {
        Row: {
          active: boolean;
          booking_mode: Database["public"]["Enums"]["booking_mode"];
          business_id: string;
          created_at: string;
          currency: string;
          description: string;
          duration_minutes: number;
          id: string;
          labor_cents: number;
          materials_cents: number;
          name: string;
        };
        ComputedFields: never;
        Insert: {
          active?: boolean;
          booking_mode?: Database["public"]["Enums"]["booking_mode"];
          business_id: string;
          created_at?: string;
          currency?: string;
          description?: string;
          duration_minutes: number;
          id?: string;
          labor_cents: number;
          materials_cents?: number;
          name: string;
        };
        Update: {
          active?: boolean;
          booking_mode?: Database["public"]["Enums"]["booking_mode"];
          business_id?: string;
          created_at?: string;
          currency?: string;
          description?: string;
          duration_minutes?: number;
          id?: string;
          labor_cents?: number;
          materials_cents?: number;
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
      profile_status: "draft" | "published" | "suspended";
      profile_visibility: "invite_only" | "public" | "marketplace_opt_in";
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
      profile_status: ["draft", "published", "suspended"],
      profile_visibility: ["invite_only", "public", "marketplace_opt_in"],
    },
  },
} as const;

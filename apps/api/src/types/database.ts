
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "approval_history": {
                  Row: {
                    "approval_id": string,"change_notes": string | null,"changed_by": string | null,"created_at": string,"id": string,"lead_id": string,"message_id": string,"new_status": string,"old_status": string | null,"organization_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "approval_id": string,"change_notes"?: string | null,"changed_by"?: string | null,"created_at"?: string,"id"?: string,"lead_id": string,"message_id": string,"new_status": string,"old_status"?: string | null,"organization_id": string
                  }
                  Update: {
                    "approval_id"?: string,"change_notes"?: string | null,"changed_by"?: string | null,"created_at"?: string,"id"?: string,"lead_id"?: string,"message_id"?: string,"new_status"?: string,"old_status"?: string | null,"organization_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "approval_history_approval_id_fkey"
      columns: ["approval_id"]
isOneToOne: false
      referencedRelation: "approval_queue"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "approval_history_lead_id_fkey"
      columns: ["lead_id"]
isOneToOne: false
      referencedRelation: "leads"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "approval_history_message_id_fkey"
      columns: ["message_id"]
isOneToOne: false
      referencedRelation: "follow_up_messages"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "approval_history_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"approval_queue": {
                  Row: {
                    "created_at": string,"id": string,"lead_id": string,"message_id": string,"organization_id": string,"review_notes": string | null,"reviewed_at": string | null,"reviewed_by": string | null,"status": string,"updated_at": string
                  ,"revoked_at":string|null, "revoked_by":string|null, "expires_at":string|null, "delivery_hash": string|null, "content_hash": string | null}
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"lead_id": string,"message_id": string,"organization_id": string,"review_notes"?: string | null,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"status"?: string,"updated_at"?: string
                  ,"revoked_at"?:string|null, "revoked_by"?:string|null, "expires_at"?:string|null, "delivery_hash"?: string|null, "content_hash"?: string | null}
                  Update: {
                    "created_at"?: string,"id"?: string,"lead_id"?: string,"message_id"?: string,"organization_id"?: string,"review_notes"?: string | null,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"status"?: string,"updated_at"?: string
                  ,"revoked_at"?:string|null, "revoked_by"?:string|null, "expires_at"?:string|null, "delivery_hash"?: string|null, "content_hash"?: string | null}
                  Relationships: [
                    {
      foreignKeyName: "approval_queue_lead_id_fkey"
      columns: ["lead_id"]
isOneToOne: false
      referencedRelation: "leads"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "approval_queue_message_id_fkey"
      columns: ["message_id"]
isOneToOne: false
      referencedRelation: "follow_up_messages"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "approval_queue_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"audit_logs": {
                  Row: {
                    "action": string,"created_at": string,"details": Json | null,"entity_id": string | null,"entity_type": string | null,"id": string,"ip_address": unknown,"organization_id": string | null,"user_agent": string | null,"user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"created_at"?: string,"details"?: Json | null,"entity_id"?: string | null,"entity_type"?: string | null,"id"?: string,"ip_address"?: unknown,"organization_id"?: string | null,"user_agent"?: string | null,"user_id"?: string | null
                  }
                  Update: {
                    "action"?: string,"created_at"?: string,"details"?: Json | null,"entity_id"?: string | null,"entity_type"?: string | null,"id"?: string,"ip_address"?: unknown,"organization_id"?: string | null,"user_agent"?: string | null,"user_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "audit_logs_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"automation_executions": {
                  Row: {
                    "approval_id": string | null,"completed_at": string | null,"created_at": string,"duration_ms": number | null,"error_message": string | null,"id": string,"idempotency_key": string | null,"authorization_hash":string|null, "authorization_until":string|null, "retry_after":string|null, "worker_id": string|null, "claim_token": string|null, "lease_until": string|null, "requested_by": string|null, "delivery_message_id": string|null, "sending_at": string|null, "attempts": Json, "due_at": string | null, "schedule_zone": string|null, "scheduled_at": string | null, "attempt_count": number, "retryable": boolean, "n8n_execution_id": string | null,"organization_id": string,"result": Json | null,"started_at": string,"status": string,"workflow_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "approval_id"?: string | null,"completed_at"?: string | null,"created_at"?: string,"duration_ms"?: number | null,"error_message"?: string | null,"id"?: string,"idempotency_key"?: string | null,"authorization_hash"?:string|null, "authorization_until"?:string|null, "retry_after"?:string|null, "worker_id"?: string|null, "claim_token"?: string|null, "lease_until"?: string|null, "requested_by"?: string|null, "delivery_message_id"?: string|null, "sending_at"?: string|null, "attempts"?: Json, "due_at"?: string | null, "schedule_zone"?: string|null, "scheduled_at"?: string | null, "attempt_count"?: number, "retryable"?: boolean, "n8n_execution_id"?: string | null,"organization_id": string,"result"?: Json | null,"started_at"?: string,"status"?: string,"workflow_id": string
                  }
                  Update: {
                    "approval_id"?: string | null,"completed_at"?: string | null,"created_at"?: string,"duration_ms"?: number | null,"error_message"?: string | null,"id"?: string,"idempotency_key"?: string | null,"authorization_hash"?:string|null, "authorization_until"?:string|null, "retry_after"?:string|null, "worker_id"?: string|null, "claim_token"?: string|null, "lease_until"?: string|null, "requested_by"?: string|null, "delivery_message_id"?: string|null, "sending_at"?: string|null, "attempts"?: Json, "due_at"?: string | null, "schedule_zone"?: string|null, "scheduled_at"?: string | null, "attempt_count"?: number, "retryable"?: boolean, "n8n_execution_id"?: string | null,"organization_id"?: string,"result"?: Json | null,"started_at"?: string,"status"?: string,"workflow_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "automation_executions_approval_id_fkey"
      columns: ["approval_id"]
isOneToOne: false
      referencedRelation: "approval_queue"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "automation_executions_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "automation_executions_workflow_id_fkey"
      columns: ["workflow_id"]
isOneToOne: false
      referencedRelation: "automation_workflows"
      referencedColumns: ["id"]
    }
                  ]
                },"automation_workflows": {
                  Row: {
                    "config": Json | null,"created_at": string,"description": string | null,"id": string,"is_active": boolean,"n8n_workflow_id": string | null,"name": string,"organization_id": string,"updated_at": string,"workflow_type": string
                  }
                  ComputedFields: never
                  Insert: {
                    "config"?: Json | null,"created_at"?: string,"description"?: string | null,"id"?: string,"is_active"?: boolean,"n8n_workflow_id"?: string | null,"name": string,"organization_id": string,"updated_at"?: string,"workflow_type": string
                  }
                  Update: {
                    "config"?: Json | null,"created_at"?: string,"description"?: string | null,"id"?: string,"is_active"?: boolean,"n8n_workflow_id"?: string | null,"name"?: string,"organization_id"?: string,"updated_at"?: string,"workflow_type"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "automation_workflows_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"follow_up_messages": {
                  Row: {
                    "body": string,"created_at": string,"created_by": string | null,"generated_by_ai": boolean,"id": string,"lead_id": string,"review_version": string, "channel": string | null, "recipient": string | null, "message_type": string,"organization_id": string,"status": string,"subject": string | null,"updated_at": string
                  ,"edited_by": string | null,"edited_at": string | null}
                  ComputedFields: never
                  Insert: {
                    "body": string,"created_at"?: string,"created_by"?: string | null,"generated_by_ai"?: boolean,"id"?: string,"lead_id": string,"review_version"?: string, "channel": string | null, "recipient": string | null, "message_type": string,"organization_id": string,"status"?: string,"subject"?: string | null,"updated_at"?: string
                  ,"edited_by"?: string | null,"edited_at"?: string | null}
                  Update: {
                    "body"?: string,"created_at"?: string,"created_by"?: string | null,"generated_by_ai"?: boolean,"id"?: string,"lead_id"?: string,"review_version"?: string, "channel"?: string | null, "recipient"?: string | null, "message_type"?: string,"organization_id"?: string,"status"?: string,"subject"?: string | null,"updated_at"?: string
                  ,"edited_by"?: string | null,"edited_at"?: string | null}
                  Relationships: [
                    {
      foreignKeyName: "follow_up_messages_lead_id_fkey"
      columns: ["lead_id"]
isOneToOne: false
      referencedRelation: "leads"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "follow_up_messages_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"integration_configs": {
                  Row: {
                    "config": NonNullable<Json>,"created_at": string,"id": string,"integration_type": string,"is_active": boolean,"name": string,"organization_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "config"?: NonNullable<Json>,"created_at"?: string,"id"?: string,"integration_type": string,"is_active"?: boolean,"name": string,"organization_id": string,"updated_at"?: string
                  }
                  Update: {
                    "config"?: NonNullable<Json>,"created_at"?: string,"id"?: string,"integration_type"?: string,"is_active"?: boolean,"name"?: string,"organization_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "integration_configs_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"lead_activities": {
                  Row: {
                    "activity_type": string,"created_at": string,"created_by": string | null,"description": string | null,"id": string,"lead_id": string,"metadata": Json | null,"organization_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "activity_type": string,"created_at"?: string,"created_by"?: string | null,"description"?: string | null,"id"?: string,"lead_id": string,"metadata"?: Json | null,"organization_id": string
                  }
                  Update: {
                    "activity_type"?: string,"created_at"?: string,"created_by"?: string | null,"description"?: string | null,"id"?: string,"lead_id"?: string,"metadata"?: Json | null,"organization_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "lead_activities_lead_id_fkey"
      columns: ["lead_id"]
isOneToOne: false
      referencedRelation: "leads"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "lead_activities_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"lead_notes": {
                  Row: {
                    "content": string,"created_at": string,"created_by": string | null,"id": string,"lead_id": string,"organization_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "content": string,"created_at"?: string,"created_by"?: string | null,"id"?: string,"lead_id": string,"organization_id": string,"updated_at"?: string
                  }
                  Update: {
                    "content"?: string,"created_at"?: string,"created_by"?: string | null,"id"?: string,"lead_id"?: string,"organization_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "lead_notes_lead_id_fkey"
      columns: ["lead_id"]
isOneToOne: false
      referencedRelation: "leads"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "lead_notes_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"lead_qualifications": {
                  Row: {
                    "ai_score": number,"ai_score_tier": string,"analyzed_at": string | null,"created_at": string,"customer_intent": string,"id": string,"lead_id": string,"organization_id": string,"qualification_summary": string,"reasoning": string | null,"score_breakdown": Json | null,"status": string
                  ,"provider": string | null,"model": string | null,"input_fingerprint": string | null, input_revision: string | null}
                  ComputedFields: never
                  Insert: {
                    "ai_score": number,"ai_score_tier": string,"analyzed_at"?: string | null,"created_at"?: string,"customer_intent": string,"id"?: string,"lead_id": string,"organization_id": string,"qualification_summary": string,"reasoning"?: string | null,"score_breakdown"?: Json | null,"status"?: string
                  ,"provider"?: string | null,"model"?: string | null,"input_fingerprint"?: string | null}
                  Update: {
                    "ai_score"?: number,"ai_score_tier"?: string,"analyzed_at"?: string | null,"created_at"?: string,"customer_intent"?: string,"id"?: string,"lead_id"?: string,"organization_id"?: string,"qualification_summary"?: string,"reasoning"?: string | null,"score_breakdown"?: Json | null,"status"?: string
                  ,"provider"?: string | null,"model"?: string | null,"input_fingerprint"?: string | null}
                  Relationships: [
                    {
      foreignKeyName: "qualification_tenant_lead_fk"
      columns: ["organization_id","lead_id"]
      isOneToOne: true
      referencedRelation: "leads"
      referencedColumns: ["organization_id","id"]
    },{
      foreignKeyName: "lead_qualifications_lead_id_fkey"
      columns: ["lead_id"]
isOneToOne: false
      referencedRelation: "leads"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "lead_qualifications_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"lead_sources": {
                  Row: {
                    "created_at": string,"id": string,"is_default": boolean,"name": string,"organization_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"is_default"?: boolean,"name": string,"organization_id"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"is_default"?: boolean,"name"?: string,"organization_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "lead_sources_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"leads": {
                  Row: {
                    qualification_revision: string,
                    "ai_score": number | null,"ai_score_tier": string | null,"assigned_to": string | null,"company": string,"created_at": string,"email": string,"enquiry_message": string | null,"full_name": string,"id": string,"interested_service": string | null,"is_archived": boolean,"lead_source": string,"organization_id": string,"phone": string | null,"priority": string,"status": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "ai_score"?: number | null,"ai_score_tier"?: string | null,"assigned_to"?: string | null,"company": string,"created_at"?: string,"email": string,"enquiry_message"?: string | null,"full_name": string,"id"?: string,"interested_service"?: string | null,"is_archived"?: boolean,"lead_source"?: string,"organization_id": string,"phone"?: string | null,"priority"?: string,"status"?: string,"updated_at"?: string
                  }
                  Update: {
                    "ai_score"?: number | null,"ai_score_tier"?: string | null,"assigned_to"?: string | null,"company"?: string,"created_at"?: string,"email"?: string,"enquiry_message"?: string | null,"full_name"?: string,"id"?: string,"interested_service"?: string | null,"is_archived"?: boolean,"lead_source"?: string,"organization_id"?: string,"phone"?: string | null,"priority"?: string,"status"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "leads_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"organization_members": {
                  Row: {
                    "created_at": string,"id": string,"joined_at": string,"organization_id": string,"role": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"joined_at"?: string,"organization_id": string,"role"?: string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"joined_at"?: string,"organization_id"?: string,"role"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "organization_members_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"organizations": {
                  Row: {
                    "created_at": string,"id": string,"name": string,"slug": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"name": string,"slug": string,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"name"?: string,"slug"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"user_profiles": {
                  Row: {
                    "avatar_url": string | null,"created_at": string,"display_name": string | null,"id": string,"locale": string,"timezone": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "avatar_url"?: string | null,"created_at"?: string,"display_name"?: string | null,"id": string,"locale"?: string,"timezone"?: string,"updated_at"?: string
                  }
                  Update: {
                    "avatar_url"?: string | null,"created_at"?: string,"display_name"?: string | null,"id"?: string,"locale"?: string,"timezone"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            review_snapshot: {Row: {id:string;organization_id:string;approval:Json;lead:Json;message:Json;history:Json};Relationships:[]};
            approval_summaries: {Row: {id:string;organization_id:string;lead_id:string;status:string;created_at:string;updated_at:string;approval:Json;lead:Json;message:Json};Relationships:[]};
            leads_with_qualification: {
              Row: Pick<Database['public']['Tables']['leads']['Row'], 'id'|'organization_id'|'full_name'|'email'|'phone'|'company'|'lead_source'|'interested_service'|'enquiry_message'|'assigned_to'|'status'|'priority'|'ai_score'|'ai_score_tier'|'is_archived'|'created_at'|'updated_at'>;
              Relationships: [];
            }
          }
          Functions: {
            suppress_lead: {
              Args: { p_org: string; p_actor: string; p_lead: string; p_expected: string };
              Returns: boolean;
            };
allow_intake:{Args:{p_ip:string};Returns:boolean},
admit_dispatch:{Args:{p_tick:number};Returns:boolean},
claim_qualification: {Args:{p_org:string;p_lead:string;p_actor:string;p_revision:string;p_force:boolean};Returns:string|null},
finish_qualification: {Args:{p_org:string;p_lead:string;p_actor:string;p_token:string;p_result:Json};Returns:Json},
invite_member: {Args:{p_org:string;p_actor:string;p_membership:string;p_email:string;p_role:string};Returns:Json},
change_member_role: {Args:{p_org:string;p_actor:string;p_target:string;p_role:string};Returns:Json},
submit_public_lead: {Args:{p_input:Json};Returns:undefined},
accept_public_lead: {Args:{p_org:string;p_input:Json};Returns:undefined},
analytics_overview: {Args:{p_organization_id:string;p_from:string|null;p_to:string|null};Returns:Json},
queue_delivery: { Args: {p_org:string;p_actor:string;p_approval:string;p_key:string|null;p_due:string|null;p_zone:string|null}; Returns:Json },
manage_delivery: { Args: {p_org:string;p_actor:string;p_id:string;p_action:string}; Returns:Json },
delivery_stats: { Args:{p_org:string}; Returns:Json },
revoke_delivery:{ Args:{p_org:string;p_actor:string;p_approval:string};Returns:Json },
reconcile_delivery:{ Args:{p_org:string;p_actor:string;p_id:string;p_decision:string;p_evidence:string};Returns:Json },
claim_delivery: { Args:{p_worker:string;p_channels:string[];p_org:string}; Returns:Json },
begin_delivery: { Args:{p_id:string;p_token:string}; Returns:Json },
finish_delivery: { Args:{p_id:string;p_token:string;p_outcome:string;p_wait:number|null;p_code:string|null;p_reference:string|null}; Returns:boolean },
            "can_edit_lead":
{ Args: { "p_lead_id": string }; Returns: boolean
                           },
"dearmor":
{ Args: { "": string }; Returns: string
                           },
"gen_random_uuid":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"gen_salt":
{ Args: { "": string }; Returns: string
                           },
"get_user_org_role":
{ Args: { "p_org_id": string }; Returns: string
                           },
"is_approval_valid_for_execution":
{ Args: { "p_approval_id": string }; Returns: boolean
                  },
"transition_approval":
{ Args: { "p_approval_id": string; "p_org_id": string; "p_reviewer": string; "p_expected_version":string|null; "p_new_status": string; "p_notes": string | null }; Returns: any
                  },
"edit_draft":
{ Args: { "p_approval_id": string; "p_org_id": string; "p_reviewer": string; "p_subject": string | null; "p_body": string | null }; Returns: any
                  },
"is_org_admin":
{ Args: { "p_org_id": string }; Returns: boolean
                           },
"is_org_member":
{ Args: { "p_org_id": string }; Returns: boolean
                           },
"is_org_owner":
{ Args: { "p_org_id": string }; Returns: boolean
                           },
"pgp_armor_headers":
{ Args: { "": string }; Returns: Record<string, unknown>[]
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            
          }
        }
} as const
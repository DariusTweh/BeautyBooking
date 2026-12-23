-- Correct an existing ambiguous PL/pgSQL case alias in the professional trust
-- projection, which prevented the sandbox earnings page from opening.
do $migration$ declare definition text; old_part text; new_part text; begin
  definition:=pg_get_functiondef('trust_ops.read(text,text)'::regprocedure);
  old_part:=$old$'restrictedCases',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'kind',c.kind,'booking',c.booking_id,
        'status',trust_ops.case_state(c))) from trust_ops.cases c where c.business_id=wanted
        and trust_ops.case_is_financial(c.kind) and c.status<>'resolved' and trust_ops.case_state(c)<>'refunded'),'[]'::jsonb),$old$;
  new_part:=$new$'restrictedCases',coalesce((select jsonb_agg(jsonb_build_object('id',review_case.id,'kind',review_case.kind,'booking',review_case.booking_id,
        'status',trust_ops.case_state(review_case))) from trust_ops.cases review_case where review_case.business_id=wanted
        and trust_ops.case_is_financial(review_case.kind) and review_case.status<>'resolved'
        and trust_ops.case_state(review_case)<>'refunded'),'[]'::jsonb),$new$;
  if position(old_part in definition)=0 then raise exception 'Unexpected trust read definition.'; end if;
  execute replace(definition,old_part,new_part);
end $migration$;
